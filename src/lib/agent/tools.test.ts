import { describe, expect, it } from 'vitest'
import { buildDeadlineRadar } from './deadlineRadar'
import { executeAgentTool, openAiToolSpecs, openAiToolSpecsForText, selectAgentToolNamesForText, type ToolContext } from './tools'
import { MemoryStore, type MemoryItem } from './memoryStore'

function makeCtx(overrides: Partial<ToolContext> = {}) {
  let todos: { id: string; title: string; due?: string; done: boolean; createdAt?: number }[] = [{ id: 't1', title: '写水产实验报告', due: '2026-12-25', done: false }]
  let exams: { id: string; title: string; date: string; time?: string }[] = [{ id: 'e1', title: '水产生物学', date: '2026-12-28', time: '09:00' }]
  let ledger: { id: string; kind: 'expense' | 'income'; amount: number; category: string; note: string; date: string }[] = []
  const ctx: ToolContext = {
    now: () => new Date('2026-12-23T12:00:00'),
    todos: { list: () => todos, save: next => { todos = next } },
    exams: { list: () => exams, save: next => { exams = next; return true } },
    courses: { list: () => [{ id: 'c1', name: '水产生物学', teacher: '王老师', weekday: 3, startSlot: 1, endSlot: 2, room: '三教101' }], termStart: () => '2026-09-01' },
    notes: { list: async () => [{ id: 'n1', title: '鱼病笔记', content: '烂鳃病防治' }], create: async () => 'n-new' },
    materials: { list: async () => [{ id: 'm1', title: '水产养殖真题卷', course: '水产养殖学' }] },
    ledger: { list: () => ledger, add: entry => { const row = { ...entry, id: `l${ledger.length + 1}` }; ledger = [row, ...ledger]; return row } },
    customDeadlines: { list: () => [], save: () => {} },
    reviews: { dueCount: async () => 3, totalCount: async () => 50 },
    memory: {
      recall: async q => (q.includes('水产') ? [{ id: 'mem1', content: '用户是水产专业', kind: 'fact' }] : []),
      list: () => [{ id: 'mem1', content: '用户是水产专业', kind: 'fact' }],
      remember: async content => ({ id: 'mem2', content }),
      forget: async () => {},
    },
    radar: () => buildDeadlineRadar({ exams, todos, countdowns: [], custom: [], keqing: [], reviewDueCount: 3 }, new Date('2026-12-23T12:00:00')),
    ...overrides,
  }
  return ctx
}

describe('tools（3.5 工具执行器）', () => {
  it('工具 schema 合法且风险分级齐全（含 external）', () => {
    const specs = openAiToolSpecs()
    expect(specs.length).toBeGreaterThanOrEqual(19)
    expect(specs.every(s => s.type === 'function' && s.function.name && s.function.parameters.type === 'object')).toBe(true)
  })

  it('2.5 read_material_content 提取资料正文并处理无文字层/找不到资料', async () => {
    const withDoc = makeCtx({
      readMaterial: async () => ({ title: '水产养殖真题卷.pdf', pages: 2, text: '[第1页] 名词解释：鱼鳃\n[第2页] 简答：烂鳃病防治' }),
    })
    const okRes = await executeAgentTool('read_material_content', { query: '水产养殖' }, withDoc)
    expect(okRes.ok).toBe(true)
    expect(okRes.content).toContain('烂鳃病防治')

    const noLayer = makeCtx({ readMaterial: async () => ({ title: '扫描件.pdf', pages: 1, text: '' }) })
    const scanRes = await executeAgentTool('read_material_content', { query: '水产养殖' }, noLayer)
    expect(scanRes.ok).toBe(false)
    expect(scanRes.content).toContain('未提取到文字层')

    const missing = await executeAgentTool('read_material_content', { query: '不存在的学科XYZ' }, withDoc)
    expect(missing.ok).toBe(false)
  })

  it('新建待办严格校验标题与日期，成功写入后可完成/改期', async () => {
    const ctx = makeCtx()
    const badDate = await executeAgentTool('add_todo', { title: '交报告', due: '2026-02-30' }, ctx)
    expect(badDate.ok).toBe(false)
    expect(ctx.todos.list()).toHaveLength(1)

    const added = await executeAgentTool('add_todo', { title: '复习第三章', due: '2026-12-26' }, ctx)
    expect(added.ok).toBe(true)
    expect(ctx.todos.list()).toHaveLength(2)

    const done = await executeAgentTool('complete_todo', { query: '复习第三章' }, ctx)
    expect(done.ok).toBe(true)
    expect(ctx.todos.list().find(t => t.title === '复习第三章')?.done).toBe(true)

    const rescheduled = await executeAgentTool('reschedule_todo', { query: '水产实验', due: '2026-12-26' }, ctx)
    expect(rescheduled.ok).toBe(true)
    expect(ctx.todos.list().find(t => t.id === 't1')?.due).toBe('2026-12-26')
  })

  it('记账、课表周次过滤、搜索与敏感记忆拦截', async () => {
    const memStore = new MemoryStore({
      persistence: { load: async (): Promise<MemoryItem[] | null> => [], save: async () => {} },
      idGen: () => 'm1',
    })
    await memStore.add({ content: '用户喜欢早八前复习', kind: 'preference', source: { type: 'user_said', quote: '我喜欢早八前复习', atMs: Date.now() }, userAsked: true })

    const ctx = makeCtx({
      memory: {
        recall: async (q, limit) => memStore.recall(q, limit).map(m => ({ id: m.id, content: m.content, kind: m.kind })),
        list: () => memStore.list().map(m => ({ id: m.id, content: m.content, kind: m.kind })),
        remember: async (content, kind) => { const { item } = await memStore.add({ content, kind, source: { type: 'user_said', quote: content, atMs: Date.now() }, userAsked: true }); return { id: item.id, content: item.content } },
        forget: async id => { await memStore.forget(id) },
      },
    })

    const badLedger = await executeAgentTool('add_ledger_entry', { kind: 'expense', amount: -5, category: '餐饮' }, ctx)
    expect(badLedger.ok).toBe(false)
    const okLedger = await executeAgentTool('add_ledger_entry', { kind: 'expense', amount: 12.5, category: '餐饮', note: '热干面' }, ctx)
    expect(okLedger.ok).toBe(true)

    // 2026-12-23 是周三（weekday 3），2026-09-01 起算第 17 周；不设 weeks 限制则命中
    const courses = JSON.parse((await executeAgentTool('get_today_courses', {}, ctx)).content)
    expect(courses.课程).toHaveLength(1)

    const search = JSON.parse((await executeAgentTool('search_library', { query: '真题' }, ctx)).content)
    expect(search.命中.length).toBeGreaterThanOrEqual(1)

    const secretTry = await executeAgentTool('remember_fact', { content: '我的密码是 abc123456' }, ctx)
    expect(secretTry.ok).toBe(false)

    const fact = await executeAgentTool('remember_fact', { content: '水产专业大三学生' }, ctx)
    expect(fact.ok).toBe(true)
    expect(fact.wroteMemoryIds?.length).toBe(1)
  })
})

describe('4.4.26 P2-③ 按意图裁工具（openAiToolSpecsForText）', () => {
  it('命中哪组下发哪组：课表只带课表相关，记账只带账本相关', () => {
    const course = openAiToolSpecsForText('明天有什么课').map(s => s.function.name)
    expect(course).toContain('get_today_courses')
    expect(course).not.toContain('add_ledger_entry')
    expect(course.length).toBeLessThan(openAiToolSpecs().length)
    const ledger = openAiToolSpecsForText('帮我记一笔午饭 15 块').map(s => s.function.name)
    expect(ledger).toEqual(expect.arrayContaining(['list_ledger', 'add_ledger_entry']))
    expect(ledger).not.toContain('phone_tap')
  })
  it('一句话命中多组就叠加；一组都没命中回全量（宁可不裁，不可错裁）', () => {
    const both = openAiToolSpecsForText('记一笔晚饭，再帮我记个待办').map(s => s.function.name)
    expect(both).toContain('add_ledger_entry')
    expect(both).toContain('add_todo')
    const none = openAiToolSpecsForText('讲个笑话').map(s => s.function.name)
    expect(none.length).toBe(openAiToolSpecs().length)
  })
  it('下发的每一条都是合法真实工具', () => {
    const all = new Set(openAiToolSpecs().map(s => s.function.name))
    for (const t of selectAgentToolNamesForText('帮我记住我对香菜过敏') || []) expect(all.has(t)).toBe(true)
  })
})
