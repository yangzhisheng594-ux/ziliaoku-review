import { describe, expect, it } from 'vitest'
import {
  addDays, addMonths, addYears, buildCountdownSnapshot, daysInMonth, diffDays, eventsOnDate,
  eventsToIcs, isLeapYear, isValidYmd, nextCountdown, parseCalendarIcs, todayYmd,
  upcomingEvents, weekdayLabel, type CalendarEvent,
} from './schoolCalendar'

function event(partial: Partial<CalendarEvent> & Pick<CalendarEvent, 'title' | 'date'>): CalendarEvent {
  return { id: `cal-${partial.title}-${partial.date}`, kind: 'custom', createdAt: 1, updatedAt: 1, ...partial }
}

describe('R05 校历：本地日期跨年、跨月、闰年', () => {
  it('闰年规则：2024 闰、2100 平、2000 闰', () => {
    expect(isLeapYear(2024)).toBe(true)
    expect(isLeapYear(2100)).toBe(false)
    expect(isLeapYear(2000)).toBe(true)
    expect(daysInMonth(2024, 2)).toBe(29)
    expect(daysInMonth(2025, 2)).toBe(28)
    expect(daysInMonth(2026, 4)).toBe(30)
    expect(daysInMonth(2026, 12)).toBe(31)
  })

  it('addDays 跨月/跨年/闰年 2 月 29 日', () => {
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addDays('2024-02-29', 1)).toBe('2024-03-01')
    expect(addDays('2025-02-28', 1)).toBe('2025-03-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31')
    expect(addDays('2026-12-31', 31)).toBe('2027-01-31')
  })

  it('addMonths / addYears 处理月末与跨年', () => {
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29')
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28')
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15')
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15')
    expect(addYears('2024-02-29', 1)).toBe('2025-02-28')
    expect(addYears('2026-12-18', 2)).toBe('2028-12-18')
  })

  it('diffDays 跨年跨闰年准确', () => {
    expect(diffDays('2024-02-28', '2024-03-01')).toBe(2)
    expect(diffDays('2026-12-31', '2027-01-01')).toBe(1)
    expect(diffDays('2027-01-01', '2026-12-31')).toBe(-1)
    expect(diffDays('2026-01-01', '2027-01-01')).toBe(365)
    expect(diffDays('2024-01-01', '2025-01-01')).toBe(366)
    expect(diffDays('2026-12-18', '2026-12-18')).toBe(0)
  })

  it('日期校验与星期', () => {
    expect(isValidYmd('2024-02-29')).toBe(true)
    expect(isValidYmd('2025-02-29')).toBe(false)
    expect(isValidYmd('2026-13-01')).toBe(false)
    expect(isValidYmd('2026-04-31')).toBe(false)
    expect(weekdayLabel('2024-01-01')).toBe('周一')
    expect(weekdayLabel('2000-01-01')).toBe('周六')
    expect(weekdayLabel('2026-12-18')).toBe('周五')
    expect(todayYmd(new Date(2026, 11, 18, 23, 59))).toBe('2026-12-18')
  })
})

describe('R05 校历：事件排序与倒计时', () => {
  const events = [
    event({ title: '跨年考试', date: '2026-12-31', endDate: '2027-01-02', time: '09:00' }),
    event({ title: '元旦', date: '2027-01-01', kind: 'holiday' }),
    event({ title: '今天下午', date: '2026-12-18', time: '14:00' }),
    event({ title: '已结束', date: '2026-12-01' }),
  ]

  it('当天/多天事件覆盖判断跨年', () => {
    expect(eventsOnDate(events, '2027-01-01').map(item => item.title)).toEqual(['跨年考试', '元旦'])
    expect(eventsOnDate(events, '2027-01-02').map(item => item.title)).toEqual(['跨年考试'])
    expect(eventsOnDate(events, '2027-01-03')).toEqual([])
  })

  it('upcomingEvents 过滤已结束按日期时间排序，含进行中事件', () => {
    expect(upcomingEvents(events, '2026-12-18').map(item => item.title)).toEqual(['今天下午', '跨年考试', '元旦'])
    expect(upcomingEvents(events, '2027-01-02').map(item => item.title)).toEqual(['跨年考试'])
  })

  it('nextCountdown 取最近事件并支持进行中', () => {
    const next = nextCountdown(events, '2026-12-18')
    expect(next?.event.title).toBe('今天下午')
    expect(next?.days).toBe(0)
    expect(next?.label).toBe('就是今天')
    const yearEnd = nextCountdown(events, '2026-12-31')
    expect(yearEnd?.event.title).toBe('跨年考试')
    expect(yearEnd?.days).toBe(0)
    expect(yearEnd?.label).toBe('就是今天')
    const newYear = nextCountdown([event({ title: '元旦', date: '2027-01-01' })], '2026-12-31')
    expect(newYear?.days).toBe(1)
    expect(newYear?.label).toBe('天后')
    const ongoing = nextCountdown([event({ title: '进行中', date: '2026-12-30', endDate: '2027-01-02' })], '2026-12-31')
    expect(ongoing?.ongoing).toBe(true)
    expect(ongoing?.label).toBe('进行中')
    expect(nextCountdown([], '2026-12-18')).toBeNull()
  })

  it('倒计时快照支持手填目标，覆盖自动事件', () => {
    const snapshot = buildCountdownSnapshot(events, '2026-12-18', { title: '考研初试', date: '2027-12-25' })
    expect(snapshot).toMatchObject({ title: '考研初试', days: 372, label: '天后' })
    const auto = buildCountdownSnapshot(events, '2026-12-18', null, 1234)
    expect(auto).toMatchObject({ title: '今天下午', days: 0, label: '就是今天', updatedAt: 1234 })
    expect(buildCountdownSnapshot([], '2026-12-18', null)).toBeNull()
    const past = buildCountdownSnapshot([], '2026-12-18', { title: '旧目标', date: '2026-12-15' })
    expect(past).toMatchObject({ days: 3, label: '天前已过' })
  })
})

describe('R05 校历：ICS 导出导入与去重', () => {
  const sample = [
    event({ id: 'a', title: '期末考试;高数, 上册', date: '2026-12-28', time: '09:00', endTime: '11:00', endDate: '2026-12-29', note: '带计算器\n别迟到', kind: 'exam' }),
    event({ id: 'b', title: '国庆节', date: '2027-10-01', endDate: '2027-10-07', kind: 'holiday' }),
    event({ id: 'c', title: '只读', date: '2027-03-01' }),
  ]

  it('导出 ICS 符合基本结构且中文折行不超过 75 字节', () => {
    const ics = eventsToIcs(sample, new Date(Date.UTC(2026, 11, 18, 0, 0, 0)))
    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).toContain('END:VCALENDAR')
    expect(ics.match(/BEGIN:VEVENT/g)?.length).toBe(3)
    expect(ics).toContain('DTSTART;VALUE=DATE:20271001')
    expect(ics).toContain('DTEND;VALUE=DATE:20271008')
    expect(ics).toContain('SUMMARY:期末考试\\;高数\\, 上册')
    for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75)
  })

  it('导出再导入：字段完整还原，第二次导入不重复', () => {
    const ics = eventsToIcs(sample)
    const first = parseCalendarIcs(ics, [], 1000)
    expect(first.added).toBe(3)
    expect(first.errors).toEqual([])
    const exam = first.events.find(item => item.title.startsWith('期末考试'))
    expect(exam).toMatchObject({ date: '2026-12-28', endDate: '2026-12-29', time: '09:00', endTime: '11:00', kind: 'exam' })
    expect(exam?.note).toBe('带计算器\n别迟到')
    const holiday = first.events.find(item => item.title === '国庆节')
    expect(holiday).toMatchObject({ date: '2027-10-01', endDate: '2027-10-07', kind: 'holiday' })
    expect(first.events.find(item => item.title === '只读')?.kind).toBe('custom')
    const second = parseCalendarIcs(ics, first.events, 2000)
    expect(second.added).toBe(0)
    expect(second.skipped).toBe(3)
  })

  it('外部 ICS：无 UID 用内容签名去重，RRULE 展开且不重复', () => {
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20261221', 'SUMMARY:每周例会', 'RRULE:FREQ=WEEKLY;COUNT=3', 'END:VEVENT',
      'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20270101', 'SUMMARY:元旦', 'END:VEVENT',
      'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20270101', 'SUMMARY:元旦', 'END:VEVENT',
      'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20270105', 'END:VEVENT',
      'BEGIN:VEVENT', 'SUMMARY:没有开始时间', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const result = parseCalendarIcs(ics, [], 1000)
    expect(result.events.filter(item => item.title === '每周例会').map(item => item.date)).toEqual(['2026-12-21', '2026-12-28', '2027-01-04'])
    expect(result.events.filter(item => item.title === '元旦')).toHaveLength(1)
    expect(result.events.find(item => item.title === '未命名日程')).toBeTruthy()
    expect(result.errors).toHaveLength(1)
    expect(result.added).toBe(5)
    expect(result.skipped).toBe(1)
    const again = parseCalendarIcs(ics, result.events, 2000)
    expect(again.added).toBe(0)
    expect(again.skipped).toBe(6)
  })

  it('跨年重复事件与 UNTIL、全天 DTEND 排他日期', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT', 'UID:annual-1', 'DTSTART;VALUE=DATE:20240229', 'DTEND;VALUE=DATE:20240302', 'SUMMARY:闰年活动',
      'RRULE:FREQ=YEARLY;COUNT=3', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\n')
    const result = parseCalendarIcs(ics)
    expect(result.events.map(item => item.date)).toEqual(['2024-02-29', '2025-02-28', '2026-02-28'])
    expect(result.events[0].endDate).toBe('2024-03-01')
    const timed = parseCalendarIcs([
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT', 'UID:t1', 'DTSTART:20261218T140000', 'DTEND:20261218T153000', 'SUMMARY:限时训练', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'))
    expect(timed.events[0]).toMatchObject({ date: '2026-12-18', time: '14:00', endTime: '15:30', sourceUid: 't1' })
  })
})