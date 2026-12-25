/**
 * 4.0 悬浮球 Agent：样式设置 + 三端桥接。
 *
 * 两条实现路线，前端只认这一层：
 * - 桌面（Tauri）：Mika 式独立双窗口，`floatball`（88×88 球）与 `floatpanel`（368×560 对话卡），
 *   与主窗口同源共享 localStorage/IndexedDB/SQLite，所以悬浮窗里跑的是完整 Agent 循环（19 个工具都能调）。
 * - 安卓：系统级悬浮窗（WindowManager，com.ziliaoku.app.floating.FloatingBallService），
 *   不依赖 WebView，可以压在微信/雨课堂/浏览器上面；原生卡片直接读小组件快照做本地直答，动作类指令转回主 App 的完整 Agent。
 * - 浏览器（QA / 预览）：URL 带 ?window=floatball 时直接渲染同一套悬浮窗界面。
 */

export type FloatingBallStyle = 'mika' | 'pocket'
export type FloatingBallSettings = { enabled: boolean; style: FloatingBallStyle }

export const FLOATBALL_SETTINGS_KEY = 'zlk.floatball.settings.v1'
export const FLOATBALL_PENDING_QUERY_KEY = 'zlk.floatball.pendingQuery.v1'
export const FLOAT_BALL_CHANGE_EVENT = 'zlk-floatball-changed'

/** 4.0：悬浮球默认开启，打开 App 就能看到；只有用户明确关闭才隐藏。 */

type NativeFloatBridge = {
  canDraw?: () => boolean | string
  requestPermission?: () => void
  start?: (style: string) => boolean | string
  stop?: () => boolean | string
  status?: () => string
  consumePendingQuery?: () => string
  getChatHistory?: () => string
  saveChatHistory?: (json: string) => void
  setAgentPersona?: (layer: string, temperature: string) => void
  setCapsuleConfig?: (json: string) => void
  getCapsuleMode?: () => string
  setTileEnabled?: (on: boolean) => boolean | string
  isTileEnabled?: () => boolean | string
  setCustomAvatar?: (dataUrl: string) => boolean | string
}

export type NativeCapsuleConfig = {
  mode: string
  idleOpacity: number
  cardSize: string
  hideAtEdge: boolean
  hideFullscreen: boolean
  holdToTalk: boolean
  entries: string[]
}

/** 4.4.0：把悬浮胶囊设置同步给安卓原生（静置变淡 / 贴边隐藏 / 卡片大小 / 扇形四格入口 / 长按说话）。 */
export function syncCapsuleConfigToNative(capsule: NativeCapsuleConfig): void {
  try {
    nativeFloatBallBridge()?.setCapsuleConfig?.(JSON.stringify({
      mode: capsule.mode === 'off' ? 'off' : 'always',
      idleOpacity: capsule.idleOpacity,
      cardSize: capsule.cardSize,
      hideAtEdge: capsule.hideAtEdge,
      hideFullscreen: capsule.hideFullscreen,
      holdToTalk: capsule.holdToTalk,
      entries: capsule.entries.slice(0, 4),
    }))
  } catch { /* 原生桥不可用（桌面 / 浏览器预览）时忽略 */ }
}

/** 4.4.1：扇形「隐藏」把原生胶囊切到关闭后，设置页重新打开时读回来同步显示方式。 */
export function readNativeCapsuleMode(): 'off' | 'tasks' | 'always' | null {
  try {
    const m = nativeFloatBallBridge()?.getCapsuleMode?.()
    return m === 'off' || m === 'tasks' || m === 'always' ? m : null
  } catch {
    return null
  }
}

/**
 * 4.4.3：启动时把「本地设置」和「原生状态」合成唯一显示方式，修掉三套开关各说各话：
 * - 本地是 off 且旧悬浮球开关 enabled=false → 用户明确关过 → off
 * - 本地是 off 但旧开关还是默认的 enabled=true（4.2.2–4.4.2 从没动过胶囊设置）→ 迁移成 always
 * - 本地开着、原生是 off（扇形隐藏 / 磁贴关掉，原生先写了）→ off
 * - 其余（含旧 tasks）→ always
 */
export function reconcileCapsuleMode(input: { local: unknown; native: unknown; legacyEnabled: boolean }): 'off' | 'always' {
  const localRaw = input.local === 'off' || input.local === 'tasks' || input.local === 'always' ? input.local : null
  if (localRaw === 'off') return input.legacyEnabled ? 'always' : 'off'
  if (localRaw === 'always' || localRaw === 'tasks') return input.native === 'off' ? 'off' : 'always'
  return input.native === 'off' ? 'off' : 'always'
}

/** 4.4.3：外观页自定义 Logo 同步给安卓原生悬浮球（空串 = 恢复默认沙僧头像）。 */
export function syncAvatarToNative(logo: string | null): void {
  try {
    nativeFloatBallBridge()?.setCustomAvatar?.(logo || '')
  } catch { /* 非安卓忽略 */ }
}

/** 4.4.3：快捷设置磁贴开关（原生真正启用/停用 CapsuleTileService 组件）。 */
export function setNativeTileEnabled(on: boolean): boolean {
  try {
    const res = nativeFloatBallBridge()?.setTileEnabled?.(on)
    return res === true || res === '1' || res === undefined
  } catch {
    return false
  }
}

export function readNativeTileEnabled(): boolean | null {
  try {
    const res = nativeFloatBallBridge()?.isTileEnabled?.()
    if (res === undefined) return null
    return res === true || res === '1'
  } catch {
    return null
  }
}

/** 把人格层与温度覆盖同步给安卓原生悬浮球（系统悬浮球读不到 WebView 的 localStorage）。 */
export function syncAgentPersonaToNative(layer: string | null, temperature: number | null): void {
  try {
    nativeFloatBallBridge()?.setAgentPersona?.(layer || '', temperature == null ? '' : String(temperature))
  } catch { /* 原生桥不可用（桌面 / 浏览器预览）时忽略 */ }
}

export function readNativeFloatHistoryJson(): string {
  try {
    return String(nativeFloatBallBridge()?.getChatHistory?.() || '')
  } catch {
    return ''
  }
}

export function writeNativeFloatHistoryJson(json: string): void {
  try {
    nativeFloatBallBridge()?.saveChatHistory?.(json)
  } catch { /* 原生桥不可用时只存 localStorage */ }
}

export const FLOATBALL_SYSTEM_PROMPT = `你正在手机悬浮球里回答（轻量短答模式）：
- 最多 2 句话、总共不超过 80 字；能 1 句说完就 1 句。
- 直接给结论或答案，不复述问题，不解释过程，不寒暄，不自我介绍。
- 严禁使用“我靠、卧槽、哈哈、嗯”等感叹词、口头禅或脏话。
- 涉及本机数据先调用工具，用结果回答；查不到就直说查不到。`

const FLOAT_LEAD_FILLER_RE = /^(我靠|卧槽|我操|我草|妈的|tmd|md|靠)[，,。.!！?？、\s]*/i

/** 悬浮球模型回复后处理：去掉开头的口头禅/感叹词（如「我靠」），压掉多余空行。 */
export function sanitizeFloatingReply(raw: string): string {
  let text = String(raw || '').replace(/\r\n/g, '\n').trim()
  text = text.replace(FLOAT_LEAD_FILLER_RE, '').trimStart()
  text = text.replace(/\n{3,}/g, '\n\n').trim()
  return text || '再说一次？'
}

// 界面上的「本轮失败」提示气泡（不是模型说的话）：错误提示、停止提示、补充取回提示。
// 聊天记录里会显示它们；但绝不能当对话历史发给模型 —— 模型看到会照着复读。
const FAILED_REPLY_RE = /^(?:这一轮没能完成|没连上，稍后再试|没答上来，稍后再试|暂时答不了，稍后再试|回答到一半断了|已停止。?$|上一轮的问题没送到电脑|上一轮在电脑上只算到一半|上一轮的结果还没取回来)/

export function isFailedReplyText(text: string | null | undefined): boolean {
  return FAILED_REPLY_RE.test(String(text || '').trim())
}

export function normalizeFloatingBallStyle(raw: unknown): FloatingBallStyle {
  return raw === 'pocket' ? 'pocket' : 'mika'
}

export function normalizeFloatingBallSettings(raw: unknown): FloatingBallSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<FloatingBallSettings>
  return { enabled: typeof value.enabled === 'boolean' ? value.enabled : true, style: normalizeFloatingBallStyle(value.style) }
}

export function loadFloatingBallSettings(): FloatingBallSettings {
  try {
    const text = typeof localStorage !== 'undefined' ? localStorage.getItem(FLOATBALL_SETTINGS_KEY) : null
    return normalizeFloatingBallSettings(text ? JSON.parse(text) : null)
  } catch {
    return { enabled: true, style: 'mika' }
  }
}

export function saveFloatingBallSettings(settings: FloatingBallSettings): FloatingBallSettings {
  const next = normalizeFloatingBallSettings(settings)
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(FLOATBALL_SETTINGS_KEY, JSON.stringify(next))
  } catch { /* 存储满则忽略，设置仍在本轮生效 */ }
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(FLOAT_BALL_CHANGE_EVENT, { detail: next }))
    }
  } catch { /* 无 DOM 的单元测试环境忽略 */ }
  return next
}

export function isAndroidUA(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
}

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== 'undefined'
}

export function nativeFloatBallBridge(): NativeFloatBridge | undefined {
  if (typeof window === 'undefined') return undefined
  const bridge = (window as unknown as { ZlkFloatBall?: NativeFloatBridge }).ZlkFloatBall
  if (!bridge || typeof bridge.start !== 'function') return undefined
  return bridge
}

export function isNativeFloatBallSupported(): boolean {
  return Boolean(nativeFloatBallBridge() && isAndroidUA())
}

export function floatBallCanDraw(): boolean {
  const bridge = nativeFloatBallBridge()
  if (!bridge?.canDraw) return false
  try {
    const value = bridge.canDraw()
    return value === true || value === '1'
  } catch {
    return false
  }
}

export function requestFloatBallPermission(): void {
  try {
    nativeFloatBallBridge()?.requestPermission?.()
  } catch { /* 打不开设置页时由调用方提示 */ }
}

export function startNativeFloatBall(style: FloatingBallStyle): boolean {
  const bridge = nativeFloatBallBridge()
  if (!bridge?.start) return false
  try {
    const res = bridge.start(style)
    return res === true || res === '1'
  } catch {
    return false
  }
}

export function stopNativeFloatBall(): boolean {
  const bridge = nativeFloatBallBridge()
  if (!bridge?.stop) return false
  try {
    const res = bridge.stop()
    return !(res === false || res === '0')
  } catch {
    return false
  }
}

export function readNativeFloatBallStatus(): { running: boolean; style: FloatingBallStyle; canDraw: boolean } {
  const bridge = nativeFloatBallBridge()
  const empty = { running: false, style: 'mika' as FloatingBallStyle, canDraw: false }
  if (!bridge?.status) return empty
  try {
    const parsed = JSON.parse(bridge.status() || '{}') as { running?: unknown; style?: unknown; canDraw?: unknown }
    return {
      running: parsed.running === true,
      style: normalizeFloatingBallStyle(parsed.style),
      canDraw: parsed.canDraw === true,
    }
  } catch {
    return empty
  }
}

/** 安卓原生卡片把「加待办/记一笔/发帖」这类写操作交回完整 Agent 时，把原话暂存这里，JS 进页后取走自动发送。 */
export function takeFloatBallPendingQuery(): string {
  const bridge = nativeFloatBallBridge()
  if (bridge?.consumePendingQuery) {
    try {
      const fromNative = String(bridge.consumePendingQuery() || '').trim()
      if (fromNative) return fromNative
    } catch { /* 下方继续读 localStorage */ }
  }
  try {
    const local = (localStorage.getItem(FLOATBALL_PENDING_QUERY_KEY) || '').trim()
    if (local) {
      localStorage.removeItem(FLOATBALL_PENDING_QUERY_KEY)
      return local
    }
  } catch { /* ignore */ }
  return ''
}

export function setFloatBallPendingQuery(query: string): void {
  try {
    if (query.trim()) localStorage.setItem(FLOATBALL_PENDING_QUERY_KEY, query.trim())
  } catch { /* ignore */ }
}

/** 桌面端显示/隐藏置顶悬浮球窗口（Rust 命令 floatball_window）。 */
export async function setDesktopFloatBallWindow(show: boolean): Promise<boolean> {
  if (!isTauriEnv() || isAndroidUA()) return false
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return Boolean(await invoke<boolean>('floatball_window', { show }))
  } catch {
    return false
  }
}

/** 桌面悬浮球窗口：把主窗口拉到前台并切到 Agent 页。 */
export async function focusMainWindowOnAgent(): Promise<void> {
  if (!isTauriEnv() || isAndroidUA()) return
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('floatball_focus_main')
  } catch { /* 浏览器预览无 Tauri，忽略 */ }
}

export type FloatBallApplyResult = { ok: boolean; target: 'desktop' | 'android' | 'unsupported'; message: string }

/** 统一设置入口：保存设置并立即在对应平台生效。 */
export async function applyFloatingBallSettings(next: FloatingBallSettings): Promise<FloatBallApplyResult> {
  const saved = saveFloatingBallSettings(next)
  if (isAndroidUA()) {
    const bridge = nativeFloatBallBridge()
    if (!bridge) {
      return { ok: false, target: 'unsupported', message: '当前不是最新安卓安装包，悬浮球需要更新到 4.0 才可用。' }
    }
    if (!saved.enabled) {
      stopNativeFloatBall()
      return { ok: true, target: 'android', message: '已关闭悬浮球' }
    }
    if (!floatBallCanDraw()) {
      requestFloatBallPermission()
      return { ok: false, target: 'android', message: '需要先打开系统「显示在其他应用上层」权限，授权后回来再点一次开启。' }
    }
    const started = startNativeFloatBall(saved.style)
    return {
      ok: started,
      target: 'android',
      message: started ? `悬浮球已开启（${saved.style === 'mika' ? 'Mika 圆形悬浮球' : 'Pocket 头像悬浮球'}），回到桌面或其他 App 都能看到。` : '悬浮球启动失败，请检查悬浮窗权限后重试。',
    }
  }
  if (isTauriEnv()) {
    const ok = await setDesktopFloatBallWindow(saved.enabled)
    return {
      ok,
      target: 'desktop',
      message: saved.enabled ? (ok ? '悬浮球已显示在桌面右下角（置顶，可拖动）' : '悬浮球窗口创建失败，请重启 App 再试') : '已关闭悬浮球',
    }
  }
  return {
    ok: true,
    target: 'unsupported',
    message: saved.enabled ? '浏览器预览已保存设置；安装 Windows / 安卓包后悬浮球会真正置顶到桌面。' : '已关闭悬浮球',
  }
}

/**
 * 悬浮球等待期提示：按已等秒数分阶段报时（学豆包/WorkBuddy 给等待中的人一个时间感）。
 * 分界按实测：热态一轮几秒到十几秒；冷启动要先加载 35B 权重约 30–35 秒。
 */
export function waitStageText(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  if (s < 1) return '正在想答案…'
  if (s < 5) return `正在想答案… ${s} 秒`
  if (s < 15) return `还在想，马上出字… 已等 ${s} 秒`
  if (s < 45) return `电脑上的模型可能刚被唤醒，要先加载约 30 秒… 已等 ${s} 秒`
  return `还在等电脑上的模型回话… 已等 ${s} 秒`
}