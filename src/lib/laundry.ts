/**
 * 洗衣房看板（1.7.0，D4 离线版）。
 *
 * 只做本机手动看板：自己记机器、点开始/洗完了/故障，按开始时间和时长算剩余时间。
 * 不连接 U净/胖乖/完美校园等第三方接口，不读取支付或设备账号。
 */
import { readJson, removeKey, writeJson } from './safeStorage'

export type LaundryStatus = 'free' | 'washing' | 'broken'
export type LaundryEffective = 'free' | 'washing' | 'done' | 'broken'

export type LaundryMachine = {
  id: string
  area: string
  name: string
  durationMin: number
  status: LaundryStatus
  startedAt?: number
  createdAt: number
}

export const LAUNDRY_KEY = 'ziliaoku-laundry-v1'
export const LAUNDRY_MAX = 100
export const LAUNDRY_DURATIONS = [30, 35, 40, 45, 50, 60] as const
const AREA_MAX = 30
const NAME_MAX = 30
const MIN_DURATION = 10
const MAX_DURATION = 180

export function sanitizeLaundry(raw: unknown): LaundryMachine[] {
  if (!Array.isArray(raw)) return []
  const out: LaundryMachine[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id || seen.has(record.id)) continue
    if (record.status !== 'free' && record.status !== 'washing' && record.status !== 'broken') continue
    const area = typeof record.area === 'string' ? record.area.trim().slice(0, AREA_MAX) : ''
    const name = typeof record.name === 'string' ? record.name.trim().slice(0, NAME_MAX) : ''
    if (!area || !name) continue
    const duration = typeof record.durationMin === 'number' && Number.isFinite(record.durationMin)
      ? Math.round(record.durationMin) : 40
    if (duration < MIN_DURATION || duration > MAX_DURATION) continue
    seen.add(record.id)
    const machine: LaundryMachine = {
      id: record.id.slice(0, 64),
      area,
      name,
      durationMin: duration,
      status: record.status,
      createdAt: typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0,
    }
    if (record.status === 'washing' && typeof record.startedAt === 'number' && Number.isFinite(record.startedAt)) {
      machine.startedAt = record.startedAt
    }
    out.push(machine)
    if (out.length >= LAUNDRY_MAX) break
  }
  return out
}

export function loadLaundry(): LaundryMachine[] {
  return sanitizeLaundry(readJson<unknown>(LAUNDRY_KEY, []))
}

export function saveLaundry(items: LaundryMachine[]): boolean {
  const clean = sanitizeLaundry(items)
  if (!clean.length) { removeKey(LAUNDRY_KEY); return true }
  return writeJson(LAUNDRY_KEY, clean)
}

export type LaundryAddResult = { ok: true; machine: LaundryMachine; items: LaundryMachine[] } | { ok: false; error: string }

export function addLaundryMachine(
  items: LaundryMachine[],
  input: { area: string; name: string; durationMin?: number | string },
  now = Date.now(),
): LaundryAddResult {
  const area = (input.area || '').trim().slice(0, AREA_MAX)
  const name = (input.name || '').trim().slice(0, NAME_MAX)
  if (!area) return { ok: false, error: '先填洗衣房位置，例如 荟园 3 栋' }
  if (!name) return { ok: false, error: '先填机器编号，例如 1 号机' }
  if (items.length >= LAUNDRY_MAX) return { ok: false, error: `机器看板已满（最多 ${LAUNDRY_MAX} 台）` }
  if (items.some(item => item.area === area && item.name === name)) return { ok: false, error: '这台机器已经在看板里了' }
  const durationMin = Number(input.durationMin ?? 40)
  if (!Number.isInteger(durationMin) || durationMin < MIN_DURATION || durationMin > MAX_DURATION) {
    return { ok: false, error: `洗涤时长填 ${MIN_DURATION}–${MAX_DURATION} 分钟的整数` }
  }
  const machine: LaundryMachine = {
    id: `lm-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    area,
    name,
    durationMin,
    status: 'free',
    createdAt: now,
  }
  return { ok: true, machine, items: [...items, machine] }
}

export function removeLaundryMachine(items: LaundryMachine[], id: string): LaundryMachine[] {
  return items.filter(item => item.id !== id)
}

/** 实际状态：洗到时间自动变成「待取」，不用用户守着计时器。 */
export function laundryStatus(machine: LaundryMachine, now = Date.now()): LaundryEffective {
  if (machine.status !== 'washing') return machine.status
  if (!machine.startedAt) return 'washing'
  return now - machine.startedAt >= machine.durationMin * 60_000 ? 'done' : 'washing'
}

export function laundryRemainingMs(machine: LaundryMachine, now = Date.now()): number {
  if (machine.status !== 'washing' || !machine.startedAt) return 0
  return Math.max(0, machine.startedAt + machine.durationMin * 60_000 - now)
}

export function laundryMinutesLeft(machine: LaundryMachine, now = Date.now()): number {
  const ms = laundryRemainingMs(machine, now)
  return ms > 0 ? Math.ceil(ms / 60_000) : 0
}

export function startLaundry(items: LaundryMachine[], id: string, now = Date.now()): LaundryMachine[] {
  return items.map(item => item.id === id ? { ...item, status: 'washing', startedAt: now } : item)
}

/** 收衣/洗完了：回到空闲，清掉开始时间。 */
export function finishLaundry(items: LaundryMachine[], id: string): LaundryMachine[] {
  return items.map(item => {
    if (item.id !== id) return item
    const { startedAt: _startedAt, ...rest } = item
    void _startedAt
    return { ...rest, status: 'free' }
  })
}

export function setLaundryBroken(items: LaundryMachine[], id: string, broken: boolean): LaundryMachine[] {
  return items.map(item => {
    if (item.id !== id) return item
    if (broken) {
      const { startedAt: _startedAt, ...rest } = item
      void _startedAt
      return { ...rest, status: 'broken' }
    }
    return { ...item, status: 'free' }
  })
}

export function sortLaundry(items: LaundryMachine[]): LaundryMachine[] {
  return [...items].sort((a, b) => a.area.localeCompare(b.area, 'zh-CN') || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
}