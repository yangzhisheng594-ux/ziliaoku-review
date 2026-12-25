import { describe, expect, it, vi } from 'vitest'
import { writeClassAiConfig } from '../classAi'
import { createModelRequester, isRetryable, parseChatCompletion } from './modelClient'

describe('modelClient（3.5 模型客户端与重试策略）', () => {
  it('解析 content 字符串/数组与 tool_calls，兼容 arguments 为对象', () => {
    const reply1 = parseChatCompletion(JSON.stringify({ choices: [{ message: { content: [{ type: 'text', text: '你好' }], tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list_todos', arguments: '{"limit":5}' } }, { id: 'c2', type: 'function', function: { name: 'get_review_stats', arguments: {} } }] } }] }))
    expect(reply1.content).toBe('你好')
    expect(reply1.toolCalls).toHaveLength(2)
    expect(reply1.toolCalls[1].arguments).toBe('{}')
    expect(() => parseChatCompletion('not json')).toThrow()
  })

  it('429 限流自动重试一次成功；401 鉴权失败绝不重试', async () => {
    const sleep = vi.fn(async () => {})
    const fetchOkBody = JSON.stringify({ choices: [{ message: { content: '云端答复' } }] })

    let calls429 = 0
    const fetch429Then200 = vi.fn(async () => {
      calls429 += 1
      if (calls429 === 1) return new Response('rate limit', { status: 429 })
      return new Response(fetchOkBody, { status: 200 })
    }) as unknown as typeof fetch

    const req = createModelRequester({ mode: 'cloud', cloudBaseUrl: 'http://127.0.0.1:39760/', cloudToken: 'tok123', fetchFn: fetch429Then200, sleep })
    const reply = await req([{ role: 'user', content: 'hi' }])
    expect(reply.content).toBe('云端答复')
    expect(calls429).toBe(2)
    expect(sleep).toHaveBeenCalledTimes(1)

    let calls401 = 0
    const fetch401 = vi.fn(async () => { calls401 += 1; return new Response('unauthorized', { status: 401 }) }) as unknown as typeof fetch
    const req401 = createModelRequester({ mode: 'cloud', cloudBaseUrl: 'http://127.0.0.1:39760', cloudToken: 'bad', fetchFn: fetch401, sleep })
    await expect(req401([{ role: 'user', content: 'hi' }])).rejects.toThrow(/HTTP 401/)
    expect(calls401).toBe(1)
  })

  it('云端未配置模型 Key（503 model_not_configured）给出人话指引', async () => {
    const fetch503 = vi.fn(async () => new Response(JSON.stringify({ error: { code: 'model_not_configured', message: '上游 Key 未配置' } }), { status: 503 })) as unknown as typeof fetch
    const req = createModelRequester({ mode: 'cloud', cloudBaseUrl: 'http://127.0.0.1:39760', cloudToken: 'tok', fetchFn: fetch503, sleep: async () => {} })
    await expect(req([{ role: 'user', content: 'hi' }])).rejects.toThrow(/服务端模型未就绪|本机自备 Key/)
  })

  it('「没连上」按网络错自动重试；401 这类业务错不重试', () => {
    expect(isRetryable(new Error('这一轮没能完成：没连上，稍后再试。'))).toBe(true)
    expect(isRetryable(new Error('没连上，稍后再试。（局域网超时；公网隧道超时）'))).toBe(true)
    expect(isRetryable(new Error('模型接口拒绝访问（HTTP 401）：bad key'))).toBe(false)
  })

  it('温度覆盖：人格里设了才带 temperature，没设（null）请求体里就没有这个字段', async () => {
    const bodies: Record<string, unknown>[] = []
    const fetchMock = vi.fn(async (_url: unknown, init?: { body?: string }) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const base = { mode: 'cloud' as const, cloudBaseUrl: 'http://127.0.0.1:39760/', cloudToken: 'tok', fetchFn: fetchMock, sleep: async () => {} }
    await createModelRequester({ ...base, temperature: 0.3 })([{ role: 'user', content: 'hi' }])
    await createModelRequester({ ...base, temperature: null })([{ role: 'user', content: 'hi' }])
    expect(bodies[0].temperature).toBe(0.3)
    expect('temperature' in bodies[1]).toBe(false)
  })

  it('P3 流式已经开始吐字后不再自动重试（不把半截话从头再说一遍）', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } } })
    writeClassAiConfig({ endpoint: 'http://127.0.0.1:7777/v1', model: 'q', apiKey: 'k' })
    let calls = 0
    const enc = new TextEncoder()
    const fetchMock = vi.fn(async () => {
      calls += 1
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"半句"}}]}\n\n'))
          setTimeout(() => controller.error(new Error('socket reset')), 0)
        },
      })
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })
    vi.stubGlobal('fetch', fetchMock)
    const deltas: string[] = []
    const req = createModelRequester({ mode: 'direct', sleep: async () => {} })
    await expect(req([{ role: 'user', content: 'hi' }], undefined, { onDelta: d => deltas.push(d) })).rejects.toThrow()
    expect(deltas).toEqual(['半句'])
    expect(calls).toBe(1)
    vi.unstubAllGlobals()
  })

  it('4.4.22 P0-1：本机网关只在连接阶段换入口（最多 3 个 POST），外层不再重试', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } } })
    writeClassAiConfig({ endpoint: 'http://192.168.1.101:7777/v1', model: 'q', apiKey: 'k' })
    const fetchMock = vi.fn(async () => { throw new TypeError('fetch failed') })
    vi.stubGlobal('fetch', fetchMock)
    const sleep = vi.fn(async () => {})
    const req = createModelRequester({ mode: 'direct', sleep })
    await expect(req([{ role: 'user', content: 'hi' }])).rejects.toThrow(/连不上模型接口/)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(sleep).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('4.4.22 P0-1：已连上后的读超时不换入口、不重试（只发 1 个 POST）', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } } })
    writeClassAiConfig({ endpoint: 'http://192.168.1.101:7777/v1', model: 'q', apiKey: 'k' })
    const fetchMock = vi.fn(async () => { const err = new Error('aborted'); err.name = 'AbortError'; throw err })
    vi.stubGlobal('fetch', fetchMock)
    const sleep = vi.fn(async () => {})
    const req = createModelRequester({ mode: 'direct', sleep })
    await expect(req([{ role: 'user', content: 'hi' }])).rejects.toThrow(/240 秒/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
