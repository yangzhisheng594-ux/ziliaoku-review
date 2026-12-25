/**
 * localStorage 的安全封装。
 *
 * 为什么要有这一层：安卓 WebView 在「存储被清」「隐私模式」「配额满」三种情况下，
 * 连 `getItem` 都会抛 SecurityError / QuotaExceededError。以前这些调用散在启动流程里，
 * 抛一次就是整屏白，用户只能卸载重装。
 *
 * 约定：读失败一律返回 fallback，写失败返回 false，绝不向外抛。
 * 调用方需要知道「没存上」时，看返回值，不要靠 try/catch。
 */

const memory = new Map<string, string>()

export function readText(key: string): string | null {
  try {
    return globalThis.localStorage.getItem(key)
  } catch {
    // 存储不可用：退回本次会话的内存副本，至少不让界面崩
    return memory.get(key) ?? null
  }
}

export function writeText(key: string, value: string): boolean {
  memory.set(key, value)
  try {
    globalThis.localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function removeKey(key: string): boolean {
  memory.delete(key)
  try {
    globalThis.localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}

/** 读 JSON：解析失败或存储不可用都返回 fallback，不抛 */
export function readJson<T>(key: string, fallback: T): T {
  const raw = readText(key)
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** 写 JSON：序列化失败或存储满都返回 false */
export function writeJson(key: string, value: unknown): boolean {
  try {
    return writeText(key, JSON.stringify(value))
  } catch {
    return false
  }
}
