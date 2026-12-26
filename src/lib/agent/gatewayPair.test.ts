import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deviceNameFromBridge, deviceNameFromUA, gatewayBaseFromEndpoint, normalizePairCode, pairGatewayDevice } from './gatewayPair'
import { readClassAiConfig, writeClassAiConfig } from '../classAi'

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

const g = globalThis as unknown as { window?: unknown; localStorage?: Storage; navigator?: unknown; fetch?: unknown }
const originalWindow = g.window
const originalNavigator = g.navigator
const originalFetch = g.fetch
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; PJZ110 Build/AP3A.240905.015) AppleWebKit/537.36'

beforeEach(() => {
  const storage = memStorage()
  g.localStorage = storage
  g.window = { localStorage: storage }
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: ANDROID_UA }, configurable: true })
  g.fetch = vi.fn()
  writeClassAiConfig({ endpoint: 'http://192.168.1.101:7777/v1', model: 'Qwen4-35B-A3B-Uncensored', apiKey: '' })
})
afterEach(() => {
  g.window = originalWindow
  delete g.localStorage
  Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true })
  g.fetch = originalFetch
})

describe('gatewayPair 设备配对换令牌', () => {
  it('配对码去空格/横线并转大写；网关根地址去掉 /v1；从 UA 认手机型号', () => {
    expect(normalizePairCode(' abcd 2345 ')).toBe('ABCD2345')
    expect(normalizePairCode('ab-cd-23-45-XX')).toBe('ABCD2345')
    expect(gatewayBaseFromEndpoint('http://192.168.1.101:7777/v1')).toBe('http://192.168.1.101:7777')
    expect(gatewayBaseFromEndpoint('https://aijiayouzhan.com/v1/')).toBe('https://aijiayouzhan.com')
    expect(gatewayBaseFromEndpoint('api.deepseek.com')).toBe('')
    expect(deviceNameFromUA(ANDROID_UA)).toBe('PJZ110')
    expect(deviceNameFromUA('Mozilla/5.0 (Windows NT 10.0)')).toBe('手机')
    expect(deviceNameFromBridge(undefined)).toBe('')
    expect(deviceNameFromBridge({ deviceName: () => ' 志五的一加 13 ' })).toBe('志五的一加 13')
    expect(deviceNameFromBridge({ deviceName: () => { throw new Error('no bridge') } })).toBe('')
  })

  it('4.4.28：原生桥能给出系统设备名时，配对请求优先带它（WebView 缩减 UA 认不出型号）', async () => {
    g.window = {
      localStorage: g.localStorage,
      ZlkAi: {
        getConfig: () => JSON.stringify(readClassAiConfig()),
        setConfig: () => true,
        request: () => {},
        deviceName: () => '志五的一加 13',
      },
    }
    g.fetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ token: 'NEW-TOKEN-1111', name: '志五的一加 13' }) })) as unknown as typeof fetch
    const out = await pairGatewayDevice('ABCD2345')
    const [, init] = (g.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({ code: 'ABCD2345', device: '志五的一加 13' })
    expect(out).toEqual({ name: '志五的一加 13', tail: '1111' })
  })

  it('输 8 位码向 /agent/pair 换令牌，成功后令牌写进本机配置，地址归位本机网关', async () => {
    g.fetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ token: 'NEW-TOKEN-9876', name: 'PJZ110' }) })) as unknown as typeof fetch
    const out = await pairGatewayDevice(' abcd-2345 ')
    expect(out).toEqual({ name: 'PJZ110', tail: '9876' })
    const [url, init] = (g.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://192.168.1.101:7777/agent/pair')
    expect(JSON.parse(String(init.body))).toEqual({ code: 'ABCD2345', device: 'PJZ110' })
    expect(readClassAiConfig()).toEqual({
      endpoint: 'http://192.168.1.101:7777/v1',
      model: 'Qwen4-35B-A3B-Uncensored',
      apiKey: 'NEW-TOKEN-9876',
    })
  })

  it('码不够 8 位就不发请求；电脑说码不对原样报人话；连不上给网络提示', async () => {
    await expect(pairGatewayDevice('ABC')).rejects.toThrow('8 位')
    expect((g.fetch as unknown as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled()
    g.fetch = vi.fn(async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { message: '配对码不对或已过期，去电脑面板「手机令牌」重新生成一个', code: 'pair_code_invalid' } }) })) as unknown as typeof fetch
    await expect(pairGatewayDevice('ABCD2345')).rejects.toThrow('配对码不对或已过期')
    expect(readClassAiConfig().apiKey).toBe('')
    g.fetch = vi.fn(async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch
    await expect(pairGatewayDevice('ABCD2345')).rejects.toThrow('连不上电脑')
  })

  it('原生桥报「模型接口报错（HTTP 400）：…」时只留冒号后的人话', async () => {
    g.window = {
      localStorage: g.localStorage,
      ZlkAi: {
        getConfig: () => JSON.stringify(readClassAiConfig()),
        setConfig: () => true,
        request: () => {},
        post: (_url: string, _body: string, token: number) => {
          const w = g.window as { __zlkAiCallback?: (token: number, text: string) => void }
          setTimeout(() => w.__zlkAiCallback?.(token, 'ERR:模型接口报错（HTTP 400）：配对码不对或已过期，去电脑面板「手机令牌」重新生成一个'), 0)
        },
      },
    }
    await expect(pairGatewayDevice('ABCD2345')).rejects.toThrow(/^配对码不对或已过期/)
  })
})