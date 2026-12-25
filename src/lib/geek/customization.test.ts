import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BOTTOM_TABS,
  MAX_BOTTOM_TABS,
  defaultGeekConfig,
  mixHex,
  sanitizeAppearance,
  sanitizeGeekConfig,
} from './customization'

describe('极客配置清洗', () => {
  it('默认配置：底栏四个、设置固定、无隐藏模块', () => {
    const cfg = defaultGeekConfig()
    expect(cfg.bottomTabs).toEqual(DEFAULT_BOTTOM_TABS)
    expect(cfg.bottomTabs[cfg.bottomTabs.length - 1]).toBe('settings')
    expect(cfg.hiddenModules).toEqual([])
  })

  it('底栏最多 5 个，且「设置/我」永远最后保留', () => {
    const cfg = sanitizeGeekConfig({
      bottomTabs: ['home', 'timetable', 'record', 'life', 'campus', 'tools', 'agent', 'settings'],
    })
    expect(cfg.bottomTabs.length).toBeLessThanOrEqual(MAX_BOTTOM_TABS)
    expect(cfg.bottomTabs[cfg.bottomTabs.length - 1]).toBe('settings')
    expect(new Set(cfg.bottomTabs).size).toBe(cfg.bottomTabs.length)
  })

  it('隐藏的模块不能留在底栏，设置不能被隐藏', () => {
    const cfg = sanitizeGeekConfig({
      bottomTabs: ['home', 'record', 'settings'],
      hiddenModules: ['record', 'settings', 'not-a-module'],
    })
    expect(cfg.bottomTabs).toEqual(['home', 'settings'])
    expect(cfg.hiddenModules).toEqual(['record'])
  })

  it('侧栏顺序补齐缺失模块且不含设置', () => {
    const cfg = sanitizeGeekConfig({ sidebarOrder: ['life', 'home', 'life', 'settings'] })
    expect(cfg.sidebarOrder.slice(0, 2)).toEqual(['life', 'home'])
    expect(cfg.sidebarOrder).not.toContain('settings')
    expect(cfg.sidebarOrder).toContain('record')
    expect(cfg.sidebarOrder.length).toBe(18)
  })

  it('脏外观数据回退，非法色值/图片/越界数值被夹紧', () => {
    expect(sanitizeAppearance({ accent: 'red', fontScale: 99, radiusScale: -5, logoRadius: 999, backgroundImage: 'http://x/a.png', customCss: 42 }))
      .toEqual({ accent: '', fontScale: 1.35, radiusScale: 0.5, logoRadius: 60, backgroundImage: '', logoImage: '', customCss: '' })
    expect(sanitizeAppearance({ accent: '#2E7BE9', backgroundImage: 'data:image/png;base64,AAAA' }).accent).toBe('#2e7be9')
  })
})

describe('mixHex', () => {
  it('与白色混合会变浅，与黑色混合会变深', () => {
    expect(mixHex('#000000', 'white', 0.5)).toBe('#808080')
    expect(mixHex('#ffffff', 'black', 0.5)).toBe('#808080')
    expect(mixHex('#3e8056', 'black', 0.2)).not.toBe('#3e8056')
  })
})