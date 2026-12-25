import { describe, expect, it } from 'vitest'
import { buildDeadlineRadar, formatDaysLeft, morningBriefingText, summarizeRadar } from './deadlineRadar'

describe('deadlineRadar（4.0 Deadline 雷达）', () => {
  const now = new Date('2026-12-23T12:00:00') // 周三
  const inputs = {
    exams: [{ id: 'e1', title: '水产养殖学', date: '2026-12-25', time: '09:00', location: '三教 101' }],
    todos: [
      { id: 't1', title: '交实验报告', due: '2026-12-24', done: false },
      { id: 't2', title: '已做完的题', due: '2026-12-23', done: true },
      { id: 't3', title: '昨天过期的借阅', due: '2026-12-22', done: false },
      { id: 't4', title: '太远的远期事项', due: '2027-03-01', done: false },
    ],
    countdowns: [{ id: 'c1', title: '元旦', date: '2027-01-01' }],
    custom: [{ id: 'k1', title: '助学金材料', date: '2026-12-30', createdAt: 1 }],
    keqing: [{ id: 'q1', title: '交思考题 第 5 章', dueDate: '2026-12-26' }],
    reviewDueCount: 12,
  }

  it('聚合六类来源、过滤已完成与超窗口项、按到期时间排序并分级', () => {
    const items = buildDeadlineRadar(inputs, now)
    // 已过且非今天的逾期项 overdue=true，daysLeft=-1；今日复习项也算 critical
    const titles = items.map(i => i.title)
    expect(titles.some(t => t.includes('已做完'))).toBe(false)
    expect(titles.some(t => t.includes('太远'))).toBe(false)
    expect(titles.some(t => t.includes('水产养殖学'))).toBe(true)
    expect(titles.some(t => t.includes('课醒'))).toBe(true)
    expect(titles.some(t => t.includes('复习到期 12 题'))).toBe(true)
    for (let i = 1; i < items.length; i += 1) expect(items[i].dueAt).toBeGreaterThanOrEqual(items[i - 1].dueAt)
    const summary = summarizeRadar(items)
    expect(summary.overdue).toBeGreaterThanOrEqual(1)
    expect(summary.critical).toBeGreaterThanOrEqual(1)
    const exam = items.find(i => i.source === 'exam')!
    expect(exam.daysLeft).toBe(2)
    expect(exam.risk).toBe('high')
    expect(formatDaysLeft(exam)).toBe('后天')
  })

  it('生成早报文案不依赖 LLM 也有完整信息', () => {
    const radar = buildDeadlineRadar(inputs, now)
    const text = morningBriefingText(radar, [{ name: '水生生物学', startSlot: 1, endSlot: 2, room: '教四 302' }], 12, now)
    expect(text).toContain('早报')
    expect(text).toContain('水生生物学')
    expect(text).toContain('水产养殖学')
    expect(text).toContain('12')
  })
})
