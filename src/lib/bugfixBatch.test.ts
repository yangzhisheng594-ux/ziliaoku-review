import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadBlocks, loadTerm, parseWeeks, runsInWeek, weekOf, type CourseBlock } from './timetable'
import { parseIcsBlocks } from './courseImport'
import { filterSensitive } from './localStore'
import { normalizeProfile } from './userProfile'

/** 1.1.15 bug 清扫批次回归：每条对应 docs/ux-bug-hunt-100.md 里一条「本轮修」 */

function fakeStorage(seed: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(seed))
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  })
}

afterEach(() => { vi.unstubAllGlobals() })

describe('B001 周次解析认单/双周', () => {
  it('「1-16单周」只展开奇数周', () => {
    expect([...(parseWeeks('1-16单周') ?? [])]).toEqual([1, 3, 5, 7, 9, 11, 13, 15])
  })
  it('「2-16双周」「1-16(双)」「第1-8周(单)」', () => {
    expect([...(parseWeeks('2-16双周') ?? [])]).toEqual([2, 4, 6, 8, 10, 12, 14, 16])
    expect([...(parseWeeks('1-16(双)') ?? [])]).toEqual([2, 4, 6, 8, 10, 12, 14, 16])
    expect([...(parseWeeks('第1-8周(单)') ?? [])]).toEqual([1, 3, 5, 7])
  })
  it('混合写法：单周和整段并排', () => {
    const weeks = parseWeeks('1-4,10-12单周') ?? new Set<number>()
    expect([...weeks]).toEqual([1, 2, 3, 4, 11])
  })
  it('单周课不会在双周出现', () => {
    const block: CourseBlock = { id: 'b', name: '实验', teacher: '', weekday: 1, startSlot: 1, endSlot: 2, room: '', weeks: '1-16单周' }
    expect(runsInWeek(block, 2)).toBe(false)
    expect(runsInWeek(block, 3)).toBe(true)
  })
})

describe('B002 开学日期必须回读校验', () => {
  it('2026-02-30 不存在：被判无效，不再进位成 3-2', () => {
    expect(weekOf({ startDate: '2026-02-30', totalWeeks: 18 }, new Date(2026, 2, 2))).toBe(0)
  })
  it('合法日期不受影响', () => {
    expect(weekOf({ startDate: '2026-09-07', totalWeeks: 18 }, new Date(2026, 8, 7))).toBe(1)
  })
})

describe('B003/B004 ics 里的日期同样回读校验', () => {
  const wrap = (inner: string[]) => ['BEGIN:VCALENDAR', ...inner, 'END:VCALENDAR'].join('\r\n')
  it('DTSTART 20260230 被当作无开始时间跳过', () => {
    const result = parseIcsBlocks(wrap([
      'BEGIN:VEVENT', 'SUMMARY:坏日期', 'DTSTART:20260230T080000', 'DTEND:20260230T094000', 'END:VEVENT',
    ]), { startDate: '', totalWeeks: 18 })
    expect(result.blocks).toHaveLength(0)
    expect(result.skipped).toBe(1)
  })
  it('X-ZLK-TERM-START 20260230 被忽略，学期起点退回最早一节课那周周一', () => {
    const result = parseIcsBlocks(wrap([
      'X-ZLK-TERM-START:20260230',
      'BEGIN:VEVENT', 'SUMMARY:水域生态学', 'DTSTART:20260907T080000', 'DTEND:20260907T094000', 'END:VEVENT',
    ]), { startDate: '', totalWeeks: 18 })
    expect(result.termStart).toBe('2026-09-07')
  })
})

describe('B005 非每周重复的 RRULE 不再静默', () => {
  it('FREQ=DAILY 按第一次课处理，并给一条明确提示', () => {
    const lines = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT', 'SUMMARY:讲座', 'DTSTART:20260907T080000', 'DTEND:20260907T094000', 'RRULE:FREQ=DAILY;COUNT=5', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const result = parseIcsBlocks(lines, { startDate: '2026-09-07', totalWeeks: 18 })
    expect(result.blocks).toHaveLength(1)
    expect(result.blocks[0].weeks).toBe('1')
    expect(result.warnings.some(text => text.includes('只支持每周重复'))).toBe(true)
  })
})

describe('B015 学期周数取整并封顶', () => {
  it('999999 封顶到 40 周', () => {
    fakeStorage({ 'ziliaoku-timetable-term': JSON.stringify({ startDate: '', totalWeeks: 999999 }) })
    expect(loadTerm().totalWeeks).toBe(40)
  })
  it('小数取整', () => {
    fakeStorage({ 'ziliaoku-timetable-term': JSON.stringify({ startDate: '', totalWeeks: 1.5 }) })
    expect(loadTerm().totalWeeks).toBe(1)
  })
})

describe('B036 脏课表数据读入时就丢掉', () => {
  it('weekday 越界 / endSlot < startSlot 的块不进课表', () => {
    const good = { id: 'a', name: '数学', teacher: '', weekday: 1, startSlot: 1, endSlot: 2, room: '', weeks: '' }
    fakeStorage({
      'ziliaoku-timetable-blocks': JSON.stringify([
        good,
        { ...good, id: 'b', weekday: 9 },
        { ...good, id: 'c', startSlot: 3, endSlot: 2 },
      ]),
    })
    expect(loadBlocks().map(item => item.id)).toEqual(['a'])
  })
})

describe('B010 敏感词归一化后匹配', () => {
  it('空格、全角字符绕不过去', () => {
    expect(filterSensitive('加 微 信聊')).toBe(true)
    expect(filterSensitive('ｖｘ： abc')).toBe(true)
    expect(filterSensitive('加Ｖ信')).toBe(true)
  })
  it('正常讨论不误伤', () => {
    expect(filterSensitive('这道题选 B，因为温跃层下面溶氧低')).toBe(false)
  })
})

describe('B018 资料字段清理控制字符', () => {
  it('换行/null 变空格，不撑破单行布局', () => {
    const profile = normalizeProfile({ name: '张\n三', nickname: 'a\u0000b', bio: '第一行\n第二行' })
    expect(profile.name).toBe('张 三')
    expect(profile.nickname).toBe('a b')
    expect(profile.bio).toBe('第一行 第二行')
  })
})