/**
 * 生成 id。
 *
 * `crypto.randomUUID` 要 Chrome 92+，学校里的老安卓机（WebView 78-91）没有这个函数，
 * 直接调就是 TypeError。这里统一兜底，任何环境都能拿到唯一 id。
 */
export function newId(prefix = ''): string {
  const cryptoObject = globalThis.crypto as Crypto | undefined
  if (cryptoObject?.randomUUID) return `${prefix}${cryptoObject.randomUUID()}`
  const random = Math.random().toString(36).slice(2, 10)
  return `${prefix}${Date.now().toString(36)}-${random}`
}
