import { describe, expect, it } from 'vitest'
import { SseChatAccumulator } from './sseChat'

describe('SseChatAccumulator（P3 真流式累积器）', () => {
  it('正文增量逐段吐出并累积成完整回复；[DONE] 标记结束', () => {
    const acc = new SseChatAccumulator()
    expect(acc.feed('{"choices":[{"delta":{"role":"assistant"}}]}')).toBe('')
    expect(acc.feed('{"choices":[{"delta":{"content":"你"}}]}')).toBe('你')
    expect(acc.feed('{"choices":[{"delta":{"content":"好呀"}}]}')).toBe('好呀')
    expect(acc.feed('[DONE]')).toBe('')
    expect(acc.isDone).toBe(true)
    expect(acc.streamedText).toBe('你好呀')
    expect(JSON.parse(acc.toCompletionJson())).toEqual({ choices: [{ message: { role: 'assistant', content: '你好呀' } }] })
  })

  it('工具调用分片（id/name 在首片，arguments 跨多片）能拼回完整 tool_calls', () => {
    const acc = new SseChatAccumulator()
    acc.feed('{"choices":[{"delta":{"content":"","tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"add_todo","arguments":"{\\"ti"}}]}}]}')
    acc.feed('{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"tle\\":\\"交作业\\"}"}}]}}]}')
    acc.feed('{"choices":[{"delta":{},"finish_reason":"tool_calls"}]}')
    const msg = JSON.parse(acc.toCompletionJson()).choices[0].message
    expect(msg.tool_calls).toEqual([{ id: 'call_1', type: 'function', function: { name: 'add_todo', arguments: '{"title":"交作业"}' } }])
  })

  it('两个工具调用并行分片按 index 各归各', () => {
    const acc = new SseChatAccumulator()
    acc.feed('{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"list_todos","arguments":"{}"}}]}}]}')
    acc.feed('{"choices":[{"delta":{"tool_calls":[{"index":1,"id":"b","function":{"name":"get_review_stats","arguments":"{\\"x\\":"}}]}}]}')
    acc.feed('{"choices":[{"delta":{"tool_calls":[{"index":1,"function":{"arguments":"1}"}}]}}]}')
    const calls = JSON.parse(acc.toCompletionJson()).choices[0].message.tool_calls
    expect(calls.map((c: { function: { name: string; arguments: string } }) => `${c.function.name}${c.function.arguments}`)).toEqual(['list_todos{}', 'get_review_stats{"x":1}'])
  })

  it('流里夹报错事件或坏 JSON 不崩：报错收尾时抛出，坏增量直接忽略', () => {
    const acc = new SseChatAccumulator()
    expect(acc.feed('not json at all')).toBe('')
    expect(acc.feed('{"choices":[{"delta":{"content":"半句"}}]}')).toBe('半句')
    acc.feed('{"error":{"message":"context length exceeded","code":"ctx"}}')
    expect(() => acc.toCompletionJson()).toThrow(/模型接口报错：context length exceeded \(ctx\)/)
  })

  it('content 是数组分片时也能拼', () => {
    const acc = new SseChatAccumulator()
    expect(acc.feed('{"choices":[{"delta":{"content":[{"type":"text","text":"甲"}]}}]}')).toBe('甲')
  })
})