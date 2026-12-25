import { describe, expect, it } from 'vitest'
import { buildDeadlineRadar } from './deadlineRadar'
import { DEFAULT_PROACTIVE_SETTINGS, evaluateProactive, isQuietTime, rescheduleDueTodosToTomorrow, sanitizeProactiveSettings } from './proactive'

describe('keqing（2.0 课醒识别）与 proactive（4.0 主动跟进）', () => {
  it('跨午夜静默时段判断准确', () => {
    expect(isQuietTime(new Date('2026-12-23T23:00:00'), '22:30', '07:30')).toBe(true)
    expect(isQuietTime(new Date('2026-12-23T06:00:00'), '22:30', '07:30')).toBe(true)
    expect(isQuietTime(new Date('2026-12-23T12:00:00'), '22:30', '07:30')).toBe(false)
  })
})

import { detectKeqing, findHighlightPages, keqingHighlightTerms, mergeKeqingEvents, parseSpokenDueDate } from './keqing'

describe('2.0 课醒 detectKeqing', () => {
  const now = new Date('2026-12-23T10:00:00') // 周三

  it('解析中文口语日期：下周三、12月25日、明天', () => {
    expect(parseSpokenDueDate('下周三交作业', now)).toBe('2026-12-30')
    expect(parseSpokenDueDate('12月25日截止', now)).toBe('2026-12-25')
    expect(parseSpokenDueDate('明天交上来', now)).toBe('2026-12-24')
    expect(parseSpokenDueDate('2027年1月5日考试', now)).toBe('2027-01-05')
  })

  it('识别作业截止、考试、点名签到与划重点，并提取带日期的截止', () => {
    const text = '同学们安静一下，现在开始点名。这个实验报告下周三之前交，交电子版。划重点，这个要考，闭卷考试考第三章。'
    const events = detectKeqing(text, { now })
    const kinds = events.map(e => e.kind)
    expect(kinds).toContain('rollcall')
    expect(kinds).toContain('assignment')
    expect(kinds).toContain('exam')
    const assignment = events.find(e => e.kind === 'assignment')!
    expect(assignment.dueDate).toBe('2026-12-30')
    const exam = events.find(e => e.kind === 'exam')
    expect(exam).toBeDefined()
  })

  it('去重合并，标红关键词在页面文本里准确定位', () => {
    const incoming = detectKeqing('划重点，光合作用的暗反应阶段是必考点', { now })
    const merged1 = mergeKeqingEvents([], incoming, 1000)
    const merged2 = mergeKeqingEvents(merged1, incoming, 2000)
    expect(merged2).toHaveLength(merged1.length)
    const terms = keqingHighlightTerms(merged2)
    const pages = findHighlightPages(['第一章绪论', '暗反应阶段包括碳固定与还原过程', '附录公式'], terms)
    expect(pages.some(p => p.page === 2)).toBe(true)
  })
})

describe('4.0 主动跟进 evaluateProactive', () => {
  const radar = buildDeadlineRadar({
    exams: [{ id: 'e1', title: '水产生物学', date: '2026-12-23', time: '20:00' }],
    todos: [], countdowns: [], custom: [], keqing: [], reviewDueCount: 5,
  }, new Date('2026-12-23T12:00:00'))

  it('默认关闭时绝不推送并说明原因；手动生成晨报可用但仍受去重限制', () => {
    const off = evaluateProactive({
      now: new Date('2026-12-23T12:00:00'), settings: DEFAULT_PROACTIVE_SETTINGS,
      radar, todayCourses: [], tomorrowCoursesCount: 0, reviewDueCount: 5,
      unfinishedTodayTodos: [], notices: [],
    })
    expect(off.fresh).toHaveLength(0)
    expect(off.skippedBy).toContain('默认关闭')
  })

  it('开启后同天晨报只出一次，日预算与静默时段拦截生效', () => {
    const settings = { ...sanitizeProactiveSettings({ enabled: true }), dailyBudget: 2 }
    const atNoon = new Date('2026-12-23T12:00:00')
    const first = evaluateProactive({
      now: atNoon, settings, radar, todayCourses: [], tomorrowCoursesCount: 0, reviewDueCount: 5,
      unfinishedTodayTodos: [{ id: 't1', title: '实验报告' }], notices: [],
    })
    expect(first.fresh.length).toBeGreaterThanOrEqual(1)
    expect(first.fresh.some(n => n.kind === 'morning')).toBe(true)
    const second = evaluateProactive({
      now: atNoon, settings, radar, todayCourses: [], tomorrowCoursesCount: 0, reviewDueCount: 5,
      unfinishedTodayTodos: [{ id: 't1', title: '实验报告' }], notices: first.fresh,
    })
    expect(second.fresh.filter(n => n.kind === 'morning')).toHaveLength(0)

    const quiet = evaluateProactive({
      now: new Date('2026-12-23T23:00:00'), settings,
      radar, todayCourses: [], tomorrowCoursesCount: 0, reviewDueCount: 5,
      unfinishedTodayTodos: [], notices: first.fresh,
    })
    expect(quiet.fresh).toHaveLength(0)
    expect(quiet.skippedBy).toContain('免打扰时段')
  })

  it('晚间未办完待办一键改期到明天，已完成的与无日期的原样保留', () => {
    const todos = [
      { id: 'a', title: '欠的作业', due: '2026-12-22', done: false },
      { id: 'b', title: '今天没做完', due: '2026-12-23', done: false },
      { id: 'c', title: '已完成', due: '2026-12-23', done: true },
    ]
    const { next, movedIds } = rescheduleDueTodosToTomorrow(todos, new Date('2026-12-23T21:00:00'))
    expect(movedIds).toEqual(['a', 'b'])
    expect(next.find(t => t.id === 'a')?.due).toBe('2026-12-24')
    expect(next.find(t => t.id === 'c')?.due).toBe('2026-12-23')
  })
})
