/**
 * 4.2 手机操控 P0：安卓无障碍读屏 + 手势的 JS 适配层（对应 Mika 的 phone_observe / phone_tap / phone_swipe / phone_back / phone_launch_app）。
 * 原生桥 `window.ZlkPhone` 由安卓 MainActivity 注册（PhoneA11yBridge.kt），桌面和浏览器没有这座桥。
 * 没有独立 UI 入口：Agent 直接调 phone_* 工具；无障碍开关只在系统设置 → 无障碍 → 资料哭 手机操控。
 * 这里只做：类型 + JSON 解析 + 元素编号缓存（phone_tap element → 取 bounds 中心点）；工具定义与文案在 tools.ts。
 */

export type PhoneNative = {
  observe?: () => string
  tap?: (x: number, y: number) => string
  swipe?: (x1: number, y1: number, x2: number, y2: number, durationMs: number) => string
  back?: () => string
  launchApp?: (pkg: string) => string
  listApps?: () => string
}

export type PhoneElement = { i: number; text?: string; desc?: string; cls?: string; b?: number[]; click?: boolean; edit?: boolean; scroll?: boolean }
export type PhoneApp = { name: string; pkg: string }
export type PhoneResult = { ok: boolean; error?: string; message?: string }

export type PhoneObserveResult = PhoneResult & { app?: string; pkg?: string; w?: number; h?: number; elements?: PhoneElement[]; truncated?: boolean }
export type PhoneTapResult = PhoneResult & { x?: number; y?: number }
export type PhoneAppsResult = PhoneResult & { apps?: PhoneApp[] }

export type PhonePort = {
  observe: () => PhoneObserveResult
  tap: (x: number, y: number) => PhoneResult
  tapElement: (i: number) => PhoneTapResult
  swipe: (x1: number, y1: number, x2: number, y2: number, durationMs: number) => PhoneResult
  back: () => PhoneResult
  launchApp: (pkg: string) => PhoneResult
  listApps: () => PhoneAppsResult
}

export const PHONE_UNSUPPORTED_TEXT = '当前设备不支持手机操控（只有安卓版 App 可用）'

export const PHONE_ACCESSIBILITY_HINT = '手机无障碍没开：去手机「设置 → 无障碍 → 资料哭 手机操控」打开后再试'

export function getNativePhoneBridge(): PhoneNative | undefined {
  if (typeof window === 'undefined') return undefined
  const bridge = (window as unknown as { ZlkPhone?: PhoneNative }).ZlkPhone
  if (!bridge || typeof bridge.observe !== 'function') return undefined
  return bridge
}

function parseResult(raw: unknown): Record<string, unknown> {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch { /* 原生返回非 JSON 时按失败处理 */ }
  return { ok: false, error: 'bad_response' }
}

const unsupported = (): PhoneResult => ({ ok: false, error: 'unsupported', message: PHONE_UNSUPPORTED_TEXT })

/** 元素中心点（屏幕像素）。bounds 非法返回 null。 */
export function elementCenter(el: PhoneElement): { x: number; y: number } | null {
  const b = el.b
  if (!Array.isArray(b) || b.length !== 4 || !b.every(n => typeof n === 'number' && Number.isFinite(n))) return null
  const x = Math.round((b[0] + b[2]) / 2)
  const y = Math.round((b[1] + b[3]) / 2)
  return x > 0 && y > 0 ? { x, y } : null
}

/**
 * @param native 传 null 强制按「没有原生桥」处理（桌面 / 单测）；不传则读 window.ZlkPhone。
 */
export function createPhonePort(native?: PhoneNative | null): PhonePort {
  const bridge = native === undefined ? getNativePhoneBridge() : (native ?? undefined)
  let lastElements = new Map<number, PhoneElement>()

  const run = (fn: (() => unknown) | undefined): PhoneResult => {
    if (!bridge) return unsupported()
    if (!fn) return { ok: false, error: 'unsupported', message: PHONE_UNSUPPORTED_TEXT }
    try {
      const res = parseResult(fn())
      return { ...res, ok: res.ok === true } as PhoneResult
    } catch {
      return { ok: false, error: 'bridge_error' }
    }
  }

  const tap: PhonePort['tap'] = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return { ok: false, error: 'bad_args' }
    return run(bridge?.tap ? () => bridge.tap!(x, y) : undefined)
  }

  return {
    observe: () => {
      const res = run(bridge?.observe ? () => bridge.observe!() : undefined) as PhoneObserveResult
      if (res.ok) {
        const elements = Array.isArray(res.elements) ? res.elements : []
        lastElements = new Map(elements.map(el => [el.i, el]))
        return { ...res, elements }
      }
      lastElements = new Map()
      return res
    },
    tap,
    tapElement: (i) => {
      if (!bridge) return unsupported()
      const el = lastElements.get(i)
      if (!el) return { ok: false, error: 'stale_element' }
      const center = elementCenter(el)
      if (!center) return { ok: false, error: 'stale_element' }
      return { ...tap(center.x, center.y), x: center.x, y: center.y }
    },
    swipe: (x1, y1, x2, y2, durationMs) => {
      if (![x1, y1, x2, y2].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)) return { ok: false, error: 'bad_args' }
      const ms = Math.min(3000, Math.max(100, Math.round(Number.isFinite(durationMs) ? durationMs : 300)))
      return run(bridge?.swipe ? () => bridge.swipe!(x1, y1, x2, y2, ms) : undefined)
    },
    back: () => run(bridge?.back ? () => bridge.back!() : undefined),
    launchApp: (pkg) => run(bridge?.launchApp ? () => bridge.launchApp!(pkg) : undefined),
    listApps: () => {
      const res = run(bridge?.listApps ? () => bridge.listApps!() : undefined) as PhoneAppsResult
      if (!res.ok) return res
      return { ...res, apps: Array.isArray(res.apps) ? res.apps.filter(a => a && typeof a.pkg === 'string' && typeof a.name === 'string') : [] }
    },
  }
}