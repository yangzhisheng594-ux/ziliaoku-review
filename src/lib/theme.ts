export type ThemeId = 'default' | 'cream' | 'night' | 'eye'

export type ThemeOption = {
  id: ThemeId
  label: string
  hint: string
  /** 浏览器/系统状态栏主题色 */
  color: string
}

export const THEMES: ThemeOption[] = [
  { id: 'default', label: '纯白', hint: '默认高对比白底', color: '#ffffff' },
  { id: 'cream', label: '奶油白', hint: '暖色纸面，长时间阅读更柔和', color: '#fdf8ee' },
  { id: 'night', label: '夜间', hint: '深色背景，低亮度护眼', color: '#121317' },
  { id: 'eye', label: '护眼', hint: '豆沙绿纸面，减轻刺眼', color: '#cfe5cd' },
]

const STORAGE_KEY = 'zlk-theme-v1'

export function isThemeId(value: unknown): value is ThemeId {
  return value === 'default' || value === 'cream' || value === 'night' || value === 'eye'
}

export function readStoredTheme(): ThemeId {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return isThemeId(stored) ? stored : 'default'
  } catch {
    return 'default'
  }
}

export function applyTheme(theme: ThemeId): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (theme === 'default') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', theme)
  const meta = document.querySelector('meta[name="theme-color"]')
  const color = THEMES.find(option => option.id === theme)?.color
  if (meta && color) meta.setAttribute('content', color)
  // 安卓状态栏是透明的，图标颜色必须跟着夜间主题切，不然黑图标压在深色背景上看不见
  try {
    const nativeTheme = (window as unknown as { ZlkTheme?: { setDark?: (dark: string) => boolean } }).ZlkTheme
    nativeTheme?.setDark?.(theme === 'night' ? '1' : '0')
  } catch { /* 非安卓环境或旧包没有这个桥时忽略 */ }
  try { window.localStorage.setItem(STORAGE_KEY, theme) } catch { /* 隐私模式禁用存储时仅本次生效 */ }
}

/** 在 React 挂载前调用，避免先闪一下白底再切夜间。 */
export function applyStoredTheme(): ThemeId {
  const theme = readStoredTheme()
  applyTheme(theme)
  return theme
}