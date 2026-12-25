import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  FLOATBALL_PENDING_QUERY_KEY, FLOATBALL_SYSTEM_PROMPT, applyFloatingBallSettings, isFailedReplyText, loadFloatingBallSettings, normalizeFloatingBallSettings,
  normalizeFloatingBallStyle, readNativeFloatBallStatus, readNativeFloatHistoryJson, sanitizeFloatingReply, saveFloatingBallSettings,
  takeFloatBallPendingQuery, writeNativeFloatHistoryJson, syncCapsuleConfigToNative, readNativeCapsuleMode,
  reconcileCapsuleMode, syncAvatarToNative, setNativeTileEnabled, readNativeTileEnabled, waitStageText,
} from './floatingBall'
import { QWEN35_API_KEY, QWEN35_DESKTOP_ENDPOINT, QWEN35_LAN_ENDPOINT, QWEN35_LEGACY_API_KEY, QWEN35_MODEL, applyLocalModelPreset, applyQwen35Preset, currentModelSummary, ensureDefaultModelPreset, isQwen35Config, qwen35Endpoint } from './agent/qwenPreset'
import { LOCAL_GATEWAY_PUBLIC_ENDPOINT, gatewayAlternatesForUrl, isLocalGatewayEndpoint } from './agent/localGateway'
import { readClassAiConfig, writeClassAiConfig } from './classAi'

function memStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => { map.delete(k) },
    setItem: (k: string, v: string) => { map.set(k, String(v)) },
  }
}

const g = globalThis as unknown as { window?: unknown; localStorage?: Storage; navigator?: unknown }
const originalWindow = g.window
const originalNavigator = g.navigator

beforeEach(() => {
  const storage = memStorage()
  g.localStorage = storage
  g.window = { localStorage: storage }
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }, configurable: true })
})
afterEach(() => {
  g.window = originalWindow
  delete g.localStorage
  Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true })
})

describe('floatingBall 设置与桥接', () => {
  it('归一化：未知皮肤回退 mika，悬浮球默认开启且只尊重明确的 false', () => {
    expect(normalizeFloatingBallStyle('pocket')).toBe('pocket')
    expect(normalizeFloatingBallStyle('xx')).toBe('mika')
    expect(normalizeFloatingBallSettings(null)).toEqual({ enabled: true, style: 'mika' })
    expect(normalizeFloatingBallSettings({ enabled: 'yes', style: 'pocket' })).toEqual({ enabled: true, style: 'pocket' })
    expect(normalizeFloatingBallSettings({ enabled: false, style: 'pocket' })).toEqual({ enabled: false, style: 'pocket' })
    expect(normalizeFloatingBallSettings({ enabled: true, style: 'pocket' })).toEqual({ enabled: true, style: 'pocket' })
  })

  it('保存后可读回，损坏 JSON 回退默认', () => {
    saveFloatingBallSettings({ enabled: true, style: 'pocket' })
    expect(loadFloatingBallSettings()).toEqual({ enabled: true, style: 'pocket' })
    localStorage.setItem('zlk.floatball.settings.v1', '{bad json')
    expect(loadFloatingBallSettings()).toEqual({ enabled: true, style: 'mika' })
  })

  it('pendingQuery 优先取原生桥并清空，其次读 localStorage 并清除', () => {
    let pending = '加待办：周五交实验报告'
    g.window = { localStorage: g.localStorage, ZlkFloatBall: { start: () => true, consumePendingQuery: () => { const q = pending; pending = ''; return q } } }
    expect(takeFloatBallPendingQuery()).toBe('加待办：周五交实验报告')
    expect(takeFloatBallPendingQuery()).toBe('')
    localStorage.setItem(FLOATBALL_PENDING_QUERY_KEY, '记一笔 餐饮 12.5')
    expect(takeFloatBallPendingQuery()).toBe('记一笔 餐饮 12.5')
    expect(localStorage.getItem(FLOATBALL_PENDING_QUERY_KEY)).toBeNull()
  })

  it('浏览器环境只保存设置并提示需安装包；安卓桥 status 可解析', async () => {
    const res = await applyFloatingBallSettings({ enabled: true, style: 'mika' })
    expect(res.target).toBe('unsupported')
    expect(res.ok).toBe(true)
    expect(loadFloatingBallSettings().enabled).toBe(true)

    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Linux; Android 15)' }, configurable: true })
    g.window = { localStorage: g.localStorage, ZlkFloatBall: { start: () => true, canDraw: () => true, status: () => JSON.stringify({ running: true, style: 'pocket', canDraw: true }) } }
    expect(readNativeFloatBallStatus()).toEqual({ running: true, style: 'pocket', canDraw: true })
  })
  it('独立悬浮窗不能被全局 320px 最小宽度撑出原生小窗', () => {
    const css = readFileSync(new URL('../FloatingBall.css', import.meta.url), 'utf8')
    const windowBlock = css.match(/html\.fb-window,[\s\S]*?overflow: hidden;/)?.[0] ?? ''
    expect(windowBlock).toContain('min-width: 0 !important')
    expect(windowBlock).toContain('min-height: 0 !important')
  })

  it('独立悬浮窗不继承手机状态栏白色遮罩', () => {
    const css = readFileSync(new URL('../FloatingBall.css', import.meta.url), 'utf8')
    const block = css.match(/html\.fb-window body::after\s*\{([\s\S]*?)\}/)?.[1] ?? ''
    expect(block).toContain('content: none !important')
    expect(block).toContain('display: none !important')
  })

  it('悬浮球模型回复过短答收口：去掉开头「我靠」等感叹词，空回复有兜底', () => {
    expect(sanitizeFloatingReply('我靠，今天没课。')).toBe('今天没课。')
    expect(sanitizeFloatingReply('  卧槽！在。 ')).toBe('在。')
    expect(sanitizeFloatingReply('我靠')).toBe('再说一次？')
    expect(FLOATBALL_SYSTEM_PROMPT).toContain('80 字')
    expect(FLOATBALL_SYSTEM_PROMPT).toContain('不寒暄')
  })

  it('悬浮球聊天记录可经原生桥读写', () => {
    let saved = '[]'
    g.window = {
      localStorage: g.localStorage,
      ZlkFloatBall: {
        start: () => true,
        getChatHistory: () => saved,
        saveChatHistory: (json: string) => { saved = json },
      },
    }
    writeNativeFloatHistoryJson('[{"id":"u-1","role":"user","text":"你好"}]')
    expect(readNativeFloatHistoryJson()).toBe('[{"id":"u-1","role":"user","text":"你好"}]')
  })

  it('悬浮胶囊设置同步给安卓原生：静置不透明度/贴边隐藏/四格入口', () => {
    let sent = ''
    g.window = {
      localStorage: g.localStorage,
      ZlkFloatBall: { start: () => true, setCapsuleConfig: (json: string) => { sent = json } },
    }
    syncCapsuleConfigToNative({ mode: 'always', idleOpacity: 40, cardSize: 'large', hideAtEdge: true, hideFullscreen: false, holdToTalk: true, entries: ['askScreen', 'talk', 'type', 'favorites'] })
    expect(JSON.parse(sent)).toEqual({ mode: 'always', idleOpacity: 40, cardSize: 'large', hideAtEdge: true, hideFullscreen: false, holdToTalk: true, entries: ['askScreen', 'talk', 'type', 'favorites'] })
  })

  it('设置页读回原生胶囊模式：扇形「隐藏」后显示关闭，非法值忽略', () => {
    g.window = { localStorage: g.localStorage, ZlkFloatBall: { start: () => true, getCapsuleMode: () => 'off' } }
    expect(readNativeCapsuleMode()).toBe('off')
    g.window = { localStorage: g.localStorage, ZlkFloatBall: { start: () => true, getCapsuleMode: () => 'weird' } }
    expect(readNativeCapsuleMode()).toBeNull()
    g.window = { localStorage: g.localStorage }
    expect(readNativeCapsuleMode()).toBeNull()
  })

  it('4.4.3 胶囊模式三套开关合并：旧默认 off 迁移成 always，明确关过 / 原生先关才保持 off', () => {
    expect(reconcileCapsuleMode({ local: 'off', native: 'off', legacyEnabled: true })).toBe('always')
    expect(reconcileCapsuleMode({ local: 'off', native: 'off', legacyEnabled: false })).toBe('off')
    expect(reconcileCapsuleMode({ local: 'always', native: 'off', legacyEnabled: true })).toBe('off')
    expect(reconcileCapsuleMode({ local: 'always', native: 'always', legacyEnabled: true })).toBe('always')
    expect(reconcileCapsuleMode({ local: 'tasks', native: null, legacyEnabled: true })).toBe('always')
    expect(reconcileCapsuleMode({ local: null, native: 'off', legacyEnabled: true })).toBe('off')
    expect(reconcileCapsuleMode({ local: null, native: null, legacyEnabled: true })).toBe('always')
  })

  it('4.4.3 同步胶囊配置时旧 tasks 归一成 always', () => {
    let sent = ''
    g.window = { localStorage: g.localStorage, ZlkFloatBall: { start: () => true, setCapsuleConfig: (json: string) => { sent = json } } }
    syncCapsuleConfigToNative({ mode: 'tasks' as unknown as 'always', idleOpacity: 40, cardSize: 'normal', hideAtEdge: true, hideFullscreen: false, holdToTalk: true, entries: ['askScreen', 'talk', 'type', 'favorites', 'teach'] })
    const parsed = JSON.parse(sent)
    expect(parsed.mode).toBe('always')
    expect(parsed.entries).toHaveLength(4)
  })

  it('4.4.3 自定义头像同步给原生；恢复默认发空串；无桥时不报错', () => {
    const sent: string[] = []
    g.window = { localStorage: g.localStorage, ZlkFloatBall: { start: () => true, setCustomAvatar: (v: string) => { sent.push(v); return true } } }
    syncAvatarToNative('data:image/png;base64,AAA')
    syncAvatarToNative(null)
    expect(sent).toEqual(['data:image/png;base64,AAA', ''])
    g.window = { localStorage: g.localStorage }
    expect(() => syncAvatarToNative('data:image/png;base64,AAA')).not.toThrow()
  })

  it('4.4.3 快捷设置磁贴开关：有桥按返回值，无桥视为已处理，读状态区分无桥与关闭', () => {
    const calls: boolean[] = []
    g.window = { localStorage: g.localStorage, ZlkFloatBall: { start: () => true, setTileEnabled: (on: boolean) => { calls.push(on); return on ? '1' : '0' }, isTileEnabled: () => '0' } }
    expect(setNativeTileEnabled(true)).toBe(true)
    expect(setNativeTileEnabled(false)).toBe(false)
    expect(calls).toEqual([true, false])
    expect(readNativeTileEnabled()).toBe(false)
    g.window = { localStorage: g.localStorage, ZlkFloatBall: { start: () => true, isTileEnabled: () => '1' } }
    expect(readNativeTileEnabled()).toBe(true)
    g.window = { localStorage: g.localStorage }
    expect(setNativeTileEnabled(true)).toBe(true)
    expect(readNativeTileEnabled()).toBeNull()
  })
})

describe('qwenPreset 本机模型网关预设', () => {
  it('4.4.27：不再内置令牌；桌面端预设只写地址和模型，Key 留空等设备配对', () => {
    expect(QWEN35_API_KEY).toBe('')
    expect(qwen35Endpoint()).toBe(QWEN35_DESKTOP_ENDPOINT)
    const cfg = applyQwen35Preset()
    expect(cfg).toEqual({ endpoint: QWEN35_DESKTOP_ENDPOINT, model: QWEN35_MODEL, apiKey: '' })
    expect(readClassAiConfig()).toEqual(cfg)
    expect(isQwen35Config(cfg)).toBe(true)
    expect(currentModelSummary()).toMatchObject({ configured: false, label: '未配置模型', model: QWEN35_MODEL })
  })

  it('改回其它模型则不再识别为千问 35B，未配置时显示未配置模型', () => {
    expect(currentModelSummary().label).toBe('未配置模型')
    const other = writeClassAiConfig({ endpoint: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'x' })
    expect(isQwen35Config(other)).toBe(false)
    expect(currentModelSummary().label).toBe('deepseek-chat')
  })

  it('首次启动未配置时写好本机网关地址和模型（Key 留空）；用户已配其它模型则不覆盖', () => {
    ensureDefaultModelPreset()
    expect(readClassAiConfig()).toEqual({ endpoint: QWEN35_DESKTOP_ENDPOINT, model: QWEN35_MODEL, apiKey: '' })
    writeClassAiConfig({ endpoint: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'sk-own' })
    ensureDefaultModelPreset()
    expect(readClassAiConfig().model).toBe('deepseek-chat')
  })

  it('已配对令牌 + 手机上存了 127.0.0.1 的预设配置时，启动自动纠正成局域网入口且令牌不动', () => {
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Linux; Android 15)' }, configurable: true })
    writeClassAiConfig({ endpoint: QWEN35_DESKTOP_ENDPOINT, model: QWEN35_MODEL, apiKey: 'paired-token' })
    ensureDefaultModelPreset()
    expect(readClassAiConfig()).toEqual({ endpoint: QWEN35_LAN_ENDPOINT, model: QWEN35_MODEL, apiKey: 'paired-token' })
  })

  it('4.4.27：已配对令牌 + 手填的公网入口原样保留，不擅自改写', () => {
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Linux; Android 15)' }, configurable: true })
    writeClassAiConfig({ endpoint: LOCAL_GATEWAY_PUBLIC_ENDPOINT, model: QWEN35_MODEL, apiKey: 'paired-token' })
    ensureDefaultModelPreset()
    expect(readClassAiConfig()).toEqual({ endpoint: LOCAL_GATEWAY_PUBLIC_ENDPOINT, model: QWEN35_MODEL, apiKey: 'paired-token' })
    // 用户自己填的 Key + 公网地址：不归自动选路管，原样保留
    writeClassAiConfig({ endpoint: LOCAL_GATEWAY_PUBLIC_ENDPOINT, model: QWEN35_MODEL, apiKey: 'sk-own' })
    ensureDefaultModelPreset()
    expect(readClassAiConfig().endpoint).toBe(LOCAL_GATEWAY_PUBLIC_ENDPOINT)
  })

  it('4.4.27：旧版内置已吊销 Key 启动时清掉（不再自动换发），等设备配对', () => {
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Linux; Android 15)' }, configurable: true })
    writeClassAiConfig({ endpoint: QWEN35_LAN_ENDPOINT, model: QWEN35_MODEL, apiKey: QWEN35_LEGACY_API_KEY })
    ensureDefaultModelPreset()
    expect(readClassAiConfig()).toEqual({ endpoint: QWEN35_LAN_ENDPOINT, model: QWEN35_MODEL, apiKey: '' })
  })

  it('可切换同一个网关的 Gemma / Inkling 模型，端点与已配对令牌不变，公网入口也识别为网关', () => {
    writeClassAiConfig({ endpoint: QWEN35_DESKTOP_ENDPOINT, model: QWEN35_MODEL, apiKey: 'paired-token' })
    const gemma = applyLocalModelPreset('Gemma-4-26B-A4B-it')
    expect(gemma).toEqual({ endpoint: QWEN35_DESKTOP_ENDPOINT, model: 'Gemma-4-26B-A4B-it', apiKey: 'paired-token' })
    expect(isQwen35Config(gemma)).toBe(false)
    ensureDefaultModelPreset()
    expect(readClassAiConfig().model).toBe('Gemma-4-26B-A4B-it')
    expect(readClassAiConfig().apiKey).toBe('paired-token')
    expect(isLocalGatewayEndpoint(LOCAL_GATEWAY_PUBLIC_ENDPOINT)).toBe(true)
  })

  it('本机网关主入口连不上时给出公网隧道换路地址', () => {
    const alternates = gatewayAlternatesForUrl(`${QWEN35_LAN_ENDPOINT}/chat/completions`)
    expect(alternates).toContain(`${LOCAL_GATEWAY_PUBLIC_ENDPOINT}/chat/completions`)
    expect(alternates).not.toContain(`${QWEN35_LAN_ENDPOINT}/chat/completions`)
    expect(gatewayAlternatesForUrl('https://api.deepseek.com/v1/chat/completions')).toEqual([])
  })

  it('等待提示按已等秒数分阶段，并一直报出秒数', () => {
    expect(waitStageText(0)).toBe('正在想答案…')
    expect(waitStageText(3)).toContain('3 秒')
    expect(waitStageText(9)).toContain('已等 9 秒')
    expect(waitStageText(30)).toContain('加载约 30 秒')
    expect(waitStageText(60)).toContain('已等 60 秒')
  })

  it('界面失败提示不算模型回答，不进模型历史', () => {
    expect(isFailedReplyText('这一轮没能完成：没连上，稍后再试。')).toBe(true)
    expect(isFailedReplyText('没连上，稍后再试。（局域网超时）')).toBe(true)
    expect(isFailedReplyText('没答上来，稍后再试。')).toBe(true)
    expect(isFailedReplyText('已停止。')).toBe(true)
    expect(isFailedReplyText('能听到，你直接说就行。')).toBe(false)
    expect(isFailedReplyText('这一轮没完成作业，明天补')).toBe(false)
  })
})