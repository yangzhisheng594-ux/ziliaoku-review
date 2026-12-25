import { describe, expect, it } from 'vitest'
import { countIcsEvents, timetableToIcs } from './timetableIcs'
import type { CourseBlock, Term } from './timetable'

const TERM: Term = { startDate: '2026-09-07', totalWeeks: 18 }
const course = (patch: Partial<CourseBlock> = {}): CourseBlock => ({
  id: 'c1', name: '高等数学', teacher: '张老师', weekday: 1, startSlot: 1, endSlot: 2, room: '一教101', weeks: '1-2',
  ...patch,
})

describe('课表导出 .ics（A10）', () => {
  it('按周展开事件：周一第 1-2 节，第 1 周 2026-09-07 08:00-09:40，带 15 分钟提醒', () => {
    const result = timetableToIcs([course()], TERM, { now: new Date('2026-12-21T00:00:00Z') })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.events).toBe(2)
    expect(countIcsEvents(result.text)).toBe(2)
    expect(result.text).toContain('BEGIN:VCALENDAR')
    expect(result.text).toContain('DTSTART:20260907T080000')
    expect(result.text).toContain('DTEND:20260907T094000')
    expect(result.text).toContain('DTSTART:20260914T080000')
    expect(result.text).toContain('DTSTAMP:20261221T000000Z')
    expect(result.text).toContain('SUMMARY:高等数学')
    expect(result.text).toContain('LOCATION:一教101')
    expect(result.text).toContain('DESCRIPTION:教师：张老师\\n第1周 第1-2节')
    expect(result.text).toContain('TRIGGER:-PT15M')
    expect(result.text.endsWith('END:VCALENDAR\r\n')).toBe(true)
  })

  it('单双周与无周次（每周）都按规则展开；特殊字符转义', () => {
    const odd = timetableToIcs([course({ weeks: '1-8单', name: '高数,概率;统计' })], TERM)
    expect(odd.ok).toBe(true)
    if (odd.ok) {
      expect(odd.events).toBe(4)
      expect(odd.text).toContain('SUMMARY:高数\\,概率\\;统计')
      expect(odd.text).not.toContain('DTSTART:20260914T080000')
      expect(odd.text).toContain('DTSTART:20260921T080000')
    }
    const every = timetableToIcs([course({ weeks: '' })], { startDate: '2026-09-07', totalWeeks: 3 })
    expect(every.ok).toBe(true)
    if (every.ok) expect(every.events).toBe(3)
  })

  it('缺开学日、空课表、无效周次都给出中文错误，不生成坏文件', () => {
    expect(timetableToIcs([course()], { startDate: '', totalWeeks: 18 })).toEqual({ ok: false, error: expect.stringContaining('开学日期') })
    expect(timetableToIcs([], TERM)).toEqual({ ok: false, error: expect.stringContaining('还没有课程') })
    expect(timetableToIcs([course({ weeks: '乱写' })], TERM)).toEqual({ ok: false, error: expect.stringContaining('没有可导出') })
    expect(timetableToIcs([course()], { startDate: '2026-02-30', totalWeeks: 18 }).ok).toBe(false)
  })

  it('周日晚课跨到正确日期，结束时间用结束节次', () => {
    const sunday = timetableToIcs([course({ weekday: 7, startSlot: 11, endSlot: 12, weeks: '1' })], { startDate: '2026-09-07', totalWeeks: 18 })
    expect(sunday.ok).toBe(true)
    if (sunday.ok) {
      expect(sunday.text).toContain('DTSTART:20260913T204000')
      expect(sunday.text).toContain('DTEND:20260913T221500')
    }
  })
})