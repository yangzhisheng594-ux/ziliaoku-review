/** 课堂录音 → AI 整理（摘要 / 考点 / 复习卡）。
 * 只依赖 OpenAI 兼容的 /chat/completions；不引入 SDK，也不碰后端。
 * 安卓走原生 ZlkAi 桥（HttpURLConnection + Keystore 存 Key），其它环境走 fetch + localStorage。
 */
import { gatewayAlternatesForUrl, isLocalGatewayEndpoint } from './agent/localGateway'
import { AgentError, kindForHttpStatus, toAgentError, type AgentErrorInit } from './agent/agentError'
import { SseChatAccumulator } from './agent/sseChat'
import { errorDetail, newCallId, trace } from './agent/zlkTrace'

export type ClassAiConfig = { endpoint: string; model: string; apiKey: string }
export type ClassNoteCard = { question: string; answer: string }
export type ClassNoteResult = { summary: string; examPoints: string[]; cards: ClassNoteCard[] }
export type ClassAiProgress = (message: string) => void

const CONFIG_KEY = 'ziliaoku-class-ai-config-v1'
export const DEFAULT_ENDPOINT = 'https://api.deepseek.com/v1'
export const DEFAULT_MODEL = 'deepseek-chat'

/** 单次喂给模型的转写字数上限；再长就切片提要后合并，避免本地 8k 上下文模型直接爆掉。 */
export const SINGLE_PASS_LIMIT = 6000
export const CHUNK_SIZE = 4200
const CHUNK_SUMMARY_LIMIT = 400
// 冷启动要等模型加载 ~30 秒，再加上工具调用多轮生成，120 秒会把长回答砍断；放到 4 分钟。
const REQUEST_TIMEOUT_MS = 240000
/** 4.4.22：错误文案必须跟着真实超时走，别再写死「120 秒」误导排查。 */
const REQUEST_TIMEOUT_SECONDS = Math.round(REQUEST_TIMEOUT_MS / 1000)

type ZlkAiBridge = {
  getConfig(): string
  setConfig(json: string): boolean
  /** turnId：这一轮的存档 id（P2），原生端放进 X-Zlk-Turn 请求头；callId：4.4.18 全链路追踪 / 4.4.25 网关按 X-Zlk-Call 幂等。 */
  request(url: string, body: string, token: number, turnId?: string, callId?: string): void
  /** 面板类 GET（P2 取回一轮对话的存档）；老安装包没有这个方法。 */
  get?(url: string, token: number): void
  /** 4.4.25：认证 POST（网关取消接口 POST /agent/cancel/<callId>）；老安装包没有。 */
  post?(url: string, body: string, token: number): void
  /** 4.4.18：把 JS 侧阶段日志落到 logcat（tag=ZlkTrace）。 */
  trace?(callId: string, stage: string, detail: string): void
  /** 4.4.19 规则4：取消时真的断开连接，别让旧请求占着电脑上的模型。 */
  cancel?(token: number): void
  /** 4.4.28：设备配对用的手机名（安卓读系统设备名）；老安装包没有。 */
  deviceName?(): string
}

/** 一次原生请求的选项：真流式增量回调 + P2 轮次存档 id + 4.4.18 追踪 callId。 */
export type RawChatOptions = {
  onDelta?: (text: string) => void
  turnId?: string
  callId?: string
}

type PendingNative = {
  resolve: (text: string) => void
  reject: (error: Error) => void
  stream?: SseChatAccumulator
  onDelta?: (text: string) => void
  /** 流式收到新字就续一次超时（按数据算超时，而不是整轮死卡 120 秒）。 */
  keepAlive?: () => void
  /** 4.4.18 追踪：本 token 对应的 callId，原生回调进 JS 时打同一条链路。 */
  callId?: string
  /** 首个增量进 JS 的时刻（只打一次 js-recv）。 */
  firstDeltaAt?: number
  /** JS 侧已吐出过的增量条数。 */
  deltaCount?: number
}
let nativeSeq = 0
const pendingNative = new Map<number, PendingNative>()

function getBridge(): ZlkAiBridge | undefined {
  if (typeof window === 'undefined') return undefined
  const candidate = (window as unknown as { ZlkAi?: Partial<ZlkAiBridge> }).ZlkAi
  if (!candidate) return undefined
  return typeof candidate.getConfig === 'function' && typeof candidate.setConfig === 'function' && typeof candidate.request === 'function'
    ? candidate as ZlkAiBridge
    : undefined
}

function normalizeConfig(raw: unknown): ClassAiConfig {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<ClassAiConfig>
  return {
    endpoint: typeof value.endpoint === 'string' ? value.endpoint.trim().replace(/\/+$/, '') : '',
    model: typeof value.model === 'string' ? value.model.trim() : '',
    apiKey: typeof value.apiKey === 'string' ? value.apiKey.trim() : '',
  }
}

export function readClassAiConfig(): ClassAiConfig {
  const bridge = getBridge()
  if (bridge) {
    try {
      return normalizeConfig(JSON.parse(bridge.getConfig() || '{}'))
    } catch {
      return { endpoint: DEFAULT_ENDPOINT, model: DEFAULT_MODEL, apiKey: '' }
    }
  }
  try {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(CONFIG_KEY) : null
    if (saved) {
      const parsed = normalizeConfig(JSON.parse(saved))
      if (parsed.endpoint || parsed.model || parsed.apiKey) return parsed
    }
  } catch { /* 读不到就用默认值 */ }
  return { endpoint: DEFAULT_ENDPOINT, model: DEFAULT_MODEL, apiKey: '' }
}

export function writeClassAiConfig(config: ClassAiConfig): ClassAiConfig {
  const next = normalizeConfig(config)
  const bridge = getBridge()
  if (bridge) {
    if (!bridge.setConfig(JSON.stringify(next))) throw new Error('保存模型配置失败')
    return next
  }
  try {
    if (typeof window === 'undefined' || !window.localStorage) throw new Error('no storage')
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(next))
  } catch {
    throw new Error('保存模型配置失败')
  }
  return next
}

export function chatCompletionsUrl(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, '')
  if (!trimmed) throw new Error('先填模型接口地址')
  if (!/^https?:\/\//i.test(trimmed)) throw new Error('接口地址需以 http:// 或 https:// 开头')
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed
  if (/\/v\d+$/i.test(trimmed)) return `${trimmed}/chat/completions`
  return `${trimmed}/v1/chat/completions`
}

/** 按段落/行切片，保证不丢字；超长单行硬切。 */
export function splitTranscript(text: string, maxChars = CHUNK_SIZE): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim()
  if (!clean) return []
  const limit = Math.max(1, Math.floor(maxChars))
  const blocks = clean.split(/\n+/).map(block => block.trim()).filter(Boolean)
  const chunks: string[] = []
  let current = ''
  const pushHard = (block: string) => {
    for (let index = 0; index < block.length; index += limit) chunks.push(block.slice(index, index + limit))
  }
  for (const block of blocks) {
    if (!current) {
      if (block.length <= limit) current = block
      else pushHard(block)
      continue
    }
    if (current.length + 1 + block.length <= limit) {
      current += `\n${block}`
      continue
    }
    chunks.push(current)
    if (block.length <= limit) current = block
    else {
      current = ''
      pushHard(block)
    }
  }
  if (current) chunks.push(current)
  return chunks
}

const FINAL_SYSTEM_PROMPT = `你是大学课堂复习助手。只根据课堂转写整理，不编造转写里没有的内容。
输出严格 JSON，不要 markdown 代码块，不要多余解释。格式：
{"summary":"200-400字课堂摘要","examPoints":["考点1","考点2"],"cards":[{"question":"问题","answer":"答案"}]}
要求：examPoints 3-6 条；cards 4-8 张；保留专有名词和公式原词；转写没讲到的不要补；不确定的写“原文未明确”。`

const CHUNK_SYSTEM_PROMPT = `你是大学课堂笔记助手。只根据给出的转写片段列出本段讲到的知识点，不编造、不补充。
输出 5-10 条短句，每条以“- ”开头，保留专有名词和公式原词，总字数不超过 400 字，不要输出 JSON。`

function buildFinalUserMessage(title: string, body: string, fromChunks: boolean): string {
  const cleanTitle = title.trim() || '课堂录音'
  if (!fromChunks) return `课程标题：${cleanTitle}\n\n课堂转写：\n${body}`
  return `课程标题：${cleanTitle}\n\n下面是按时间顺序分段整理的课堂笔记，请合并为最终复习资料，不要丢掉后面段落的内容：\n\n${body}`
}

export function parseModelJson(text: string): unknown {
  const cleaned = text.replace(/^\uFEFF/, '').trim()
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i)
  let payload = fenced ? fenced[1].trim() : cleaned
  if (!fenced) {
    const start = payload.indexOf('{')
    const end = payload.lastIndexOf('}')
    if (start >= 0 && end > start) payload = payload.slice(start, end + 1)
  }
  try {
    return JSON.parse(payload)
  } catch {
    try {
      return JSON.parse(payload.replace(/,\s*([}\]])/g, '$1'))
    } catch {
      throw new Error('模型输出不是有效 JSON，请重试')
    }
  }
}

function cleanString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback
}

export function normalizeClassNoteResult(raw: unknown): ClassNoteResult {
  if (!raw || typeof raw !== 'object') throw new Error('模型返回格式不对，请重试')
  const object = raw as { summary?: unknown; examPoints?: unknown; cards?: unknown }
  const summary = cleanString(object.summary).slice(0, 2000)
  const examPoints = (Array.isArray(object.examPoints) ? object.examPoints : [])
    .map(item => cleanString(item))
    .filter(Boolean)
    .slice(0, 12)
  const cards = (Array.isArray(object.cards) ? object.cards : [])
    .map(item => {
      const card = (item && typeof item === 'object' ? item : {}) as { question?: unknown; answer?: unknown }
      return { question: cleanString(card.question).slice(0, 500), answer: cleanString(card.answer).slice(0, 1000) }
    })
    .filter(card => card.question && card.answer)
    .slice(0, 20)
  if (!summary || !examPoints.length || !cards.length) throw new Error('模型输出缺少摘要、考点或复习卡，请重试')
  return { summary, examPoints, cards }
}

export function formatClassNoteMarkdown(title: string, result: ClassNoteResult): string {
  const cleanTitle = title.trim() || '课堂录音'
  const points = result.examPoints.map(point => `- ${point}`).join('\n')
  const cards = result.cards.map((card, index) => `### ${index + 1}. ${card.question}\n答：${card.answer}`).join('\n\n')
  return `# ${cleanTitle} · 课堂整理\n\n> 自动整理自课堂转写，可直接修改。\n\n## 课堂摘要\n\n${result.summary}\n\n## 考点清单\n\n${points}\n\n## 复习卡\n\n${cards}\n`
}

function extractErrorDetail(body: string): string {
  let detail = ''
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; code?: string } | string; message?: string }
    if (typeof parsed.error === 'string') detail = parsed.error
    else if (parsed.error && typeof parsed.error === 'object' && typeof parsed.error.message === 'string') detail = parsed.error.message
    else if (typeof parsed.message === 'string') detail = parsed.message
  } catch {
    detail = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  }
  return detail.slice(0, 180)
}

/** 4.4.25 P1-7：HTTP 状态码 → 结构化 AgentError（按 kind 给不同文案，重试也只看 kind）。 */
export function httpAgentError(status: number, body: string, extra?: { entry?: string }): AgentError {
  const detail = extractErrorDetail(body)
  const suffix = detail ? `：${detail}` : ''
  let message: string
  if (status === 401 || status === 403) message = `模型接口拒绝访问（HTTP ${status}）${suffix}，检查 API Key`
  else if (status === 404) message = `模型接口地址不对（HTTP 404）${suffix}`
  else if (status === 429) message = `请求太频繁被限流了（HTTP 429）${suffix}`
  else if (status === 409) message = `电脑上还在处理这次调用（HTTP 409）${suffix}`
  else if (status >= 500) message = `模型接口报错（HTTP ${status}）${suffix}`
  else message = `模型接口报错（HTTP ${status}）${suffix}`
  return new AgentError({ kind: kindForHttpStatus(status), http: status, entry: extra?.entry, phase: 'headers', delivered: true, message, detail })
}

async function fetchRequest(url: string, apiKey: string, body: string): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`
    const response = await fetch(url, { method: 'POST', headers, body, signal: controller.signal })
    const text = await response.text()
    if (!response.ok) throw httpAgentError(response.status, text)
    return text
  } catch (error) {
    if (error instanceof AgentError) throw error
    if (error instanceof Error && error.name === 'AbortError') throw new AgentError({ kind: 'timeout', phase: 'headers', message: `模型请求超过 ${REQUEST_TIMEOUT_SECONDS} 秒没响应，已中止` })
    if (error instanceof TypeError) throw new AgentError({ kind: 'not_delivered', phase: 'connect', message: '连不上模型接口，检查网络、接口地址或跨域限制' })
    if (error instanceof Error) throw error
    throw new Error('模型请求失败')
  } finally {
    clearTimeout(timer)
  }
}

function ensureNativeCallback() {
  if (typeof window === 'undefined') return
  const host = window as unknown as {
    __zlkAiCallback?: (token: number, text: string) => void
    __zlkAiChunk?: (token: number, payload: string) => void
    __zlkAiError?: (token: number, payload: string) => void
  }
  if (!host.__zlkAiCallback) {
    host.__zlkAiCallback = (token: number, text: string) => {
      const pending = pendingNative.get(token)
      if (!pending) return
      pendingNative.delete(token)
      const output = typeof text === 'string' ? text : ''
      if (pending.callId) trace(pending.callId, 'js-callback', `err=${output.startsWith('ERR:')} bytes=${output.length} deltas=${pending.deltaCount || 0}`)
      if (output.startsWith('ERR:')) { pending.reject(toAgentError(new Error(output.slice(4).trim() || '模型请求失败'))); return }
      if (pending.stream) {
        // 流式：原生把每个 data 负载经 __zlkAiChunk 送进来，收尾时回空串表示正常结束 → 用累积结果拼整包
        try { pending.resolve(output || pending.stream.toCompletionJson()) } catch (error) { pending.reject(error instanceof Error ? error : new Error(String(error))) }
        return
      }
      pending.resolve(output)
    }
  }
  // 4.4.25 P1-7：新安装包以结构化错误回调（{kind,http,entry,phase,delivered,message}）；老安装包仍走上面的 ERR: 文案兜底
  if (!host.__zlkAiError) {
    host.__zlkAiError = (token: number, payload: string) => {
      const pending = pendingNative.get(token)
      if (!pending) return
      pendingNative.delete(token)
      let raw: Partial<AgentErrorInit> & { kind?: string } = {}
      try { raw = JSON.parse(typeof payload === 'string' ? payload : '{}') as typeof raw } catch { raw = {} }
      const err = new AgentError({
        kind: (raw.kind || 'unknown') as AgentErrorInit['kind'],
        message: typeof raw.message === 'string' && raw.message ? raw.message : '模型请求失败',
        http: typeof raw.http === 'number' ? raw.http : undefined,
        entry: typeof raw.entry === 'string' ? raw.entry : undefined,
        phase: typeof raw.phase === 'string' ? raw.phase : undefined,
        delivered: Boolean(raw.delivered),
      })
      if (pending.callId) trace(pending.callId, 'js-callback', `err=1 kind=${err.kind} http=${err.http ?? '-'} phase=${err.phase ?? '-'} delivered=${err.delivered ? 1 : 0} deltas=${pending.deltaCount || 0}`)
      pending.reject(err)
    }
  }
  if (!host.__zlkAiChunk) {
    host.__zlkAiChunk = (token: number, payload: string) => {
      const pending = pendingNative.get(token)
      if (!pending?.stream) return
      pending.keepAlive?.()
      if (pending.callId && pending.firstDeltaAt === undefined) {
        pending.firstDeltaAt = Date.now()
        trace(pending.callId, 'js-recv', `first payload=${String(payload).length}B`)
      }
      try {
        const delta = pending.stream.feed(typeof payload === 'string' ? payload : '')
        if (delta) {
          if (pending.callId) pending.deltaCount = (pending.deltaCount || 0) + 1
          pending.onDelta?.(delta)
        }
      } catch { /* 单条坏增量不影响整轮 */ }
    }
  }
}

function nativeRequest(bridge: ZlkAiBridge, url: string, body: string, options?: RawChatOptions, signal?: AbortSignal): Promise<string> {
  ensureNativeCallback()
  const token = ++nativeSeq
  return new Promise<string>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = () => {
      timer = setTimeout(() => {
        if (!pendingNative.has(token)) return
        pendingNative.delete(token)
        reject(new Error(`模型请求超过 ${REQUEST_TIMEOUT_SECONDS} 秒没响应，已中止`))
      }, REQUEST_TIMEOUT_MS + 5000)
    }
    arm()
    // 4.4.19 规则4：界面一取消就断开原生连接（旧请求不再占着电脑上的单 slot）
    const onAbort = () => { try { bridge.cancel?.(token) } catch { /* 老安装包没有 cancel */ } }
    signal?.addEventListener('abort', onAbort, { once: true })
    const settle = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort) }
    pendingNative.set(token, {
      // 4.4.21：用户点了停止 → 原生那头会以「连接被自己掐断」的异常收尾，不能把它当「没连上」报给用户。
      // 取消信号一旦在，任何 resolve/reject 都统一按「已取消」处理，界面才会显示「已停止」而不是红字。
      resolve: value => { settle(); if (signal?.aborted) reject(new AgentError({ kind: 'cancelled', message: '已取消本次请求' })); else resolve(value) },
      reject: error => { settle(); if (signal?.aborted) reject(new AgentError({ kind: 'cancelled', message: '已取消本次请求' })); else reject(error) },
      stream: options?.onDelta ? new SseChatAccumulator() : undefined,
      onDelta: options?.onDelta,
      keepAlive: () => { clearTimeout(timer); arm() },
      callId: options?.callId,
    })
    try {
      bridge.request(url, body, token, options?.turnId || '', options?.callId || '')
    } catch {
      clearTimeout(timer)
      pendingNative.delete(token)
      reject(new Error('安卓原生请求桥不可用'))
    }
  })
}

function nativeGet(bridge: ZlkAiBridge, url: string): Promise<string> {
  ensureNativeCallback()
  const token = ++nativeSeq
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!pendingNative.has(token)) return
      pendingNative.delete(token)
      reject(new Error('查询超时'))
    }, 20_000)
    pendingNative.set(token, {
      resolve: value => { clearTimeout(timer); resolve(value) },
      reject: error => { clearTimeout(timer); reject(error) },
    })
    try {
      bridge.get?.(url, token)
    } catch {
      clearTimeout(timer)
      pendingNative.delete(token)
      reject(new Error('安卓原生请求桥不可用'))
    }
  })
}

/** 4.4.25：原生桥的认证 POST（网关取消接口用），响应原文回给 JS。 */
function nativePost(bridge: ZlkAiBridge, url: string, body: string): Promise<string> {
  ensureNativeCallback()
  const token = ++nativeSeq
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!pendingNative.has(token)) return
      pendingNative.delete(token)
      reject(new Error('请求超时'))
    }, 20_000)
    pendingNative.set(token, {
      resolve: value => { clearTimeout(timer); resolve(value) },
      reject: error => { clearTimeout(timer); reject(error) },
    })
    try {
      bridge.post?.(url, body, token)
    } catch {
      clearTimeout(timer)
      pendingNative.delete(token)
      reject(new Error('安卓原生请求桥不可用'))
    }
  })
}

function extractContent(raw: string): string {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error('模型接口返回的不是 JSON，检查接口地址是否填对')
  }
  if (!data || typeof data !== 'object') throw new Error('模型接口返回格式不对')
  const payload = data as { error?: { message?: string } | string; choices?: Array<{ message?: { content?: unknown } }> }
  if (typeof payload.error === 'string' && payload.error) throw new Error(`模型接口报错：${payload.error.slice(0, 180)}`)
  if (payload.error && typeof payload.error === 'object' && payload.error.message) throw new Error(`模型接口报错：${payload.error.message.slice(0, 180)}`)
  const content = payload.choices?.[0]?.message?.content
  if (typeof content === 'string' && content.trim()) return content.trim()
  if (Array.isArray(content)) {
    const merged = content.map(part => {
      if (typeof part === 'string') return part
      if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') return (part as { text: string }).text
      return ''
    }).join('').trim()
    if (merged) return merged
  }
  throw new Error('模型没有返回内容，请重试')
}

async function callChat(config: ClassAiConfig, messages: Array<{ role: 'system' | 'user'; content: string }>, maxTokens: number): Promise<string> {
  if (!config.model.trim()) throw new Error('先填模型名')
  const url = chatCompletionsUrl(config.endpoint)
  const body = JSON.stringify({
    model: config.model.trim(),
    messages,
    temperature: 0.2,
    max_tokens: maxTokens,
    stream: false,
  })
  const bridge = getBridge()
  const raw = bridge ? await nativeRequest(bridge, url, body) : await fetchRequest(url, config.apiKey, body)
  return extractContent(raw)
}

export async function generateClassNotes(
  transcript: string,
  title: string,
  config: ClassAiConfig,
  onProgress?: ClassAiProgress,
): Promise<ClassNoteResult> {
  const clean = transcript.trim()
  if (!clean) throw new Error('还没有转写文稿，先录音转写或粘贴文稿')
  const savedConfig = normalizeConfig(config)
  if (!savedConfig.endpoint) throw new Error('先填模型接口地址')
  if (!savedConfig.model) throw new Error('先填模型名')

  let finalInput = clean
  let fromChunks = false
  if (clean.length > SINGLE_PASS_LIMIT) {
    const chunks = splitTranscript(clean, CHUNK_SIZE)
    fromChunks = true
    const notes: string[] = []
    for (let index = 0; index < chunks.length; index += 1) {
      onProgress?.(`正在分段整理 ${index + 1}/${chunks.length}…`)
      const partial = await callChat(savedConfig, [
        { role: 'system', content: CHUNK_SYSTEM_PROMPT },
        { role: 'user', content: `课程标题：${title.trim() || '课堂录音'}\n片段 ${index + 1}/${chunks.length}：\n${chunks[index]}` },
      ], 600)
      notes.push(`【第 ${index + 1} 段】\n${partial.slice(0, CHUNK_SUMMARY_LIMIT)}`)
    }
    finalInput = notes.join('\n\n')
  }

  onProgress?.('正在汇总摘要、考点和复习卡…')
  const content = await callChat(savedConfig, [
    { role: 'system', content: FINAL_SYSTEM_PROMPT },
    { role: 'user', content: buildFinalUserMessage(title, finalInput, fromChunks) },
  ], 1800)
  onProgress?.('正在解析结果…')
  return normalizeClassNoteResult(parseModelJson(content))
}

/**
 * 供 Personal Agent 发起带 tools 的 OpenAI 兼容请求。
 * 复用本模块的原生 ZlkAi 桥与 pendingNative 回调表（不能另装 window.__zlkAiCallback，否则会顶掉课堂整理的回调）。
 * P3：对本机网关传 options.onDelta 就开真流式（stream:true，边收边回调正文增量）；P2：options.turnId 放进 X-Zlk-Turn 存档。
 */
export async function callRawChatCompletion(
  extra: Record<string, unknown>,
  signal?: AbortSignal,
  options?: RawChatOptions,
): Promise<{ raw: string }> {
  const config = readClassAiConfig()
  if (!config.endpoint.trim()) throw new Error('先在设置里填模型接口地址，或配置云端模型中转')
  if (!config.model.trim()) throw new Error('先在设置里填模型名')
  const localGateway = isLocalGatewayEndpoint(config.endpoint)
  // 4.4.23：配置入口（安卓=局域网「自动」）直接发；在家局域网直连，出门连接阶段失败由原生桥按候选顺序换公网
  const url = chatCompletionsUrl(config.endpoint)
  const stream = Boolean(options?.onDelta) && localGateway
  const body = JSON.stringify({
    model: config.model.trim(),
    temperature: 0.2,
    stream,
    // 本机网关（家里电脑的 Basalt 35B）：不关思考默认要「想」两万多 token，一轮干等 100 秒；关掉 + 限输出
    ...(localGateway ? { reasoning_effort: 'none', max_tokens: 2048 } : {}),
    ...extra,
  })
  // 4.4.18 全链路追踪：每次模型调用一个 callId；入口只记 host，不记 Key、不记正文
  const callId = options?.callId || newCallId()
  const traceOptions: RawChatOptions = { ...options, callId }
  const toolCount = Array.isArray((extra as { tools?: unknown[] }).tools) ? (extra as { tools: unknown[] }).tools.length : 0
  trace(callId, 'entry', `host=${hostOf(url)} local=${localGateway} stream=${stream} tools=${toolCount} turn=${options?.turnId || '-'}`)
  trace(callId, 'post', `body=${body.length}B bridge=${Boolean(getBridge())}`)
  const bridge = getBridge()
  if (bridge) {
    // 安卓原生桥走 Keystore 里的 apiKey 与原生回调表，无需在这里处理 signal（循环层用 epoch 作废过期响应）
    try {
      return { raw: await nativeRequest(bridge, url, body, traceOptions, signal) }
    } catch (error) {
      trace(callId, 'error', `native ${errorDetail(error)}`)
      throw error
    }
  }
  if (!config.apiKey.trim()) throw new Error('还没配对电脑令牌：打开「Personal Agent → 设置 → 模型 → 设备配对」，填电脑面板生成的 8 位配对码')
  try {
    const raw = await fetchRequestWithSignal(url, config.apiKey, body, signal, traceOptions)
    return { raw }
  } catch (error) {
    trace(callId, 'error', `fetch ${errorDetail(error)}`)
    throw error
  }
}

/** 只取 host（含端口）：日志里不出现路径参数，更不出现 Key。 */
function hostOf(url: string): string {
  try { return new URL(url).host } catch { return 'invalid' }
}

async function fetchRequestWithSignal(url: string, apiKey: string, body: string, signal?: AbortSignal, options?: RawChatOptions): Promise<string> {
  const candidates = [url, ...gatewayAlternatesForUrl(url)]
  let lastError: unknown
  for (let index = 0; index < candidates.length; index += 1) {
    let streamed = false
    if (index > 0 && options?.callId) trace(options.callId, 'entry', `candidate=${index} host=${hostOf(candidates[index])}`)
    const passOptions = options?.onDelta
      ? { ...options, onDelta: (text: string) => { streamed = true; options.onDelta!(text) } }
      : options
    try {
      return await fetchOnceWithSignal(candidates[index], apiKey, body, signal, passOptions)
    } catch (error) {
      lastError = error
      // 已经吐过字就不能换入口重来，否则半截话会从头再说一遍
      if (streamed || index >= candidates.length - 1) throw error
      // 4.4.22 P0-1：只在「请求肯定没送到」（连不上）时才换下一个入口；
      // 已经送达后的超时/中断不再换入口重发，免得单 slot 被重复请求占满
      // 4.4.25 P1-7：按结构化 kind 判断，不再正则匹配中文
      if (toAgentError(error).kind !== 'not_delivered') throw error
    }
  }
  throw lastError
}

async function fetchOnceWithSignal(url: string, apiKey: string, body: string, signal?: AbortSignal, options?: RawChatOptions): Promise<string> {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`
    if (options?.turnId) headers['X-Zlk-Turn'] = options.turnId
    if (options?.callId) headers['X-Zlk-Call'] = options.callId
    const response = await fetch(url, { method: 'POST', headers, body, signal: controller.signal })
    if (options?.callId) trace(options.callId, 'headers', `http=${response.status} ctype=${(response.headers.get('content-type') || '-').slice(0, 60)}`)
    if (!response.ok) {
      const text = await response.text()
      throw httpAgentError(response.status, text)
    }
    const ctype = (response.headers.get('content-type') || '').toLowerCase()
    if (options?.onDelta && ctype.includes('text/event-stream') && response.body) {
      const seen = { first: false }
      const raw = await readSseResponse(response.body, options.onDelta, (stage) => {
        if (!options.callId) return
        if (stage === 'first' && !seen.first) { seen.first = true; trace(options.callId, 'first-chunk', `http=${response.status}`) }
        else if (stage === 'done') trace(options.callId, 'done-marker', 'sse [DONE]')
      })
      if (options.callId) trace(options.callId, 'stream-end', `bytes=${raw.length}`)
      return raw
    }
    return await response.text()
  } catch (error) {
    if (signal?.aborted) throw new AgentError({ kind: 'cancelled', message: '已取消本次请求' })
    if (error instanceof AgentError) throw error
    if (error instanceof Error && error.name === 'AbortError') throw new AgentError({ kind: 'timeout', phase: 'headers', message: `模型请求超过 ${REQUEST_TIMEOUT_SECONDS} 秒没响应，已中止` })
    if (error instanceof TypeError) throw new AgentError({ kind: 'not_delivered', phase: 'connect', message: '连不上模型接口，检查网络、接口地址或跨域限制' })
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** 桌面端 fetch 的真流式读法：边读 ReadableStream 边按行切 SSE，正文增量回给 onDelta。 */
async function readSseResponse(
  stream: ReadableStream<Uint8Array>,
  onDelta: (text: string) => void,
  onStage?: (stage: 'first' | 'done') => void,
): Promise<string> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  const acc = new SseChatAccumulator()
  let buffer = ''
  let sawDone = false
  const feedLine = (rawLine: string) => {
    const line = rawLine.replace(/\r$/, '')
    if (!line.startsWith('data:')) return
    const payload = line.slice(5).trim()
    // 4.4.19 规则1：见到 [DONE] 就是终态，不再等连接关闭（隧道常发完终态还挂着）
    if (payload === '[DONE]') { sawDone = true; onStage?.('done'); return }
    const delta = acc.feed(payload)
    if (delta) { onStage?.('first'); onDelta(delta) }
  }
  try {
    while (!sawDone) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let cut = buffer.indexOf('\n')
      while (cut >= 0) {
        feedLine(buffer.slice(0, cut))
        buffer = buffer.slice(cut + 1)
        cut = buffer.indexOf('\n')
      }
    }
    if (!sawDone && buffer) feedLine(buffer)
  } finally {
    // 提前收尾时把底层流也放掉，别占着连接
    if (sawDone) { try { await reader.cancel() } catch { /* ignore */ } }
    try { reader.releaseLock() } catch { /* ignore */ }
  }
  return acc.toCompletionJson()
}

/**
 * 通用 GET（只给本机网关面板接口用，比如 P2 取回一轮对话的存档）：
 * 安卓走原生桥 ZlkAi.get（避开 WebView 的 CORS / 混合内容限制），桌面走 fetch。
 */
export async function gatewayGetText(url: string): Promise<string> {
  const bridge = getBridge()
  if (bridge?.get) return await nativeGet(bridge, url)
  const apiKey = readClassAiConfig().apiKey.trim()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const headers: Record<string, string> = {}
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
    const response = await fetch(url, { method: 'GET', headers, signal: controller.signal })
    const text = await response.text()
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return text
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw new Error('查询超时')
    throw error instanceof Error ? error : new Error(String(error))
  } finally {
    clearTimeout(timer)
  }
}

export type TurnRecord = { id?: string; status?: string; text?: string; error?: string; tool_calls?: unknown }

/**
 * P2：向电脑端网关要某一轮的存档（turns/<id>.json）；主入口不通就按本机网关的三个入口换路。 */
export async function fetchTurnRecord(endpoint: string, id: string): Promise<TurnRecord> {
  const base = endpoint.trim().replace(/\/+$/, '').replace(/\/v\d+$/i, '')
  if (!/^https?:\/\//i.test(base)) throw new Error('接口地址不对')
  const url = `${base}/agent/turn/${encodeURIComponent(id)}`
  const candidates = [url, ...gatewayAlternatesForUrl(url)]
  let lastError: unknown
  for (let index = 0; index < candidates.length; index += 1) {
    try {
      const parsed = JSON.parse(await gatewayGetText(candidates[index])) as TurnRecord
      return parsed && typeof parsed === 'object' ? parsed : { id, status: 'missing' }
    } catch (error) { lastError = error }
  }
  throw lastError instanceof Error ? lastError : new Error('取不回上一轮结果')
}

/** 4.4.25：通用认证 POST（只给网关的面板/取消接口用；安卓走原生桥 ZlkAi.post，桌面走 fetch）。 */
export async function gatewayPostText(url: string, body = '{}'): Promise<string> {
  const bridge = getBridge()
  if (bridge?.post) return await nativePost(bridge, url, body)
  const apiKey = readClassAiConfig().apiKey.trim()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
    const response = await fetch(url, { method: 'POST', headers, body, signal: controller.signal })
    const text = await response.text()
    if (!response.ok) {
      // 4.4.27：把网关给的人话错误（比如配对码不对）带出来，不要只剩一个 HTTP 状态码
      let detail = ''
      try {
        const parsed = JSON.parse(text) as { error?: { message?: string } | string }
        detail = typeof parsed.error === 'string' ? parsed.error : (parsed.error?.message ?? '')
      } catch { /* 非 JSON 就报状态码 */ }
      throw new Error(detail || `HTTP ${response.status}`)
    }
    return text
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw new Error('请求超时')
    throw error instanceof Error ? error : new Error(String(error))
  } finally {
    clearTimeout(timer)
  }
}

/** 4.4.25：按 callId 让电脑端网关取消这次模型调用（POST /agent/cancel/<callId>）；失败不影响本地停止。 */
export async function cancelGatewayCall(endpoint: string, callId: string): Promise<void> {
  const base = endpoint.trim().replace(/\/+$/, '').replace(/\/v\d+$/i, '')
  if (!callId || !/^https?:\/\//i.test(base)) return
  try {
    await gatewayPostText(`${base}/agent/cancel/${encodeURIComponent(callId)}`, '{}')
  } catch { /* 取消失败：连接断开那边也会让网关停 */ }
}