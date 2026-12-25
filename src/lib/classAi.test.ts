import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  chatCompletionsUrl, callRawChatCompletion, fetchTurnRecord, formatClassNoteMarkdown, generateClassNotes, normalizeClassNoteResult, parseModelJson,
  readClassAiConfig, splitTranscript, writeClassAiConfig,
  type ClassAiConfig, type ClassNoteResult,
} from './classAi'
import { LOCAL_GATEWAY_LAN_ENDPOINT, LOCAL_GATEWAY_PUBLIC_ENDPOINT } from './agent/localGateway'

const CONFIG: ClassAiConfig = { endpoint: 'https://example.test/v1', model: 'test-model', apiKey: 'sk-local-test' }

const SAMPLE: ClassNoteResult = {
  summary: '本节课讲鱼鳃结构和逆流交换。',
  examPoints: ['鳃的基本结构', '逆流交换原理'],
  cards: [
    { question: '鱼鳃由哪三部分组成？', answer: '鳃弓、鳃耙和鳃丝。' },
    { question: '什么是逆流交换？', answer: '水流与血流方向相反，提高气体交换效率。' },
  ],
}

function completion(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete (globalThis as { window?: unknown }).window
})

describe('classAi config & url', () => {
  it('把不同写法的接口地址归一成 /chat/completions', () => {
    expect(chatCompletionsUrl('https://api.deepseek.com/v1')).toBe('https://api.deepseek.com/v1/chat/completions')
    expect(chatCompletionsUrl('https://api.deepseek.com/v1/')).toBe('https://api.deepseek.com/v1/chat/completions')
    expect(chatCompletionsUrl('https://api.deepseek.com')).toBe('https://api.deepseek.com/v1/chat/completions')
    expect(chatCompletionsUrl('http://127.0.0.1:61438/v1/chat/completions')).toBe('http://127.0.0.1:61438/v1/chat/completions')
    expect(() => chatCompletionsUrl('')).toThrow('先填模型接口地址')
    expect(() => chatCompletionsUrl('api.deepseek.com/v1')).toThrow('http:// 或 https://')
  })

  it('配置只写本机存储，空存储返回默认值', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value) },
      },
    })
    expect(readClassAiConfig()).toMatchObject({ endpoint: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: '' })
    writeClassAiConfig({ endpoint: ' http://127.0.0.1:61438/v1/ ', model: ' qwen ', apiKey: ' sk-x ' })
    expect(readClassAiConfig()).toEqual({ endpoint: 'http://127.0.0.1:61438/v1', model: 'qwen', apiKey: 'sk-x' })
  })

  it('安卓原生桥读写配置并回调结果', async () => {
    const saved = { endpoint: 'https://bridge.test/v1', model: 'bridge-model', apiKey: 'sk-bridge' }
    const seen: { request: { url: string; body: string; token: number } | null } = { request: null }
    const host: Record<string, unknown> = {
      ZlkAi: {
        getConfig: () => JSON.stringify(saved),
        setConfig: (json: string) => { Object.assign(saved, JSON.parse(json)); return true },
        request: (url: string, body: string, token: number) => {
          seen.request = { url, body, token }
          setTimeout(() => {
            (host.__zlkAiCallback as (token: number, text: string) => void)(token, JSON.stringify({ choices: [{ message: { content: JSON.stringify(SAMPLE) } }] }))
          }, 5)
        },
      },
    }
    vi.stubGlobal('window', host)
    expect(readClassAiConfig()).toEqual(saved)
    const result = await generateClassNotes('老师：今天讲鱼鳃。', '水产生理', saved)
    expect(result).toEqual(SAMPLE)
    expect(seen.request?.url).toBe('https://bridge.test/v1/chat/completions')
    expect(JSON.parse(seen.request!.body).model).toBe('bridge-model')
    expect(typeof seen.request?.token).toBe('number')
  })

  it('原生桥返回 ERR: 时把错误抛给界面', async () => {
    const host: Record<string, unknown> = {
      ZlkAi: {
        getConfig: () => '{}',
        setConfig: () => true,
        request: (_url: string, _body: string, token: number) => {
          (host.__zlkAiCallback as (token: number, text: string) => void)(token, 'ERR:HTTP 401 未授权')
        },
      },
    }
    vi.stubGlobal('window', host)
    await expect(generateClassNotes('老师：测试。', '测试', CONFIG)).rejects.toThrow('HTTP 401')
  })
})

describe('classAi transcript & parsing', () => {
  it('长文稿切片不丢内容、每片不超上限', () => {
    const lines = Array.from({ length: 40 }, (_, index) => `第${index + 1}句：鱼类呼吸系统知识点 ${index + 1}。`)
    const chunks = splitTranscript(lines.join('\n'), 120)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(120)
    const rejoin = chunks.join('\n')
    for (const line of lines) expect(rejoin).toContain(line)
    expect(splitTranscript(' \n\n ', 120)).toEqual([])
  })

  it('超长单行也能按字数切开', () => {
    const chunks = splitTranscript('鱼'.repeat(530), 200)
    expect(chunks.length).toBe(3)
    expect(chunks.join('')).toBe('鱼'.repeat(530))
  })

  it('解析带代码块和尾逗号的模型 JSON', () => {
    expect(parseModelJson('```json\n{"a": [1, 2,],}\n```')).toEqual({ a: [1, 2] })
    expect(parseModelJson('好的：{"summary":"x","examPoints":["y"],"cards":[]} 以上')).toMatchObject({ summary: 'x' })
    expect(() => parseModelJson('不是 JSON')).toThrow('不是有效 JSON')
  })

  it('校验并裁剪模型结果，缺字段时报错', () => {
    expect(normalizeClassNoteResult({ ...SAMPLE, examPoints: ['  考点  ', ''], cards: [...SAMPLE.cards, { question: '', answer: 'x' }] })).toEqual({
      ...SAMPLE,
      examPoints: ['考点'],
    })
    expect(() => normalizeClassNoteResult({ summary: 'x', examPoints: ['y'], cards: [] })).toThrow('缺少摘要、考点或复习卡')
    expect(() => normalizeClassNoteResult(null)).toThrow('格式不对')
  })

  it('Markdown 包含摘要、考点和复习卡', () => {
    const markdown = formatClassNoteMarkdown('水产动物生理学', SAMPLE)
    expect(markdown).toContain('# 水产动物生理学 · 课堂整理')
    expect(markdown).toContain('## 课堂摘要')
    expect(markdown).toContain('- 鳃的基本结构')
    expect(markdown).toContain('### 1. 鱼鳃由哪三部分组成？')
    expect(markdown).toContain('答：鳃弓、鳃耙和鳃丝。')
  })
})

describe('classAi request flow', () => {
  it('短转写单次请求，带 Bearer Key 并返回结构化结果', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => completion(JSON.stringify(SAMPLE)))
    vi.stubGlobal('fetch', fetchMock)
    const progress: string[] = []
    const result = await generateClassNotes('老师：鱼类鳃的基本结构包括鳃弓、鳃耙和鳃丝。', '水产生理', CONFIG, text => progress.push(text))
    expect(result).toEqual(SAMPLE)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://example.test/v1/chat/completions')
    if (!init) throw new Error('missing fetch init')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-local-test')
    const body = JSON.parse(String(init.body))
    expect(body).toMatchObject({ model: 'test-model', temperature: 0.2, max_tokens: 1800, stream: false })
    expect(body.messages[0].content).toContain('只根据课堂转写整理')
    expect(body.messages[1].content).toContain('鱼类鳃的基本结构')
    expect(progress.at(-1)).toContain('解析')
  })

  it('长转写先分段提要再合并，不把全文一次塞进去', async () => {
    const transcript = Array.from({ length: 400 }, (_, index) => `第${index + 1}句：本段讲鳃丝毛细血管与逆流交换机制。`).join('\n')
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      const system = String(body.messages[0].content)
      const content = system.includes('课堂复习助手') ? JSON.stringify(SAMPLE) : `- 分段要点 ${fetchMock.mock.calls.length}`
      return completion(content)
    })
    vi.stubGlobal('fetch', fetchMock)
    const progress: string[] = []
    const result = await generateClassNotes(transcript, '水产生理', CONFIG, text => progress.push(text))
    expect(result).toEqual(SAMPLE)
    const chunkCalls = fetchMock.mock.calls.length - 1
    expect(chunkCalls).toBeGreaterThan(1)
    expect(progress.some(text => text.includes('分段整理 1/'))).toBe(true)
    const lastBody = JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body))
    expect(lastBody.messages[1].content).toContain('【第 1 段】')
    expect(lastBody.messages[1].content.length).toBeLessThan(6000)
  })

  it('HTTP 401 给出检查 Key 的提示', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'invalid api key' } }), { status: 401 })))
    await expect(generateClassNotes('文稿', '课程', CONFIG)).rejects.toThrow('检查 API Key')
  })

  it('模型输出非 JSON 或缺字段时报错，不写坏数据', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => completion('我觉得这节课讲得很好')))
    await expect(generateClassNotes('文稿', '课程', CONFIG)).rejects.toThrow('不是有效 JSON')
    vi.stubGlobal('fetch', vi.fn(async () => completion('{"summary":"只有摘要"}')))
    await expect(generateClassNotes('文稿', '课程', CONFIG)).rejects.toThrow('缺少摘要、考点或复习卡')
  })

  it('空文稿和配置缺失在请求前就拦住', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(generateClassNotes('   ', '课程', CONFIG)).rejects.toThrow('还没有转写文稿')
    await expect(generateClassNotes('文稿', '课程', { ...CONFIG, endpoint: '' })).rejects.toThrow('先填模型接口地址')
    await expect(generateClassNotes('文稿', '课程', { ...CONFIG, model: '' })).rejects.toThrow('先填模型名')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('本机网关（家里电脑）请求自动关思考、限输出；外部服务商不塞这些字段', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value) },
      },
    })
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => completion('好'))
    vi.stubGlobal('fetch', fetchMock)
    writeClassAiConfig({ endpoint: 'http://192.168.1.101:7777/v1', model: 'Qwen4-35B-A3B-Uncensored', apiKey: 'gw-key' })
    await callRawChatCompletion({ messages: [{ role: 'user', content: '你好' }] })
    const localBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
    expect(localBody).toMatchObject({ reasoning_effort: 'none', max_tokens: 2048, stream: false })
    writeClassAiConfig({ endpoint: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'sk-x' })
    await callRawChatCompletion({ messages: [{ role: 'user', content: '你好' }] })
    const cloudBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body))
    expect('reasoning_effort' in cloudBody).toBe(false)
    expect('max_tokens' in cloudBody).toBe(false)
  })

  it('P3 原生流式：正文增量走 __zlkAiChunk，收尾空串拼回整包；turnId 带给原生桥', async () => {
    const seen = { url: '', body: '', token: 0, turnId: '', callId: '' }
    const host: Record<string, unknown> = {
      ZlkAi: {
        getConfig: () => JSON.stringify({ endpoint: 'http://192.168.1.101:7777/v1', model: 'qwen35', apiKey: 'gw' }),
        setConfig: () => true,
        request: (url: string, body: string, token: number, turnId?: string, callId?: string) => {
          seen.url = url; seen.body = body; seen.token = token; seen.turnId = turnId || ''; seen.callId = callId || ''
          setTimeout(() => {
            const chunk = host.__zlkAiChunk as (t: number, payload: string) => void
            chunk(token, '{"choices":[{"delta":{"content":"你"}}]}')
            chunk(token, '{"choices":[{"delta":{"content":"好呀"}}]}')
            ;(host.__zlkAiCallback as (t: number, text: string) => void)(token, '')
          }, 5)
        },
      },
    }
    vi.stubGlobal('window', host)
    const deltas: string[] = []
    const { raw } = await callRawChatCompletion({ messages: [{ role: 'user', content: '你好' }] }, undefined, { onDelta: d => deltas.push(d), turnId: 't-abc123' })
    expect(JSON.parse(seen.body).stream).toBe(true)
    expect(seen.turnId).toBe('t-abc123')
    // 4.4.18：原生桥第 5 个参数必须带 callId，才能和 logcat 的 ZlkTrace 对上
    expect(seen.callId).toMatch(/^c[0-9a-z]{9,}$/)
    expect(deltas).toEqual(['你', '好呀'])
    expect(JSON.parse(raw).choices[0].message.content).toBe('你好呀')
  })

  it('P3 桌面 fetch 流式：SSE 逐行解析并回调增量；X-Zlk-Turn 进请求头', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value) },
      },
    })
    const sse = 'data: {"choices":[{"delta":{"content":"甲"}}]}\n\ndata: {"choices":[{"delta":{"content":"乙"}}]}\n\ndata: [DONE]\n\n'
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } }))
    vi.stubGlobal('fetch', fetchMock)
    writeClassAiConfig({ endpoint: 'http://127.0.0.1:7777/v1', model: 'qwen35', apiKey: 'gw-key' })
    const deltas: string[] = []
    const { raw } = await callRawChatCompletion({ messages: [{ role: 'user', content: '你好' }] }, undefined, { onDelta: d => deltas.push(d), turnId: 't-xyz' })
    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>
    expect(headers['X-Zlk-Turn']).toBe('t-xyz')
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).stream).toBe(true)
    expect(deltas).toEqual(['甲', '乙'])
    expect(JSON.parse(raw).choices[0].message.content).toBe('甲乙')
  })

  it('4.4.19 见到 [DONE] 就收尾，不等服务器关连接', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value) },
      },
    })
    const enc = new TextEncoder()
    let cancelled = false
    // 模拟隧道：发完 [DONE] 后连接一直挂着不关
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"好"}}]}\n\n'))
        controller.enqueue(enc.encode('data: [DONE]\n\n'))
      },
      pull() { return new Promise<void>(() => { /* 永不结束 */ }) },
      cancel() { cancelled = true },
    })
    const fetchMock = vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }))
    vi.stubGlobal('fetch', fetchMock)
    writeClassAiConfig({ endpoint: 'http://127.0.0.1:7777/v1', model: 'qwen35', apiKey: 'gw-key' })
    const deltas: string[] = []
    const { raw } = await callRawChatCompletion({ messages: [{ role: 'user', content: '你好' }] }, undefined, { onDelta: d => deltas.push(d) })
    expect(deltas).toEqual(['好'])
    expect(JSON.parse(raw).choices[0].message.content).toBe('好')
    // 提前收尾要把底层流放掉，不能干等 EOF
    expect(cancelled).toBe(true)
  })

  it('P2 原生 GET：走 ZlkAi.get 并回调取回轮次存档', async () => {
    const host: Record<string, unknown> = {
      ZlkAi: {
        getConfig: () => JSON.stringify({ endpoint: 'http://192.168.1.101:7777/v1', model: 'qwen35', apiKey: 'gw' }),
        setConfig: () => true,
        request: () => {},
        get: (url: string, token: number) => {
          expect(url).toBe('http://192.168.1.101:7777/agent/turn/t-abc')
          setTimeout(() => (host.__zlkAiCallback as (t: number, text: string) => void)(token, '{"id":"t-abc","status":"done","text":"答案"}'), 5)
        },
      },
    }
    vi.stubGlobal('window', host)
    const record = await fetchTurnRecord('http://192.168.1.101:7777/v1', 't-abc')
    expect(record).toEqual({ id: 't-abc', status: 'done', text: '答案' })
  })
})

describe('4.4.23 选路：不再探活，配置入口直发，换路交给原生候选顺序', () => {
  function gatewayHost(initial: { endpoint: string; model: string; apiKey: string }) {
    const calls = { setConfig: [] as string[], getUrls: [] as string[], requestUrls: [] as string[] }
    const saved = { ...initial }
    const host: Record<string, unknown> = {
      ZlkAi: {
        getConfig: () => JSON.stringify(saved),
        setConfig: (json: string) => { calls.setConfig.push(json); Object.assign(saved, JSON.parse(json)); return true },
        request: (url: string, _body: string, token: number) => {
          calls.requestUrls.push(url)
          setTimeout(() => (host.__zlkAiCallback as (t: number, text: string) => void)(token, JSON.stringify({ choices: [{ message: { content: '好' } }] })), 5)
        },
        get: (url: string, token: number) => {
          calls.getUrls.push(url)
          setTimeout(() => (host.__zlkAiCallback as (t: number, text: string) => void)(token, JSON.stringify({ object: 'list', entry: 'lan', data: [] })), 5)
        },
      },
    }
    vi.stubGlobal('window', host)
    return { calls, saved }
  }

  it('配置是局域网「自动」入口时直接发局域网，不再额外探活 /v1/models（4.4.22 探活超时就锁死公网）', async () => {
    const { calls, saved } = gatewayHost({ endpoint: LOCAL_GATEWAY_LAN_ENDPOINT, model: 'qwen35', apiKey: 'gw' })
    await callRawChatCompletion({ messages: [{ role: 'user', content: '你好' }] })
    expect(calls.requestUrls[0]).toBe('http://192.168.1.101:7777/v1/chat/completions')
    expect(calls.getUrls).toEqual([])
    expect(saved.endpoint).toBe(LOCAL_GATEWAY_LAN_ENDPOINT)
    expect(calls.setConfig).toEqual([])
  })

  it('配置里是旧公网地址也照原样发，不探活、不写回配置', async () => {
    const { calls, saved } = gatewayHost({ endpoint: LOCAL_GATEWAY_PUBLIC_ENDPOINT, model: 'qwen35', apiKey: 'gw' })
    await callRawChatCompletion({ messages: [{ role: 'user', content: '你好' }] })
    expect(calls.requestUrls[0]).toBe('https://aijiayouzhan.com/v1/chat/completions')
    expect(calls.getUrls).toEqual([])
    expect(saved.endpoint).toBe(LOCAL_GATEWAY_PUBLIC_ENDPOINT)
    expect(calls.setConfig).toEqual([])
  })
})