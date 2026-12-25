/**
 * 浴室 / 洗浴（1.7.0，D5 离线版）。
 *
 * 本机手动看板：记浴室位置和淋浴位，手动切换空闲/占用/故障；
 * 开始洗浴后计时，结束时写入本机记录。不连水控、不读一卡通余额。
 */
import { readJson, removeKey, writeJson } from './safeStorage'
import { todayYmd } from './schoolCalendar'

export type ShowerStatus = 'free' | 'using' | 'broken'

export type ShowerSpot = {
  id: string
  area: string
  name: string
  openHours: string
  status: ShowerStatus
  createdAt: number
}

export type ShowerSession = {
  id: string
  spotId: string
  area: string
  name: string
  startedAt: number
  endedAt: number
  durationSec: number
}

export type ShowerActive = {
  spotId: string
  area: string
  name: string
  startedAt: number
}

export const SHOWER_SPOTS_KEY = 'ziliaoku-shower-spots-v1'
export const SHOWER_LOGS_KEY = 'ziliaoku-shower-logs-v1'
export const SHOWER_ACTIVE_KEY = 'ziliaoku-shower-active-v1'
export const SHOWER_SPOT_MAX = 100
export const SHOWER_LOG_MAX = 500
const AREA_MAX = 30
const NAME_MAX = 30
const HOURS_MAX = 40

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

export function sanitizeShowerSpots(raw: unknown): ShowerSpot[] {
  if (!Array.isArray(raw)) return []
  const out: ShowerSpot[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id || seen.has(record.id)) continue
    if (record.status !== 'free' && record.status !== 'using' && record.status !== 'broken') continue
    const area = clean(record.area, AREA_MAX)
    const name = clean(record.name, NAME_MAX)
    if (!area || !name) continue
    seen.add(record.id)
    out.push({
      id: record.id.slice(0, 64),
      area,
      name,
      openHours: clean(record.openHours, HOURS_MAX),
      status: record.status,
      createdAt: typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0,
    })
    if (out.length >= SHOWER_SPOT_MAX) break
  }
  return out
}

export function sanitizeShowerSessions(raw: unknown): ShowerSession[] {
  if (!Array.isArray(raw)) return []
  const out: ShowerSession[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id || seen.has(record.id)) continue
    if (typeof record.startedAt !== 'number' || !Number.isFinite(record.startedAt)) continue
    if (typeof record.endedAt !== 'number' || !Number.isFinite(record.endedAt) || record.endedAt < record.startedAt) continue
    seen.add(record.id)
    out.push({
      id: record.id.slice(0, 64),
      spotId: typeof record.spotId === 'string' ? record.spotId.slice(0, 64) : '',
      area: clean(record.area, AREA_MAX),
      name: clean(record.name, NAME_MAX),
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      durationSec: Math.max(0, Math.round((record.endedAt - record.startedAt) / 1000)),
    })
  }
  return out.slice(-SHOWER_LOG_MAX)
}

export function sanitizeShowerActive(raw: unknown): ShowerActive | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  if (typeof record.spotId !== 'string' || !record.spotId) return null
  if (typeof record.startedAt !== 'number' || !Number.isFinite(record.startedAt)) return null
  if (record.startedAt > Date.now() + 60_000) return null
  return {
    spotId: record.spotId.slice(0, 64),
    area: clean(record.area, AREA_MAX),
    name: clean(record.name, NAME_MAX),
    startedAt: record.startedAt,
  }
}

export function loadShowerSpots(): ShowerSpot[] {
  return sanitizeShowerSpots(readJson<unknown>(SHOWER_SPOTS_KEY, []))
}

export function saveShowerSpots(items: ShowerSpot[]): boolean {
  const clean = sanitizeShowerSpots(items)
  if (!clean.length) { removeKey(SHOWER_SPOTS_KEY); return true }
  return writeJson(SHOWER_SPOTS_KEY, clean)
}

export function loadShowerSessions(): ShowerSession[] {
  return sanitizeShowerSessions(readJson<unknown>(SHOWER_LOGS_KEY, []))
}

export function saveShowerSessions(items: ShowerSession[]): boolean {
  const clean = sanitizeShowerSessions(items)
  if (!clean.length) { removeKey(SHOWER_LOGS_KEY); return true }
  return writeJson(SHOWER_LOGS_KEY, clean)
}

export function loadShowerActive(): ShowerActive | null {
  return sanitizeShowerActive(readJson<unknown>(SHOWER_ACTIVE_KEY, null))
}

export function saveShowerActive(active: ShowerActive | null): boolean {
  if (!active) { removeKey(SHOWER_ACTIVE_KEY); return true }
  return writeJson(SHOWER_ACTIVE_KEY, active)
}

export type ShowerSpotAddResult = { ok: true; spot: ShowerSpot; items: ShowerSpot[] } | { ok: false; error: string }

export function addShowerSpot(
  items: ShowerSpot[],
  input: { area: string; name: string; openHours?: string },
  now = Date.now(),
): ShowerSpotAddResult {
  const area = clean(input.area, AREA_MAX)
  const name = clean(input.name, NAME_MAX)
  if (!area) return { ok: false, error: '先填浴室楼栋，例如 荟园 3 栋' }
  if (!name) return { ok: false, error: '先填淋浴位/水控编号，例如 2 楼 5 号' }
  if (items.length >= SHOWER_SPOT_MAX) return { ok: false, error: `淋浴位清单已满（最多 ${SHOWER_SPOT_MAX} 个）` }
  if (items.some(item => item.area === area && item.name === name)) return { ok: false, error: '这个淋浴位已经在清单里了' }
  const spot: ShowerSpot = {
    id: `sh-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    area,
    name,
    openHours: clean(input.openHours, HOURS_MAX),
    status: 'free',
    createdAt: now,
  }
  return { ok: true, spot, items: [...items, spot] }
}

export function removeShowerSpot(items: ShowerSpot[], id: string): ShowerSpot[] {
  return items.filter(item => item.id !== id)
}

export function setShowerStatus(items: ShowerSpot[], id: string, status: ShowerStatus): ShowerSpot[] {
  return items.map(item => item.id === id ? { ...item, status } : item)
}

export function startShower(
  spots: ShowerSpot[],
  spotId: string,
  now = Date.now(),
): { ok: true; spots: ShowerSpot[]; active: ShowerActive } | { ok: false; error: string } {
  const target = spots.find(spot => spot.id === spotId)
  if (!target) return { ok: false, error: '没找到这个淋浴位' }
  if (target.status === 'broken') return { ok: false, error: '这个淋浴位标记为故障，先恢复空闲再开始' }
  if (target.status === 'using') return { ok: false, error: '这个淋浴位正在使用中' }
  const active: ShowerActive = { spotId: target.id, area: target.area, name: target.name, startedAt: now }
  return { ok: true, spots: setShowerStatus(spots, spotId, 'using'), active }
}

export function stopShower(
  spots: ShowerSpot[],
  active: ShowerActive,
  now = Date.now(),
): { spots: ShowerSpot[]; session: ShowerSession } {
  const endedAt = Math.max(active.startedAt, now)
  const session: ShowerSession = {
    id: `sl-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    spotId: active.spotId,
    area: active.area,
    name: active.name,
    startedAt: active.startedAt,
    endedAt,
    durationSec: Math.max(0, Math.round((endedAt - active.startedAt) / 1000)),
  }
  return { spots: setShowerStatus(spots, active.spotId, 'free'), session }
}

export function sortShowerSpots(items: ShowerSpot[]): ShowerSpot[] {
  return [...items].sort((a, b) => a.area.localeCompare(b.area, 'zh-CN') || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
}

export function showerTodayTotalSec(sessions: ShowerSession[], today = todayYmd()): number {
  return sessions.reduce((sum, session) => {
    return todayYmd(new Date(session.startedAt)) === today ? sum + session.durationSec : sum
  }, 0)
}