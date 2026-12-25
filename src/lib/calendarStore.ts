import { applyStoreChanges, getAll, getMeta, remove, setMeta } from './localStore'
import { sanitizeCountdowns, type CountdownItem } from './countdowns'
import {
  EVENT_KIND_LABELS, eventsToIcs, isValidTime, isValidYmd, parseCalendarIcs, sortEvents,
  type CalendarEvent, type CalendarEventKind,
} from './schoolCalendar'

const STORE = 'calendar_events' as const
const TARGET_KEY = 'calendar-countdown-target'
const COUNTDOWNS_KEY = 'calendar-countdowns'

export type CountdownTarget = { title: string; date: string }

export async function loadCalendarEvents(): Promise<CalendarEvent[]> {
  const rows = await getAll<CalendarEvent>(STORE)
  const validKinds = Object.keys(EVENT_KIND_LABELS) as CalendarEventKind[]
  return sortEvents(rows
    .filter(row => row && typeof row.id === 'string' && isValidYmd(row.date))
    .map(row => validKinds.includes(row.kind) ? row : { ...row, kind: 'custom' as CalendarEventKind }))
}

export async function saveCalendarEvent(input: Omit<CalendarEvent, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: number }): Promise<CalendarEvent> {
  const title = input.title.trim()
  if (!title) throw new Error('日程名称不能为空')
  if (!isValidYmd(input.date)) throw new Error('开始日期格式应为 YYYY-MM-DD')
  const endInput = input.endDate?.trim() || ''
  if (endInput && !isValidYmd(endInput)) throw new Error('结束日期格式应为 YYYY-MM-DD')
  if (endInput && endInput < input.date) throw new Error('结束日期不能早于开始日期')
  const time = input.time?.trim() || ''
  const endTime = input.endTime?.trim() || ''
  if (time && !isValidTime(time)) throw new Error('开始时间格式应为 HH:mm')
  if (endTime && !isValidTime(endTime)) throw new Error('结束时间格式应为 HH:mm')
  if (endTime && !time) throw new Error('填了结束时间也要填开始时间')
  const hasLaterDate = Boolean(endInput && endInput > input.date)
  if (time && endTime && !hasLaterDate && endTime <= time) throw new Error('结束时间要晚于开始时间；跨夜请把结束日期选为次日')
  const kind = input.kind ?? 'custom'
  const validKinds = Object.keys(EVENT_KIND_LABELS) as string[]
  if (!validKinds.includes(kind)) throw new Error('日程类型无效')
  const now = Date.now()
  const record: CalendarEvent = {
    id: input.id ?? `cal-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title,
    date: input.date,
    endDate: endInput && endInput !== input.date ? endInput : undefined,
    time: time || undefined,
    endTime: time && endTime && (hasLaterDate || endTime !== time) ? endTime : undefined,
    kind,
    note: input.note?.trim() || undefined,
    sourceUid: input.sourceUid,
    createdAt: input.createdAt ?? now,
    updatedAt: now,
  }
  await applyStoreChanges(STORE, { puts: [record] })
  return record
}

export async function deleteCalendarEvent(id: string): Promise<void> {
  await remove(STORE, id)
}

export async function importCalendarIcsText(text: string): Promise<{ added: number; skipped: number; errors: string[]; warnings: string[]; events: CalendarEvent[] }> {
  const existing = await loadCalendarEvents()
  const result = parseCalendarIcs(text, existing)
  const obsolete = new Set(result.obsoleteIds)
  // 新增与清理旧系列放在同一个 IndexedDB 事务：中途失败整批回滚，重试时状态一致
  await applyStoreChanges(STORE, { puts: result.events, deletes: result.obsoleteIds })
  const events = sortEvents([...existing.filter(event => !obsolete.has(event.id)), ...result.events])
  return { added: result.added, skipped: result.skipped, errors: result.errors, warnings: result.warnings, events }
}

export async function exportCalendarIcsText(): Promise<string> {
  return eventsToIcs(await loadCalendarEvents())
}

export async function loadCountdownTarget(): Promise<CountdownTarget | null> {
  const raw = await getMeta<CountdownTarget | null>(TARGET_KEY, null)
  if (!raw || typeof raw.date !== 'string' || !isValidYmd(raw.date)) return null
  return { title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '倒计时', date: raw.date }
}

export async function saveCountdownTarget(target: CountdownTarget | null): Promise<void> {
  if (!target) { await setMeta(TARGET_KEY, null); return }
  if (!isValidYmd(target.date)) throw new Error('倒计时日期格式应为 YYYY-MM-DD')
  await setMeta(TARGET_KEY, { title: target.title.trim() || '倒计时', date: target.date })
}

export async function loadCountdowns(): Promise<CountdownItem[]> {
  return sanitizeCountdowns(await getMeta<unknown>(COUNTDOWNS_KEY, []))
}

export async function saveCountdowns(items: CountdownItem[]): Promise<void> {
  await setMeta(COUNTDOWNS_KEY, sanitizeCountdowns(items))
}