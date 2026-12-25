/**
 * 课表导出 .ics（1.6.0，A10）。
 *
 * 思路参照 FunClass 的 IcsExporter：按学期第一周周一 + 周次逐条展开成带具体日期的 VEVENT，
 * 默认每节课提前 15 分钟提醒；只导本地课表，不连网。
 */
import {
  DEFAULT_SLOTS, maxWeekOf, parseWeeksDetail, slotTime, type CourseBlock, type Term,
} from './timetable'

export type TimetableIcsResult =
  | { ok: true; text: string; events: number }
  | { ok: false; error: string }

const MAX_EVENTS = 5000
const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function parseYmd(text: string): Date | null {
  const match = YMD_RE.exec((text || '').trim())
  if (!match) return null
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date
}

function hashText(text: string): string {
  let hash = 0
  for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) >>> 0
  return hash.toString(36)
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function stampLocal(date: Date, time: string): string {
  const [hour, minute] = time.split(':').map(Number)
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}T${pad(hour || 0)}${pad(minute || 0)}00`
}

function stampUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function escapeIcs(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

export function timetableToIcs(
  blocks: CourseBlock[],
  term: Term,
  options: { now?: Date; alarmMinutes?: number; calendarName?: string } = {},
): TimetableIcsResult {
  const start = parseYmd(term.startDate)
  if (!start) return { ok: false, error: '还没设开学日期：先在课表点「按日期查课表」选第一周周一，再导出 .ics' }
  if (!blocks.length) return { ok: false, error: '课表里还没有课程，先添加或导入课程再导出' }

  const maxWeek = Math.min(60, Math.max(maxWeekOf(blocks), term.totalWeeks || 0, 1))
  const now = options.now ?? new Date()
  const alarmMinutes = options.alarmMinutes ?? 15
  const dtStamp = stampUtc(now)
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Ziliaoku//Timetable//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcs(options.calendarName || '资料哭课表')}`,
    'X-WR-TIMEZONE:Asia/Shanghai',
  ]

  let events = 0
  let skipped = 0
  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex]
    if (!block || !Number.isInteger(block.weekday) || block.weekday < 1 || block.weekday > 7) { skipped += 1; continue }
    const startSlot = slotTime(block.startSlot, DEFAULT_SLOTS)
    const endSlot = slotTime(block.endSlot, DEFAULT_SLOTS)
    if (!startSlot || !endSlot) { skipped += 1; continue }
    const detail = parseWeeksDetail(block.weeks)
    if (detail.invalid) { skipped += 1; continue }
    const weeks = detail.weeks
    for (let week = 1; week <= maxWeek; week += 1) {
      if (weeks && !weeks.has(week)) continue
      const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + (week - 1) * 7 + (block.weekday - 1))
      const uid = `zlk-${blockIndex}-${hashText(`${block.id}|${block.name}`)}-w${week}-d${block.weekday}@ziliaoku.app`
      const descParts = [
        block.teacher ? `教师：${block.teacher}` : '',
        `第${week}周 第${block.startSlot}-${block.endSlot}节`,
      ].filter(Boolean)
      if (events >= MAX_EVENTS) return { ok: false, error: `课表事件超过 ${MAX_EVENTS} 条，无法一次导出` }
      lines.push('BEGIN:VEVENT')
      lines.push(`UID:${uid}`)
      lines.push(`DTSTAMP:${dtStamp}`)
      lines.push(`DTSTART:${stampLocal(day, startSlot.start)}`)
      lines.push(`DTEND:${stampLocal(day, endSlot.end)}`)
      lines.push(`SUMMARY:${escapeIcs(block.name || '课程')}`)
      if (block.room) lines.push(`LOCATION:${escapeIcs(block.room)}`)
      lines.push(`DESCRIPTION:${escapeIcs(descParts.join('\n'))}`)
      if (alarmMinutes >= 0) {
        lines.push('BEGIN:VALARM')
        lines.push('ACTION:DISPLAY')
        lines.push(`DESCRIPTION:${escapeIcs(block.name || '上课提醒')}`)
        lines.push(`TRIGGER:-PT${alarmMinutes}M`)
        lines.push('END:VALARM')
      }
      lines.push('END:VEVENT')
      events += 1
    }
  }
  lines.push('END:VCALENDAR')
  if (!events) return { ok: false, error: '没有可导出的课程（检查周次和节次是否有效）' }
  return { ok: true, text: `${lines.join('\r\n')}\r\n`, events }
}

/** 从导出结果里数事件数，测试与自检用。 */
export function countIcsEvents(text: string): number {
  return (text.match(/BEGIN:VEVENT/g) || []).length
}