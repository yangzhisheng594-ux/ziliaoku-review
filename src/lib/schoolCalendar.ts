/**
 * 校历与倒计时（R05）。
 * 所有日期都用本地 'YYYY-MM-DD' 字符串计算，底层走 UTC 毫秒，避免夏令时/时区把天数算偏一天；
 * ICS 导入按 UID（无 UID 用内容签名）去重，重复导入同一份文件不会长出重复事件。
 */

export type CalendarEventKind = 'exam' | 'holiday' | 'school' | 'custom'

export type CalendarEvent = {
  id: string
  title: string
  /** 开始日期 YYYY-MM-DD（本地日期） */
  date: string
  /** 多天事件的结束日期（含当天）；空表示单天 */
  endDate?: string
  /** HH:mm；空表示全天 */
  time?: string
  endTime?: string
  kind: CalendarEventKind
  note?: string
  /** ICS 去重键：uid:xxx 或 sig:xxx */
  sourceUid?: string
  createdAt: number
  updatedAt: number
}

export const EVENT_KIND_LABELS: Record<CalendarEventKind, string> = {
  exam: '考试', holiday: '放假', school: '校历', custom: '自定义',
}

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function daysInMonth(year: number, month: number): number {
  if (month < 1 || month > 12 || !Number.isInteger(month)) return 0
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

export function isValidYmd(value: string): boolean {
  const match = YMD_RE.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

export function isValidTime(value: string): boolean {
  return TIME_RE.test(value)
}

function ymdToUtcMs(value: string): number {
  const match = YMD_RE.exec(value)
  if (!match) return Number.NaN
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

function utcMsToYmd(ms: number): string {
  const date = new Date(ms)
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function todayYmd(now = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, '0')
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function addDays(ymd: string, amount: number): string {
  const ms = ymdToUtcMs(ymd)
  if (!Number.isFinite(ms)) return ymd
  return utcMsToYmd(ms + Math.round(amount) * 86400000)
}

export function addMonths(ymd: string, amount: number): string {
  const match = YMD_RE.exec(ymd)
  if (!match) return ymd
  const year = Number(match[1])
  const monthIndex = Number(match[2]) - 1 + Math.round(amount)
  const targetYear = year + Math.floor(monthIndex / 12)
  const targetMonth = ((monthIndex % 12) + 12) % 12 + 1
  const day = Math.min(Number(match[3]), daysInMonth(targetYear, targetMonth))
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function addYears(ymd: string, amount: number): string {
  return addMonths(ymd, Math.round(amount) * 12)
}

/** to - from 的天数差；跨年、跨月、闰年都按真实日历天数。 */
export function diffDays(from: string, to: string): number {
  const left = ymdToUtcMs(from)
  const right = ymdToUtcMs(to)
  if (!Number.isFinite(left) || !Number.isFinite(right)) return 0
  return Math.round((right - left) / 86400000)
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function weekdayLabel(ymd: string): string {
  const ms = ymdToUtcMs(ymd)
  if (!Number.isFinite(ms)) return ''
  return WEEKDAYS[new Date(ms).getUTCDay()]
}

export function eventEnd(event: Pick<CalendarEvent, 'date' | 'endDate'>): string {
  return event.endDate && isValidYmd(event.endDate) && event.endDate >= event.date ? event.endDate : event.date
}

export function eventCoversDate(event: CalendarEvent, ymd: string): boolean {
  return event.date <= ymd && eventEnd(event) >= ymd
}

export function sortEvents(events: CalendarEvent[]): CalendarEvent[] {
  return [...events].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    const timeA = a.time ?? '00:00'
    const timeB = b.time ?? '00:00'
    if (timeA !== timeB) return timeA < timeB ? -1 : 1
    return a.createdAt - b.createdAt
  })
}

/** 今天起（含今天仍在进行的多天事件）的日程，最多 limit 条。 */
export function upcomingEvents(events: CalendarEvent[], today: string, limit = 50): CalendarEvent[] {
  return sortEvents(events.filter(event => isValidYmd(event.date) && eventEnd(event) >= today)).slice(0, limit)
}

export function eventsOnDate(events: CalendarEvent[], ymd: string): CalendarEvent[] {
  return sortEvents(events.filter(event => isValidYmd(event.date) && eventCoversDate(event, ymd)))
}

export type Countdown = { event: CalendarEvent; days: number; ongoing: boolean; label: string }
export type CountdownMode = 'event' | 'custom'

/** 倒计时：有当天开始的事件优先取当天；否则进行中的多日事件；否则取最近未来事件。 */
export function nextCountdown(events: CalendarEvent[], today: string): Countdown | null {
  const active = events.filter(event => isValidYmd(event.date) && eventEnd(event) >= today)
  if (!active.length) return null
  const todayEvents = sortEvents(active.filter(event => event.date === today))
  if (todayEvents.length) {
    return { event: todayEvents[0], days: 0, ongoing: false, label: '就是今天' }
  }
  const ongoing = active.filter(event => event.date < today)
  if (ongoing.length) {
    const sortedOngoing = [...ongoing].sort((a, b) => {
      const endDiff = eventEnd(a).localeCompare(eventEnd(b))
      if (endDiff !== 0) return endDiff
      return (a.time ?? '00:00').localeCompare(b.time ?? '00:00')
    })
    return { event: sortedOngoing[0], days: 0, ongoing: true, label: '进行中' }
  }
  const future = sortEvents(active).sort((a, b) => {
    const dayDiff = diffDays(today, a.date) - diffDays(today, b.date)
    if (dayDiff !== 0) return dayDiff
    return (a.time ?? '00:00').localeCompare(b.time ?? '00:00')
  })
  const event = future[0]
  const days = diffDays(today, event.date)
  if (days === 0) return { event, days: 0, ongoing: false, label: '就是今天' }
  return { event, days, ongoing: false, label: '天后' }
}

export type CalendarCountdownTarget = { title: string; date: string; kind?: 'event' | 'custom' }
export type CountdownSnapshot = {
  title: string
  date: string
  days: number
  label: string
  updatedAt: number
}

/** 倒计时组件快照：目标日期支持手填（meta 里的 calendar-countdown-target）或取最近事件。 */
export function buildCountdownSnapshot(
  events: CalendarEvent[], today: string, target?: CalendarCountdownTarget | null, now = Date.now(),
): CountdownSnapshot | null {
  if (target && isValidYmd(target.date)) {
    const days = diffDays(today, target.date)
    return {
      title: target.title || '倒计时',
      date: target.date,
      days: Math.abs(days),
      label: days < 0 ? '天前已过' : days === 0 ? '就是今天' : '天后',
      updatedAt: now,
    }
  }
  const next = nextCountdown(events, today)
  if (!next) return null
  return {
    title: next.event.title,
    date: next.event.date,
    days: next.days,
    label: next.ongoing ? '进行中' : next.label,
    updatedAt: now,
  }
}

// ---------- ICS ----------

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
}

function unescapeIcsText(value: string): string {
  return value.replace(/\\([\\,;nN])/g, (_, ch: string) => ch === 'n' || ch === 'N' ? '\n' : ch)
}

function utf8Length(char: string): number {
  const code = char.codePointAt(0) ?? 0
  if (code <= 0x7f) return 1
  if (code <= 0x7ff) return 2
  if (code <= 0xffff) return 3
  return 4
}

/** RFC 5545：每行不超过 75 字节，续行以空格开头；不能把中文/emoji 劈成半个。 */
function foldIcsLine(line: string): string {
  const parts: string[] = []
  let current = ''
  let bytes = 0
  for (const char of line) {
    const size = utf8Length(char)
    if (bytes + size > 75 && current) {
      parts.push(current)
      current = ' ' + char
      bytes = 1 + size
    } else {
      current += char
      bytes += size
    }
  }
  parts.push(current)
  return parts.join('\r\n')
}

function compactDate(ymd: string): string {
  return ymd.replace(/-/g, '')
}

function compactTime(time: string | undefined): string {
  return (time && isValidTime(time) ? time : '09:00').replace(':', '') + '00'
}

function utcStamp(date: Date): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  const h = String(date.getUTCHours()).padStart(2, '0')
  const min = String(date.getUTCMinutes()).padStart(2, '0')
  const s = String(date.getUTCSeconds()).padStart(2, '0')
  return `${y}${m}${d}T${h}${min}${s}Z`
}

export function eventsToIcs(events: CalendarEvent[], now = new Date()): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Ziliaoku//School Calendar//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ]
  const stamp = utcStamp(now)
  for (const event of sortEvents(events)) {
    if (!isValidYmd(event.date)) continue
    const end = eventEnd(event)
    lines.push('BEGIN:VEVENT')
    lines.push(`UID:${event.sourceUid ? escapeIcsText(event.sourceUid) : `${event.id}@ziliaoku.app`}`)
    lines.push(`DTSTAMP:${stamp}`)
    if (event.time && isValidTime(event.time)) {
      const endTime = event.endTime && isValidTime(event.endTime) ? event.endTime : ''
      const startDate = compactDate(event.date)
      const endDateCompact = compactDate(end)
      lines.push(`DTSTART:${startDate}T${compactTime(event.time)}`)
      if (endTime) {
        lines.push(`DTEND:${endDateCompact}T${compactTime(endTime)}`)
      } else if (end !== event.date) {
        // 没有结束时间但跨多天：默认结束到结束日同一时间，避免被当成零时长
        lines.push(`DTEND:${endDateCompact}T${compactTime(event.time)}`)
      }
      // 单日且没有结束时间：不写 DTEND，避免导出成零时长事件；按 RFC 5545 允许省略
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compactDate(event.date)}`)
      lines.push(`DTEND;VALUE=DATE:${compactDate(addDays(end, 1))}`)
    }
    lines.push(`SUMMARY:${escapeIcsText(event.title)}`)
    if (event.note) lines.push(`DESCRIPTION:${escapeIcsText(event.note)}`)
    lines.push(`CATEGORIES:${EVENT_KIND_LABELS[event.kind]}`)
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(foldIcsLine).join('\r\n') + '\r\n'
}

type IcsProperty = { name: string; params: Record<string, string>; value: string }

function unfoldIcs(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '').split('\n')
}

function parseIcsProperty(line: string): IcsProperty | null {
  const colon = line.indexOf(':')
  if (colon <= 0) return null
  const left = line.slice(0, colon)
  const value = line.slice(colon + 1)
  const [rawName, ...rawParams] = left.split(';')
  const params: Record<string, string> = {}
  for (const raw of rawParams) {
    const eq = raw.indexOf('=')
    if (eq > 0) params[raw.slice(0, eq).toUpperCase()] = raw.slice(eq + 1).replace(/^"|"$/g, '')
  }
  return { name: rawName.toUpperCase(), params, value }
}

function localDateTimeParts(ms: number): { date: string; time: string } {
  const local = new Date(ms)
  return {
    date: `${String(local.getFullYear()).padStart(4, '0')}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`,
    time: `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`,
  }
}

/** 把带 TZID 的墙上时间转成 UTC 毫秒：常见时区走固定偏移，其它 IANA 时区用 Intl 反推（含夏令时）。 */
function zonedWallToUtcMs(year: number, month: number, day: number, hour: number, minute: number, second: number, tzid: string): number | null {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second)
  const key = tzid.trim()
  const upper = key.toUpperCase()
  if (upper === 'UTC' || upper === 'GMT' || upper === 'ETC/UTC' || upper === 'Z') return guess
  const fixed: Record<string, number> = {
    'ASIA/SHANGHAI': 480, 'ASIA/CHONGQING': 480, 'ASIA/HARBIN': 480, 'ASIA/HONG_KONG': 480,
    'ASIA/TAIPEI': 480, 'ASIA/MACAU': 480, 'ASIA/TOKYO': 540, 'ASIA/SEOUL': 540, 'ASIA/SINGAPORE': 480,
    'CHINA STANDARD TIME': 480,
  }
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: key, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    const offsetAt = (ms: number): number => {
      const parts = formatter.formatToParts(new Date(ms))
      const get = (type: string) => Number(parts.find(part => part.type === type)?.value ?? '0')
      const hourValue = get('hour') % 24
      return Date.UTC(get('year'), get('month') - 1, get('day'), hourValue, get('minute'), get('second')) - Math.floor(ms / 1000) * 1000
    }
    let utc = guess - offsetAt(guess)
    utc = guess - offsetAt(utc)
    return Number.isFinite(utc) ? utc : null
  } catch {
    const offset = fixed[upper]
    return offset === undefined ? null : guess - offset * 60000
  }
}

function parseIcsDateTime(value: string, params: Record<string, string>): { date: string; time?: string } | null {
  const raw = value.trim()
  const match = raw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?(Z)?$/)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const base = `${match[1]}-${match[2]}-${match[3]}`
  if (!isValidYmd(base)) return null
  const isDateOnly = params.VALUE === 'DATE' || !match[4]
  if (isDateOnly) return { date: base }
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6] ?? '0')
  // RFC 5545 的坏时间不能交给 Date.UTC 自动进位成下一天
  if (hour > 23 || minute > 59 || second > 59) return null
  if (match[7] === 'Z') {
    return localDateTimeParts(Date.UTC(year, month - 1, day, hour, minute, second))
  }
  const tzid = params.TZID
  if (tzid) {
    const utc = zonedWallToUtcMs(year, month, day, hour, minute, second, tzid)
    if (utc !== null) return localDateTimeParts(utc)
    // 不认识的 TZID 保持旧的本地时间解释，至少日期时间本身是合法的
  }
  return { date: base, time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` }
}

function parseUntil(value: string): { date: string; time?: string } | null {
  return parseIcsDateTime(value, value.length <= 8 ? { VALUE: 'DATE' } : {})
}

export function hashString(input: string): string {
  let hash = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

type ParsedDateTime = { date: string; time?: string }
type ParsedVevent = {
  uid?: string
  summary?: string
  description?: string
  start?: ParsedDateTime
  end?: ParsedDateTime
  rrule?: Record<string, string>
  categories?: string
  exdates?: ParsedDateTime[]
  rdates?: ParsedDateTime[]
  recurrenceId?: ParsedDateTime
}
type VeventOccurrence = { date: string; end?: ParsedDateTime; index: number }

const MAX_RRULE_OCCURRENCES = 400
const WEEKDAY_INDEX: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }
const RRULE_SUPPORTED_KEYS = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYSETPOS', 'WKST', 'BYMONTH'])

function weekdayIdx(ymd: string): number {
  return new Date(ymdToUtcMs(ymd)).getUTCDay()
}

function parseByDayRule(raw: string | undefined): { weekday: number; ordinal?: number }[] {
  if (!raw) return []
  const list: { weekday: number; ordinal?: number }[] = []
  for (const token of raw.split(',')) {
    const match = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(token.trim())
    if (!match) continue
    const ordinal = match[1] ? Number(match[1]) : undefined
    if (ordinal !== undefined && (!Number.isInteger(ordinal) || ordinal === 0)) continue
    list.push({ weekday: WEEKDAY_INDEX[match[2].toUpperCase()], ordinal })
  }
  return list
}

function parseNumberList(raw: string | undefined): number[] {
  if (!raw) return []
  return raw.split(',').map(value => Number(value.trim())).filter(value => Number.isInteger(value) && value !== 0)
}

function monthDates(year: number, month: number): string[] {
  const total = daysInMonth(year, month)
  return Array.from({ length: total }, (_, i) => `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`)
}

function byDayInMonth(year: number, month: number, rules: { weekday: number; ordinal?: number }[]): string[] {
  const dates = monthDates(year, month)
  const picked = new Set<string>()
  for (const rule of rules) {
    const matching = dates.filter(date => weekdayIdx(date) === rule.weekday)
    if (rule.ordinal === undefined) {
      matching.forEach(date => picked.add(date))
    } else {
      const target = rule.ordinal > 0 ? matching[rule.ordinal - 1] : matching[matching.length + rule.ordinal]
      if (target) picked.add(target)
    }
  }
  return [...picked].sort()
}

function applyBySetPos(dates: string[], raw: string | undefined): string[] {
  if (!raw) return dates
  const positions = parseNumberList(raw)
  if (!positions.length) return dates
  const picked = new Set<string>()
  for (const pos of positions) {
    const target = pos > 0 ? dates[pos - 1] : dates[dates.length + pos]
    if (target) picked.add(target)
  }
  return [...picked].sort()
}

function compareWallTime(a: { date: string; time?: string }, b: { date: string; time?: string }): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  if (!a.time || !b.time) return 0
  return a.time.localeCompare(b.time)
}

/** 把单个 VEVENT 按 RRULE 展开成若干次日程；支持 BYDAY/BYMONTHDAY/BYSETPOS/BYMONTH/WKST、EXDATE、RDATE。 */
function expandVevent(event: ParsedVevent): { occurrences: VeventOccurrence[]; warnings: string[]; truncated: boolean } {
  const start = event.start!
  const rule = event.rrule
  const warnings: string[] = []
  const makeOccurrence = (date: string, index: number): VeventOccurrence => ({
    date,
    end: event.end ? { date: addDays(date, Math.max(0, diffDays(start.date, event.end.date))), time: event.end.time } : undefined,
    index,
  })
  const finish = (rawOccurrences: VeventOccurrence[]): { occurrences: VeventOccurrence[]; warnings: string[] } => {
    const seen = new Set<string>()
    const kept: VeventOccurrence[] = []
    for (const occurrence of rawOccurrences) {
      const isEx = (event.exdates ?? []).some(ex => ex.date === occurrence.date && (!ex.time || !start.time || ex.time === start.time))
      if (isEx) continue
      const key = `${occurrence.date}|${start.time ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      kept.push(occurrence)
    }
    for (const rdate of event.rdates ?? []) {
      const isEx = (event.exdates ?? []).some(ex => ex.date === rdate.date && (!ex.time || !start.time || ex.time === start.time))
      if (isEx) continue
      const key = `${rdate.date}|${start.time ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      kept.push(makeOccurrence(rdate.date, 0))
    }
    kept.sort((a, b) => compareWallTime({ date: a.date, time: start.time }, { date: b.date, time: start.time }))
    kept.forEach((occurrence, index) => { occurrence.index = index })
    return { occurrences: kept, warnings }
  }
  if (!rule || !rule.FREQ) {
    return { ...finish([makeOccurrence(start.date, 0)]), truncated: false }
  }
  const freq = rule.FREQ.toUpperCase()
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) {
    warnings.push(`不支持的重复频率 ${freq}，已按单次日程导入`)
    return { ...finish([makeOccurrence(start.date, 0)]), truncated: false }
  }
  const unsupported = Object.keys(rule).filter(key => !RRULE_SUPPORTED_KEYS.has(key))
  if (unsupported.length) {
    warnings.push(`重复规则含暂不支持的参数 ${unsupported.join('、')}，已按可识别部分展开`)
  }
  const interval = Math.max(1, Math.floor(Number(rule.INTERVAL ?? '1') || 1))
  const ruleCount = rule.COUNT ? Math.max(1, Math.floor(Number(rule.COUNT) || 1)) : null
  const until = rule.UNTIL ? parseUntil(rule.UNTIL) : null
  const limit = Math.min(ruleCount ?? MAX_RRULE_OCCURRENCES, MAX_RRULE_OCCURRENCES)
  let truncated = Boolean(ruleCount && ruleCount > MAX_RRULE_OCCURRENCES)
  const byDay = parseByDayRule(rule.BYDAY)
  const byMonthDay = parseNumberList(rule.BYMONTHDAY)
  const byMonth = parseNumberList(rule.BYMONTH).filter(month => month >= 1 && month <= 12)
  const wkst = rule.WKST ? WEEKDAY_INDEX[rule.WKST.toUpperCase()] : 1
  const startYear = Number(start.date.slice(0, 4))
  const startMonth = Number(start.date.slice(5, 7))
  const startDay = Number(start.date.slice(8, 10))
  const raw: VeventOccurrence[] = []
  const rawSeen = new Set<string>()
  const pushCandidate = (date: string): boolean => {
    if (!isValidYmd(date)) return true
    if (date < start.date) return true
    if (until) {
      if (date > until.date) return false
      if (date === until.date && until.time && start.time && start.time > until.time) return false
    }
    if (rawSeen.has(date)) return true
    rawSeen.add(date)
    raw.push(makeOccurrence(date, raw.length))
    return raw.length < limit
  }
  const periodCandidates = (periodIndex: number): string[] => {
    if (freq === 'DAILY') {
      const date = addDays(start.date, periodIndex * interval)
      if (byDay.length && !byDay.some(ruleDay => ruleDay.weekday === weekdayIdx(date))) return []
      if (byMonth.length && !byMonth.includes(Number(date.slice(5, 7)))) return []
      if (byMonthDay.length) {
        const day = Number(date.slice(8, 10))
        const total = daysInMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7)))
        const ok = byMonthDay.some(value => value > 0 ? value === day : total + value + 1 === day)
        if (!ok) return []
      }
      return [date]
    }
    if (freq === 'WEEKLY') {
      const weekStart = addDays(start.date, -((weekdayIdx(start.date) - wkst + 7) % 7))
      const base = addDays(weekStart, periodIndex * 7 * interval)
      const days = byDay.length ? byDay.map(day => day.weekday) : [weekdayIdx(start.date)]
      const candidates = days.map(weekday => addDays(base, (weekday - wkst + 7) % 7)).filter(date => date >= start.date)
      return [...new Set(candidates)].sort()
    }
    if (freq === 'MONTHLY') {
      const firstOfMonth = `${start.date.slice(0, 7)}-01`
      const shifted = addMonths(firstOfMonth, periodIndex * interval)
      if (byMonth.length && !byMonth.includes(Number(shifted.slice(5, 7)))) return []
      const year = Number(shifted.slice(0, 4))
      const month = Number(shifted.slice(5, 7))
      let candidates: string[] = []
      if (byMonthDay.length) {
        const total = daysInMonth(year, month)
        const days = byMonthDay.map(value => value > 0 ? value : total + value + 1).filter(day => day >= 1 && day <= total)
        candidates = [...new Set(days)].sort((a, b) => a - b).map(day => `${shifted.slice(0, 7)}-${String(day).padStart(2, '0')}`)
        if (byDay.length) candidates = candidates.filter(date => byDay.some(ruleDay => ruleDay.weekday === weekdayIdx(date)))
      } else if (byDay.length) {
        candidates = byDayInMonth(year, month, byDay)
      } else {
        const maxDay = daysInMonth(year, month)
        candidates = [`${shifted.slice(0, 7)}-${String(Math.min(startDay, maxDay)).padStart(2, '0')}`]
      }
      return applyBySetPos(candidates.filter(date => date >= start.date), rule.BYSETPOS)
    }
    // YEARLY
    const year = startYear + periodIndex * interval
    const months = byMonth.length ? byMonth : [startMonth]
    const candidates: string[] = []
    for (const month of months) {
      const monthPrefix = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`
      if (byMonthDay.length) {
        const total = daysInMonth(year, month)
        const days = byMonthDay.map(value => value > 0 ? value : total + value + 1).filter(day => day >= 1 && day <= total)
        const dates = [...new Set(days)].sort((a, b) => a - b).map(day => `${monthPrefix}-${String(day).padStart(2, '0')}`)
        if (byDay.length) candidates.push(...dates.filter(date => byDay.some(ruleDay => ruleDay.weekday === weekdayIdx(date))))
        else candidates.push(...dates)
      } else if (byDay.length) {
        candidates.push(...byDayInMonth(year, month, byDay))
      } else {
        const maxDay = daysInMonth(year, month)
        candidates.push(`${monthPrefix}-${String(Math.min(startDay, maxDay)).padStart(2, '0')}`)
      }
    }
    return applyBySetPos(candidates.filter(date => date >= start.date), rule.BYSETPOS)
  }

  let hitCap = false
  for (let period = 0; period < 20000; period += 1) {
    if (raw.length >= limit) { hitCap = true; break }
    const candidates = periodCandidates(period)
    if (until) {
      // 当前周期起点已超过 UNTIL：后面周期只会更晚，直接收工
      const periodStamp = freq === 'DAILY' ? addDays(start.date, period * interval)
        : freq === 'WEEKLY' ? addDays(start.date, period * 7 * interval)
          : freq === 'MONTHLY' ? addMonths(start.date, period * interval)
            : `${String(startYear + period * interval).padStart(4, '0')}-01-01`
      if (periodStamp > until.date) break
    }
    let stop = false
    for (const date of candidates) {
      if (!pushCandidate(date)) { stop = true; hitCap = true; break }
    }
    if (stop) break
    if (freq === 'YEARLY' && yearTooFar(period, startYear, interval)) break
    if (freq === 'MONTHLY' && period * interval > 1200) break
    if (raw.length === 0 && period > 800) break
  }
  if (!raw.length) {
    warnings.push('重复规则没有生成有效日期，已保留开始日期')
    raw.push(makeOccurrence(start.date, 0))
  }
  // 达到 400 次上限：只有规则本身没写 COUNT（或 COUNT 超过 400）才算被截断
  if (hitCap && (ruleCount === null || ruleCount > MAX_RRULE_OCCURRENCES)) truncated = true
  if (truncated) warnings.push(`重复日程超过 ${MAX_RRULE_OCCURRENCES} 次上限，已截断到前 ${MAX_RRULE_OCCURRENCES} 次`)
  return { ...finish(raw), warnings, truncated }
}

function yearTooFar(period: number, startYear: number, interval: number): boolean {
  return startYear + period * interval > 2200
}

export type IcsParseResult = {
  events: CalendarEvent[]
  added: number
  skipped: number
  errors: string[]
  warnings: string[]
  obsoleteIds: string[]
}

export function parseCalendarIcs(text: string, existing: CalendarEvent[] = [], now = Date.now()): IcsParseResult {
  const lines = unfoldIcs(text)
  const rawEvents: ParsedVevent[] = []
  let current: ParsedVevent | null = null
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { current = {}; continue }
    if (line === 'END:VEVENT') {
      if (current) rawEvents.push(current)
      current = null
      continue
    }
    if (!current) continue
    const property = parseIcsProperty(line)
    if (!property) continue
    if (property.name === 'DTSTART') current.start = parseIcsDateTime(property.value, property.params) ?? undefined
    else if (property.name === 'DTEND') current.end = parseIcsDateTime(property.value, property.params) ?? undefined
    else if (property.name === 'SUMMARY') current.summary = unescapeIcsText(property.value)
    else if (property.name === 'DESCRIPTION') current.description = unescapeIcsText(property.value)
    else if (property.name === 'UID') current.uid = unescapeIcsText(property.value)
    else if (property.name === 'CATEGORIES') current.categories = unescapeIcsText(property.value)
    else if (property.name === 'EXDATE' || property.name === 'RDATE') {
      const parsed = property.value.split(',').map(item => parseIcsDateTime(item, property.params)).filter((item): item is ParsedDateTime => item !== null)
      if (property.name === 'EXDATE') current.exdates = [...(current.exdates ?? []), ...parsed]
      else current.rdates = [...(current.rdates ?? []), ...parsed]
    } else if (property.name === 'RECURRENCE-ID') {
      current.recurrenceId = parseIcsDateTime(property.value, property.params) ?? undefined
    } else if (property.name === 'RRULE') {
      const rule: Record<string, string> = {}
      for (const part of property.value.split(';')) {
        const eq = part.indexOf('=')
        if (eq > 0) rule[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).trim()
      }
      current.rrule = rule
    }
  }
  const result: IcsParseResult = { events: [], added: 0, skipped: 0, errors: [], warnings: [], obsoleteIds: [] }
  const seen = new Set(existing.map(event => event.sourceUid).filter((value): value is string => Boolean(value)))
  const newKeys = new Set<string>()
  const touchedBaseUids = new Set<string>()
  const overridesByUid = new Map<string, ParsedDateTime[]>()
  for (const raw of rawEvents) {
    if (raw.uid && raw.recurrenceId) {
      overridesByUid.set(raw.uid, [...(overridesByUid.get(raw.uid) ?? []), raw.recurrenceId])
    }
  }
  rawEvents.forEach((raw, rawIndex) => {
    if (!raw.start) { result.errors.push(`第 ${rawIndex + 1} 个事件缺少 DTSTART，已跳过`); return }
    const title = (raw.summary ?? '').trim() || '未命名日程'
    const baseUid = raw.uid?.trim() || `sig:${hashString(`${title}|${raw.start.date}|${raw.start.time ?? ''}`)}`
    const effective: ParsedVevent = raw.rrule && raw.uid && overridesByUid.has(raw.uid)
      ? { ...raw, exdates: [...(raw.exdates ?? []), ...(overridesByUid.get(raw.uid) ?? [])] }
      : raw.rrule ? { ...raw, exdates: raw.exdates } : { ...raw, exdates: raw.exdates }
    const expansion = expandVevent(effective)
    for (const warning of expansion.warnings) result.warnings.push(`「${title}」${warning}`)
    const occurrences = expansion.occurrences
    touchedBaseUids.add(baseUid)
    const occurrenceText = `${title} ${raw.categories ?? ''}`
    const kind: CalendarEventKind = /考试|测验|exam|quiz/i.test(occurrenceText) ? 'exam'
      : /放假|假期|holiday|vacation/i.test(occurrenceText) ? 'holiday'
        : /自定义|custom/i.test(occurrenceText) ? 'custom' : 'school'
    for (const occurrence of occurrences) {
      const dedupeKey = raw.recurrenceId
        ? `${baseUid}#${raw.recurrenceId.date}`
        : (occurrences.length > 1 || (raw.rrule && raw.rrule.COUNT !== '1'))
          ? `${baseUid}#${occurrence.date}`
          : baseUid
      newKeys.add(dedupeKey)
      touchedBaseUids.add(baseUid)
      if (seen.has(dedupeKey)) { result.skipped += 1; continue }
      seen.add(dedupeKey)
      let endDate = occurrence.end?.date
      let endTime = occurrence.end?.time
      // 全天事件 DTEND 是「不含当天」的排他日期，转成含当天的 endDate
      if (!raw.start!.time && endDate) {
        if (endDate > occurrence.date) endDate = addDays(endDate, -1)
        else endDate = occurrence.date
      }
      if (endDate && endDate < occurrence.date) { endDate = occurrence.date; endTime = undefined }
      const id = `cal-ics-${hashString(dedupeKey)}-${rawIndex}-${occurrence.index}`
      result.events.push({
        id,
        title,
        date: occurrence.date,
        endDate: endDate && endDate !== occurrence.date ? endDate : undefined,
        time: raw.start!.time,
        endTime: endTime && endTime !== raw.start!.time ? endTime : undefined,
        kind,
        note: raw.description?.trim() || undefined,
        sourceUid: dedupeKey,
        createdAt: now,
        updatedAt: now,
      })
      result.added += 1
    }
  })
  // 同一 UID 从单次改成每周重复（或反过来）时，旧 key 不在新 key 集合里，按系列清掉旧事件避免重复
  if (touchedBaseUids.size) {
    for (const old of existing) {
      const sourceUid = old.sourceUid
      if (!sourceUid || newKeys.has(sourceUid)) continue
      for (const baseUid of touchedBaseUids) {
        if (sourceUid === baseUid || sourceUid.startsWith(`${baseUid}#`)) {
          result.obsoleteIds.push(old.id)
          break
        }
      }
    }
  }
  return result
}

export function eventFromIcs(result: IcsParseResult): CalendarEvent[] {
  return result.events
}