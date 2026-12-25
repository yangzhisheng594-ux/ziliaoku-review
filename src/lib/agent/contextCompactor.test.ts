import { describe, expect, it } from 'vitest'
import {
  foldMessages, INITIAL_COMPACTION_STATE, planOverflowRetry, recordCompactionSent, trimHistoryKeepingPairs,
  ToolLoopGuard, type ChatMessage,
} from './contextCompactor'

function makeLongHistory(): ChatMessage[] {
  const msgs: ChatMessage[] = [{ role: 'system', content: '你是学习助手' }]
  for (let i = 0; i < 12; i += 1) {
    msgs.push({
      role: 'assistant', content: i % 2 === 0 ? `中间回复 ${i} `.repeat(60) : null,
      tool_calls: [{ id: `c${i}`, type: 'function', function: { name: 'search_library', arguments: '{"q":"高数"}' } }],
    })
    msgs.push({ role: 'tool', tool_call_id: `c${i}`, name: 'search_library', content: `结果 ${i} ` + '很长的内容'.repeat(300) })
  }
  msgs.push({ role: 'user', content: '继续' })
  return msgs
}

describe('contextCompactor + loopGuard（学 Mika CompactionPolicy / EachLoopDetector）', () => {
  it('折叠旧工具结果但完整保留 tool_calls 与 tool 配对，最近保护窗不动', () => {
    const history = makeLongHistory()
    const { messages, folded } = foldMessages(history, { keepRecentMessages: 4 })
    expect(folded).toBeGreaterThan(0)
    expect(messages).toHaveLength(history.length)
    expect(messages[0]).toEqual(history[0])
    const ids = messages.filter(m => m.role === 'tool').map(m => m.tool_call_id)
    expect(ids).toEqual(history.filter(m => m.role === 'tool').map(m => m.tool_call_id))
    expect(messages[messages.length - 1].content).toBe('继续')
  })

  it('压缩事件只在折叠数或力度变化时上报；overflow 最多重发一次且必须更小', () => {
    const history = makeLongHistory()
    const s1 = recordCompactionSent(INITIAL_COMPACTION_STATE, 8)
    expect(s1.shouldReport).toBe(true)
    const s2 = recordCompactionSent(s1.state, 8)
    expect(s2.shouldReport).toBe(false)
    const r1 = planOverflowRetry(s1.state, false, history)
    expect(r1.retry).not.toBeNull()
    expect(r1.state.aggressive).toBe(true)
    const r2 = planOverflowRetry(r1.state, true, history)
    expect(r2.retry).toBeNull()
    // 极短历史狠压也不变小时不重发
    const tiny: ChatMessage[] = [{ role: 'user', content: 'hi' }]
    expect(planOverflowRetry(INITIAL_COMPACTION_STATE, false, tiny).retry).toBeNull()
  })

  it('ToolLoopGuard 识别周期为 1 与周期为 2 的重复调用：先警告后叫停', () => {
    const guard = new ToolLoopGuard()
    expect(guard.feed('search', '{"q":"a"}').shouldWarn).toBe(false)
    expect(guard.feed('search', '{"q":"a"}').shouldWarn).toBe(false)
    expect(guard.feed('search', '{"q":"a"}').shouldWarn).toBe(true)
    expect(guard.feed('search', '{"q":"a"}').shouldStop).toBe(true)

    const ab = new ToolLoopGuard()
    let warn = false, stop = false
    const seq = ['a', 'b', 'a', 'b', 'a', 'b', 'a', 'b']
    for (const ch of seq) {
      const r = ab.feed(ch, '{}')
      warn = warn || r.shouldWarn
      stop = stop || r.shouldStop
    }
    expect(warn).toBe(true)
    expect(stop).toBe(true)
  })

  describe('trimHistoryKeepingPairs：裁剪不切断 tool 配对、不留孤儿 tool', () => {
    it('剔除最前面无主的孤儿 tool，且滤掉 system', () => {
      const out = trimHistoryKeepingPairs([
        { role: 'tool', tool_call_id: 'orphan', content: 'x' },
        { role: 'user', content: '继续' },
      ] as ChatMessage[])
      expect(out.map(m => m.role)).toEqual(['user'])
      expect(out.some(m => m.role === 'system')).toBe(false)
    })

    it('淘汰旧组时，tool_calls 组连同它的 tool 应答一起保留或一起淘汰', () => {
      const msgs: ChatMessage[] = []
      for (let i = 0; i < 30; i++) {
        if (i % 3 === 0) {
          msgs.push({ role: 'assistant', content: '', tool_calls: [{ id: `c${i}`, type: 'function', function: { name: 'f', arguments: '{}' } }] } as unknown as ChatMessage)
          msgs.push({ role: 'tool', tool_call_id: `c${i}`, content: `r${i}` } as unknown as ChatMessage)
        } else {
          msgs.push({ role: 'user', content: `m${i}` } as unknown as ChatMessage)
        }
      }
      const out = trimHistoryKeepingPairs(msgs, 12)
      expect(out.length).toBeLessThanOrEqual(12)
      expect(out[0].role).not.toBe('tool')
      const callIds = out.filter(m => m.role === 'assistant').flatMap(m => (m.tool_calls ?? []).map(t => t.id))
      const answerIds = out.filter(m => m.role === 'tool').map(m => m.tool_call_id)
      expect(callIds.sort()).toEqual(answerIds.sort())
    })

    it('只剩单个超长工具调用组时整组保留，绝不切出孤儿 tool（并行 40 个工具也不 400）', () => {
      const calls = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, type: 'function' as const, function: { name: 'search_library', arguments: '{}' } }))
      const msgs: ChatMessage[] = [
        { role: 'user', content: '一次查很多' },
        { role: 'assistant', content: '', tool_calls: calls },
        ...calls.map(c => ({ role: 'tool' as const, tool_call_id: c.id, content: `r-${c.id}` })),
      ]
      const out = trimHistoryKeepingPairs(msgs, 10)
      expect(out[0].role).toBe('assistant')
      expect(out[0].tool_calls?.length).toBe(40)
      expect(out.length).toBe(41)
      const callIds = (out[0].tool_calls ?? []).map(t => t.id).sort()
      const answerIds = out.filter(m => m.role === 'tool').map(m => String(m.tool_call_id)).sort()
      expect(callIds).toEqual(answerIds)
    })

    it('尾部 tool_calls 没被应答（用户中途停止）的残缺组直接剔除，防下轮上游 400', () => {
      const out = trimHistoryKeepingPairs([
        { role: 'user', content: '查课表' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'unfinished', type: 'function', function: { name: 'timetable', arguments: '{}' } }] },
        { role: 'user', content: '算了，换个问题' },
      ] as unknown as ChatMessage[])
      expect(out.map(m => m.content)).toEqual(['查课表', '算了，换个问题'])
    })
  })
})
