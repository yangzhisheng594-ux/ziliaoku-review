/**
 * 3.5 Personal Agent 循环核心（纯编排，不碰 localStorage/DOM）。
 * 综合 Mika 工程经验落地：
 * - ApprovalGate：风险分级确认（read 免确认 / write 可 session / external 逐次确认），挂起恢复后校验 epoch（学 RunGate 防误放行），callId+签名幂等。
 * - contextCompactor：工具结果超过 6000 字截断；折叠旧 tool 输出但保住 tool_calls 配对；上下文超长（HTTP 400 context length / token limit）最多折叠重发一次（学 CompactionPolicy）。
 * - ToolLoopGuard：工具调用签名周期 1..3 重复时先提醒后叫停（学 EachLoopDetector），叫停或步数耗尽走一次「不带 tools 的 closeout」逼模型交总结（学 StopRules closeout）。
 * - 长期记忆透明：返回 usedMemoryIds（本轮检索参考到的）与 wroteMemories（本轮新写入的），UI 明示「本轮记住 / 参考了哪条记忆」。
 */
import { ApprovalGate, type ApprovalDecision, type ApprovalRequest, type ToolRisk } from './approvalGate'
import { AgentError, type AgentErrorKind } from './agentError'
import { foldMessages, isContextOverflowError, planOverflowRetry, ToolLoopGuard, type ChatMessage, type ToolCall } from './contextCompactor'
import type { ModelRequestFn } from './modelClient'
import { AGENT_TOOLS, executeAgentTool, getAgentTool, openAiToolSpecsForText, type ToolContext, type ToolRunOutcome } from './tools'
import { MemoryError, type MemoryStore } from './memoryStore'
import { ymdFromLocalDate, ymdToLocalDate } from './deadlineRadar'
import { trace } from './zlkTrace'

export type AgentStopReason = 'completed' | 'max_steps' | 'cancelled' | 'loop_guard' | 'error'

export type AgentEvent =
  | { type: 'step'; step: number; text?: string }
  | { type: 'tool_start'; callId: string; name: string; title: string; risk: ToolRisk; argsPreview: string }
  | { type: 'tool_end'; callId: string; name: string; ok: boolean; cached: boolean; preview: string }
  | { type: 'approval'; toolName: string; title: string; risk: ToolRisk }
  | { type: 'notice'; text: string }

export type AgentTurnResult = {
  replyText: string
  stopReason: AgentStopReason
  steps: number
  toolTrace: { name: string; ok: boolean; preview: string }[]
  usedMemoryIds: string[]
  wroteMemories: { id: string; content: string }[]
  newMessages: ChatMessage[]
  errorMessage?: string
  /** 4.4.25：stopReason=error 时的结构化错误类型（界面/历史消息按它区分失败原因）。 */
  errorKind?: AgentErrorKind
}

export type RunAgentTurnParams = {
  userText: string
  /** 历史消息（user/assistant/tool 序列，不需要传 system prompt，系统提示由循环内部组装） */
  history: ChatMessage[]
  systemPromptExtra?: string
  /** 4.4.3：用户启用技能的提示词块（由调用方从个人 Agent 设置里取，保持本文件不碰 localStorage） */
  skillsPrompt?: string
  ctx: ToolContext
  gate: ApprovalGate
  requestModel: ModelRequestFn
  approve: (req: ApprovalRequest) => Promise<ApprovalDecision>
  memoryStore?: MemoryStore | null
  onEvent?: (event: AgentEvent) => void
  maxSteps?: number
  signal?: AbortSignal
  /** 4.4.25 P0-2：这一轮的存档 id；每次模型调用另带 callId=`${turnId}-s${步数}`（X-Zlk-Call，网关按它幂等/取消）。 */
  turnId?: string
}

const MAX_TOOL_RESULT_CHARS = 6000

export const AGENT_SYSTEM_PROMPT = `你是「资料哭」里的个人学习 Agent，服务一名中国大学生。
原则：
1. 用简洁、直白、口语化的中文回答，别废话、别客套；不确定就说不确定，绝不编造成绩、课表、作业日期或云端状态。
2. 涉及截止日期、待办、课表、考试、记账、资料、记忆的事实时，优先调用工具查真实数据再回答；需要改数据时调用对应工具（系统会按风险等级请用户确认）。
3. 工具被拒绝或未执行成功时如实告知用户，不要假装已经加好待办或已经发布。
4. 记长期记忆只记用户明确要求记住的偏好/事实/习惯，或高度稳定且对之后学习有用的偏好；绝不主动记密码、身份证、银行卡、API Key。
5. 算账、算剩余天数用工具给的数据，不要口算瞎猜。
6. 用户让你操作手机（打开 App、点按钮、翻页、看某个页面、回上一页）时：先 phone_observe 看屏，再按元素 #编号 调 phone_tap（element）；每点/滑/返回一次界面都可能变，下一步先重新 phone_observe，别沿用旧编号；要开 App 用 phone_launch_app。付款、输密码或验证码、删除/卸载、发消息给别人前必须停下问用户。工具报 accessibility_disabled 时，让用户去手机「设置 → 无障碍 → 资料哭 手机操控」打开；桌面版没有手机操控，直说不支持。`

function safeParseArgs(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(raw || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: '参数必须是 JSON 对象' }
    return { ok: true, value: parsed as Record<string, unknown> }
  } catch (error) {
    return { ok: false, error: `工具参数 JSON 解析失败：${error instanceof Error ? error.message : String(error)}` }
  }
}

function truncateResult(content: string, max = MAX_TOOL_RESULT_CHARS): string {
  if (content.length <= max) return content
  return `${content.slice(0, max)}\n…[结果已截断，原始共 ${content.length} 字，请缩小查询范围重试]`
}

function compactArgsPreview(raw: string): string {
  return raw.replace(/\s+/g, ' ').slice(0, 120)
}

function ymdDiffDays(aYmd: string, bYmd: string): number {
  const a = ymdToLocalDate(aYmd), b = ymdToLocalDate(bYmd)
  if (!a || !b) return 0
  return Math.round((a.getTime() - b.getTime()) / 86_400_000)
}

/** 本地快捷意图直答（无网/无 Key 时也能用，纯本地数据）：返回 null 表示交给模型。 */
export async function tryLocalShortcut(userText: string, ctx: ToolContext): Promise<string | null> {
  const q = userText.trim()
  const now = ctx.now()
  const todayYmd = ymdFromLocalDate(now)

  // 1) 截止雷达（「截止雷达」「未来45天有什么截止？」「今天有什么要交的」等）
  if (/deadline|截止雷达/i.test(q)
    || /^(今天|今日|明天|本周|这周|近期|未来).*(截止|要交|考试|due)/i.test(q)
    || /未来\s*\d*\s*天.*(截止|要交|考试|due)/i.test(q)) {
    const radar = ctx.radar().slice(0, 8)
    if (!radar.length) return '未来 45 天雷达里暂时没有截止事项。去考试/待办/倒数日里录几条，这里就能帮你盯着。'
    const lines = radar.map(item => `- ${item.dueDate}（${item.daysLeft < 0 ? `已逾期 ${-item.daysLeft} 天` : item.daysLeft === 0 ? '今天' : `剩 ${item.daysLeft} 天`}）：${item.title}`)
    return `近期截止雷达（前 ${radar.length} 条）：\n${lines.join('\n')}`
  }

  // 2) 今天/明天/后天有什么课（读本机课表，按周次过滤）
  const courseRel = /^(今天|今日|明天|明日|后天)\s*(?:有|要上|上)?\s*(?:什么|哪些|几节)?\s*课/.exec(q)
  if (courseRel) {
    const offset = courseRel[1] === '明天' || courseRel[1] === '明日' ? 1 : courseRel[1] === '后天' ? 2 : 0
    const dayName = offset === 1 ? '明天' : offset === 2 ? '后天' : '今天'
    const dateObj = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
    const dateStr = ymdFromLocalDate(dateObj)
    const jsWeek = dateObj.getDay() === 0 ? 7 : dateObj.getDay()
    const weekdayLabel = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'][jsWeek]
    const termStart = ctx.courses.termStart?.()
    let week: number | null = null
    if (termStart && /^\d{4}-\d{2}-\d{2}$/.test(termStart)) {
      week = Math.floor(ymdDiffDays(dateStr, termStart) / 7) + 1
    }
    const blocks = ctx.courses.list()
      .filter(b => b.weekday === jsWeek && (week == null || !b.weeks || !b.weeks.length || b.weeks.includes(week)))
      .sort((a, b) => a.startSlot - b.startSlot)
    const weekLabel = week != null ? `，第 ${week} 周` : ''
    if (!blocks.length) return `${dayName}（${weekdayLabel}）没有课。`
    const lines = blocks.map(b => `- ${b.startSlot}-${b.endSlot}节：${b.name}${b.room ? ` · ${b.room}` : ''}${b.teacher ? ` · ${b.teacher}` : ''}`)
    return `${dayName}（${weekdayLabel}${weekLabel}）共 ${blocks.length} 节课：\n${lines.join('\n')}`
  }

  // 3) 未完成待办（「我有哪些没做完的待办？」）
  if (/(待办|任务)/.test(q) && /(没做完|没完成|未完成|有哪些|还有|剩余|多少)/.test(q)) {
    const pending = ctx.todos.list().filter(t => !t.done)
      .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'))
    if (!pending.length) return '目前没有未完成的待办。'
    const lines = pending.slice(0, 20).map(t => {
      if (!t.due) return `- ${t.title}（无截止日期）`
      const days = ymdDiffDays(t.due, todayYmd)
      const when = days < 0 ? `已逾期 ${-days} 天` : days === 0 ? '今天截止' : `剩 ${days} 天`
      return `- ${t.title}（截止 ${t.due}，${when}）`
    })
    return `未完成待办 ${pending.length} 条：\n${lines.join('\n')}${pending.length > 20 ? '\n…（只显示前 20 条）' : ''}`
  }

  // 4) 读资料库真题/资料：无 Key 时只能直读原文摘录，如实说明不能自动做题型分析
  if (/(读|看一下|看看|分析|提炼).{0,12}资料库|资料库.{0,12}(真题|题型|重点)/.test(q)) {
    const all = await ctx.materials.list()
    if (!all.length) return '资料库里还没有资料。先去「资料库」导入 PDF/Word 或真题，再来让我读。'
    const examLike = all.filter(m => /真题|试卷|试题|考试|题库/.test(`${m.title} ${m.fileName || ''} ${m.course || ''} ${m.subject || ''}`))
    const pool = examLike.length ? examLike : all
    const target = pool[0]
    if (!ctx.readMaterial) return `资料库里找到 ${pool.length} 份相关资料（如《${target.title}》），但当前环境未启用正文提取。`
    try {
      const doc = await ctx.readMaterial(target.id)
      if (!doc || !doc.text.trim()) {
        return `找到 ${pool.length} 份相关资料，但《${target.title}》没有可提取的文字层（纯扫描图片 PDF）。\n未配模型 Key 时无法自动 OCR 或做题型分析；请换文字版资料，或配模型 Key 后再试。`
      }
      const excerpt = doc.text.replace(/\s+/g, ' ').trim().slice(0, 500)
      return `本地已读取资料（未配模型 Key，只能直读原文，不能自动总结重点题型）：\n· 《${doc.title}》共 ${doc.pages} 页，提取到 ${doc.text.length} 字${pool.length > 1 ? `（资料库共 ${pool.length} 份相关，先读第 1 份）` : ''}\n开头摘录：${excerpt}${doc.text.length > 500 ? '…' : ''}\n\n要生成「重点题型分析」：点右上角「模型 Key 设置」填 Key，或把模型来源切到「云端模型中转」并登录本机云服务器。`
    } catch (err) {
      return `读取《${target.title}》正文失败：${err instanceof Error ? err.message : String(err)}`
    }
  }
  return null
}

export async function runAgentTurn(params: RunAgentTurnParams): Promise<AgentTurnResult> {
  const maxSteps = params.maxSteps && params.maxSteps > 0 ? Math.min(30, params.maxSteps) : 10
  const taskId = `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  params.gate.beginTask(taskId)
  const epoch = params.gate.epoch
  const guard = new ToolLoopGuard()

  const usedMemoryIds: string[] = []
  const wroteMemories: { id: string; content: string }[] = []
  const toolTrace: { name: string; ok: boolean; preview: string }[] = []

  // 开场自动召回最相关的 3 条长期记忆注入上下文（只读操作）
  let recalledMemoryBlock = ''
  if (params.memoryStore && params.memoryStore.available) {
    try {
      const recalled = await params.memoryStore.recall(params.userText, 3)
      if (recalled.length) {
        recalledMemoryBlock = `\n\n【用户长期记忆（供参考，未必都相关）】\n${recalled.map(m => `- [${m.id}] ${m.content}`).join('\n')}`
        recalled.forEach(m => usedMemoryIds.push(m.id))
      }
    } catch { /* 召回失败不阻塞对话 */ }
  }

  // 4.4.25 P2-②：按本地年月日出日期（以前 toISOString 是 UTC，北京时间 0–8 点会算成昨天）
  const systemPrompt = `${AGENT_SYSTEM_PROMPT}${params.systemPromptExtra ? `\n\n${params.systemPromptExtra}` : ''}${params.skillsPrompt ? `\n\n${params.skillsPrompt}` : ''}${recalledMemoryBlock}\n\n今天日期：${ymdFromLocalDate(params.ctx.now())}（以本地工具返回时间为准）`
  const messages: ChatMessage[] = [...params.history, { role: 'user', content: params.userText }]
  const baseMessages: ChatMessage[] = [{ role: 'system', content: systemPrompt }, ...messages]
  // 4.4.26 P2-③：按这句话的意图裁工具（一组都没命中就回全量 25 个）
  const toolSpecs = openAiToolSpecsForText(params.userText)

  let compactionState = { aggressive: false, lastFolded: 0, lastAggressive: false }
  let overflowRetried = false
  let loopGuardTriggered = false

  const finish = async (reason: AgentStopReason, replyText: string, steps: number, errorMessage?: string, errorKind?: AgentErrorKind): Promise<AgentTurnResult> => ({
    replyText, stopReason: reason, steps, toolTrace, usedMemoryIds: [...new Set(usedMemoryIds)], wroteMemories,
    newMessages: messages.slice(params.history.length), errorMessage, ...(errorKind ? { errorKind } : {}),
  })

  /** 4.4.25 P0-2：整轮共用一个 turnId，每次模型调用各自一个 callId（turnId-步数），网关按它幂等/取消。 */
  const stepCallId = (suffix: string) => (params.turnId ? `${params.turnId}-${suffix}` : undefined)

  /** 模型报错时先判断能否折叠重发一次（学 Mika CompactionPolicy 超长重发策略）。 */
  const requestWithOverflowRetry = async (currentBase: ChatMessage[], tools?: unknown[], toolChoice?: 'auto' | 'none', callId?: string) => {
    try {
      return await params.requestModel(currentBase, tools, { toolChoice: toolChoice || (tools?.length ? 'auto' : 'none'), signal: params.signal, callId })
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      if (!overflowRetried && (isContextOverflowError(text))) {
        const plan = planOverflowRetry(compactionState, overflowRetried, currentBase)
        compactionState = plan.state
        if (plan.retry) {
          overflowRetried = true
          params.onEvent?.({ type: 'notice', text: '模型上下文超长，已自动折叠旧工具结果并重发一次' })
          return await params.requestModel(plan.retry, tools, { toolChoice: toolChoice || (tools?.length ? 'auto' : 'none'), signal: params.signal, callId })
        }
      }
      throw error
    }
  }

  const closeout = async (steps: number, fallbackText: string, reason: 'max_steps' | 'loop_guard' = 'max_steps'): Promise<AgentTurnResult> => {
    try {
      const folded = foldMessages(baseMessages.slice(0, 1).concat(messages), { aggressive: true }).messages
      const reply = await requestWithOverflowRetry([
        ...folded,
        { role: 'user', content: '请基于以上已经拿到的信息，现在直接用中文给出最终答复，不要再调用任何工具。' },
      ], undefined, 'none', stepCallId(`c${steps}`))
      const text = reply.content.trim() || fallbackText
      const lastAssistant: ChatMessage = { role: 'assistant', content: text }
      messages.push(lastAssistant)
      return finish(reason, text, steps)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return finish(reason, fallbackText || '步数用尽了，没能整理出总结。你可以换个更小的任务再试。', steps, message)
    }
  }

  try {
    for (let step = 1; step <= maxSteps; step += 1) {
      if (params.signal?.aborted || !params.gate.isEpochValid(epoch)) {
        return finish('cancelled', '已取消本次任务，未执行的操作都停了。', step - 1)
      }

      // 每次组装请求前用折叠视图（保留 system + 最近 10 条原样，折叠更早的大段 tool 输出）
      const foldedMessages = foldMessages(baseMessages.slice(0, 1).concat(messages), { aggressive: false }).messages
      const reply = await requestWithOverflowRetry(foldedMessages, toolSpecs, 'auto', stepCallId(`s${step}`))

      if (!params.gate.isEpochValid(epoch) || params.signal?.aborted) {
        return finish('cancelled', '已取消本次任务，未执行的操作都停了。', step - 1)
      }

      params.onEvent?.({ type: 'step', step, text: reply.content })
      // 4.4.18：每步记录这次模型调用的 callId 与 toolCalls 数量，方便对着 logcat 串起整轮
      if (reply.callId) trace(reply.callId, 'step', `step=${step} tools=${reply.toolCalls.length} chars=${reply.content.length}`)

      const toolCalls: ToolCall[] = reply.toolCalls.map(tc => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: tc.arguments } }))
      const assistantMsg: ChatMessage = {
        role: 'assistant',
        content: reply.content || (toolCalls.length ? '' : undefined),
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      }
      messages.push(assistantMsg)

      if (!toolCalls.length) {
        const finalText = reply.content.trim() || '（模型没有返回文字，请换个问法再试）'
        return finish('completed', finalText, step)
      }

      for (const call of toolCalls.slice(0, 8)) {
        if (!params.gate.isEpochValid(epoch) || params.signal?.aborted) {
          return finish('cancelled', '已取消本次任务，未执行的操作都停了。', step)
        }
        const def = getAgentTool(call.function.name)
        const guardCheck = guard.feed(call.function.name, call.function.arguments)
        if (guardCheck.shouldStop) {
          loopGuardTriggered = true
          params.onEvent?.({ type: 'notice', text: '检测到模型连续重复调用同一工具，已叫停循环并转入总结' })
          messages.push({ role: 'tool', tool_call_id: call.id, content: '已中止：检测到工具调用陷入循环，不再执行。' })
          break
        }

        let outcome: ToolRunOutcome & { cached?: boolean } = { ok: false, content: '' }
        let ran = false

        if (!def) {
          outcome = { ok: false, content: `错误：没有名为 ${call.function.name} 的工具` }
        } else {
          const parsed = safeParseArgs(call.function.arguments)
          if (!parsed.ok) {
            outcome = { ok: false, content: parsed.error }
          } else {
            const signature = `${call.function.name}:${call.function.arguments}`
            const cached = params.gate.cachedResult(call.id, signature)
            if (cached) {
              outcome = { ok: cached.ok, content: cached.content, cached: true }
            } else {
              const title = def.title
              params.onEvent?.({ type: 'tool_start', callId: call.id, name: def.name, title, risk: def.risk, argsPreview: compactArgsPreview(call.function.arguments) })
              let allowed = params.gate.check(def.name, def.risk).allowed
              if (!allowed) {
                params.onEvent?.({ type: 'approval', toolName: def.name, title, risk: def.risk })
                const requestId = `req-${call.id}-${Date.now()}`
                let resolveCancel!: () => void
                const cancelledPromise = new Promise<ApprovalDecision>(resolve => {
                  resolveCancel = () => resolve('deny')
                })
                const unregister = params.gate.registerPending(requestId, resolveCancel)
                let decision: ApprovalDecision
                try {
                  decision = await Promise.race([
                    params.approve({
                      requestId,
                      taskId,
                      toolName: def.name,
                      risk: def.risk,
                      title,
                      detail: toolDetailText(def.name, parsed.value),
                      argsPreview: compactArgsPreview(call.function.arguments),
                    }),
                    cancelledPromise,
                  ])
                } finally {
                  unregister()
                }
                // Mika RunGate 教训：挂起审批期间用户可能取消/开了新任务，返回后第一件事是校验 epoch
                if (!params.gate.isEpochValid(epoch) || params.signal?.aborted) {
                  return finish('cancelled', '任务已取消，刚才等待确认的修改没有执行。', step)
                }
                allowed = params.gate.applyDecision({ toolName: def.name, risk: def.risk }, decision).allowed
              }

              if (!allowed) {
                outcome = { ok: false, content: '用户拒绝了这次操作（未执行任何写入）。请如实告诉用户该操作被取消，并询问是否改用别的方式。' }
              } else {
                if (!params.gate.isEpochValid(epoch)) {
                  return finish('cancelled', '任务已取消，刚才的操作没有执行。', step)
                }
                outcome = await executeAgentTool(def.name, parsed.value, params.ctx)
                ran = true
                params.gate.rememberResult(call.id, signature, { content: outcome.content, ok: outcome.ok })
              }
            }
          }
        }

        if (outcome.wroteMemories?.length) {
          wroteMemories.push(...outcome.wroteMemories)
        } else if (outcome.wroteMemoryIds?.length) {
          for (const id of outcome.wroteMemoryIds) {
            const hit = params.memoryStore?.list().find(m => m.id === id)
            wroteMemories.push({ id, content: hit?.content || '' })
          }
        }
        if (outcome.usedMemoryIds?.length) {
          usedMemoryIds.push(...outcome.usedMemoryIds)
        }

        const preview = outcome.content.slice(0, 140)
        toolTrace.push({ name: call.function.name, ok: outcome.ok, preview })
        params.onEvent?.({ type: 'tool_end', callId: call.id, name: call.function.name, ok: outcome.ok, cached: Boolean(outcome.cached), preview })

        const toolContent = guardCheck.shouldWarn && ran
          ? `${outcome.content}\n\n[系统提醒] 检测到重复模式的工具调用（motif: ${guardCheck.motif}）。如果信息已经足够，请直接回答用户，不要再重复调相同工具。`
          : outcome.content

        messages.push({ role: 'tool', tool_call_id: call.id, content: truncateResult(toolContent) })
      }

      if (loopGuardTriggered) {
        return await closeout(step, '刚才工具调用出现重复循环已自动停止，请换个问法试试。', 'loop_guard')
      }
    }

    // 达到最大步数：走 closeout 让模型收尾（学 Mika StopRules 的 closeout 思路）
    return await closeout(maxSteps, `已执行 ${maxSteps} 步工具调用，先停在这里避免继续绕圈。已完成的操作见下方工具记录。`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const kind = error instanceof AgentError ? error.kind : undefined
    return finish('error', `这一轮没能完成：${message}`, messages.length, message, kind)
  }
}

function toolDetailText(toolName: string, args: Record<string, unknown>): string {
  const entries = Object.entries(args).filter(([, v]) => v !== undefined && v !== '').slice(0, 6)
  const riskNote = toolName === 'publish_cloud_post' ? '⚠ 此操作会把内容发到云端社区，他人可见（每次外发都需单独确认）。\n' : ''
  return `${riskNote}${entries.map(([k, v]) => `· ${k}：${String(typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 160)}`).join('\n') || '（无参数）'}`
}

export { AGENT_TOOLS, ApprovalGate, MemoryError }
