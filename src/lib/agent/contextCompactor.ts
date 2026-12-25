/**
 * 对话上下文折叠（学 Mika CompactionPolicy.kt + HistoryPruner.kt）：
 * - 只折叠旧 tool 结果正文与无工具调用的长 assistant 废话，绝不删除任何消息：
 *   保留 assistant.tool_calls 与 role=tool 的一一配对，避免 OpenAI 接口报 orphan tool_call_id。
 * - CompactionState 按模型/任务独立记账：折叠步数或力度没变化时不重复上报压缩事件。
 * - 模型报上下文超长（overflow）时最多重发一次，且狠压缩后字符数必须确实变小才重发。
 */

export type ToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content?: string | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
  name?: string
}

export type CompactionState = {
  aggressive: boolean
  lastFolded: number
  lastAggressive: boolean
}

export const INITIAL_COMPACTION_STATE: CompactionState = { aggressive: false, lastFolded: 0, lastAggressive: false }

export type FoldOptions = {
  keepRecentMessages?: number
  maxToolChars?: number
  aggressive?: boolean
}

export function estimateChars(messages: ChatMessage[]): number {
  let total = 0
  for (const message of messages) {
    total += 16
    if (typeof message.content === 'string') total += message.content.length
    if (message.tool_calls) {
      for (const call of message.tool_calls) total += call.function.name.length + call.function.arguments.length + 12
    }
  }
  return total
}

export function foldMessages(messages: ChatMessage[], options: FoldOptions = {}): { messages: ChatMessage[]; folded: number } {
  const aggressive = options.aggressive === true
  const keepRecent = options.keepRecentMessages ?? (aggressive ? 4 : 10)
  const maxToolChars = options.maxToolChars ?? (aggressive ? 160 : 600)

  // 从后往前数 keepRecent 条非 system 消息作为保护区；system 始终不动。
  const protectedIndices = new Set<number>()
  for (let i = messages.length - 1, count = 0; i >= 0; i -= 1) {
    if (messages[i].role === 'system') continue
    if (count < keepRecent) {
      protectedIndices.add(i)
      count += 1
    } else break
  }

  let folded = 0
  const next = messages.map((message, index) => {
    if (message.role === 'system') return message
    // 普通折叠保护最近 N 条不动；狠压（aggressive）时超长的 tool 正文即便在保护区也压缩摘要（不动消息条数与配对）
    if (!aggressive && protectedIndices.has(index)) return message
    if (protectedIndices.has(index) && message.role !== 'tool') return message
    if (message.role === 'tool' && typeof message.content === 'string' && message.content.length > maxToolChars) {
      folded += 1
      const label = message.name || '工具'
      const head = message.content.replace(/\s+/g, ' ').slice(0, aggressive ? 48 : 140)
      return { ...message, content: `[已折叠${label}结果，原 ${message.content.length} 字] ${head}…` }
    }
    if (message.role === 'assistant' && !message.tool_calls?.length && typeof message.content === 'string' && message.content.length > 300) {
      folded += 1
      return { ...message, content: `${message.content.slice(0, 80)}…（早期回复已精简）` }
    }
    return message
  })
  return { messages: next, folded }
}

/** 折叠步数或力度发生变化时才返回 shouldReport=true（学 Mika CompactionPolicy.sent）。 */
export function recordCompactionSent(state: CompactionState, folded: number): { state: CompactionState; shouldReport: boolean } {
  const shouldReport = folded > 0 && (folded !== state.lastFolded || state.aggressive !== state.lastAggressive)
  return {
    state: { ...state, lastFolded: folded, lastAggressive: state.aggressive },
    shouldReport,
  }
}

export function isContextOverflowError(message: string): boolean {
  return /context[_ -]?length|maximum context|context window|too many tokens|input is too long|prompt is too long|超出.*上下文|上下文.*过长|token.*(limit|exceed)/i.test(message)
}

/** 上下文超长时的唯一一次狠压重发决策；不满足条件返回 retry=null（之后该任务一律狠压）。 */
export function planOverflowRetry(
  state: CompactionState,
  alreadyRetried: boolean,
  originalMessages: ChatMessage[],
): { state: CompactionState; retry: ChatMessage[] | null; folded: number } {
  const beforeChars = estimateChars(originalMessages)
  const foldedResult = foldMessages(originalMessages, { aggressive: true, keepRecentMessages: 4, maxToolChars: 160 })
  const retryChars = estimateChars(foldedResult.messages)
  const shrinks = retryChars < beforeChars || foldedResult.folded > state.lastFolded
  const nextState: CompactionState = { ...state, aggressive: true }
  if (alreadyRetried || !shrinks) return { state: nextState, retry: null, folded: foldedResult.folded }
  return { state: nextState, retry: foldedResult.messages, folded: foldedResult.folded }
}

/**
 * 工具循环签名周期守卫（学 Mika EachLoopDetector + StopRules 的 ReadLoop/StateCycle）：
 * 检测最近调用签名序列是否出现周期为 1..3 的完整 motif 连续重复（A-A-A 或 A-B-A-B-A-B），
 * 第一次命中先给一次提醒（shouldWarn），继续重复则叫停（shouldStop）。
 */
export function toolSignature(name: string, argsJson: string): string {
  let normalized = argsJson.trim()
  try { normalized = JSON.stringify(JSON.parse(argsJson)) } catch { /* 非 JSON 原样比较 */ }
  let hash = 2166136261
  const text = `${name}|${normalized}`
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

export class ToolLoopGuard {
  private readonly seq: string[] = []
  private warned = false
  private stopped = false
  readonly window = 9

  feed(name: string, argsJson: string): { shouldWarn: boolean; shouldStop: boolean; motif: string } {
    if (this.stopped) return { shouldWarn: false, shouldStop: true, motif: 'already-stopped' }
    this.seq.push(toolSignature(name, argsJson))
    while (this.seq.length > this.window) this.seq.shift()
    const motifLen = this.findRepeatingMotif(this.seq, 3)
    if (motifLen === 0) return { shouldWarn: false, shouldStop: false, motif: '' }
    const motif = this.seq.slice(this.seq.length - motifLen)
    if (this.warned) {
      this.stopped = true
      return { shouldWarn: false, shouldStop: true, motif: motif.join(' -> ') }
    }
    this.warned = true
    return { shouldWarn: true, shouldStop: false, motif: motif.join(' -> ') }
  }

  private findRepeatingMotif(seq: string[], repeats: number): number {
    for (let len = 1; len <= 3; len += 1) {
      if (seq.length < len * repeats) continue
      const tail = seq.slice(seq.length - len * repeats)
      const motif = tail.slice(0, len)
      let allMatch = true
      for (let chunk = 1; chunk < repeats; chunk += 1) {
        for (let k = 0; k < len; k += 1) {
          if (tail[chunk * len + k] !== motif[k]) { allMatch = false; break }
        }
        if (!allMatch) break
      }
      if (allMatch) return len
    }
    return 0
  }
}


/**
 * 裁剪会话历史但绝不断开 assistant.tool_calls 与 role=tool 配对（避免 AgentPage 按条数 slice 产生孤儿 tool 触发上游 400）：
 * - 以「非 tool 消息」为组起点分块，紧跟的连续 tool 消息归入同组；
 * - 丢弃无归属的前导孤儿 tool 组与工具应答不齐的残缺 tool_calls 组；
 * - 按整组淘汰最旧历史直到总消息数不超 maxMessages。
 */
export function trimHistoryKeepingPairs(messages: ChatMessage[], maxMessages = 40): ChatMessage[] {
  const clean = messages.filter(m => m.role !== 'system')
  const groups: ChatMessage[][] = []
  for (const m of clean) {
    if (m.role !== 'tool') groups.push([m])
    else if (groups.length) groups[groups.length - 1].push(m)
  }
  const complete = groups.filter(g => {
    const lead = g[0]
    if (lead.role !== 'assistant' || !lead.tool_calls?.length) return true
    const ids = new Set(lead.tool_calls.map(t => t.id))
    const answered = new Set(g.slice(1).filter(t => t.role === 'tool' && t.tool_call_id).map(t => String(t.tool_call_id)))
    for (const id of ids) if (!answered.has(id)) return false
    return true
  })
  while (complete.length > 1 && complete.reduce((acc, g) => acc + g.length, 0) > maxMessages) complete.shift()
  // 只剩单个工具调用组（例如一个 assistant 并行发起很多工具调用）时整组保留：
  // 组头 assistant(tool_calls) 与它的 tool 应答必须同进同出，按条数 slice 会切出孤儿 tool 让上游 400；
  // 下一轮追加新消息变成多组后，旧组会按整组被淘汰，不会无限增长。
  return complete.flat()
}