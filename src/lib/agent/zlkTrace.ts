/**
 * 4.4.18 全链路追踪：每次模型调用一个 callId，在 Window → classAi → AiBridge 打同一套阶段日志。
 * 只记元信息（入口、字节数、耗时、异常类型），绝不记 Key 和对话正文。
 * 安卓上经 ZlkAi.trace 落到 logcat（tag=ZlkTrace）；其它环境只打 console。
 */
export type TraceStage =
  | 'entry'        // 选中的入口
  | 'post'         // POST 发出
  | 'headers'      // 收到响应头
  | 'first-chunk'  // 首个数据块
  | 'done-marker'  // SSE [DONE]
  | 'stream-end'   // 流结束
  | 'js-callback'  // 原生回调进 JS
  | 'js-recv'      // JS 收到增量
  | 'render-first' // 首字上屏
  | 'render-done'  // 整段渲染完成
  | 'error'

const MAX_DETAIL = 200

/** 纯函数：一行一条，去掉换行，超长截断；不含正文。 */
export function traceLine(callId: string, stage: string, detail = '', at = new Date()): string {
  const d = String(detail || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, MAX_DETAIL)
  const ms = String(at.getTime()).padStart(13, '0')
  return `[ZlkTrace] ${ms} ${callId} ${stage}${d ? ' ' + d : ''}`
}

/** 每次模型调用一个新的 callId：c + 36 进制毫秒 + 4 位随机。 */
export function newCallId(now = Date.now(), rand: () => number = Math.random): string {
  const tail = Math.floor(rand() * 1679616).toString(36).padStart(4, '0')
  return 'c' + now.toString(36) + tail
}

type NativeTrace = { trace?: (callId: string, stage: string, detail: string) => void }

/** 浏览器/安卓 WebView 都可能没有原生桥；有就转发给 logcat。 */
export function trace(callId: string, stage: TraceStage | string, detail = ''): void {
  const line = traceLine(callId, stage, detail)
  try { console.log(line) } catch { /* ignore */ }
  if (typeof window === 'undefined') return
  const bridge = (window as unknown as { ZlkAi?: NativeTrace }).ZlkAi
  if (bridge && typeof bridge.trace === 'function') {
    try { bridge.trace(callId, stage, detail) } catch { /* 转发失败不影响主流程 */ }
  }
}

/** 异常 → 一行可检索的描述（类型 + message + HTTP 码），不展开堆栈。 */
export function errorDetail(error: unknown): string {
  if (!(error instanceof Error)) return `type=${typeof error} msg=${String(error).slice(0, 120)}`
  const status = (error as Error & { status?: unknown }).status
  const code = typeof status === 'number' ? ` http=${status}` : ''
  return `type=${error.name}${code} msg=${error.message.replace(/[\r\n]+/g, ' ').slice(0, 120)}`
}
