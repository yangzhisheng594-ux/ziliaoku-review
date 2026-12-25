import { describe, expect, it } from 'vitest'
import {
  PICKUP_ENTRIES, allPickupPackages, buildPickupPayload, customLinksFor, entryInstallState,
  isSafePickupLink, parseCustomLinkLines, sanitizeCustomLinks, type PickupEntry,
} from './pickup'

describe('取件码快捷入口：内置入口', () => {
  it('7 个入口：3 个身份码 + 4 个待取快递，key 不重复', () => {
    expect(PICKUP_ENTRIES).toHaveLength(7)
    expect(PICKUP_ENTRIES.filter(entry => entry.category === 'code').map(entry => entry.key)).toEqual(['cainiao', 'taobao', 'pdd'])
    expect(PICKUP_ENTRIES.filter(entry => entry.category === 'pending').map(entry => entry.key)).toEqual(['express', 'pdd_pending', 'douyin', 'jd'])
    expect(new Set(PICKUP_ENTRIES.map(entry => entry.key)).size).toBe(7)
  })

  it('每个入口都有包名与安全的链接，抖音同时覆盖正式版和极速版', () => {
    for (const entry of PICKUP_ENTRIES) {
      expect(entry.chains.length).toBeGreaterThan(0)
      expect(entry.openAppPkgs.length).toBeGreaterThan(0)
      for (const chain of entry.chains) {
        expect(chain.pkg).toMatch(/^[a-z][a-z0-9_.]+$/)
        expect(chain.uris.length).toBeGreaterThan(0)
        for (const uri of chain.uris) expect(isSafePickupLink(uri), uri).toBe(true)
      }
      if (entry.webUri) expect(entry.webUri.startsWith('https://')).toBe(true)
    }
    const douyin = PICKUP_ENTRIES.find(entry => entry.key === 'douyin')!
    expect(douyin.chains.map(chain => chain.pkg)).toEqual(['com.ss.android.ugc.aweme', 'com.ss.android.ugc.aweme.lite'])
    expect(allPickupPackages()).toContain('com.jingdong.app.mall')
    expect(new Set(allPickupPackages()).size).toBe(allPickupPackages().length)
  })
})

describe('取件码快捷入口：链接校验与自定义', () => {
  it('拒绝脚本、本地文件、Intent 拼接和空串，放行 deeplink 与 https', () => {
    expect(isSafePickupLink('cainiao://desktop/station_code')).toBe(true)
    expect(isSafePickupLink('https://order.jd.com/center/list.action')).toBe(true)
    expect(isSafePickupLink('tbopen://m.taobao.com/tbopen/index.html?h5Url=x')).toBe(true)
    expect(isSafePickupLink('javascript:alert(1)')).toBe(false)
    expect(isSafePickupLink('JavaScript:alert(1)')).toBe(false)
    expect(isSafePickupLink('file:///sdcard/a')).toBe(false)
    expect(isSafePickupLink('content://x')).toBe(false)
    expect(isSafePickupLink('intent://x')).toBe(false)
    expect(isSafePickupLink('not a link')).toBe(false)
    expect(isSafePickupLink('')).toBe(false)
    expect(isSafePickupLink(`taobao://${'a'.repeat(2048)}`)).toBe(false)
  })

  it('粘贴多行文本：空行忽略，非法行单独返回不静默吞掉', () => {
    const parsed = parseCustomLinkLines('  taobao://one  \n\njavascript:alert(1)\ntbopen://two\nfile:///x\n')
    expect(parsed.links).toEqual(['taobao://one', 'tbopen://two'])
    expect(parsed.invalid).toEqual(['javascript:alert(1)', 'file:///x'])
  })

  it('sanitizeCustomLinks 只保留已知入口，去重并封顶 10 条', () => {
    const many = Array.from({ length: 15 }, (_, index) => `pinduoduo://com.xunmeng.pinduoduo/mdkd/package?tab=${index}`)
    const clean = sanitizeCustomLinks({
      pdd: [...many, 'pinduoduo://dup', 'pinduoduo://dup', 'javascript:bad'],
      unknown: ['taobao://x'],
      express: 'not-array',
    })
    expect(Object.keys(clean)).toEqual(['pdd'])
    expect(clean.pdd).toHaveLength(10)
    expect(clean.pdd).not.toContain('javascript:bad')
  })

  it('自定义链接排在内置链接前面并去重，非法自定义不会进入 payload', () => {
    const entry = PICKUP_ENTRIES.find(item => item.key === 'jd')!
    const payload = buildPickupPayload(entry, ['openjd://custom-first', 'javascript:bad', 'openjd://custom-first'])
    expect(payload.chains[0].uris[0]).toBe('openjd://custom-first')
    expect(payload.chains[0].uris.every(uri => isSafePickupLink(uri))).toBe(true)
    expect(payload.chains[0].uris).toHaveLength(entry.chains[0].uris.length + 1)
    expect(payload.apps).toEqual(['com.jingdong.app.mall'])
    expect(payload.web).toBe('https://order.jd.com/center/list.action')
  })

  it('customLinksFor 只读取指定入口且过滤非法项', () => {
    const custom = { taobao: ['taobao://a', 3 as unknown as string, 'file:///x', 'tbopen://b'] }
    expect(customLinksFor('taobao', custom)).toEqual(['taobao://a', 'tbopen://b'])
    expect(customLinksFor('pdd', custom)).toEqual([])
    expect(customLinksFor('taobao', null)).toEqual([])
  })
})

describe('取件码快捷入口：安装状态', () => {
  const taobao = PICKUP_ENTRIES.find(item => item.key === 'taobao')!
  const douyin = PICKUP_ENTRIES.find(item => item.key === 'douyin')!
  const entryWith = (partial: Partial<PickupEntry>): PickupEntry => ({ ...taobao, ...partial })

  it('无状态时返回 unknown，而不是误报未安装', () => {
    expect(entryInstallState(taobao, null)).toBe('unknown')
    expect(entryInstallState(taobao, {})).toBe('unknown')
  })

  it('已安装 / 未安装 / 多包入口任一已装即 ready', () => {
    expect(entryInstallState(taobao, { 'com.taobao.taobao': true })).toBe('ready')
    expect(entryInstallState(taobao, { 'com.taobao.taobao': false })).toBe('missing')
    expect(entryInstallState(douyin, { 'com.ss.android.ugc.aweme': false, 'com.ss.android.ugc.aweme.lite': true })).toBe('ready')
    expect(entryInstallState(douyin, { 'com.ss.android.ugc.aweme': false, 'com.ss.android.ugc.aweme.lite': false })).toBe('missing')
  })

  it('状态只覆盖了部分包时不乱判', () => {
    expect(entryInstallState(taobao, { 'com.taobao.taobao': false, unrelated: true })).toBe('missing')
    const multi = entryWith({ openAppPkgs: ['com.taobao.taobao', 'com.other.app'], chains: [{ pkg: 'com.taobao.taobao', uris: ['taobao://x'] }] })
    expect(entryInstallState(multi, { 'com.taobao.taobao': false })).toBe('unknown')
  })
})