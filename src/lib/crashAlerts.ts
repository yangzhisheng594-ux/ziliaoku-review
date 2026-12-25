/**
 * 崩溃报警：把闪退 / 脚本崩溃的技术信息，在下次联网时推到开发者的通知机器人。
 *
 * 数据只有：崩溃类型、版本、平台/机型、系统、页面、错误信息和堆栈（截断）。
 * 不带资料文件、笔记内容、录音或账号。上报地址来自 GitHub Release 正文的
 * 「崩溃上报地址: https://...」一行；没配置时只进本机队列，不上传也不丢。
 */
import { cachedRelease } from './updater'

export type CrashKind = 'js' | 'promise' | 'boundary' | 'native-android' | 'native-exit' | 'native-rust'

export type CrashPayload = {
  kind: CrashKind
  time: number
  version: string
  platform: string
  device: string
  page: string
  message: string
  stack: string
  thread?: string
}

const QUEUE_KEY = 'zlk.crash.queue.v1'
const MAX_QUEUE = 10
const TRUNCATE_STACK = 2500
// 友友校园全员群「资料哭崩溃报警」企业微信消息推送（群机器人）。
// 不写进公开 Release 正文，避免 webhook 被外部拿到刷群；可用 localStorage 的 zlk.crash.webhook 临时覆盖。
const DEFAULT_CRASH_WEBHOOK = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=59f13bc1-b1ad-481f-b00b-d915a0ad3386'
const WECOM_TEXT_MAX_BYTES = 2000

const KIND_LABEL: Record<string, string> = {
  js: '脚本未捕获异常',
  promise: '未处理的 Promise 异常',
  boundary: '界面组件崩溃',
  'native-android': '安卓原生闪退',
  'native-exit': '安卓异常退出（崩溃/无响应）',
  'native-rust': 'Rust 侧崩溃',
}

let installed = false
let flushing = false
const seen = new Set<string>()

function detectPlatform(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  if (/Android/i.test(ua)) return 'android'
  if (/Windows/i.test(ua)) return 'windows'
  return 'web'
}

function readQueue(): CrashPayload[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed as CrashPayload[] : []
  } catch { return [] }
}

function writeQueue(list: CrashPayload[]) {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(list.slice(-MAX_QUEUE))) } catch { /* 存不下就算了，不能反过来把 App 搞崩 */ }
}

function enqueueCrash(payload: CrashPayload): boolean {
  try {
    const list = readQueue()
    list.push(payload)
    localStorage.setItem(QUEUE_KEY, JSON.stringify(list.slice(-MAX_QUEUE)))
    return true
  } catch { return false }
}

export function webhookUrl(): string {
  try {
    const override = localStorage.getItem('zlk.crash.webhook')
    if (override && /^https:\/\//i.test(override)) return override
  } catch { /* 忽略 */ }
  return cachedRelease()?.crashWebhook || DEFAULT_CRASH_WEBHOOK
}

export function formatCrashText(payload: CrashPayload): string {
  const when = new Date(payload.time).toLocaleString('zh-CN', { hour12: false })
  const lines = [
    '【资料哭崩溃报警】',
    `类型：${KIND_LABEL[payload.kind] ?? payload.kind}`,
    `版本：v${payload.version}`,
    `平台：${payload.platform}`,
    `设备：${payload.device}`,
    `时间：${when}`,
    `页面：${payload.page || '未知'}`,
  ]
  if (payload.thread) lines.push(`线程：${payload.thread}`)
  lines.push(`错误：${payload.message}`)
  if (payload.stack) lines.push('堆栈：', payload.stack)
  return lines.join('\n')
}

/** 按 UTF-8 字节数截断：企微文本上限 2048 字节，按字符截会被中文撑爆。 */
export function truncateUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return ''
  const encoder = new TextEncoder()
  if (encoder.encode(text).length <= maxBytes) return text
  const suffix = '…（已截断）'
  const budget = maxBytes - encoder.encode(suffix).length
  if (budget <= 0) return ''
  let used = 0
  let out = ''
  for (const ch of text) {
    const size = encoder.encode(ch).length
    if (used + size > budget) break
    out += ch
    used += size
  }
  return out + suffix
}

function isWecomWebhook(url: string): boolean {
  try { return new URL(url).hostname.toLowerCase() === 'qyapi.weixin.qq.com' } catch { return false }
}

/** 企微用 msgtype/text.content；飞书用 msg_type/content.text。 */
export function buildCrashRequest(url: string, payload: CrashPayload): Record<string, unknown> {
  const text = formatCrashText(payload)
  if (isWecomWebhook(url)) {
    return { msgtype: 'text', text: { content: truncateUtf8(text, WECOM_TEXT_MAX_BYTES) } }
  }
  return { msg_type: 'text', content: { text } }
}

let netSeq = 0
const netPending = new Map<number, (text: string | null) => void>()

type NetWindow = Window & {
  ZlkNet?: { postJson?: (url: string, body: string, token: number) => void }
  __zlkNetCallback?: (token: number, text: string) => void
}

async function postJson(url: string, body: string): Promise<string | null> {
  const w = window as unknown as NetWindow
  if (w.ZlkNet?.postJson) {
    return new Promise(resolve => {
      const token = ++netSeq
      let timer: ReturnType<typeof setTimeout>
      const finish = (text: string | null) => {
        clearTimeout(timer)
        netPending.delete(token)
        resolve(text && !text.startsWith('ERR:') ? text : null)
      }
      timer = setTimeout(() => finish(null), 9000)
      netPending.set(token, finish)
      w.__zlkNetCallback = (id, text) => {
        const cb = netPending.get(id)
        if (cb) cb(text)
      }
      try {
        w.ZlkNet?.postJson?.(url, body, token)
      } catch {
        finish(null)
      }
    })
  }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
    })
    if (!response.ok) return null
    return await response.text()
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

async function postCrash(url: string, payload: CrashPayload): Promise<boolean> {
  const text = await postJson(url, JSON.stringify(buildCrashRequest(url, payload)))
  if (text === null) return false
  let body: { code?: number; StatusCode?: number; errcode?: number } | null = null
  try { body = JSON.parse(text) } catch { /* 非 JSON 响应按 HTTP 成功处理 */ }
  // 企业微信：HTTP 200 也可能是失败，必须校验 errcode；飞书：code / 旧版 StatusCode
  if (body && typeof body.errcode === 'number') return body.errcode === 0
  if (body && typeof body.code === 'number') return body.code === 0
  if (body && typeof body.StatusCode === 'number') return body.StatusCode === 0
  return true
}

/** 把本机排队中的崩溃上报发出去；没有上报地址就原样留着，不丢也不重试循环。 */
export async function flushCrashQueue(): Promise<void> {
  if (flushing || typeof window === 'undefined') return
  const url = webhookUrl()
  if (!url) return
  const queue = readQueue()
  if (!queue.length) return
  flushing = true
  try {
    const remain: CrashPayload[] = []
    let sent = 0
    for (const item of queue) {
      if (sent >= 5) { remain.push(item); continue }
      const ok = await postCrash(url, item)
      if (ok) sent += 1
      else remain.push(item)
    }
    writeQueue(remain)
  } finally {
    flushing = false
  }
}

function buildWebPayload(kind: CrashKind, message: string, stack: string): CrashPayload {
  return {
    kind,
    time: Date.now(),
    version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '未知',
    platform: detectPlatform(),
    device: navigator.userAgent.slice(0, 200),
    page: `${location.pathname}${location.hash}`.slice(0, 200),
    message: (message || '未知错误').slice(0, 600),
    stack: (stack || '').slice(0, TRUNCATE_STACK),
  }
}

/** 上报一条崩溃：先入队再尝试发送；同一会话同一堆栈只报一次，避免错误风暴刷屏。 */
export function reportCrash(kind: CrashKind, message: string, stack = '') {
  if (typeof window === 'undefined') return
  try {
    const payload = buildWebPayload(kind, message, stack)
    const fingerprint = `${kind}|${payload.message.slice(0, 160)}|${payload.stack.split('\n')[0]?.slice(0, 160) ?? ''}`
    if (seen.has(fingerprint)) return
    seen.add(fingerprint)
    if (!enqueueCrash(payload)) return
    void flushCrashQueue()
  } catch { /* 崩溃上报自己绝不能抛错 */ }
}

function normalizeNativePayload(raw: string, fallbackKind: CrashKind): CrashPayload | null {
  try {
    const data = JSON.parse(raw) as Record<string, unknown>
    const kind = (typeof data.kind === 'string' ? data.kind : fallbackKind) as CrashKind
    const device = [data.device, data.os].filter((item): item is string => typeof item === 'string' && item.length > 0).join(' / ')
    return {
      kind,
      time: typeof data.time === 'number' ? data.time : Date.now(),
      version: typeof data.version === 'string' ? data.version : __APP_VERSION__,
      platform: detectPlatform(),
      device: (device || '未知设备').slice(0, 200),
      page: '',
      message: (typeof data.message === 'string' ? data.message : '未知崩溃').slice(0, 600),
      stack: (typeof data.stack === 'string' ? data.stack : '').slice(0, TRUNCATE_STACK),
      thread: typeof data.thread === 'string' ? data.thread : undefined,
    }
  } catch {
    return null
  }
}

type DiagnosticsBridge = { pendingCrash?: () => string; ackCrash?: () => boolean }

async function collectRustCrash() {
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const raw = await invoke<string | null>('pending_crash')
    if (!raw) return
    const payload = normalizeNativePayload(raw, 'native-rust')
    if (payload && enqueueCrash(payload)) {
      try { await invoke('clear_pending_crash') } catch { /* 下次启动再清 */ }
    }
  } catch { /* 非 Tauri 环境或命令不可用：跳过 */ }
}

/** 在 main.tsx 主窗口渲染前调一次。重复调用无副作用。 */
export function installCrashAlerts() {
  if (installed || typeof window === 'undefined') return
  installed = true

  window.addEventListener('error', event => {
    const target = event.target as (EventTarget & { tagName?: string }) | null
    if (target && target.tagName && target !== window) return
    const error = event.error as { stack?: string } | undefined
    reportCrash('js', event.message || '脚本错误', error?.stack || `${event.filename || '?'}:${event.lineno || 0}:${event.colno || 0}`)
  }, true)

  window.addEventListener('unhandledrejection', event => {
    const reason = event.reason as { message?: string; stack?: string } | string | undefined
    const message = typeof reason === 'string' ? reason : reason?.message || String(reason)
    const stack = typeof reason === 'string' ? '' : reason?.stack || ''
    reportCrash('promise', message, stack)
  })

  // 安卓原生：上次闪退时写下的待上报记录（取到并入队后再让原生删除）
  try {
    const bridge = (window as unknown as { ZlkDiagnostics?: DiagnosticsBridge }).ZlkDiagnostics
    const raw = bridge?.pendingCrash?.()
    if (raw) {
      const payload = normalizeNativePayload(raw, 'native-android')
      if (payload && enqueueCrash(payload)) bridge?.ackCrash?.()
    }
  } catch { /* 原生桥异常忽略 */ }

  // Rust：上次 panic 写到数据目录的记录
  void collectRustCrash().finally(() => { void flushCrashQueue() })

  // 进来时先把上次没发出去的补发一次（拿到了上报地址才有动作）
  void flushCrashQueue()
}