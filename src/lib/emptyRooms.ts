/**
 * 空教室（1.7.0）：本地教室清单 + 手动占用 + 用「我的课表」排除上课教室。
 *
 * 不登录教务、不抓空闲教室接口；只算这台设备上知道的教室和占用时段。
 * 真实全校空闲教室仍以学校官方（企业微信 → 教育教学在线 → 空闲教室）为准。
 */
import { readJson, removeKey, writeJson } from './safeStorage'

export type Room = {
  id: string
  building: string
  room: string
  capacity: number | null
  note: string
  createdAt: number
}

export type RoomBlock = {
  id: string
  roomId: string
  /** 1=周一 … 7=周日 */
  weekday: number
  startSlot: number
  endSlot: number
  note: string
  createdAt: number
}

export type CourseOccupancy = {
  weekday: number
  startSlot: number
  endSlot: number
  room: string
}

export const ROOMS_KEY = 'ziliaoku-empty-rooms-v1'
export const ROOM_BLOCKS_KEY = 'ziliaoku-room-blocks-v1'
export const ROOM_MAX = 200
export const ROOM_BLOCK_MAX = 500
export const SLOT_MIN = 1
export const SLOT_MAX = 12
const TEXT_MAX = 40
const NOTE_MAX = 60

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

function validSlot(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= SLOT_MIN && value <= SLOT_MAX
}

function validWeekday(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 7
}

/** 教室写法归一：去空白、全角转半角、大写，避免「一教 101」和「一教101」算两间。 */
export function normalizeRoomText(value: string): string {
  return (value || '')
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/[\s\u3000]+/g, '')
    .toUpperCase()
}

export function roomKey(building: string, room: string): string {
  return `${normalizeRoomText(building)}|${normalizeRoomText(room)}`
}

export function roomOccupiedByCourse(course: CourseOccupancy, room: Pick<Room, 'building' | 'room'>): boolean {
  const text = normalizeRoomText(course.room)
  return text.includes(normalizeRoomText(room.building)) && text.includes(normalizeRoomText(room.room))
}

export function sanitizeRooms(raw: unknown): Room[] {
  if (!Array.isArray(raw)) return []
  const out: Room[] = []
  const seen = new Set<string>()
  const seenKeys = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id || seen.has(record.id)) continue
    const building = cleanText(record.building, TEXT_MAX)
    const room = cleanText(record.room, TEXT_MAX)
    if (!building || !room) continue
    const key = roomKey(building, room)
    if (seenKeys.has(key)) continue
    seen.add(record.id)
    seenKeys.add(key)
    const capacityRaw = typeof record.capacity === 'number' && Number.isFinite(record.capacity) ? Math.round(record.capacity) : null
    out.push({
      id: record.id.slice(0, 64),
      building,
      room,
      capacity: capacityRaw && capacityRaw > 0 && capacityRaw <= 2000 ? capacityRaw : null,
      note: cleanText(record.note, NOTE_MAX),
      createdAt: typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0,
    })
    if (out.length >= ROOM_MAX) break
  }
  return out
}

export function sanitizeRoomBlocks(raw: unknown): RoomBlock[] {
  if (!Array.isArray(raw)) return []
  const out: RoomBlock[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id || seen.has(record.id)) continue
    if (typeof record.roomId !== 'string' || !record.roomId) continue
    if (!validWeekday(record.weekday) || !validSlot(record.startSlot) || !validSlot(record.endSlot)) continue
    const startSlot = Math.min(record.startSlot, record.endSlot)
    const endSlot = Math.max(record.startSlot, record.endSlot)
    seen.add(record.id)
    out.push({
      id: record.id.slice(0, 64),
      roomId: record.roomId.slice(0, 64),
      weekday: record.weekday,
      startSlot,
      endSlot,
      note: cleanText(record.note, NOTE_MAX),
      createdAt: typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0,
    })
    if (out.length >= ROOM_BLOCK_MAX) break
  }
  return out
}

export function loadRooms(): Room[] {
  return sanitizeRooms(readJson<unknown>(ROOMS_KEY, []))
}

export function saveRooms(items: Room[]): boolean {
  const clean = sanitizeRooms(items)
  if (!clean.length) { removeKey(ROOMS_KEY); return true }
  return writeJson(ROOMS_KEY, clean)
}

export function loadRoomBlocks(): RoomBlock[] {
  return sanitizeRoomBlocks(readJson<unknown>(ROOM_BLOCKS_KEY, []))
}

export function saveRoomBlocks(items: RoomBlock[]): boolean {
  const clean = sanitizeRoomBlocks(items)
  if (!clean.length) { removeKey(ROOM_BLOCKS_KEY); return true }
  return writeJson(ROOM_BLOCKS_KEY, clean)
}

export type AddRoomResult = { ok: true; room: Room; items: Room[] } | { ok: false; error: string }

export function addRoom(
  items: Room[],
  input: { building: string; room: string; capacity?: string; note?: string },
  now = Date.now(),
): AddRoomResult {
  const building = cleanText(input.building, TEXT_MAX)
  const room = cleanText(input.room, TEXT_MAX)
  if (!building) return { ok: false, error: '先填教学楼名，例如 一教' }
  if (!room) return { ok: false, error: '先填教室号，例如 101' }
  if (items.length >= ROOM_MAX) return { ok: false, error: `教室清单已满（最多 ${ROOM_MAX} 间）` }
  if (items.some(item => roomKey(item.building, item.room) === roomKey(building, room))) {
    return { ok: false, error: '这间教室已经在清单里了' }
  }
  const rawCapacity = String(input.capacity ?? '').trim()
  let capacity: number | null = null
  if (rawCapacity) {
    const value = Number(rawCapacity)
    if (!Number.isInteger(value) || value <= 0 || value > 2000) return { ok: false, error: '座位数填 1–2000 的整数，或留空' }
    capacity = value
  }
  const entry: Room = {
    id: `rm-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    building,
    room,
    capacity,
    note: cleanText(input.note, NOTE_MAX),
    createdAt: now,
  }
  return { ok: true, room: entry, items: [...items, entry] }
}

export function removeRoom(items: Room[], roomId: string): Room[] {
  return items.filter(item => item.id !== roomId)
}

export function addRoomBlock(
  blocks: RoomBlock[],
  rooms: Room[],
  input: { roomId: string; weekday: number; startSlot: number; endSlot: number; note?: string },
  now = Date.now(),
): { ok: true; block: RoomBlock; items: RoomBlock[] } | { ok: false; error: string } {
  if (!rooms.some(room => room.id === input.roomId)) return { ok: false, error: '先选一间清单里的教室' }
  if (!validWeekday(input.weekday)) return { ok: false, error: '星期几不对' }
  if (!validSlot(input.startSlot) || !validSlot(input.endSlot)) return { ok: false, error: '节次要在 1–12 之间' }
  if (blocks.length >= ROOM_BLOCK_MAX) return { ok: false, error: `手动占用已满（最多 ${ROOM_BLOCK_MAX} 条）` }
  const block: RoomBlock = {
    id: `rb-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    roomId: input.roomId,
    weekday: input.weekday,
    startSlot: Math.min(input.startSlot, input.endSlot),
    endSlot: Math.max(input.startSlot, input.endSlot),
    note: cleanText(input.note, NOTE_MAX),
    createdAt: now,
  }
  return { ok: true, block, items: [...blocks, block] }
}

export function removeRoomBlock(blocks: RoomBlock[], blockId: string): RoomBlock[] {
  return blocks.filter(block => block.id !== blockId)
}

function overlaps(dayA: number, startA: number, endA: number, dayB: number, startB: number, endB: number): boolean {
  return dayA === dayB && startA <= endB && endA >= startB
}

/** 某天某节次范围里的空闲教室：排除手动占用和「我的课表」里撞上的教室。 */
export function freeRooms(
  rooms: Room[],
  manualBlocks: RoomBlock[],
  courses: CourseOccupancy[],
  weekday: number,
  startSlot: number,
  endSlot: number,
): Room[] {
  if (!validWeekday(weekday) || !validSlot(startSlot) || !validSlot(endSlot)) return []
  const from = Math.min(startSlot, endSlot)
  const to = Math.max(startSlot, endSlot)
  return rooms
    .filter(room => {
      const manualBusy = manualBlocks.some(block => block.roomId === room.id
        && overlaps(block.weekday, block.startSlot, block.endSlot, weekday, from, to))
      if (manualBusy) return false
      const courseBusy = courses.some(course => overlaps(course.weekday, course.startSlot, course.endSlot, weekday, from, to)
        && roomOccupiedByCourse(course, room))
      return !courseBusy
    })
    .sort((a, b) => a.building.localeCompare(b.building, 'zh-CN') || a.room.localeCompare(b.room, 'zh-CN', { numeric: true }))
}