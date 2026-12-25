/**
 * 图书馆座位预约备忘（1.7.0，D3 离线版）。
 *
 * 真正的选座/签到在图书馆官方系统完成；这里只记「约了哪、几点、坐哪」并提醒状态。
 * 不登录图书馆账号、不抓座位图。
 */
import { readJson, removeKey, writeJson } from './safeStorage'
import { diffDays, isValidTime, isValidYmd } from './schoolCalendar'

export type SeatStatus = 'reserved' | 'checked' | 'done' | 'cancelled'

export type SeatBooking = {
  id: string
  library: string
  area: string
  seat: string
  /** YYYY-MM-DD */
  date: string
  /** HH:mm */
  startTime: string
  /** HH:mm */
  endTime: string
  status: SeatStatus
  note: string
  createdAt: number
}

export const SEAT_BOOKINGS_KEY = 'ziliaoku-seat-bookings-v1'
export const SEAT_BOOKING_MAX = 200
export const DEFAULT_SEAT_LIBRARY = '华中农业大学图书馆'
const TEXT_MAX = 30
const NOTE_MAX = 60

const STATUSES: SeatStatus[] = ['reserved', 'checked', 'done', 'cancelled']

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

export function sanitizeSeatBookings(raw: unknown): SeatBooking[] {
  if (!Array.isArray(raw)) return []
  const out: SeatBooking[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id || seen.has(record.id)) continue
    const date = typeof record.date === 'string' ? record.date.trim() : ''
    const startTime = typeof record.startTime === 'string' ? record.startTime.trim() : ''
    const endTime = typeof record.endTime === 'string' ? record.endTime.trim() : ''
    if (!isValidYmd(date) || !isValidTime(startTime) || !isValidTime(endTime) || endTime <= startTime) continue
    if (!STATUSES.includes(record.status as SeatStatus)) continue
    seen.add(record.id)
    out.push({
      id: record.id.slice(0, 64),
      library: clean(record.library, TEXT_MAX) || DEFAULT_SEAT_LIBRARY,
      area: clean(record.area, TEXT_MAX),
      seat: clean(record.seat, TEXT_MAX) || '待定',
      date,
      startTime,
      endTime,
      status: record.status as SeatStatus,
      note: clean(record.note, NOTE_MAX),
      createdAt: typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0,
    })
    if (out.length >= SEAT_BOOKING_MAX) break
  }
  return out
}

export function loadSeatBookings(): SeatBooking[] {
  return sanitizeSeatBookings(readJson<unknown>(SEAT_BOOKINGS_KEY, []))
}

export function saveSeatBookings(items: SeatBooking[]): boolean {
  const cleanItems = sanitizeSeatBookings(items)
  if (!cleanItems.length) { removeKey(SEAT_BOOKINGS_KEY); return true }
  return writeJson(SEAT_BOOKINGS_KEY, cleanItems)
}

export type SeatAddResult = { ok: true; booking: SeatBooking; items: SeatBooking[] } | { ok: false; error: string }

export function addSeatBooking(
  items: SeatBooking[],
  input: { library?: string; area: string; seat: string; date: string; startTime: string; endTime: string; note?: string },
  now = Date.now(),
): SeatAddResult {
  const date = (input.date || '').trim()
  const startTime = (input.startTime || '').trim()
  const endTime = (input.endTime || '').trim()
  if (!isValidYmd(date)) return { ok: false, error: '预约日期格式应为 YYYY-MM-DD' }
  if (!isValidTime(startTime) || !isValidTime(endTime)) return { ok: false, error: '开始和结束时间格式应为 HH:mm' }
  if (endTime <= startTime) return { ok: false, error: '结束时间要晚于开始时间' }
  if (items.length >= SEAT_BOOKING_MAX) return { ok: false, error: `预约备忘已满（最多 ${SEAT_BOOKING_MAX} 条）` }
  const booking: SeatBooking = {
    id: `sb-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    library: clean(input.library, TEXT_MAX) || DEFAULT_SEAT_LIBRARY,
    area: clean(input.area, TEXT_MAX),
    seat: clean(input.seat, TEXT_MAX) || '待定',
    date,
    startTime,
    endTime,
    status: 'reserved',
    note: clean(input.note, NOTE_MAX),
    createdAt: now,
  }
  return { ok: true, booking, items: [booking, ...items] }
}

export function setSeatStatus(items: SeatBooking[], id: string, status: SeatStatus): SeatBooking[] {
  return items.map(item => item.id === id ? { ...item, status } : item)
}

export function removeSeatBooking(items: SeatBooking[], id: string): SeatBooking[] {
  return items.filter(item => item.id !== id)
}

/** 未结束的排前面：今天/未来按日期时间升序，过去或已完成排后面按时间倒序。 */
export function sortSeatBookings(items: SeatBooking[], today: string): SeatBooking[] {
  const active = (booking: SeatBooking) => (booking.status === 'reserved' || booking.status === 'checked') && booking.date >= today
  return [...items].sort((a, b) => {
    const aActive = active(a)
    const bActive = active(b)
    if (aActive !== bActive) return aActive ? -1 : 1
    const aKey = `${a.date} ${a.startTime}`
    const bKey = `${b.date} ${b.startTime}`
    if (aKey !== bKey) return aActive ? aKey.localeCompare(bKey) : bKey.localeCompare(aKey)
    return b.createdAt - a.createdAt
  })
}

export function seatStatusLabel(booking: SeatBooking, today: string): string {
  if (booking.status === 'done') return '已完成'
  if (booking.status === 'cancelled') return '已取消'
  if (booking.status === 'checked') return '已签到'
  const days = diffDays(today, booking.date)
  if (days < 0) return '已过期'
  if (days === 0) return '今天'
  if (days === 1) return '明天'
  return `${days} 天后`
}