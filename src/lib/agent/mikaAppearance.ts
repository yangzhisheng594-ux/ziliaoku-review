/**
 * 4.3.0「语言与外观」真生效：外观三态 → 资料哭主题（夜间/纯白），强调色 → --wr-accent 系列，
 * 背景图/模糊/遮罩/Logo 交给 Agent 页渲染（不走全局，避免动到别的页面）。
 * 跟随系统模式下不接管主题，保留「我 → 设置 → 外观主题」的用户选择。
 */
import { applyTheme } from '../theme'
import { loadMikaSettings, type AccentId, type AppearanceMode, type MikaSettings } from './mikaSettings'

export const ACCENTS: { id: AccentId; label: string; color: string; press: string; weak: string }[] = [
  { id: 'default', label: '默认', color: '', press: '', weak: '' },
  { id: 'blue', label: '蓝色', color: '#2e7be9', press: '#2368cc', weak: '#eaf2fd' },
  { id: 'indigo', label: '靛蓝', color: '#4f46e5', press: '#4338ca', weak: '#eef2ff' },
  { id: 'purple', label: '紫色', color: '#8b5cf6', press: '#7c3aed', weak: '#f3effe' },
  { id: 'pink', label: '粉色', color: '#ec4899', press: '#db2777', weak: '#fdeef5' },
  { id: 'teal', label: '青色', color: '#0d9488', press: '#0f766e', weak: '#e6f6f4' },
  { id: 'graphite', label: '石墨', color: '#4b5563', press: '#374151', weak: '#eef0f3' },
]

export function accentById(id: AccentId): (typeof ACCENTS)[number] {
  return ACCENTS.find(a => a.id === id) ?? ACCENTS[0]
}

export function applyAccent(accent: AccentId): void {
  if (typeof document === 'undefined') return
  const style = document.documentElement.style
  const item = accentById(accent)
  if (!item.color) {
    style.removeProperty('--wr-accent')
    style.removeProperty('--wr-accent-press')
    style.removeProperty('--wr-accent-weak')
    style.removeProperty('--accent')
    document.documentElement.removeAttribute('data-agent-accent')
    return
  }
  style.setProperty('--wr-accent', item.color)
  style.setProperty('--wr-accent-press', item.press)
  style.setProperty('--wr-accent-weak', item.weak)
  style.setProperty('--accent', item.color)
  document.documentElement.setAttribute('data-agent-accent', accent)
}

export function applyAppearanceMode(mode: AppearanceMode): void {
  if (mode === 'dark') applyTheme('night')
  else if (mode === 'light') applyTheme('default')
  // system：不接管，沿用资料哭自己的外观主题
}

export function applyMikaAppearance(appearance: MikaSettings['appearance']): void {
  applyAccent(appearance.accent)
  applyAppearanceMode(appearance.mode)
  if (typeof document !== 'undefined') {
    document.documentElement.lang = appearance.language === 'en' ? 'en' : 'zh-CN'
  }
}

/** main.tsx 启动时调用：把上次保存的强调色/外观模式恢复上。 */
export function applyStoredMikaAppearance(): void {
  try {
    const s = loadMikaSettings()
    applyAccent(s.appearance.accent)
    if (s.appearance.mode !== 'system') applyAppearanceMode(s.appearance.mode)
    if (typeof document !== 'undefined') document.documentElement.lang = s.appearance.language === 'en' ? 'en' : 'zh-CN'
  } catch { /* 读不到就不接管 */ }
}

/** 取背景图平均色做强调色（强调色跟随图片）；读不出就返回 null。 */
export function averageColor(dataUrl: string): Promise<string | null> {
  return new Promise(resolve => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') return resolve(null)
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const ctx = canvas.getContext('2d')
        if (!ctx) return resolve(null)
        ctx.drawImage(img, 0, 0, 1, 1)
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
        const hex = (n: number) => n.toString(16).padStart(2, '0')
        resolve(`#${hex(r)}${hex(g)}${hex(b)}`)
      } catch { resolve(null) }
    }
    img.onerror = () => resolve(null)
    img.src = dataUrl
  })
}

const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024

/** 选背景图/Logo：只收图片、限 1.5MB，返回 dataURL 或错误文案。 */
export function readImageFile(file: File | undefined | null): Promise<{ dataUrl: string } | { error: string }> {
  return new Promise(resolve => {
    if (!file) return resolve({ error: '没有选择图片' })
    if (!file.type.startsWith('image/')) return resolve({ error: '这张图片读不出来' })
    if (file.size > MAX_IMAGE_BYTES) return resolve({ error: '图片太大了，选 1.5MB 以内的' })
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (typeof result === 'string' && result.startsWith('data:image/')) resolve({ dataUrl: result })
      else resolve({ error: '这张图片读不出来' })
    }
    reader.onerror = () => resolve({ error: '这张图片读不出来' })
    reader.readAsDataURL(file)
  })
}