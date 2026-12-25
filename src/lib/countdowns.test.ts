import { describe, expect, it } from 'vitest'
import {
  COUNTDOWN_MAX_ITEMS, countdownDays, countdownLabel, nextCountdownDate, normalizeCountdownTitle,
  removeCountdown, sanitizeCountdowns, sortCountdowns, toggleCountdownPin, upsertCountdown,
  type CountdownItem,
} from './countdowns'

const item = (patch: Partial<CountdownItem> = {}): CountdownItem => ({
  id: 'a', title: '四六级', date: '2026-12-26', repeat: 'none', pinned: false, createdAt: 1, ...patch,
})

describe('倒数日：日期计算', () => {
  it('未来、今天、已过分别给出天数与文案', () => {
    expect(countdownDays(item({ date: '2026-12-26' }), '2026-12-21')).toBe(5)
    expect(countdownLabel(item({ date: '2026-12-26' }), '2026-12-21')).toBe('5 天后')
    expect(countdownDays(item({ date: '2026-12-21' }), '2026-12-21')).toBe(0)
    expect(countdownLabel(item({ date: '2026-12-21' }), '2026-12-21')).toBe('就是今天')
    expect(countdownDays(item({ date: '2026-12-20' }), '2026-12-21')).toBe(-1)
    expect(countdownLabel(item({ date: '2026-12-19' }), '2026-12-21')).toBe('2 天前已过')
  })

  it('每年重复：今年已过取明年，未到取今年，2 月 29 日平年落到 2 月 28 日', () => {
    const yearly = (date: string) => item({ date, repeat: 'yearly' })
    expect(nextCountdownDate(yearly('2026-01-01'), '2026-12-21')).toBe('2027-01-01')
    expect(countdownDays(yearly('2026-01-01'), '2026-12-21')).toBe(11)
    expect(nextCountdownDate(yearly('2026-12-25'), '2026-12-21')).toBe('2026-12-25')
    expect(nextCountdownDate(yearly('2026-12-21'), '2026-12-21')).toBe('2026-12-21')
    expect(nextCountdownDate(yearly('2024-02-29'), '2025-01-10')).toBe('2025-02-28')
    expect(nextCountdownDate(yearly('2024-02-29'), '2025-03-01')).toBe('2026-02-28')
    expect(nextCountdownDate(item({ date: '2020-01-01' }), '2026-12-21')).toBe('2020-01-01')
  })

  it('非法日期不崩溃，按原样比较', () => {
    expect(nextCountdownDate(item({ date: 'bad', repeat: 'yearly' }), '2026-12-21')).toBe('bad')
  })
})

describe('倒数日：排序', () => {
  const today = '2026-12-21'
  it('置顶最前，其余按临近天数升序，已过期的排最后且最近过的在前', () => {
    const list = [
      item({ id: 'past-old', date: '2026-12-01', createdAt: 1 }),
      item({ id: 'soon', date: '2026-12-23', createdAt: 2 }),
      item({ id: 'pin', date: '2027-06-01', pinned: true, createdAt: 3 }),
      item({ id: 'today', date: '2026-12-21', createdAt: 4 }),
      item({ id: 'past-new', date: '2026-12-20', createdAt: 5 }),
      item({ id: 'later', date: '2027-01-10', createdAt: 6 }),
    ]
    expect(sortCountdowns(list, today).map(entry => entry.id)).toEqual(['pin', 'today', 'soon', 'later', 'past-new', 'past-old'])
  })

  it('不修改原数组', () => {
    const list = [item({ id: 'b', date: '2027-01-01' }), item({ id: 'a', date: '2026-12-22' })]
    const ordered = sortCountdowns(list, today)
    expect(ordered.map(entry => entry.id)).toEqual(['a', 'b'])
    expect(list.map(entry => entry.id)).toEqual(['b', 'a'])
  })
})

describe('倒数日：新增、修改、置顶、删除', () => {
  it('新增：去多余空白、截断 24 字、默认不置顶，生成不重复 id', () => {
    const first = upsertCountdown([], { title: '  期末   考试  ', date: '2027-01-10', repeat: 'none' }, 100)
    expect(first).toHaveLength(1)
    expect(first[0].title).toBe('期末 考试')
    expect(first[0].pinned).toBe(false)
    expect(first[0].createdAt).toBe(100)
    const second = upsertCountdown(first, { title: 'x'.repeat(40), date: '2027-01-11', repeat: 'yearly' }, 100)
    expect(second).toHaveLength(2)
    expect(second[1].title).toHaveLength(24)
    expect(second[1].repeat).toBe('yearly')
    expect(second[0].id).not.toBe(second[1].id)
  })

  it('修改：保留 id、置顶状态与创建时间，只改名称/日期/重复', () => {
    const base = [item({ id: 'keep', title: '旧', date: '2027-01-01', pinned: true, createdAt: 42 })]
    const next = upsertCountdown(base, { id: 'keep', title: '新名字', date: '2027-02-01', repeat: 'yearly' }, 999)
    expect(next[0]).toEqual({ id: 'keep', title: '新名字', date: '2027-02-01', repeat: 'yearly', pinned: true, createdAt: 42 })
  })

  it('校验失败抛出可直接展示的中文原因', () => {
    expect(() => upsertCountdown([], { title: '   ', date: '2027-01-01', repeat: 'none' }, 1)).toThrow('先写倒数日名称')
    expect(() => upsertCountdown([], { title: '考试', date: '2027/01/01', repeat: 'none' }, 1)).toThrow('YYYY-MM-DD')
  })

  it('置顶切换与删除只影响目标项', () => {
    const base = [item({ id: 'a', pinned: false }), item({ id: 'b', pinned: true })]
    expect(toggleCountdownPin(base, 'a').map(entry => entry.pinned)).toEqual([true, true])
    expect(toggleCountdownPin(base, 'b').map(entry => entry.pinned)).toEqual([false, false])
    expect(base[1].pinned).toBe(true)
    expect(removeCountdown(base, 'a').map(entry => entry.id)).toEqual(['b'])
  })

  it('最多 30 个，超限时拒绝新增', () => {
    const many = Array.from({ length: COUNTDOWN_MAX_ITEMS }, (_, index) => item({ id: `c${index}` }))
    expect(() => upsertCountdown(many, { title: '多的', date: '2027-01-01', repeat: 'none' }, 2)).toThrow('最多存 30 个')
  })
})

describe('倒数日：存储清洗', () => {
  it('丢弃非法项、重复 id、空标题和坏日期，保留合法项并封顶', () => {
    const clean = sanitizeCountdowns([
      null, 'x', { id: 'a', title: '  四级  ', date: '2026-12-26', repeat: 'yearly', pinned: true, createdAt: 5 },
      { id: 'a', title: '重复', date: '2026-12-27', repeat: 'none' },
      { id: 'b', title: '', date: '2026-12-27' },
      { id: 'c', title: '坏日期', date: '2026-13-40' },
      { id: 'd', title: '无重复字段', date: '2026-12-28', repeat: 'weird', createdAt: 'bad' },
      ...Array.from({ length: 40 }, (_, index) => ({ id: `n${index}`, title: '填充', date: '2027-01-01' })),
    ])
    expect(clean).toHaveLength(COUNTDOWN_MAX_ITEMS)
    expect(clean[0]).toEqual({ id: 'a', title: '四级', date: '2026-12-26', repeat: 'yearly', pinned: true, createdAt: 5 })
    expect(clean[1]).toMatchObject({ id: 'd', repeat: 'none', pinned: false, createdAt: 0 })
    expect(sanitizeCountdowns('not-array')).toEqual([])
    expect(sanitizeCountdowns(null)).toEqual([])
  })

  it('normalizeCountdownTitle 压缩空白并截断', () => {
    expect(normalizeCountdownTitle('  a\t\n b  ')).toBe('a b')
    expect(normalizeCountdownTitle('')).toBe('')
  })
})