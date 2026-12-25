/**
 * 2.0 云端客户端（纯 fetch 封装，支持注入 fetchFn 做单测；不自动后台连网，未配置/连不上时抛出清晰中文错误）。
 * 凭据安全：
 * - token 存 localStorage `zlk.cloud.token.v1`（绝不加进 .zlkpack 备份白名单）。
 * - 服务器地址与偏好存 `zlk.cloud.settings.v1`（非密钥，可备份）。
 * - 模型 API Key 不在本文件出现：走云端中转时由服务端持有。
 */
import { readJson, writeJson, removeKey } from '../safeStorage'

export const CLOUD_TOKEN_KEY = 'zlk.cloud.token.v1'
export const CLOUD_SETTINGS_KEY = 'zlk.cloud.settings.v1'

export type CloudSettings = {
  baseUrl: string
  autoSync: boolean
  modelMode: 'direct' | 'cloud'
}

export const DEFAULT_CLOUD_SETTINGS: CloudSettings = { baseUrl: '', autoSync: false, modelMode: 'direct' }

export function readCloudSettings(): CloudSettings {
  const raw = readJson<Partial<CloudSettings>>(CLOUD_SETTINGS_KEY, {})
  return {
    baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.trim().replace(/\/+$/, '') : '',
    autoSync: raw.autoSync === true,
    modelMode: raw.modelMode === 'cloud' ? 'cloud' : 'direct',
  }
}

export function writeCloudSettings(next: CloudSettings): void {
  writeJson(CLOUD_SETTINGS_KEY, { ...next, baseUrl: next.baseUrl.trim().replace(/\/+$/, '') })
}

export function readCloudToken(): string { return readJson<string>(CLOUD_TOKEN_KEY, '') || '' }
export function writeCloudToken(token: string): void { writeJson(CLOUD_TOKEN_KEY, token) }
export function clearCloudToken(): void { removeKey(CLOUD_TOKEN_KEY) }

export type CloudUser = { id: string; username: string; nickname: string }

export type CloudPost = {
  id: string
  authorId: string
  authorName: string
  kind: 'note' | 'material' | 'exam'
  title: string
  summary: string
  body?: string
  priceCents: number
  course: string
  likes: number
  hasFile: boolean
  createdAt: number
  isOwner: boolean
  unlocked: boolean
  orderStatus: string | null
  locked: boolean
  fileId?: string | null
}

export type CloudComment = {
  id: string; postId: string; parentId: string | null; authorId: string; authorName: string
  text: string; likes: number; likedByMe: boolean; createdAt: number
}

export type CloudFileItem = { id: string; name: string; sha256: string; size: number; mime: string; postId?: string | null; createdAt: number }

export type UnlockOrder = {
  id: string; postId: string; buyerId: string; sellerId: string; amountCents: number
  voucherNo: string; note: string; status: 'pending' | 'confirmed' | 'rejected' | 'refunded'
  createdAt: number; reviewedAt: number | null; refundedAt: number | null; refundReason: string | null
}

export class CloudApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export type CloudClientOptions = { fetchFn?: typeof fetch }

export class CloudClient {
  private readonly options: CloudClientOptions
  constructor(options: CloudClientOptions = {}) { this.options = options }

  // 必须绑定：request 里以 this.fetchFn(...) 调用，未绑定的原生 fetch 会因 this 不是 Window 抛 Illegal invocation
  private get fetchFn(): typeof fetch { return this.options.fetchFn || globalThis.fetch.bind(globalThis) }

  private base(): string {
    const base = readCloudSettings().baseUrl
    if (!base) throw new CloudApiError(0, 'not_configured', '还没配置云端服务器地址：在「云端中心 → 服务器设置」填入你的服务器地址（如 https://cloud.你的域名.com）')
    return base
  }

  private async request<T>(method: string, path: string, opts: { body?: unknown; auth?: boolean; adminKey?: string; timeoutMs?: number } = {}): Promise<T> {
    const headers: Record<string, string> = {}
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
    const token = readCloudToken()
    if (opts.auth !== false && token) headers.Authorization = `Bearer ${token}`
    if (opts.adminKey) headers['X-Admin-Key'] = opts.adminKey
    const controller = new AbortController()
    const timeoutMs = opts.timeoutMs ?? 25_000
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const base = this.base()
    let res: Response
    try {
      res = await this.fetchFn(`${base}${path}`, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, signal: controller.signal })
    } catch (err) {
      if (controller.signal.aborted) throw new CloudApiError(0, 'timeout', `请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒无响应）：请检查服务器地址与局域网连接`)
      try { console.warn('[cloud] request failed:', err instanceof Error ? err.message : String(err)) } catch { /* 非浏览器忽略 */ }
      throw new CloudApiError(0, 'unreachable', `连不上云端服务器（${base}），请确认地址、HTTPS 证书或服务是否启动。本地离线功能不受影响。`)
    } finally {
      clearTimeout(timer)
    }
    const text = await res.text()
    let data: Record<string, unknown> = {}
    try { data = text ? JSON.parse(text) as Record<string, unknown> : {} } catch { data = {} }
    if (!res.ok) {
      const errObj = data.error as { code?: string; message?: string } | string | undefined
      const code = typeof errObj === 'object' && errObj ? errObj.code || `http_${res.status}` : `http_${res.status}`
      const msg = (typeof errObj === 'object' && errObj ? errObj.message : typeof errObj === 'string' ? errObj : '') || `请求失败（HTTP ${res.status}）`
      if (res.status === 401 && code === 'unauthorized' && opts.auth !== false) {
        clearCloudToken()
        try { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('zlk-cloud-auth-changed')) } catch { /* 非浏览器忽略 */ }
        throw new CloudApiError(401, 'unauthorized', '登录状态已失效，请重新登录后再操作')
      }
      throw new CloudApiError(res.status, code, msg)
    }
    return data as T
  }

  health() { return this.request<{ ok: boolean; modelConfigured: boolean; voiceprintConfigured: boolean }>('GET', '/api/health', { auth: false, timeoutMs: 8_000 }) }

  async register(username: string, password: string, nickname?: string) {
    const data = await this.request<{ token: string; user: CloudUser }>('POST', '/api/auth/register', { body: { username, password, nickname }, auth: false })
    writeCloudToken(data.token)
    return data
  }
  async login(username: string, password: string) {
    const data = await this.request<{ token: string; user: CloudUser }>('POST', '/api/auth/login', { body: { username, password }, auth: false })
    writeCloudToken(data.token)
    return data
  }
  async logout() {
    try { await this.request('POST', '/api/auth/logout') } finally { clearCloudToken() }
  }
  me() { return this.request<{ user: CloudUser }>('GET', '/api/auth/me') }

  syncPush(items: { coll: string; id: string; data: unknown; updatedAt: number; deleted?: boolean }[]) {
    return this.request<{ accepted: number; skipped: number; rejected?: number; serverTime: number; acceptedIds?: string[]; rejectedIds?: string[] }>('POST', '/api/sync/push', { body: { items }, timeoutMs: 60_000 })
  }
  syncPullPage(since: number, pageSince = 0, afterSeq = 0, limit = 1000) {
    const qs = new URLSearchParams({ since: String(Math.max(0, Math.floor(since))), limit: String(limit) })
    if (afterSeq > 0) { qs.set('pageSince', String(pageSince)); qs.set('afterSeq', String(afterSeq)) }
    return this.request<{ serverTime: number; items: PulledSyncItem[]; hasMore?: boolean; lastUpdatedAt?: number | null; lastSeq?: number | null }>('GET', `/api/sync/pull?${qs.toString()}`)
  }
  /** 自动翻完所有增量页（rowid 复合游标，同毫秒多条不漏不重），返回首个高水位 serverTime */
  async syncPull(since: number): Promise<{ serverTime: number; items: PulledSyncItem[] }> {
    const collected: PulledSyncItem[] = []
    let serverTime = 0
    let pageSince = since
    let afterSeq = 0
    for (let page = 0; page < 200; page += 1) {
      const res = await this.syncPullPage(since, pageSince, afterSeq)
      if (page === 0) serverTime = res.serverTime
      collected.push(...(res.items || []))
      if (!res.hasMore || res.lastUpdatedAt == null || res.lastSeq == null) break
      if (res.lastUpdatedAt === pageSince && res.lastSeq === afterSeq) break
      pageSince = res.lastUpdatedAt
      afterSeq = res.lastSeq
    }
    return { serverTime, items: collected }
  }

  listPosts(params: { kind?: string; q?: string; limit?: number; offset?: number } = {}) {
    const search = new URLSearchParams()
    if (params.kind) search.set('kind', params.kind)
    if (params.q) search.set('q', params.q)
    if (params.limit) search.set('limit', String(params.limit))
    if (params.offset) search.set('offset', String(params.offset))
    const suffix = search.toString() ? `?${search}` : ''
    return this.request<{ posts: CloudPost[] }>('GET', `/api/posts${suffix}`)
  }
  getPost(id: string) { return this.request<{ post: CloudPost }>('GET', `/api/posts/${encodeURIComponent(id)}`) }
  createPost(input: { title: string; body: string; summary?: string; kind?: 'note' | 'material' | 'exam'; priceCents?: number; course?: string; fileId?: string }) {
    return this.request<{ post: CloudPost }>('POST', '/api/posts', { body: input })
  }
  deletePost(id: string) { return this.request<{ ok: boolean }>('DELETE', `/api/posts/${encodeURIComponent(id)}`) }
  togglePostLike(id: string) { return this.request<{ liked: boolean; likes: number }>('POST', `/api/posts/${encodeURIComponent(id)}/like`) }

  listComments(postId: string) { return this.request<{ comments: CloudComment[] }>('GET', `/api/posts/${encodeURIComponent(postId)}/comments`) }
  createComment(postId: string, text: string, parentId?: string) {
    return this.request<{ comment: CloudComment }>('POST', `/api/posts/${encodeURIComponent(postId)}/comments`, { body: { text, parentId } })
  }
  toggleCommentLike(id: string) { return this.request<{ liked: boolean; likes: number }>('POST', `/api/comments/${encodeURIComponent(id)}/like`) }
  deleteComment(id: string) { return this.request<{ ok: boolean }>('DELETE', `/api/comments/${encodeURIComponent(id)}`) }

  uploadFile(input: { name: string; dataBase64: string; mime?: string; sha256?: string }) {
    return this.request<{ file: CloudFileItem; deduplicated?: boolean }>('POST', '/api/files', { body: input, timeoutMs: 120_000 })
  }
  listFiles() { return this.request<{ files: CloudFileItem[] }>('GET', '/api/files') }
  downloadFile(id: string) { return this.request<{ file: CloudFileItem; dataBase64: string }>('GET', `/api/files/${encodeURIComponent(id)}`, { timeoutMs: 120_000 }) }

  createUnlockOrder(postId: string, voucherNo: string, note?: string) {
    return this.request<{ order: UnlockOrder; deduplicated?: boolean; voucherWarning?: boolean }>('POST', '/api/unlock/orders', { body: { postId, voucherNo, note } })
  }
  unlockMine() {
    return this.request<{
      balanceCents: number
      bought: UnlockOrder[]
      sold: UnlockOrder[]
      ledger: { id: string; deltaCents: number; balanceAfterCents: number; reason: string; orderId: string; note: string; createdAt: number }[]
    }>('GET', '/api/unlock/mine')
  }
  adminConfirmUnlock(orderId: string, adminKey: string) {
    return this.request<{ order: UnlockOrder; idempotent: boolean }>('POST', '/api/admin/unlock/confirm', { body: { orderId }, adminKey })
  }
  adminRefund(orderId: string, reason: string, adminKey: string) {
    return this.request<{ order: UnlockOrder; idempotent: boolean }>('POST', '/api/admin/refund', { body: { orderId, reason }, adminKey })
  }
  adminRejectOrder(orderId: string, reason: string, adminKey: string) {
    return this.request<{ order: UnlockOrder; idempotent: boolean }>('POST', '/api/admin/unlock/reject', { body: { orderId, reason }, adminKey })
  }
  adminOrders(adminKey: string, status?: string) {
    return this.request<{ orders: UnlockOrder[] }>('GET', `/api/admin/orders${status ? `?status=${encodeURIComponent(status)}` : ''}`, { adminKey })
  }

  yuketangPush(payload: unknown) {
    return this.request<{ ok: boolean; updatedAt: number; strippedSensitiveFields: number }>('POST', '/api/yuketang/push', { body: { payload } })
  }
  yuketangPull() { return this.request<{ payload: Record<string, unknown> | null; updatedAt: number }>('GET', '/api/yuketang/pull') }

  modelQuota() {
    return this.request<{ configured: boolean; modelName: string; dailyTokenLimit: number; dailyRequestLimit: number; usedTokens: number; usedRequests: number }>('GET', '/api/model/quota')
  }

  voiceprintDiarize(payload: { audioBase64?: string; expectedSpeakers?: number }) {
    return this.request<Record<string, unknown>>('POST', '/api/voiceprint/diarize', { body: payload })
  }
}

export type PulledSyncItem = { coll: string; id: string; data: Record<string, unknown>; updatedAt: number; deleted: boolean }

export const cloudClient = new CloudClient()
