import { describe, expect, it } from 'vitest'
import { parseIcsBlocks, mergeBlocks } from './courseImport'
import { maxWeekFor, runsInWeek, type CourseBlock, type Term } from './timetable'

const TERM: Term = { startDate: '2026-08-31', totalWeeks: 16 }

function ics(lines: string[]): string {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', ...lines, 'END:VCALENDAR'].join('\r\n')
}

describe('ICS 导入修复（B023-B029/B039）', () => {
  it('08:54 下课（离 08:55 第二节还差 1 分钟）只算第 1 节，不吞下一节（B023）', () => {
    const text = ics([
      'BEGIN:VEVENT', 'UID:a', 'SUMMARY:早读',
      'DTSTART;TZID=Asia/Shanghai:20260831T080000',
      'DTEND;TZID=Asia/Shanghai:20260831T085400',
      'END:VEVENT',
    ])
    const outcome = parseIcsBlocks(text, TERM)
    expect(outcome.blocks[0].startSlot).toBe(1)
    expect(outcome.blocks[0].endSlot).toBe(1)
  })

  it('07:00 早课归到第 1 节而不是被跳过（B024）', () => {
    const text = ics([
      'BEGIN:VEVENT', 'UID:a', 'SUMMARY:晨读',
      'DTSTART;TZID=Asia/Shanghai:20260831T070000',
      'DTEND;TZID=Asia/Shanghai:20260831T083000',
      'END:VEVENT',
    ])
    const outcome = parseIcsBlocks(text, TERM)
    expect(outcome.skipped).toBe(0)
    expect(outcome.blocks).toHaveLength(1)
    expect(outcome.blocks[0].startSlot).toBe(1)
  })

  it('同一门课后来的事件带教室/老师时覆盖旧的，不保留空值（B025）', () => {
    const text = ics([
      'BEGIN:VEVENT', 'UID:a', 'SUMMARY:水域生态学',
      'DTSTART;TZID=Asia/Shanghai:20260831T080000',
      'DTEND;TZID=Asia/Shanghai:20260831T094000',
      'END:VEVENT',
      'BEGIN:VEVENT', 'UID:b', 'SUMMARY:水域生态学',
      'DESCRIPTION:教师：王小明',
      'LOCATION:三教A403',
      'DTSTART;TZID=Asia/Shanghai:20261026T080000',
      'DTEND;TZID=Asia/Shanghai:20261026T094000',
      'END:VEVENT',
    ])
    const outcome = parseIcsBlocks(text, TERM)
    expect(outcome.blocks).toHaveLength(1)
    expect(outcome.blocks[0].room).toBe('三教A403')
    expect(outcome.blocks[0].teacher).toBe('王小明')
  })

  it('没有 COUNT/UNTIL 的 RRULE 只展开到学期末（B026）', () => {
    const text = ics([
      'BEGIN:VEVENT', 'UID:a', 'SUMMARY:水生生物学',
      'DTSTART;TZID=Asia/Shanghai:20260831T080000',
      'DTEND;TZID=Asia/Shanghai:20260831T094000',
      'RRULE:FREQ=WEEKLY',
      'END:VEVENT',
    ])
    const outcome = parseIcsBlocks(text, TERM)
    const block = outcome.blocks[0]
    expect(block.weeks).toBe('1-16')
    expect(block.weeks).not.toContain('17')
  })

  it('EXDATE 按 UID 归属，不会误伤同名另一门课（B027）', () => {
    const text = ics([
      'BEGIN:VEVENT', 'UID:uid-1', 'SUMMARY:高等数学',
      'DTSTART;TZID=Asia/Shanghai:20260831T080000',
      'DTEND;TZID=Asia/Shanghai:20260831T094000',
      'RRULE:FREQ=WEEKLY;COUNT=3',
      'EXDATE;TZID=Asia/Shanghai:20260831T080000',
      'END:VEVENT',
      'BEGIN:VEVENT', 'UID:uid-2', 'SUMMARY:高等数学',
      'DTSTART;TZID=Asia/Shanghai:20260831T100000',
      'DTEND;TZID=Asia/Shanghai:20260831T114000',
      'RRULE:FREQ=WEEKLY;COUNT=3',
      'END:VEVENT',
    ])
    const outcome = parseIcsBlocks(text, TERM)
    const morning = outcome.blocks.find(block => block.startSlot === 1)
    const later = outcome.blocks.find(block => block.startSlot === 3)
    expect(morning?.weeks).toBe('2-3')
    expect(later?.weeks).toBe('1-3')
  })

  it('STATUS:CANCELLED 与取消的单次都不产出（B028）', () => {
    const text = ics([
      'BEGIN:VEVENT', 'UID:a', 'SUMMARY:体育',
      'DTSTART;TZID=Asia/Shanghai:20260831T080000',
      'DTEND;TZID=Asia/Shanghai:20260831T094000',
      'RRULE:FREQ=WEEKLY;COUNT=3',
      'END:VEVENT',
      'BEGIN:VEVENT', 'UID:a', 'SUMMARY:体育', 'STATUS:CANCELLED',
      'RECURRENCE-ID;TZID=Asia/Shanghai:20260907T080000',
      'DTSTART;TZID=Asia/Shanghai:20260907T080000',
      'DTEND;TZID=Asia/Shanghai:20260907T094000',
      'END:VEVENT',
    ])
    const outcome = parseIcsBlocks(text, TERM)
    expect(outcome.blocks).toHaveLength(1)
    expect(outcome.blocks[0].weeks).toBe('1,3')
  })

  it('同时间两位不同老师保留成两门块，不互盖（B039）', () => {
    const text = ics([
      'BEGIN:VEVENT', 'UID:a', 'SUMMARY:英语',
      'DESCRIPTION:教师：张老师',
      'DTSTART;TZID=Asia/Shanghai:20260831T080000',
      'DTEND;TZID=Asia/Shanghai:20260831T094000',
      'RRULE:FREQ=WEEKLY;COUNT=2',
      'END:VEVENT',
      'BEGIN:VEVENT', 'UID:b', 'SUMMARY:英语',
      'DESCRIPTION:教师：李老师',
      'DTSTART;TZID=Asia/Shanghai:20260831T080000',
      'DTEND;TZID=Asia/Shanghai:20260831T094000',
      'RRULE:FREQ=WEEKLY;COUNT=2',
      'END:VEVENT',
    ])
    const outcome = parseIcsBlocks(text, TERM)
    expect(outcome.blocks).toHaveLength(2)
    expect(new Set(outcome.blocks.map(block => block.teacher))).toEqual(new Set(['张老师', '李老师']))
  })

  it('mergeBlocks：同老师覆盖，不同老师并存', () => {
    const base: CourseBlock[] = [{ id: 'a', name: '英语', teacher: '张老师', weekday: 1, startSlot: 1, endSlot: 2, room: '', weeks: '1-8' }]
    const merged = mergeBlocks(base, [
      { id: 'b', name: '英语', teacher: '张老师', weekday: 1, startSlot: 1, endSlot: 2, room: 'A1', weeks: '1-16' },
      { id: 'c', name: '英语', teacher: '李老师', weekday: 1, startSlot: 1, endSlot: 2, room: 'B2', weeks: '9-16' },
    ])
    expect(merged).toHaveLength(2)
    expect(merged.find(block => block.teacher === '张老师')?.weeks).toBe('1-16')
    expect(merged.find(block => block.teacher === '张老师')?.room).toBe('A1')
  })
})

describe('课表周次与缓存', () => {
  it('16 周课表最多翻到 16 周，无课才用学期配置（B033）', () => {
    const blocks: CourseBlock[] = [{ id: 'a', name: '课', teacher: '', weekday: 1, startSlot: 1, endSlot: 2, room: '', weeks: '1-16' }]
    expect(maxWeekFor(blocks, TERM, 5)).toBe(16)
    expect(maxWeekFor([], TERM, 1)).toBe(16)
    expect(maxWeekFor(blocks, { ...TERM, totalWeeks: 18 }, 5)).toBe(16)
  })

  it('runsInWeek 重复查询同一块返回一致结果', () => {
    const block: CourseBlock = { id: 'a', name: '课', teacher: '', weekday: 1, startSlot: 1, endSlot: 2, room: '', weeks: '1-8,10' }
    expect(runsInWeek(block, 1)).toBe(true)
    expect(runsInWeek(block, 9)).toBe(false)
    expect(runsInWeek(block, 10)).toBe(true)
  })
})