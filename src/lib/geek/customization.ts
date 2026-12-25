/**
 * 4.1 极客版自定义：功能模块导航（底栏/侧栏/显隐）+ 外观自定义。
 * 纯函数负责配置清洗，任何脏数据/旧版本结构都回落到默认值，不让 App 白屏。
 */
import { readJson, writeJson } from '../safeStorage'

export type ModuleId =
  | 'home' | 'timetable' | 'record' | 'life' | 'campus' | 'tools' | 'agent' | 'review'
  | 'widgets' | 'radar' | 'quiz' | 'calendar' | 'fitness' | 'pickup' | 'map' | 'cloud'
  | 'shelf' | 'documents' | 'courses' | 'notes' | 'search' | 'settings'

export type ModuleDef = {
  id: ModuleId
  label: string
  bottomLabel?: string
  target: string
  /** 是否出现在电脑端侧栏（可排序/隐藏） */
  sidebar: boolean
  /** 是否能被选进手机底部导航 */
  bottom: boolean
  /** 固定模块（设置/我）不能移除或隐藏 */
  fixed?: boolean
}

export const MODULES: ModuleDef[] = [
  { id: 'home', label: '资料', bottomLabel: '书架', target: 'home', sidebar: true, bottom: true },
  { id: 'timetable', label: '课表', target: 'timetable', sidebar: true, bottom: true },
  { id: 'record', label: '课堂录音', bottomLabel: '录音', target: 'record', sidebar: true, bottom: true },
  { id: 'life', label: '校园生活', target: 'life', sidebar: true, bottom: true },
  { id: 'campus', label: '校园服务', target: 'campus', sidebar: true, bottom: true },
  { id: 'tools', label: '学习工具', target: 'tools', sidebar: true, bottom: true },
  { id: 'agent', label: '个人 Agent', bottomLabel: 'Agent', target: 'agent', sidebar: true, bottom: true },
  { id: 'review', label: '我的复习', bottomLabel: '复习', target: 'review', sidebar: true, bottom: true },
  { id: 'widgets', label: '桌面小组件', bottomLabel: '小组件', target: 'widgets', sidebar: false, bottom: true },
  { id: 'radar', label: 'Deadline 雷达', bottomLabel: '截止雷达', target: 'radar', sidebar: false, bottom: true },
  { id: 'quiz', label: '真题', target: 'quiz', sidebar: false, bottom: true },
  { id: 'calendar', label: '校历倒计时', target: 'calendar', sidebar: true, bottom: true },
  { id: 'fitness', label: '体测计算', target: 'fitness', sidebar: true, bottom: true },
  { id: 'pickup', label: '取件码', target: 'pickup', sidebar: true, bottom: true },
  { id: 'map', label: '校园地图', target: 'map', sidebar: true, bottom: true },
  { id: 'cloud', label: '云端中心', target: 'cloud', sidebar: true, bottom: true },
  { id: 'shelf', label: '分类', target: 'shelf', sidebar: true, bottom: false },
  { id: 'documents', label: '资料库', target: 'documents', sidebar: true, bottom: false },
  { id: 'courses', label: '课程中心', target: 'courses', sidebar: true, bottom: false },
  { id: 'notes', label: '我的笔记', target: 'notes', sidebar: true, bottom: false },
  { id: 'search', label: '全局搜索', target: 'search', sidebar: true, bottom: false },
  { id: 'settings', label: '设置', bottomLabel: '我', target: 'settings', sidebar: true, bottom: true, fixed: true },
]

export const MODULE_BY_ID: Record<ModuleId, ModuleDef> = Object.fromEntries(MODULES.map(m => [m.id, m])) as Record<ModuleId, ModuleDef>

export const DEFAULT_SIDEBAR_ORDER: ModuleId[] = [
  'agent', 'record', 'review', 'timetable', 'calendar', 'fitness', 'pickup', 'campus',
  'tools', 'life', 'map', 'home', 'shelf', 'documents', 'courses', 'notes', 'cloud', 'search',
]

export const DEFAULT_BOTTOM_TABS: ModuleId[] = ['home', 'timetable', 'record', 'settings']
export const MAX_BOTTOM_TABS = 5

export type AppearanceConfig = {
  /** '' = 默认主题色；否则 #rrggbb */
  accent: string
  fontScale: number
  radiusScale: number
  logoRadius: number
  /** data:image/... 允许空 */
  backgroundImage: string
  logoImage: string
  customCss: string
}

export type GeekConfig = {
  version: 1
  bottomTabs: ModuleId[]
  sidebarOrder: ModuleId[]
  hiddenModules: ModuleId[]
  appearance: AppearanceConfig
}

const STORAGE_KEY = 'zlk-geek-config-v1'
const GEEK_EVENT = 'zlk-geek-changed'

function isModuleId(value: unknown): value is ModuleId {
  return typeof value === 'string' && value in MODULE_BY_ID
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
}

function isImageDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('data:image/') && value.length <= 3_000_000
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export function defaultAppearance(): AppearanceConfig {
  return { accent: '', fontScale: 1, radiusScale: 1, logoRadius: 12, backgroundImage: '', logoImage: '', customCss: '' }
}

export function defaultGeekConfig(): GeekConfig {
  return {
    version: 1,
    bottomTabs: [...DEFAULT_BOTTOM_TABS],
    sidebarOrder: [...DEFAULT_SIDEBAR_ORDER],
    hiddenModules: [],
    appearance: defaultAppearance(),
  }
}

export function sanitizeAppearance(raw: unknown): AppearanceConfig {
  const base = defaultAppearance()
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Record<string, unknown>
  return {
    accent: isHexColor(r.accent) ? r.accent.toLowerCase() : '',
    fontScale: clamp(r.fontScale, 0.85, 1.35, 1),
    radiusScale: clamp(r.radiusScale, 0.5, 2, 1),
    logoRadius: clamp(r.logoRadius, 0, 60, 12),
    backgroundImage: isImageDataUrl(r.backgroundImage) ? r.backgroundImage : '',
    logoImage: isImageDataUrl(r.logoImage) ? r.logoImage : '',
    customCss: typeof r.customCss === 'string' ? r.customCss.slice(0, 20000) : '',
  }
}

export function sanitizeGeekConfig(raw: unknown): GeekConfig {
  const def = defaultGeekConfig()
  if (!raw || typeof raw !== 'object') return def
  const r = raw as Record<string, unknown>
  const hidden = Array.isArray(r.hiddenModules)
    ? [...new Set(r.hiddenModules.filter((x): x is ModuleId => isModuleId(x) && !MODULE_BY_ID[x].fixed))]
    : []

  const bottomRaw = Array.isArray(r.bottomTabs) ? r.bottomTabs.filter(isModuleId) : []
  const bottom: ModuleId[] = []
  const addBottom = (id: ModuleId) => {
    const mod = MODULE_BY_ID[id]
    if (!mod || !mod.bottom || bottom.includes(id)) return
    if (!mod.fixed && (hidden.includes(id) || bottom.filter(x => x !== 'settings').length >= MAX_BOTTOM_TABS - 1)) return
    bottom.push(id)
  }
  bottomRaw.forEach(addBottom)
  // 用户把可移动的 tab 全删了（或数据损坏）时回到默认四个；只要还剩至少一个就尊重用户选择
  if (!bottom.some(id => id !== 'settings')) DEFAULT_BOTTOM_TABS.forEach(addBottom)
  if (!bottom.includes('settings')) bottom.push('settings')

  const sidebarRaw = Array.isArray(r.sidebarOrder) ? r.sidebarOrder.filter(isModuleId) : []
  const sidebar: ModuleId[] = []
  for (const id of [...sidebarRaw, ...DEFAULT_SIDEBAR_ORDER]) {
    if (!MODULE_BY_ID[id]?.sidebar || id === 'settings') continue
    if (!sidebar.includes(id)) sidebar.push(id)
  }

  return {
    version: 1,
    bottomTabs: bottom,
    sidebarOrder: sidebar,
    hiddenModules: hidden,
    appearance: sanitizeAppearance(r.appearance),
  }
}

export function loadGeekConfig(): GeekConfig {
  try {
    return sanitizeGeekConfig(readJson<unknown>(STORAGE_KEY, null))
  } catch {
    return defaultGeekConfig()
  }
}

export function saveGeekConfig(next: GeekConfig): GeekConfig {
  const clean = sanitizeGeekConfig(next)
  writeJson(STORAGE_KEY, clean)
  applyAppearance(clean.appearance)
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(GEEK_EVENT, { detail: clean }))
  return clean
}

export function resetGeekConfig(): GeekConfig {
  const def = defaultGeekConfig()
  return saveGeekConfig(def)
}

export function subscribeGeekConfig(listener: (config: GeekConfig) => void): () => void {
  if (typeof window === 'undefined') return () => undefined
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<GeekConfig>).detail
    listener(detail ? sanitizeGeekConfig(detail) : loadGeekConfig())
  }
  window.addEventListener(GEEK_EVENT, handler)
  return () => window.removeEventListener(GEEK_EVENT, handler)
}

/** 把 #rrggbb 与目标色（白/黑）按比例混合，用于生成主色浅底/按压态。 */
export function mixHex(hex: string, target: 'white' | 'black', ratio: number): string {
  const normalize = (value: string) => {
    const clean = value.replace('#', '')
    if (/^[0-9a-fA-F]{3}$/.test(clean)) return clean.split('').map(c => c + c).join('')
    return clean.padEnd(6, '0').slice(0, 6)
  }
  const h = normalize(hex)
  const t = target === 'white' ? 'ffffff' : '000000'
  const mix = (i: number) => {
    const a = parseInt(h.slice(i, i + 2), 16)
    const b = parseInt(t.slice(i, i + 2), 16)
    const v = Math.round(a + (b - a) * ratio)
    return v.toString(16).padStart(2, '0')
  }
  return `#${mix(0)}${mix(2)}${mix(4)}`
}

const ACCENT_VARS = ['--wr-accent', '--wr-accent-press', '--wr-accent-weak', '--c-3e8056', '--c-398256', '--c-296541', '--c-326e48', '--c-e6eee8']
const RADIUS_VARS = ['--wr-radius-xs', '--wr-radius-s', '--wr-radius-m', '--wr-radius-l', '--wr-radius-xl']
const RADIUS_BASE = [8, 12, 16, 20, 28]

/** 把外观配置写到 :root（CSS 变量 + 两段注入样式）。手机上也能用，不依赖大改所有 CSS。 */
export function applyAppearance(appearance: AppearanceConfig): void {
  if (typeof document === 'undefined') return
  const a = sanitizeAppearance(appearance)
  const root = document.documentElement
  const style = (name: string, value: string) => root.style.setProperty(name, value)

  // 主题色
  if (a.accent) {
    style('--wr-accent', a.accent)
    style('--wr-accent-press', mixHex(a.accent, 'black', 0.14))
    style('--wr-accent-weak', mixHex(a.accent, 'white', 0.88))
    style('--c-3e8056', a.accent)
    style('--c-398256', mixHex(a.accent, 'black', 0.06))
    style('--c-296541', mixHex(a.accent, 'black', 0.2))
    style('--c-326e48', mixHex(a.accent, 'black', 0.14))
    style('--c-e6eee8', mixHex(a.accent, 'white', 0.86))
  } else {
    for (const name of ACCENT_VARS) root.style.removeProperty(name)
  }

  // 圆角
  RADIUS_VARS.forEach((name, index) => style(name, `${Math.round(RADIUS_BASE[index] * a.radiusScale * 10) / 10}px`))

  // Logo 圆角 / 背景图
  style('--zlk-logo-radius', `${a.logoRadius}px`)
  if (a.backgroundImage) style('--zlk-geek-bg', `url("${a.backgroundImage}")`)
  else root.style.removeProperty('--zlk-geek-bg')

  // 字号缩放 + 自定义 CSS 走注入样式（避免覆盖桌面端的 --fs-* 媒体查询）
  style('--geek-fs', String(a.fontScale))
  let baseStyle = document.getElementById('zlk-geek-style')
  if (!baseStyle) {
    baseStyle = document.createElement('style')
    baseStyle.id = 'zlk-geek-style'
    document.head.appendChild(baseStyle)
  }
  baseStyle.textContent = [
    ':root{--wr-fs-cap:calc(12px * var(--geek-fs));--wr-fs-small:calc(13px * var(--geek-fs));--wr-fs-body:calc(14px * var(--geek-fs));--wr-fs-title:calc(17px * var(--geek-fs));--wr-fs-page:calc(22px * var(--geek-fs))}',
    '@media (max-width:760px){:root{--fs-s:calc(1 * var(--geek-fs));--fs-m:calc(1 * var(--geek-fs));--fs-l:calc(1 * var(--geek-fs))}}',
    '@media (min-width:761px){:root{--fs-s:calc(1.24 * var(--geek-fs));--fs-m:calc(1.16 * var(--geek-fs));--fs-l:calc(1.09 * var(--geek-fs));--wr-fs-cap:calc(13px * var(--geek-fs));--wr-fs-small:calc(14.5px * var(--geek-fs));--wr-fs-body:calc(16px * var(--geek-fs));--wr-fs-title:calc(19px * var(--geek-fs));--wr-fs-page:calc(28px * var(--geek-fs))}}',
  ].join('\n')
  let cssStyle = document.getElementById('zlk-geek-custom-css') as HTMLStyleElement | null
  if (!cssStyle) {
    cssStyle = document.createElement('style')
    cssStyle.id = 'zlk-geek-custom-css'
    document.head.appendChild(cssStyle)
  }
  cssStyle.textContent = a.customCss
}

export function applyStoredGeekAppearance(): GeekConfig {
  const cfg = loadGeekConfig()
  applyAppearance(cfg.appearance)
  return cfg
}