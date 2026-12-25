import { describe, expect, it } from 'vitest'
import {
  createPhonePort, elementCenter, PHONE_ACCESSIBILITY_HINT, PHONE_UNSUPPORTED_TEXT,
  type PhoneNative,
} from './phoneControl'
import { AGENT_TOOLS, executeAgentTool, getAgentTool, type ToolContext } from './tools'

const OBSERVE_FULL = JSON.stringify({
  ok: true, app: '微信', pkg: 'com.tencent.mm', w: 1440, h: 3168, truncated: false,
  elements: [
    { i: 1, text: '张老师', cls: 'TextView', b: [100, 400, 900, 500], click: true },
    { i: 2, text: '搜索', cls: 'EditText', b: [40, 180, 1400, 300], edit: true },
    { i: 3, desc: '返回', cls: 'ImageButton', b: [0, 100, 120, 220], click: true },
  ],
})

const APPS = [
  { name: '微信', pkg: 'com.tencent.mm' },
  { name: '微信读书', pkg: 'com.tencent.weread' },
  { name: 'QQ', pkg: 'com.tencent.mobileqq' },
]

function makeNative(overrides: Partial<PhoneNative> = {}) {
  const calls: string[] = []
  const native: PhoneNative = {
    observe: () => OBSERVE_FULL,
    tap: (x, y) => { calls.push(`tap:${x},${y}`); return JSON.stringify({ ok: true, done: true }) },
    swipe: (x1, y1, x2, y2, ms) => { calls.push(`swipe:${x1},${y1},${x2},${y2},${ms}`); return JSON.stringify({ ok: true, done: true }) },
    back: () => { calls.push('back'); return JSON.stringify({ ok: true }) },
    launchApp: pkg => {
      calls.push(`launch:${pkg}`)
      if (!APPS.some(a => a.pkg === pkg)) return JSON.stringify({ ok: false, error: 'app_not_found', package: pkg })
      return JSON.stringify({ ok: true, package: pkg })
    },
    listApps: () => JSON.stringify({ ok: true, apps: APPS }),
    ...overrides,
  }
  return { native, calls }
}

const ctxWith = (native: PhoneNative | null): ToolContext => ({ now: () => new Date('2026-12-25T09:00:00'), phone: createPhonePort(native) } as unknown as ToolContext)

describe('phoneControl 端口（4.2 手机操控 P0）', () => {
  it('没有原生桥（桌面/单测 node 环境）时：所有动作返回 unsupported', () => {
    const port = createPhonePort(null)
    for (const r of [port.observe(), port.tap(1, 2), port.tapElement(1), port.swipe(1, 1, 2, 2, 300), port.back(), port.launchApp('com.tencent.mm'), port.listApps()]) {
      expect(r.ok).toBe(false)
      expect(r.error).toBe('unsupported')
    }
  })

  it('原生桥返回非 JSON 时按 bad_response 失败，不抛异常', () => {
    const bad = makeNative({ observe: () => 'not-json' })
    expect(createPhonePort(bad.native).observe()).toEqual({ ok: false, error: 'bad_response' })
  })

  it('observe 缓存编号，tapElement 取 bounds 中心点；未 observe / 越界 / 换屏后旧编号都返回 stale_element', () => {
    const { native, calls } = makeNative()
    const port = createPhonePort(native)
    expect(port.tapElement(1).error).toBe('stale_element')
    expect(port.observe().ok).toBe(true)
    const r = port.tapElement(1)
    expect(r).toMatchObject({ ok: true, x: 500, y: 450 })
    expect(calls).toEqual(['tap:500,450'])
    expect(port.tapElement(99).error).toBe('stale_element')
    // 第二次 observe 只剩 1 个元素：#2 不能再点
    let obsCount = 0
    const shrink = makeNative({
      observe: () => (++obsCount === 1 ? OBSERVE_FULL : JSON.stringify({ ok: true, app: '微信', pkg: 'com.tencent.mm', elements: [{ i: 1, text: '仅一个', b: [0, 0, 10, 10], click: true }] })),
    })
    const port2 = createPhonePort(shrink.native)
    port2.observe()
    port2.observe()
    expect(port2.tapElement(2).error).toBe('stale_element')
    expect(port2.tapElement(1)).toMatchObject({ ok: true, x: 5, y: 5 })
  })

  it('elementCenter 拒绝非法 bounds', () => {
    expect(elementCenter({ i: 1, b: [0, 0, 100, 80] })).toEqual({ x: 50, y: 40 })
    expect(elementCenter({ i: 1 })).toBeNull()
    expect(elementCenter({ i: 1, b: [0, 0, 100] })).toBeNull()
    expect(elementCenter({ i: 1, b: [Number.NaN, 0, 10, 10] })).toBeNull()
  })

  it('swipe 时长夹在 100–3000ms，负坐标不发手势', () => {
    const { native, calls } = makeNative()
    const port = createPhonePort(native)
    expect(port.swipe(10, 20, 30, 40, 5).ok).toBe(true)
    expect(port.swipe(10, 20, 30, 40, 99999).ok).toBe(true)
    expect(calls).toEqual(['swipe:10,20,30,40,100', 'swipe:10,20,30,40,3000'])
    expect(port.swipe(-1, 0, 10, 10, 300).error).toBe('bad_args')
    expect(calls).toHaveLength(2)
  })

  it('原生抛异常时返回 bridge_error，不把异常抛给 Agent 循环', () => {
    const port = createPhonePort(makeNative({ tap: () => { throw new Error('dead') } }).native)
    expect(port.tap(10, 10)).toEqual({ ok: false, error: 'bridge_error' })
  })
})

describe('phone_* 工具（4.2 手机操控 P0）', () => {
  it('注册表：6 个 phone_* 工具，observe/list_apps 只读，其余写操作；数量 25', () => {
    expect(AGENT_TOOLS).toHaveLength(25)
    for (const name of ['phone_observe', 'phone_list_apps']) expect(getAgentTool(name)?.risk).toBe('read')
    for (const name of ['phone_tap', 'phone_swipe', 'phone_back', 'phone_launch_app']) expect(getAgentTool(name)?.risk).toBe('write')
  })

  it('没有 phone 端口时 6 个工具都回「仅安卓版可用」', async () => {
    const ctx = { now: () => new Date('2026-12-25T09:00:00') } as unknown as ToolContext
    for (const [name, args] of [['phone_observe', {}], ['phone_tap', { element: 1 }], ['phone_swipe', { x1: 0, y1: 0, x2: 1, y2: 1 }], ['phone_back', {}], ['phone_launch_app', { app: '微信' }], ['phone_list_apps', {}]] as const) {
      const r = await executeAgentTool(name, args, ctx)
      expect(r.ok).toBe(false)
      expect(r.content).toBe(PHONE_UNSUPPORTED_TEXT)
    }
  })

  it('phone_observe 输出中文屏幕摘要 + #编号/标志/中心点', async () => {
    const r = await executeAgentTool('phone_observe', {}, ctxWith(makeNative().native))
    expect(r.ok).toBe(true)
    expect(r.content).toContain('当前屏幕：微信（com.tencent.mm）1440×3168，共 3 个元素')
    expect(r.content).toContain('#1 [可点] TextView 「张老师」 @(500,450)')
    expect(r.content).toContain('#2 [可输入] EditText 「搜索」 @(720,240)')
    expect(r.content).toContain('#3 [可点] ImageButton [描述:返回] @(60,160)')
  })

  it('phone_observe 无障碍未开时引导用户去设置页', async () => {
    const off = makeNative({ observe: () => JSON.stringify({ ok: false, error: 'accessibility_disabled' }) })
    const r = await executeAgentTool('phone_observe', {}, ctxWith(off.native))
    expect(r.ok).toBe(false)
    expect(r.content).toBe(PHONE_ACCESSIBILITY_HINT)
  })

  it('phone_tap 按 element 点中心；stale 编号要求重新 observe；缺参报错', async () => {
    const { native, calls } = makeNative()
    const ctx = ctxWith(native)
    await executeAgentTool('phone_observe', {}, ctx)
    const ok = await executeAgentTool('phone_tap', { element: 2 }, ctx)
    expect(ok.ok).toBe(true)
    expect(ok.content).toContain('已点按 #2 @(720,240)')
    expect(calls).toEqual(['tap:720,240'])
    const stale = await executeAgentTool('phone_tap', { element: 3 }, ctxWith(makeNative().native))
    expect(stale.ok).toBe(false)
    expect(stale.content).toContain('phone_observe')
    const missing = await executeAgentTool('phone_tap', {}, ctx)
    expect(missing.ok).toBe(false)
    const xy = await executeAgentTool('phone_tap', { x: 12, y: 34 }, ctx)
    expect(xy.ok).toBe(true)
    expect(calls[calls.length - 1]).toBe('tap:12,34')
  })

  it('phone_swipe 校验四个坐标并透传时长', async () => {
    const { native, calls } = makeNative()
    const ctx = ctxWith(native)
    const bad = await executeAgentTool('phone_swipe', { x1: 1, y1: 2, x2: 3 }, ctx)
    expect(bad.ok).toBe(false)
    const ok = await executeAgentTool('phone_swipe', { x1: 720, y1: 2400, x2: 720, y2: 500, durationMs: 450 }, ctx)
    expect(ok.ok).toBe(true)
    expect(calls).toEqual(['swipe:720,2400,720,500,450'])
  })

  it('phone_back 可用', async () => {
    const { native, calls } = makeNative()
    const r = await executeAgentTool('phone_back', {}, ctxWith(native))
    expect(r.ok).toBe(true)
    expect(calls).toEqual(['back'])
  })

  it('phone_launch_app：按名称精确匹配、按包名直开、模糊多候选要求包名、找不到给列表提示', async () => {
    const { native, calls } = makeNative()
    const ctx = ctxWith(native)
    const byName = await executeAgentTool('phone_launch_app', { app: '微信' }, ctx)
    expect(byName.ok).toBe(true)
    expect(byName.content).toContain('已打开 微信（com.tencent.mm）')
    const byPkg = await executeAgentTool('phone_launch_app', { app: 'com.tencent.mobileqq' }, ctx)
    expect(byPkg.ok).toBe(true)
    expect(calls).toEqual(['launch:com.tencent.mm', 'launch:com.tencent.mobileqq'])
    const multi = await executeAgentTool('phone_launch_app', { app: 'com.tencent' }, ctx)
    expect(multi.ok).toBe(false)
    expect(multi.content).toContain('匹配到多个 App')
    const none = await executeAgentTool('phone_launch_app', { app: '不存在的应用XYZ' }, ctx)
    expect(none.ok).toBe(false)
    expect(none.content).toContain('phone_list_apps')
  })

  it('phone_list_apps 支持关键词过滤，输出 名称｜包名', async () => {
    const ctx = ctxWith(makeNative().native)
    const all = await executeAgentTool('phone_list_apps', {}, ctx)
    expect(all.ok).toBe(true)
    expect(all.content).toContain('3 个')
    expect(all.content).toContain('微信｜com.tencent.mm')
    const filtered = await executeAgentTool('phone_list_apps', { query: '微信' }, ctx)
    expect(filtered.ok).toBe(true)
    expect(filtered.content).toContain('微信读书｜com.tencent.weread')
    expect(filtered.content).not.toContain('com.tencent.mobileqq')
  })
})