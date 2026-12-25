import { describe, expect, it, vi } from 'vitest'
import { runAgentTurn, tryLocalShortcut } from './agentLoop'
import { ApprovalGate } from './approvalGate'
import type { ModelReply, ModelRequestFn } from './modelClient'
import { buildDeadlineRadar } from './deadlineRadar'
import { MemoryStore, type MemoryItem } from './memoryStore'
import type { ToolContext } from './tools'

function makeCtx() {
  let todos: { id: string; title: string; due?: string; done: boolean; createdAt?: number }[] = []
  const ctx: ToolContext = {
    now: () => new Date('2026-12-23T12:00:00'),
    todos: { list: () => todos, save: next => { todos = next } },
    exams: { list: () => [], save: () => true },
    courses: { list: () => [] },
    notes: { list: async () => [], create: async () => 'n1' },
    materials: { list: async () => [] },
    ledger: { list: () => [], add: entry => ({ ...entry, id: 'l1' }) },
    customDeadlines: { list: () => [], save: () => {} },
    reviews: { dueCount: async () => 0, totalCount: async () => 0 },
    memory: {
      recall: async () => [],
      list: () => [],
      remember: async content => ({ id: 'm-new', content }),
      forget: async () => {},
    },
    radar: () => buildDeadlineRadar({ exams: [], todos, countdowns: [], custom: [], keqing: [], reviewDueCount: 0 }, new Date('2026-12-23T12:00:00')),
  }
  return ctx
}

const call = (id: string, name: string, args: unknown): ModelReply => ({
  content: '',
  toolCalls: [{ id, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) }],
})
const textReply = (text: string): ModelReply => ({ content: text, toolCalls: [] })

describe('agentLoop（3.5 Agent 多轮工具循环安全与韧性）', () => {
  it('read 工具免确认直跑；write 拒绝后无副作用且循环继续收尾', async () => {
    const ctx = makeCtx()
    const gate = new ApprovalGate()
    const approve = vi.fn(async () => 'deny' as const)
    const mockModel: ModelRequestFn = vi.fn()
      .mockResolvedValueOnce(call('c1', 'list_todos', {}))
      .mockResolvedValueOnce(call('c2', 'add_todo', { title: '偷偷加一条' }))
      .mockResolvedValueOnce(textReply('你拒绝了新建待办，我没有执行任何修改。'))

    const result = await runAgentTurn({ userText: '帮我处理待办', history: [], ctx, gate, requestModel: mockModel, approve })
    expect(result.stopReason).toBe('completed')
    expect(ctx.todos.list()).toHaveLength(0) // 拒绝无副作用
    expect(approve).toHaveBeenCalledTimes(1) // read 免确认
    expect(result.toolTrace[0]).toMatchObject({ name: 'list_todos', ok: true })
    expect(result.replyText).toContain('没有执行')
  })

  it('session 放行只问一次；external 传 session 也会每次再问', async () => {
    const ctx = makeCtx()
    const gate = new ApprovalGate()
    ctx.publishCloudPost = vi.fn(async input => `https://cloud.test/post/${input.title}`)

    // 同一批返回两个 write 调用 + 下轮两个 external 调用
    const mockModel: ModelRequestFn = vi.fn()
      .mockResolvedValueOnce({ content: '', toolCalls: [
        { id: 'w1', name: 'add_todo', arguments: '{"title":"第一件"}' },
        { id: 'w2', name: 'add_todo', arguments: '{"title":"第二件"}' },
      ] })
      .mockResolvedValueOnce({ content: '', toolCalls: [
        { id: 'e1', name: 'publish_cloud_post', arguments: '{"title":"帖1","body":"正文"}' },
        { id: 'e2', name: 'publish_cloud_post', arguments: '{"title":"帖2","body":"正文"}' },
      ] })
      .mockResolvedValueOnce(textReply('全部完成'))

    // external 即便用户点了 session（前端甚至不该提供此按钮，这里模拟恶意/误传），gate 降级 once，两个帖子都弹确认
    const approve = vi.fn(async () => 'session' as const)
    const result = await runAgentTurn({ userText: '做这些', history: [], ctx, gate, requestModel: mockModel, approve })
    expect(result.stopReason).toBe('completed')
    expect(ctx.todos.list()).toHaveLength(2)
    expect(approve).toHaveBeenCalledTimes(3) // 1 次 write session + 2 次 external
    expect(ctx.publishCloudPost).toHaveBeenCalledTimes(2)
  })

  it('挂起审批期间点取消（gate.cancel），未落定的操作立即中止且绝不执行', async () => {
    const ctx = makeCtx()
    const gate = new ApprovalGate()
    let approveSettledLater!: (d: 'once') => void
    const hangingApprove = vi.fn(() => new Promise<'once'>(resolve => { approveSettledLater = resolve }))

    const mockModel: ModelRequestFn = vi.fn().mockResolvedValueOnce(call('w1', 'add_todo', { title: '危险延迟写入' }))
    const pending = runAgentTurn({ userText: '加待办', history: [], ctx, gate, requestModel: mockModel, approve: hangingApprove })

    // 等审批挂起起来后取消
    await new Promise(r => setTimeout(r, 10))
    gate.cancel()
    const result = await pending
    expect(result.stopReason).toBe('cancelled')
    expect(ctx.todos.list()).toHaveLength(0)
    // 即便旧的按钮回调晚到也不该改变结果
    approveSettledLater('once')
  })

  it('无模型 Key 的本地直答：截止雷达 / 今日课表 / 未完成待办 / 资料库真题直读都能命中', async () => {
    const base = makeCtx()
    const ctx: ToolContext = {
      ...base,
      now: () => new Date(2026, 11, 23, 10, 0, 0), // 周三，第 17 周
      courses: {
        list: () => [
          { name: '水产养殖学', weekday: 3, startSlot: 3, endSlot: 4, room: '三教B201', teacher: '张老师', weeks: [17] },
          { name: '单周才上的课', weekday: 3, startSlot: 7, endSlot: 8, weeks: [1] },
        ],
        termStart: () => '2026-08-31',
        totalWeeks: () => 18,
      },
      todos: {
        list: () => [
          { id: 't1', title: '交实验报告', due: '2026-12-25', done: false },
          { id: 't2', title: '买课本', done: true },
        ],
        save: () => {},
      },
      materials: { list: async () => [{ id: 'm1', title: '水产养殖学真题（2025）', course: '水产养殖学', fileName: '真题.pdf' }] },
      readMaterial: async () => ({ title: '水产养殖学真题（2025）', pages: 6, text: '[第1页] 一、名词解释……'.repeat(30) }),
      radar: () => [{
        id: 'todo-t1', source: 'todo', refId: 't1', title: '交实验报告', dueDate: '2026-12-25',
        dueMinutes: 1439, dueAt: 0, daysLeft: 2, overdue: false, risk: 'high',
      }],
    }
    const radarText = await tryLocalShortcut('未来45天有什么截止？', ctx)
    expect(radarText).toContain('近期截止雷达')
    expect(radarText).toContain('交实验报告')
    const courseText = await tryLocalShortcut('今天有什么课？', ctx)
    expect(courseText).toContain('水产养殖学')
    expect(courseText).toContain('第 17 周')
    expect(courseText).not.toContain('单周才上的课')
    const todoText = await tryLocalShortcut('我有哪些没做完的待办？', ctx)
    expect(todoText).toContain('交实验报告')
    expect(todoText).toContain('剩 2 天')
    expect(todoText).not.toContain('买课本')
    const libText = await tryLocalShortcut('帮我读资料库里的真题并分析重点题型', ctx)
    expect(libText).toContain('水产养殖学真题（2025）')
    expect(libText).toContain('不能自动总结重点题型')
    // 与本地快捷无关的句子仍交给模型
    expect(await tryLocalShortcut('你好呀', ctx)).toBeNull()
  })

  it('重复 tool_call_id + 同参只执行一次副作用（幂等表）', async () => {
    const ctx = makeCtx()
    const gate = new ApprovalGate()
    const mockModel: ModelRequestFn = vi.fn()
      .mockResolvedValueOnce({ content: '', toolCalls: [
        { id: 'dup-1', name: 'add_todo', arguments: '{"title":"只加一次"}' },
        { id: 'dup-1', name: 'add_todo', arguments: '{"title":"只加一次"}' },
      ] })
      .mockResolvedValueOnce(textReply('已加'))
    const result = await runAgentTurn({ userText: '加一次', history: [], ctx, gate, requestModel: mockModel, approve: async () => 'once' })
    expect(result.stopReason).toBe('completed')
    expect(ctx.todos.list()).toHaveLength(1)
  })

  it('死循环调用相同工具触发循环守卫：先警告后叫停并 closeout 收尾', async () => {
    const ctx = makeCtx()
    const gate = new ApprovalGate()
    let calls = 0
    const mockModel: ModelRequestFn = async (_messages, tools) => {
      calls += 1
      if (tools && tools.length) return call(`loop-${calls}`, 'list_todos', {})
      return textReply('已根据当前信息给你总结，不再调用工具。')
    }
    const result = await runAgentTurn({ userText: '刷待办', history: [], ctx, gate, requestModel: mockModel, approve: async () => 'once' })
    expect(result.stopReason).toBe('loop_guard')
    expect(result.replyText).toContain('总结')
    expect(calls).toBeLessThanOrEqual(10) // 6 次 motif + 1 次 closeout = 7，绝不会跑满 10 步空转
  })

  it('上下文超长时自动狠压重发一次后恢复', async () => {
    const ctx = makeCtx()
    const gate = new ApprovalGate()
    // 塞一条很长的历史 tool 结果让狠压确实能把字符数变小
    const history = [
      { role: 'user' as const, content: '之前的记录' },
      { role: 'assistant' as const, content: '', tool_calls: [{ id: 'h1', type: 'function' as const, function: { name: 'search_library', arguments: '{}' } }] },
      { role: 'tool' as const, tool_call_id: 'h1', content: '很长的资料正文'.repeat(800) },
    ]
    const mockModel: ModelRequestFn = vi.fn()
      .mockRejectedValueOnce(new Error('HTTP 400: This model maximum context length is 8192 tokens'))
      .mockResolvedValueOnce(textReply('折叠后成功回答你'))
    const result = await runAgentTurn({ userText: '继续', history, ctx, gate, requestModel: mockModel, approve: async () => 'once' })
    expect(result.stopReason).toBe('completed')
    expect(result.replyText).toContain('折叠后成功')
    expect(mockModel).toHaveBeenCalledTimes(2)
  })

  it('坏 JSON 参数不执行工具且把错误回给模型自纠；记忆工具透明回执', async () => {
    const ctx = makeCtx()
    const gate = new ApprovalGate()
    let items: MemoryItem[] = []
    const memoryStore = new MemoryStore({
      persistence: { load: async () => items, save: async next => { items = next } },
      idGen: () => `mem-${items.length + 1}`,
    })
    ctx.memory = {
      recall: async (q, limit) => memoryStore.recall(q, limit).map(m => ({ id: m.id, content: m.content, kind: m.kind })),
      list: () => memoryStore.list().map(m => ({ id: m.id, content: m.content, kind: m.kind })),
      remember: async (content, kind) => {
        const { item } = await memoryStore.add({ content, kind, source: { type: 'user_said', quote: content, atMs: Date.now() }, userAsked: true })
        return { id: item.id, content: item.content }
      },
      forget: async id => { await memoryStore.forget(id) },
    }

    const mockModel: ModelRequestFn = vi.fn()
      .mockResolvedValueOnce(call('bad1', 'add_todo', '{not valid json'))
      .mockResolvedValueOnce(call('mem1', 'remember_fact', { content: '用户喜欢睡前复盘 20 分钟' }))
      .mockResolvedValueOnce(textReply('已记住你的复盘习惯'))

    const result = await runAgentTurn({ userText: '记住我睡前复盘20分钟', history: [], ctx, gate, requestModel: mockModel, approve: async () => 'once', memoryStore })
    expect(result.stopReason).toBe('completed')
    expect(ctx.todos.list()).toHaveLength(0) // 坏 JSON 未写入
    expect(result.wroteMemories.length).toBe(1)
    expect(result.wroteMemories[0].content).toContain('复盘')
    expect(items).toHaveLength(1)
  })
})
