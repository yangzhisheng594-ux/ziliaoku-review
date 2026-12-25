/**
 * 3.5 模型客户端：把 OpenAI 兼容 /chat/completions（含 tools / tool_calls）统一成 ModelRequestFn。
 * - direct：本机直连（安卓走 Keystore + 原生 ZlkAi 桥，桌面走 fetch），Key 由 classAi 本地配置读取。
 * - cloud：2.0 模型中转站（Key 在服务端，不下发），客户端只带用户云端登录 token 调 /api/model/chat。
 * - 重试（学 Mika RetryPolicy）：只对网络错/超时/429/5xx 重试，最多 2 次，退避 800ms/2000ms；401/403/400/404 不重试。
 */
import { callRawChatCompletion, readClassAiConfig } from '../classAi'
import { AgentError, toAgentError } from './agentError'
import { isLocalGatewayEndpoint } from './localGateway'
import type { ChatMessage } from './contextCompactor'
import { loadMikaSettings, saveMikaSettings, usageAfterCall } from './mikaSettings'
import { errorDetail, newCallId, trace } from './zlkTrace'

export type ModelUsage = { inputTokens: number; outputTokens: number; cachedTokens: number }

export type ModelReply = {
  content: string
  toolCalls: { id: string; name: string; arguments: string }[]
  /** 4.4.3：服务商返回的 usage（没返回就不带），用于「模型 → Token 用量」真实计数 */
  usage?: ModelUsage
  /** 4.4.18：本次模型调用的追踪 id（Window 侧渲染阶段用同一个 id 打日志）。 */
  callId?: string
}

/** 业务层传给循环的模型请求签名；测试时直接传 mock 函数。 */
export type ModelRequestFn = (messages: ChatMessage[], tools?: unknown[], options?: {
  toolChoice?: 'auto' | 'none'
  signal?: AbortSignal
  /** 4.4.18：第二参数是本次调用的 callId，UI 用它把「渲染完成」接在同一链路上。 */
  onDelta?: (text: string, callId?: string) => void
  /** 4.4.18：外部指定 callId（不传就每次调用新生成）。 */
  callId?: string
}) => Promise<ModelReply>

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map(part => {
      if (typeof part === 'string') return part
      if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') return (part as { text: string }).text
      return ''
    }).join('')
  }
  return ''
}

/** 解析 OpenAI chat.completion JSON（纯函数，方便单测）。 */
export function parseChatCompletion(raw: string): ModelReply {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error('模型接口返回的不是合法 JSON（检查接口地址是否指向 /v1）')
  }
  if (!data || typeof data !== 'object') throw new Error('模型接口返回格式不对')
  const obj = data as { error?: { message?: string; code?: string } | string; choices?: Array<{ message?: Record<string, unknown> }> }
  if (obj.error) {
    const msg = typeof obj.error === 'string' ? obj.error : obj.error.message || '模型服务端报错'
    const code = typeof obj.error === 'object' && obj.error.code ? ` (${obj.error.code})` : ''
    throw new Error(`模型接口报错：${msg.slice(0, 240)}${code}`)
  }
  const message = obj.choices?.[0]?.message
  if (!message) throw new Error('模型返回里没有 choices[0].message')
  const content = extractTextContent(message.content).trim()
  const toolCalls: ModelReply['toolCalls'] = []
  const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : []
  rawCalls.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const row = item as { id?: unknown; function?: { name?: unknown; arguments?: unknown } }
    const name = typeof row.function?.name === 'string' ? row.function.name : ''
    if (!name) return
    const argRaw = row.function?.arguments
    const argsString = typeof argRaw === 'string' ? argRaw : JSON.stringify(argRaw ?? {})
    toolCalls.push({ id: typeof row.id === 'string' && row.id ? row.id : `call_${Date.now()}_${index}`, name, arguments: argsString })
  })
  const usage = parseUsage(data)
  return { content, toolCalls, ...(usage ? { usage } : {}) }
}

function nonNegInt(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0
}

/** 解析 OpenAI 兼容 usage（缺字段按 0）；没有 usage 对象返回 null。 */
export function parseUsage(data: unknown): ModelUsage | null {
  if (!data || typeof data !== 'object') return null
  const u = (data as { usage?: Record<string, unknown> }).usage
  if (!u || typeof u !== 'object') return null
  const details = (u.prompt_tokens_details && typeof u.prompt_tokens_details === 'object') ? u.prompt_tokens_details as Record<string, unknown> : {}
  return { inputTokens: nonNegInt(u.prompt_tokens), outputTokens: nonNegInt(u.completion_tokens), cachedTokens: nonNegInt(details.cached_tokens) }
}

function httpStatusFromError(error: unknown): number | null {
  if (error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number') return (error as { status: number }).status
  const text = error instanceof Error ? error.message : String(error)
  const m = /HTTP\s+(\d{3})/.exec(text)
  return m ? Number(m[1]) : null
}

/**
 * 只对网络错/超时/429/5xx 重试；401/403/400/404/取消/断流不重试。
 * 4.4.25 P1-7：结构化错误（AgentError）直接读 kind，不再正则匹配中文文案；老格式错误（云端中转等）兜底归类。
 */
export function isRetryable(error: unknown): boolean {
  if (error instanceof AgentError) return error.retryable
  const status = httpStatusFromError(error)
  if (status !== null) return status === 429 || status >= 500
  return toAgentError(error).retryable
}

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export type ModelClientOptions = {
  mode?: 'direct' | 'cloud'
  cloudBaseUrl?: string
  cloudToken?: string
  /** 覆盖采样温度 0–1.5；null/undefined 不传，跟 Mika 一样用服务商默认。 */
  temperature?: number | null
  fetchFn?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  /** 每次模型调用成功后回传 usage；默认写进本机个人 Agent 设置里的累计用量 */
  onUsage?: (delta: ModelUsage) => void
  /** P2：这一轮问答的存档 id，随请求头 X-Zlk-Turn 发给电脑端网关（进程被杀后靠它补拉结果）。 */
  turnId?: string
}

function recordUsageToMika(delta: ModelUsage): void {
  try {
    const cur = loadMikaSettings()
    saveMikaSettings({ ...cur, usage: usageAfterCall(cur.usage, delta) })
  } catch { /* 写不进本地就只丢统计，不影响对话 */ }
}

export function createModelRequester(options: ModelClientOptions = {}): ModelRequestFn {
  const mode = options.mode || 'direct'
  const fetchFn = options.fetchFn || globalThis.fetch
  const sleep = options.sleep || defaultSleep
  const onUsage = options.onUsage || recordUsageToMika

  const sendOnce: ModelRequestFn = async (messages, tools, reqOptions) => {
    const payload: Record<string, unknown> = { messages }
    // 人格页手动设了温度才带 temperature；没设就不发（服务商默认，Mika 也是这么做的）
    if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
      payload.temperature = Math.min(1.5, Math.max(0, options.temperature))
    }
    if (tools && tools.length) {
      payload.tools = tools
      payload.tool_choice = reqOptions?.toolChoice || 'auto'
    } else if (reqOptions?.toolChoice === 'none') {
      // 收尾阶段不带 tools，从请求结构上杜绝继续调工具
    }

    if (mode === 'cloud') {
      const base = (options.cloudBaseUrl || '').trim().replace(/\/+$/, '')
      if (!base) throw new Error('还没配置云端服务器地址（到「云端中心」填写并登录后再切模型中转）')
      if (!options.cloudToken) throw new Error('云端模型中转需要先登录账号')
      trace(reqOptions?.callId || '-', 'post', `cloud bytes=${JSON.stringify(payload).length}B`)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 130_000)
      const forwardAbort = () => controller.abort()
      reqOptions?.signal?.addEventListener('abort', forwardAbort, { once: true })
      try {
        const res = await fetchFn(`${base}/api/model/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${options.cloudToken}` },
          body: JSON.stringify(payload),
          signal: controller.signal,
        })
        const text = await res.text()
        if (!res.ok) {
          let detail = text.slice(0, 200)
          let code = ''
          try {
            const parsed = JSON.parse(text) as { error?: { message?: string; code?: string } | string }
            if (typeof parsed.error === 'string') detail = parsed.error
            else if (parsed.error) { detail = parsed.error.message || detail; code = parsed.error.code || '' }
          } catch { /* 非 JSON 错误体保留原文 */ }
          if (res.status === 503 && code === 'model_not_configured') {
            throw new Error('云端中转站还没配置上游模型 Key（服务端模型未就绪），可切回「本机自备 Key」继续用')
          }
          const err = new Error(`云端模型中转报错（HTTP ${res.status}）：${detail}`) as Error & { status?: number }
          err.status = res.status
          throw err
        }
        return parseChatCompletion(text)
      } finally {
        clearTimeout(timer)
        reqOptions?.signal?.removeEventListener('abort', forwardAbort)
      }
    }

    const { raw } = await callRawChatCompletion(payload, reqOptions?.signal, {
      onDelta: reqOptions?.onDelta,
      turnId: options.turnId,
      callId: reqOptions?.callId,
    })
    const reply = parseChatCompletion(raw)
    return reqOptions?.callId ? { ...reply, callId: reqOptions.callId } : reply
  }

  return async (messages, tools, reqOptions) => {
    let lastError: unknown
    // 4.4.22 P0-1：本机网关的换入口（局域网→公网→回环）已经在原生桥/fetch 里做完，一轮最多 3 个 POST；
    // 外层再重试 3 次就成了 3×3=9 个 POST，把电脑上的单 slot 占死。本机网关只试这一轮，不再自动重试。
    const gatewayOwnsRetry = mode === 'direct' && isLocalGatewayEndpoint(readClassAiConfig().endpoint)
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      if (reqOptions?.signal?.aborted) throw new AgentError({ kind: 'cancelled', message: '已取消本次模型请求' })
      // 4.4.18：每次模型调用一个 callId（重试也换新的，日志里能看出是第几次）
      const callId = reqOptions?.callId || newCallId()
      // P3：已经开始往外吐字了就不再自动重试（重试会把半截话从头再来一遍）
      let streamed = false
      const onDelta = reqOptions?.onDelta
      const wrappedDelta = onDelta ? (text: string) => { streamed = true; onDelta(text, callId) } : undefined
      if (attempt > 0) trace(callId, 'entry', `retry=${attempt} prev=${errorDetail(lastError)}`)
      try {
        const reply = await sendOnce(messages, tools, { ...reqOptions, onDelta: wrappedDelta, callId })
        if (reply.usage) onUsage(reply.usage)
        return { ...reply, callId }
      } catch (error) {
        lastError = error
        trace(callId, 'error', `attempt=${attempt} streamed=${streamed} ${errorDetail(error)}`)
        if (streamed || gatewayOwnsRetry || attempt >= 2 || !isRetryable(error)) throw error
        await sleep(attempt === 0 ? 800 : 2000)
      }
    }
    throw lastError
  }
}
