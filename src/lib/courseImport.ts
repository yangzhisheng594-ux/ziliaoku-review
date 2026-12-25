/**
 * 课表导入：把 .ics 日历文件变成 App 里的课程块。
 *
 * 为什么只认 ics：正方教务自己不带 ics 导出，但社区脚本（油猴「导出课程表」、华农老插件）
 * 都是生成 ics；学校的「输出 PDF」是打印排版，解析表格错一行就整天课错位，不敢碰。
 * ics 里本来就写着「每周一 8:00 到 9:40、重复到 12 月 31 日」，这正好是课表要的东西。
 *
 * 这里不引第三方库：ics 的语法就那么几条（折行、转义、RRULE），自己解比装依赖可控。
 */
import {
  DEFAULT_SLOTS, weekdayOf, weekOf, type CourseBlock, type SlotTime, type Term,
} from './timetable'

export type ImportIssue = {
  /** 出错内容在 .ics 原文里的行号（从 1 开始） */
  line: number
  /** 出错事件名；拿不到课程名时显示「未命名日程」 */
  name: string
  /** 给用户看的失败原因 */
  reason: string
}

export type ImportOutcome = {
  blocks: CourseBlock[]
  /** 从 ics 里推出来的「第一周周一」；推不出来就是 null */
  termStart: string | null
  /** 事件总数 / 认出来的课程块数 */
  events: number
  /** 认不出时间、跳过的事件数 */
  skipped: number
  warnings: string[]
  /** 真正会让整份导入失败的问题：缺时间、时间对不上节次、没课程名、非每周重复等；全天日程不算 */
  issues: ImportIssue[]
}

const ICS_DAY: Record<string, number> = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 7 }

/** ics 的行可能被折成多行（续行以空格或 tab 开头），先接回来；顺手记回原文行号 */
function unfoldIcsWithLines(text: string): { text: string; line: number }[] {
  const raw = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  const lines: { text: string; line: number }[] = []
  raw.forEach((line, index) => {
    if (/^[ \t]/.test(line) && lines.length) {
      lines[lines.length - 1].text += line.slice(1)
      return
    }
    lines.push({ text: line, line: index + 1 })
  })
  return lines
}

/** ics 的行可能被折成多行（续行以空格或 tab 开头），先接回来 */
export function unfoldIcs(text: string): string[] {
  return unfoldIcsWithLines(text).map(item => item.text)
}

/** ics 的值里 \, \; \n \\ 都是转义，读文本前得还原 */
function unescapeText(value: string): string {
  return value
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim()
}

type Prop = { name: string; params: Record<string, string>; value: string }

function parseProp(line: string): Prop | null {
  const colon = splitAtColon(line)
  if (colon < 0) return null
  const head = line.slice(0, colon)
  const value = line.slice(colon + 1)
  const parts = head.split(';')
  const name = (parts.shift() ?? '').toUpperCase()
  const params: Record<string, string> = {}
  for (const part of parts) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    params[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).replace(/^"|"$/g, '')
  }
  return { name, params, value }
}

/** 冒号不能拿 split(':') 找：DESCRIPTION 里也可能有冒号，但属性名和参数里不会有 */
function splitAtColon(line: string): number {
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '"') quoted = !quoted
    if (char === ':' && !quoted) return index
  }
  return -1
}

/** 某时区在某一时刻的偏移（毫秒，wall - utc）：Intl 反推，不依赖手机所在时区（B029） */
function timeZoneOffsetMs(timeZone: string, timestamp: number): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(timestamp))
    const pick = (type: string) => Number(parts.find(part => part.type === type)?.value ?? 0)
    const wall = Date.UTC(pick('year'), pick('month') - 1, pick('day'), pick('hour'), pick('minute'), pick('second'))
    return wall - timestamp
  } catch {
    // 非法时区名（个别教务脚本写 "China Standard Time"）：退回设备本机偏移
    return -new Date(timestamp).getTimezoneOffset() * 60_000
  }
}

function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, second: number, timeZone: string): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second)
  const first = guess - timeZoneOffsetMs(timeZone, guess)
  return guess - timeZoneOffsetMs(timeZone, first)
}

/** 20260901T080000Z / 20260901T080000 / 20260901 */
type Stamp = {
  /** 墙上时间（用设备本地构造器承载，getHours/getDay 取到的就是 ics 里写的钟点） */
  date: Date
  hasTime: boolean
  utc: boolean
  /** 真实 UTC 时间戳：跨时区比 UNTIL 用 */
  instant: number
  tzid: string
}

function parseStamp(value: string, params: Record<string, string>): Stamp | null {
  const text = (value || '').trim()
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(text)
  if (!match) return null
  const [, y, m, d, hh, mm, ss, z] = match
  const year = Number(y), month = Number(m), day = Number(d)
  const hour = Number(hh || 0), minute = Number(mm || 0), second = Number(ss || 0)
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null
  const hasTime = Boolean(hh)
  const tzid = params.TZID || ''
  const utc = Boolean(z) || /UTC|GMT|Z/i.test(tzid)
  let date: Date
  let instant: number
  if (z) {
    // 带 Z 的是真 UTC：按 UTC 记录绝对时刻，显示用设备本地时间
    instant = Date.UTC(year, month - 1, day, hour, minute, second)
    date = new Date(instant)
  } else if (hasTime && tzid && !utc) {
    // 带 TZID 的本地时间：钟点保持 ics 原文（课表按学校钟点排节次），绝对时刻按 TZID 换算。
    // 以前直接按设备时区造 Date，手机不在国内时星期/日期全偏（B029）。
    date = new Date(year, month - 1, day, hour, minute, second)
    instant = zonedTimeToUtc(year, month, day, hour, minute, second, tzid)
  } else {
    date = hasTime
      ? new Date(year, month - 1, day, hour, minute, second)
      : new Date(year, month - 1, day)
    instant = date.getTime()
  }
  if (Number.isNaN(date.getTime())) return null
  // JS Date 会把 20260230 进位成 3 月 2 日且不报错，必须回读：日期一旦进位，整学期周次全错
  const sameDay = z
    ? new Date(instant).getUTCFullYear() === year && new Date(instant).getUTCMonth() === month - 1 && new Date(instant).getUTCDate() === day
    : date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
  if (!sameDay) return null
  return { date, hasTime, utc, instant, tzid }
}

type Rule = { freq: string; interval: number; byDay: number[]; until: Stamp | null; count: number }

function parseRule(value: string): Rule | null {
  const rule: Rule = { freq: 'WEEKLY', interval: 1, byDay: [], until: null, count: 0 }
  for (const part of value.split(';')) {
    const [key, raw] = part.split('=')
    if (!key || raw === undefined) continue
    const name = key.toUpperCase()
    if (name === 'FREQ') rule.freq = raw.toUpperCase()
    if (name === 'INTERVAL') rule.interval = Math.max(1, Number(raw) || 1)
    if (name === 'BYDAY') {
      rule.byDay = raw.split(',')
        .map(item => ICS_DAY[item.trim().toUpperCase().slice(-2)])
        .filter((day): day is number => Boolean(day))
    }
    if (name === 'UNTIL') {
      const stamp = parseStamp(raw, {})
      if (!stamp) { rule.until = null; continue }
      // 只写日期（20261214）时表示「这一整天都算」，按日期比；带时刻的按绝对时刻比
      rule.until = stamp
    }
    if (name === 'COUNT') rule.count = Math.max(0, Number(raw) || 0)
  }
  return rule
}

function hhmm(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
}

/** 时刻 → 第几节：找开始时间最接近的那一节（差 35 分钟以内算命中；上下课时间各校会差半小时）。
 *  首节前放宽到 90 分钟：07:00 早课归到第 1 节，不再整门被跳（B024）。 */
function slotFromTime(time: string, slots: SlotTime[]): number | null {
  const minutes = toMinutes(time)
  const first = slots[0]
  if (first && minutes < toMinutes(first.start) && toMinutes(first.start) - minutes <= 90) return first.slot
  let best: { slot: number; diff: number } | null = null
  for (const item of slots) {
    const diff = Math.abs(toMinutes(item.start) - minutes)
    if (!best || diff < best.diff) best = { slot: item.slot, diff }
  }
  return best && best.diff <= 35 ? best.slot : null
}

/** 结束时刻 → 最后一节：只算「已经开始过」的节次（开始时间 <= 结束时间）。
 *  以前用 < minutes + 5，08:54 下课（离 08:55 第二节还差 1 分钟）会被多算一节（B023）。 */
function endSlotFromTime(time: string, slots: SlotTime[]): number | null {
  const minutes = toMinutes(time)
  let best: number | null = null
  for (const item of slots) {
    if (toMinutes(item.start) <= minutes) best = item.slot
  }
  return best
}

/** 周次集合 → "1-16" 这种紧凑写法 */
function compressWeeks(weeks: Set<number>): string {
  const sorted = [...weeks].sort((a, b) => a - b)
  if (!sorted.length) return ''
  const parts: string[] = []
  let start = sorted[0]
  let prev = sorted[0]
  for (const week of sorted.slice(1)) {
    if (week === prev + 1) { prev = week; continue }
    parts.push(start === prev ? `${start}` : `${start}-${prev}`)
    start = week
    prev = week
  }
  parts.push(start === prev ? `${start}` : `${start}-${prev}`)
  return parts.join(',')
}

function mondayOf(date: Date): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const weekday = weekdayOf(copy)
  copy.setDate(copy.getDate() - (weekday - 1))
  return copy
}

function ymd(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function parseYmd(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value || '').trim())
  if (!match) return null
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  const date = new Date(year, month - 1, day)
  // 同 parseStamp：2026-02-30 会被 Date 进位成 3-2，回读不一致就判无效
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date
}

type RawEvent = {
  uid: string
  summary: string
  teacher: string
  room: string
  status: string
  start: Stamp | null
  end: Stamp | null
  rule: Rule | null
  exdates: string[]
  recurrenceId: Stamp | null
  /** BEGIN:VEVENT 在原文里的行号 */
  line: number
  startLine: number | null
  ruleLine: number | null
}

function addToMap(map: Map<string, Set<string>>, key: string, value: string) {
  if (!key || !value) return
  const set = map.get(key) ?? new Set<string>()
  set.add(value)
  map.set(key, set)
}

/**
 * 解析 ics 文本。
 * 流程：先读完所有 VEVENT（UID/STATUS/RECURRENCE-ID/EXDATE 要跨事件对齐，不能边读边展开），
 * 再统一展开 RRULE。
 */
export function parseIcsBlocks(text: string, term: Term, slots: SlotTime[] = DEFAULT_SLOTS): ImportOutcome {
  const folded = unfoldIcsWithLines(text)
  const lines = folded.map(item => item.text)
  const warnings: string[] = []
  const issues: ImportIssue[] = []
  // 有些学期第一周不上课（入学教育周），最早那节课已经是第二周，
  // 光靠"最早一节课"倒推就会把整张表算早一周。所以允许 ics 自带学期起点。
  const hintLine = lines.find(item => /^X-ZLK-TERM-START[:;]/i.test(item.trim()))
  const hintStart = hintLine ? parseStamp(hintLine.slice(hintLine.indexOf(':') + 1), {})?.date ?? null : null

  const rawEvents: RawEvent[] = []
  let inside = false
  let current: RawEvent | null = null
  for (const item of folded) {
    const line = item.text
    const upper = line.toUpperCase()
    if (upper === 'BEGIN:VEVENT') {
      inside = true
      current = {
        uid: '', summary: '', teacher: '', room: '', status: '', start: null, end: null,
        rule: null, exdates: [], recurrenceId: null, line: item.line, startLine: null, ruleLine: null,
      }
      continue
    }
    if (upper === 'END:VEVENT') {
      if (current) rawEvents.push(current)
      inside = false
      current = null
      continue
    }
    if (!inside || !current) continue
    const prop = parseProp(line)
    if (!prop) continue
    if (prop.name === 'UID') current.uid = prop.value.trim()
    else if (prop.name === 'STATUS') current.status = prop.value.trim().toUpperCase()
    else if (prop.name === 'SUMMARY') current.summary = unescapeText(prop.value)
    else if (prop.name === 'LOCATION') current.room = unescapeText(prop.value)
    else if (prop.name === 'DESCRIPTION') {
      const description = unescapeText(prop.value)
      const teacher = description.match(/教师[：:]\s*([^\s,，;；]+)/)?.[1] ?? ''
      if (teacher) current.teacher = teacher
    } else if (prop.name === 'DTSTART') {
      current.start = parseStamp(prop.value, prop.params)
      current.startLine = item.line
    } else if (prop.name === 'DTEND') current.end = parseStamp(prop.value, prop.params)
    else if (prop.name === 'RECURRENCE-ID') current.recurrenceId = parseStamp(prop.value, prop.params)
    else if (prop.name === 'RRULE') {
      current.rule = parseRule(prop.value)
      current.ruleLine = item.line
    } else if (prop.name === 'EXDATE') {
      for (const part of prop.value.split(',')) {
        const stamp = parseStamp(part, prop.params)
        if (stamp) current.exdates.push(ymd(stamp.date))
      }
    }
  }

  // EXDATE / RECURRENCE-ID 按 UID 归类；没有 UID 的野文件才退回按课程名（B027）
  const excludedByUid = new Map<string, Set<string>>()
  const excludedBySummary = new Map<string, Set<string>>()
  const overriddenByUid = new Map<string, Set<string>>()
  for (const event of rawEvents) {
    for (const date of event.exdates) {
      if (event.uid) addToMap(excludedByUid, event.uid, date)
      else addToMap(excludedBySummary, event.summary, date)
    }
    if (event.recurrenceId && event.uid) {
      addToMap(overriddenByUid, event.uid, ymd(event.recurrenceId.date))
    }
    if (event.status === 'CANCELLED') {
      // 取消单次（RECURRENCE-ID + STATUS:CANCELLED）：既让这条不产出，也要屏蔽母事件那一次（B028）
      const cancelDate = event.recurrenceId ? ymd(event.recurrenceId.date) : event.start ? ymd(event.start.date) : ''
      if (cancelDate) {
        if (event.uid) addToMap(excludedByUid, event.uid, cancelDate)
        else addToMap(excludedBySummary, event.summary, cancelDate)
      }
    }
  }

  const drafts: { name: string; teacher: string; room: string; weekday: number; startSlot: number; endSlot: number; weeks: Set<number>; firstDate: Date }[] = []
  let events = 0
  let skipped = 0

  const eventInstant = (wallDate: Date, reference: Stamp): number => {
    if (reference.tzid && !reference.utc && reference.hasTime) {
      return zonedTimeToUtc(
        wallDate.getFullYear(), wallDate.getMonth() + 1, wallDate.getDate(),
        wallDate.getHours(), wallDate.getMinutes(), wallDate.getSeconds(), reference.tzid,
      )
    }
    return wallDate.getTime()
  }

  for (const event of rawEvents) {
    events += 1
    const { summary, start, end, rule, uid } = event
    if (event.status === 'CANCELLED') { skipped += 1; continue }
    if (!summary) {
      skipped += 1
      issues.push({ line: event.line, name: '未命名日程', reason: '缺少课程名称' })
      continue
    }
    if (!start) {
      skipped += 1
      warnings.push(`${summary}：没有开始时间，跳过`)
      issues.push({ line: event.line, name: summary, reason: '没有开始时间' })
      continue
    }
    // 全天日程（节假日、校历事件）不是课：没有具体上课时间，硬塞进第 1-2 节会变成假课
    if (!start.hasTime) { skipped += 1; warnings.push(`${summary}：全天日程不是课程，跳过`); continue }

    const startRef = event.recurrenceId ?? start
    const startTime = hhmm(startRef.date)
    const startSlot = slotFromTime(startTime, slots)
    const endSlot = (end?.hasTime ? endSlotFromTime(hhmm(end.date), slots) : null) ?? (startSlot ? startSlot + 1 : 2)
    if (startSlot === null) {
      skipped += 1
      warnings.push(`${summary}：开始时间 ${startTime} 对不上任何节次，跳过`)
      issues.push({ line: event.startLine ?? event.line, name: summary, reason: `开始时间 ${startTime} 对不上任何节次` })
      continue
    }

    if (rule && rule.freq !== 'WEEKLY' && !event.recurrenceId) {
      warnings.push(`${summary}：只支持每周重复（${rule.freq}），按第一次课处理`)
      issues.push({ line: event.ruleLine ?? event.line, name: summary, reason: `只支持每周重复（${rule.freq}）` })
    }

    const termMonday = parseYmd(term.startDate) ?? hintStart
    const activeRule = event.recurrenceId ? null : rule
    const days = event.recurrenceId
      ? [weekdayOf(event.recurrenceId.date)]
      : activeRule?.byDay.length ? activeRule.byDay : [weekdayOf(start.date)]
    const summaryExcluded = !uid ? excludedBySummary.get(summary) : undefined
    const uidExcluded = uid ? excludedByUid.get(uid) : undefined
    const uidOverridden = uid ? overriddenByUid.get(uid) : undefined
    const isSkippedDate = (date: Date) => {
      const key = ymd(date)
      return Boolean(uidExcluded?.has(key) || summaryExcluded?.has(key) || uidOverridden?.has(key))
    }

    for (const weekday of days) {
      const first = new Date(start.date.getFullYear(), start.date.getMonth(), start.date.getDate())
      if (event.recurrenceId) {
        // 覆盖实例直接落在 RECURRENCE-ID 那天，不再按 BYDAY 往后找
        const overrideDate = new Date(event.recurrenceId.date)
        const week = weekOf({ startDate: ymd(termMonday ?? mondayOf(overrideDate)), totalWeeks: term.totalWeeks }, overrideDate)
        if (week > 0) {
          drafts.push({ name: summary, teacher: event.teacher, room: event.room, weekday, startSlot, endSlot, weeks: new Set([week]), firstDate: overrideDate })
        }
        continue
      }
      first.setDate(first.getDate() + ((weekday - weekdayOf(first) + 7) % 7))
      const baseMonday = termMonday ?? mondayOf(first)
      const weeks = new Set<number>()
      const step = activeRule?.freq === 'WEEKLY' ? Math.max(1, activeRule.interval) : 0
      const count = activeRule?.count ?? 0
      if (!activeRule || step === 0) {
        const week = weekOf({ startDate: ymd(baseMonday), totalWeeks: term.totalWeeks }, first)
        if (week > 0) weeks.add(week)
      } else {
        const totalWeeks = term.totalWeeks > 0 ? term.totalWeeks : 18
        const termEnd = new Date(baseMonday.getFullYear(), baseMonday.getMonth(), baseMonday.getDate() + totalWeeks * 7 - 1, 23, 59, 59, 999)
        // 没 COUNT/UNTIL 的 RRULE 只展开到学期末，不再固定 400 次把 weeks 拉爆（B026）
        const maxLoops = Math.min(400, count > 0
          ? Math.max(1, Math.ceil(count * step)) + 2
          : Math.max(1, Math.ceil(totalWeeks / step) + 3))
        let seen = 0
        for (let index = 0; index < maxLoops; index += 1) {
          const occurrence = new Date(first)
          occurrence.setDate(occurrence.getDate() + index * 7 * step)
          if (occurrence > termEnd) break
          const instant = eventInstant(occurrence, start)
          if (activeRule.until) {
            if (activeRule.until.hasTime) {
              if (instant > activeRule.until.instant) break
            } else if (ymd(occurrence) > ymd(activeRule.until.date)) break
          }
          if (count && seen >= count) break
          seen += 1
          if (isSkippedDate(occurrence)) continue
          const week = weekOf({ startDate: ymd(baseMonday), totalWeeks }, occurrence)
          if (week > 0 && week <= totalWeeks) weeks.add(week)
        }
      }
      if (!weeks.size) continue
      drafts.push({
        name: summary, teacher: event.teacher, room: event.room,
        weekday, startSlot, endSlot, weeks, firstDate: first,
      })
    }
  }

  // 同名同星期同节次合并：老师一边为空也算同一门（补全老师/教室）；两位不同老师并存（B025/B039）
  const merged: { block: { name: string; teacher: string; room: string; weekday: number; startSlot: number; endSlot: number }; weeks: Set<number> }[] = []
  for (const draft of drafts) {
    const hit = merged.find(item =>
      item.block.name === draft.name
      && item.block.weekday === draft.weekday
      && item.block.startSlot === draft.startSlot
      && item.block.endSlot === draft.endSlot
      && (!item.block.teacher || !draft.teacher || item.block.teacher === draft.teacher))
    if (hit) {
      for (const week of draft.weeks) hit.weeks.add(week)
      if (draft.teacher) hit.block.teacher = draft.teacher
      if (draft.room) hit.block.room = draft.room
      continue
    }
    merged.push({
      block: { name: draft.name, teacher: draft.teacher, room: draft.room, weekday: draft.weekday, startSlot: draft.startSlot, endSlot: draft.endSlot },
      weeks: new Set(draft.weeks),
    })
  }

  const blocks: CourseBlock[] = merged.map((item, index) => ({
    id: `ics-${Date.now().toString(36)}-${index}`,
    name: item.block.name,
    teacher: item.block.teacher,
    room: item.block.room,
    weekday: item.block.weekday,
    startSlot: item.block.startSlot,
    endSlot: item.block.endSlot,
    weeks: compressWeeks(item.weeks),
  }))

  const earliest = drafts.map(item => item.firstDate.getTime()).sort((a, b) => a - b)[0]
  const termStart = term.startDate
    ? null
    : hintStart
      ? ymd(hintStart)
      : (earliest ? ymd(mondayOf(new Date(earliest))) : null)
  if (!blocks.length) warnings.push('没认出课程：确认是课表 .ics')

  return { blocks, termStart, events, skipped, warnings, issues }
}

/** 导入的课怎么并进现有课表：同名同星期同节次同老师替换（周次更新），其余追加；
 *  新事件没带老师/教室时保留旧值，不把已有信息盖空（B025）。 */
export function mergeBlocks(existing: CourseBlock[], incoming: CourseBlock[]): CourseBlock[] {
  const sameSlot = (a: CourseBlock, b: CourseBlock) =>
    a.name === b.name && a.weekday === b.weekday && a.startSlot === b.startSlot && a.endSlot === b.endSlot
  // 同一门课同一位老师替换；老师一边为空（旧数据/导入没写）也认作同一门；
  // 同时间两位不同老师（单双周分头）不能互盖（B039）
  const compatible = (a: CourseBlock, b: CourseBlock) => sameSlot(a, b) && (!a.teacher || !b.teacher || a.teacher === b.teacher)
  const result = [...existing]
  for (const block of incoming) {
    const index = result.findIndex(previous => compatible(previous, block))
    if (index >= 0) {
      const previous = result[index]
      result[index] = { ...block, teacher: block.teacher || previous.teacher, room: block.room || previous.room }
    } else {
      result.push(block)
    }
  }
  return result.sort((a, b) => a.weekday - b.weekday || a.startSlot - b.startSlot)
}