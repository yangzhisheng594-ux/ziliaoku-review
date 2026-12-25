/**
 * 4.4.25 P1-7：结构化模型错误。
 * 原生桥 / fetch 层把失败按 {kind, http, entry, phase, delivered, message} 返回；重试判断和界面文案都按 kind 走，
 * 不再靠正则匹配中文（以前 401、超时、断网、500 全叫「没连上」，重试逻辑也跟着瞎猜）。
 */
export type AgentErrorKind =
  | 'cancelled'      // 用户按了停止
  | 'not_delivered'  // 所有入口都没连上（请求肯定没送到）
  | 'timeout'        // 连上了但等不到响应头 / 流停住且没出过字
  | 'stream_broken'  // 已经出过字但流断了
  | 'auth'           // 401 / 403
  | 'rate_limited'   // 429
  | 'bad_request'    // 400 / 404 / 409 / 422
  | 'server'         // 5xx
  | 'bad_response'   // 2xx 但不是合法内容
  | 'unknown'

export type AgentErrorInit = {
  kind: AgentErrorKind
  message: string
  http?: number
  entry?: string
  phase?: string
  delivered?: boolean
  detail?: string
  retryAfter?: number
}

export class AgentError extends Error {
  kind: AgentErrorKind
  http?: number
  /** 走的哪个入口（局域网 / 公网隧道 …），只给界面和日志看 */
  entry?: string
  /** 失败发生在哪个阶段：connect / headers / stream */
  phase?: string
  /** 请求是否已经送到电脑（送到的失败不换入口重发） */
  delivered?: boolean
  detail?: string
  retryAfter?: number
  /** 兼容旧代码读 error.status 的地方 */
  status?: number

  constructor(init: AgentErrorInit) {
    super(init.message)
    this.name = 'AgentError'
    this.kind = init.kind
    this.http = init.http
    this.entry = init.entry
    this.phase = init.phase
    this.delivered = init.delivered
    this.detail = init.detail
    this.retryAfter = init.retryAfter
    this.status = init.http
  }

  /** 还值不值得重试：只有「肯定没送到 / 超时 / 限流 / 服务端 5xx」才重试；401、400、取消、断流都不重试。 */
  get retryable(): boolean {
    return this.kind === 'not_delivered' || this.kind === 'timeout' || this.kind === 'rate_limited' || this.kind === 'server'
  }
}

export function kindForHttpStatus(status: number): AgentErrorKind {
  if (status === 401 || status === 403) return 'auth'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'server'
  if (status >= 400) return 'bad_request'
  return 'unknown'
}

/** 把非结构化错误（老安装包的 ERR: 文案、云端中转、普通 Error）兜底归成 AgentError。 */
export function toAgentError(error: unknown): AgentError {
  if (error instanceof AgentError) return error
  const text = error instanceof Error ? error.message : String(error)
  const status = (error as { status?: unknown } | null)?.status
  if (typeof status === 'number') {
    return new AgentError({ kind: kindForHttpStatus(status), http: status, message: text })
  }
  if (/已取消/.test(text)) return new AgentError({ kind: 'cancelled', message: text })
  if (/没连上|连不上模型接口|网络|fetch failed|Failed to fetch|ERR_CONNECTION/i.test(text)) {
    return new AgentError({ kind: 'not_delivered', message: text })
  }
  if (/超时|没响应/i.test(text)) return new AgentError({ kind: 'timeout', message: text })
  return new AgentError({ kind: 'unknown', message: text })
}

export function isRetryableAgentError(error: unknown): boolean {
  return toAgentError(error).retryable
}