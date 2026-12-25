import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// MiSans：小米发布、免费商用，字面圆润。必须本地内嵌，
// 否则 Windows 上会一路回退到微软雅黑，界面质感全丢。
import 'misans/lib/Normal/MiSans-Regular.min.css'
import 'misans/lib/Normal/MiSans-Medium.min.css'
import 'misans/lib/Normal/MiSans-Semibold.min.css'
import './theme.css'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './ErrorBoundary'
import { SubtitleOverlay } from './SubtitleOverlay.tsx'
import { FloatingBallWindow } from './FloatingBallWindow.tsx'
import './FloatingBall.css'
// 手机端专用层：必须最后加载，前面十几个历史样式文件一律不动
import './Mobile.css'
// 1.0.59 覆盖层：列数密度、顶部留白、三段切换，必须压在 Mobile.css 之后
import './Zlk1059.css'
// 资料库总目录 / 资料集：压在历史覆盖层之后，避免被旧的资料库网格规则压回文件夹感
import './Collections.css'
import './ReaderCompact.css'
import './CoverPolish.css'
// 1.0.97 审计收口：必须最后加载，覆盖上面的历史样式
import './Audit11.css'
// 主题层：必须在所有历史样式之后，用旧 token 重映射覆盖全 App
import './themes.css'
import { applyStoredTheme } from './lib/theme'
import { applyStoredMikaAppearance } from './lib/agent/mikaAppearance'
import { applyStoredGeekAppearance } from './lib/geek/customization'
import { clearWebCache, nativeBuildInfo } from './lib/buildInfo'
import { readText, writeText } from './lib/safeStorage'
import { installDiagnostics } from './lib/diagnostics'
import { installCrashAlerts } from './lib/crashAlerts'
import { currentWindowLabel } from './lib/subtitleBridge'
import { isAndroidUA, isTauriEnv, loadFloatingBallSettings, readNativeCapsuleMode, reconcileCapsuleMode, syncAgentPersonaToNative, syncAvatarToNative, syncCapsuleConfigToNative } from './lib/floatingBall'
import { loadMikaSettings, normalizeCapsuleMode, saveMikaSettings } from './lib/agent/mikaSettings'
import { scheduleExamIndexRefresh } from './lib/examIndex'
import { ensureDefaultModelPreset } from './lib/agent/qwenPreset'
import { loadAgentPersona } from './lib/agent/localAgentData'
import { buildAgentPersonaLayer } from './lib/agent/persona'

// 安卓原生把系统栏高度（dp）通过这个钩子传进来；浏览器里没有桥时用 theme.css 的兜底值。
window.__safeInsets = (top: number, bottom: number) => {
  const root = document.documentElement
  if (top > 0) root.style.setProperty('--safe-top', `${top}px`)
  if (bottom > 0) root.style.setProperty('--safe-bottom', `${bottom}px`)
}

// 键盘弹出时把被遮住的高度告诉 CSS：底部弹窗和悬浮提示据此上移，输入框不被盖。
// 安卓 WebView 不给 env(keyboard)，只能用 visualViewport 自己量。
const syncKeyboardInset = () => {
  const viewport = window.visualViewport
  if (!viewport) return
  const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
  document.documentElement.style.setProperty('--kb-inset', `${Math.round(covered)}px`)
}
// UX-0040/0043：键盘遮挡重算合并到下一帧，滚动监听用 passive，避免滚动掉帧
let keyboardFrame = 0
const scheduleKeyboardInset = () => {
  if (keyboardFrame) return
  keyboardFrame = requestAnimationFrame(() => { keyboardFrame = 0; syncKeyboardInset() })
}
window.visualViewport?.addEventListener('resize', scheduleKeyboardInset, { passive: true })
window.visualViewport?.addEventListener('scroll', scheduleKeyboardInset, { passive: true })
syncKeyboardInset()

// 悬浮字幕是同一份前端资源的第二个窗口。它不是「又一个主界面」：
// 不初始化数据库、不加载整套 App，只画一条字幕，省显存也省启动时间。
const windowLabel = currentWindowLabel()
const overlayOnly = windowLabel === 'subtitle'
// 4.0 悬浮球 Agent：桌面使用独立的 floatball 球窗和 floatpanel 对话窗，浏览器 QA 走 ?window=floatball。
const floatOnly = !isAndroidUA() && (windowLabel === 'floatball' || windowLabel === 'floatpanel' || new URLSearchParams(window.location.search).get('window') === 'floatball')
if (floatOnly) {
  document.documentElement.classList.add('fb-window')
  if (!isTauriEnv()) document.documentElement.classList.add('fb-preview')
}

// 覆盖安装后的自检：安装包已经是新版，但界面还停在旧版本 = WebView 缓存了旧 index.html。
// 只自动清一次（带 localStorage 标记），清完重载即恢复；仍不一致就由「我」页的诊断行暴露。
const installed = nativeBuildInfo()
if (!overlayOnly && !floatOnly && installed && installed.versionName && installed.versionName !== __APP_VERSION__) {
  const key = `zlk-cache-reset-${installed.versionName}-${__APP_VERSION__}`
  if (!readText(key)) {
    writeText(key, '1')
    clearWebCache()
  }
}

// 诊断记录要在任何业务代码之前装好，否则启动阶段的白屏抓不到。
if (!floatOnly) installDiagnostics()
// 崩溃报警只在主窗口装：悬浮字幕/悬浮球窗口不重复上报
if (!overlayOnly && !floatOnly) installCrashAlerts()

// 真题索引：先渲染内置/缓存，再在后台拉远端覆盖；失败不报错、不空窗。
if (!floatOnly) scheduleExamIndexRefresh()

// 先套主题再渲染，避免夜间模式启动时闪白
applyStoredTheme()
// 极客外观（主题色/字号/圆角/背景图/自定义 CSS）紧跟着套，避免闪一下默认样式
if (!overlayOnly && !floatOnly) applyStoredGeekAppearance()
// 4.3.0 个人 Agent「语言与外观」保存的强调色 / 外观三态（跟随系统时不接管主题）
if (!overlayOnly && !floatOnly) applyStoredMikaAppearance()
// 首次启动直接连上本机千问 35B，用户不用先去 Agent 页点连接
if (!overlayOnly) ensureDefaultModelPreset()
// 4.1.7 人格层同步给安卓原生悬浮球（原生读不到 WebView 的 localStorage）
if (!overlayOnly) {
  try {
    const persona = loadAgentPersona()
    syncAgentPersonaToNative(buildAgentPersonaLayer(persona), persona.temperature)
  } catch { /* 读不到就当默认人格 */ }
  // 4.4.0 悬浮胶囊设置同步给原生：静置变淡 / 贴边隐藏 / 卡片大小 / 扇形入口
  try {
    const mika = loadMikaSettings()
    // 4.4.3：先合并「本地显示方式」和「原生当前状态」（扇形隐藏 / 磁贴 / 旧版默认 off 迁移），再写回本地与原生，避免冷启动复活
    const mode = reconcileCapsuleMode({
      local: mika.capsule.mode,
      native: readNativeCapsuleMode(),
      legacyEnabled: loadFloatingBallSettings().enabled,
    })
    const capsule = { ...mika.capsule, mode: normalizeCapsuleMode(mode) }
    if (capsule.mode !== mika.capsule.mode) saveMikaSettings({ ...mika, capsule })
    syncCapsuleConfigToNative(capsule)
    syncAvatarToNative(mika.appearance.logo)
  } catch { /* 读不到就用原生默认值 */ }
}

const rootElement = document.getElementById('root'); if (!rootElement) throw new Error('找不到根节点'); createRoot(rootElement).render(
  <StrictMode>
    {overlayOnly
      ? <SubtitleOverlay />
      : floatOnly
        ? <ErrorBoundary label="悬浮球"><FloatingBallWindow /></ErrorBoundary>
        : <ErrorBoundary label="资料哭"><App /></ErrorBoundary>}
  </StrictMode>,
)

// React 真正把节点挂进 #root 之后再撤启动兜底布；只等一帧会在低端机上闪白
const dropBootFallback = () => {
  const root = document.getElementById('root')
  if (root && root.childElementCount > 0) {
    document.getElementById('boot-fallback')?.remove()
    return
  }
  window.setTimeout(dropBootFallback, 60)
}
dropBootFallback()
