/**
 * 取件包裹簿（1.6.0，C4 精简大字码 + C7）。
 *
 * 纯本机工具：用户自己记快递公司、取件码、驿站，不读短信/通知/剪贴板，不连任何接口。
 * 只做「记下来 → 到驿站点大字亮码 → 标记已取」这条最短路径。
 */
import { readJson, removeKey, writeJson } from './safeStorage'

export const PICKUP_CARRIERS = ['菜鸟', '淘宝', '拼多多', '京东', '顺丰', '中通', '圆通', '申通', '韵达', '极兔', '邮政', '其他'] as const
export type PickupCarrier = typeof PICKUP_CARRIERS[number]

export type LocalParcel = {
  id: string
  carrier: PickupCarrier
  code: string
  station: string
  note: string
  picked: boolean
  createdAt: number
  pickedAt?: number
}

export const PARCELS_KEY = 'ziliaoku-parcels-v1'
export const PARCEL_MAX = 100
const CODE_MAX = 30
const STATION_MAX = 40
const NOTE_MAX = 60

function isCarrier(value: unknown): value is PickupCarrier {
  return typeof value === 'string' && (PICKUP_CARRIERS as readonly string[]).includes(value)
}

export function sanitizeLocalParcels(raw: unknown): LocalParcel[] {
  if (!Array.isArray(raw)) return []
  const out: LocalParcel[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id || seen.has(record.id)) continue
    if (typeof record.code !== 'string' || !record.code.trim()) continue
    if (typeof record.createdAt !== 'number' || !Number.isFinite(record.createdAt)) continue
    seen.add(record.id)
    const picked = record.picked === true
    const parcel: LocalParcel = {
      id: record.id.slice(0, 64),
      carrier: isCarrier(record.carrier) ? record.carrier : '其他',
      code: record.code.trim().slice(0, CODE_MAX),
      station: typeof record.station === 'string' ? record.station.trim().slice(0, STATION_MAX) : '',
      note: typeof record.note === 'string' ? record.note.trim().slice(0, NOTE_MAX) : '',
      picked,
      createdAt: record.createdAt,
    }
    if (picked) parcel.pickedAt = typeof record.pickedAt === 'number' && Number.isFinite(record.pickedAt) ? record.pickedAt : record.createdAt
    out.push(parcel)
    if (out.length >= PARCEL_MAX) break
  }
  return out
}

export function loadLocalParcels(): LocalParcel[] {
  return sanitizeLocalParcels(readJson<unknown>(PARCELS_KEY, []))
}

export function saveLocalParcels(items: LocalParcel[]): boolean {
  const clean = sanitizeLocalParcels(items)
  if (!clean.length) {
    removeKey(PARCELS_KEY)
    return true
  }
  return writeJson(PARCELS_KEY, clean)
}

export type AddParcelResult = { ok: true; parcel: LocalParcel; items: LocalParcel[] } | { ok: false; error: string }

export function addLocalParcel(
  items: LocalParcel[],
  input: { carrier: string; code: string; station?: string; note?: string },
  now = Date.now(),
): AddParcelResult {
  if (!isCarrier(input.carrier)) return { ok: false, error: '先选快递公司' }
  const code = (input.code || '').trim().replace(/\s+/g, ' ')
  if (!code) return { ok: false, error: '取件码不能为空' }
  if (code.length > CODE_MAX) return { ok: false, error: `取件码太长（最多 ${CODE_MAX} 字）` }
  if (items.length >= PARCEL_MAX) return { ok: false, error: `包裹簿已满（最多 ${PARCEL_MAX} 条），先清理已取的包裹` }
  if (items.some(item => !item.picked && item.carrier === input.carrier && item.code === code)) {
    return { ok: false, error: '这个取件码已经在待取列表里了' }
  }
  const parcel: LocalParcel = {
    id: `pk-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    carrier: input.carrier,
    code,
    station: (input.station || '').trim().slice(0, STATION_MAX),
    note: (input.note || '').trim().slice(0, NOTE_MAX),
    picked: false,
    createdAt: now,
  }
  return { ok: true, parcel, items: [parcel, ...items] }
}

export function toggleLocalParcelPicked(items: LocalParcel[], id: string, now = Date.now()): LocalParcel[] {
  return items.map(item => {
    if (item.id !== id) return item
    if (item.picked) {
      const { pickedAt: _pickedAt, ...rest } = item
      void _pickedAt
      return { ...rest, picked: false }
    }
    return { ...item, picked: true, pickedAt: now }
  })
}

export function removeLocalParcel(items: LocalParcel[], id: string): LocalParcel[] {
  return items.filter(item => item.id !== id)
}

/** 待取的排前面；同状态按时间倒序（最新在前）。 */
export function sortLocalParcels(items: LocalParcel[]): LocalParcel[] {
  return [...items].sort((a, b) => {
    if (a.picked !== b.picked) return a.picked ? 1 : -1
    const aTime = a.picked ? (a.pickedAt ?? a.createdAt) : a.createdAt
    const bTime = b.picked ? (b.pickedAt ?? b.createdAt) : b.createdAt
    return bTime - aTime
  })
}

/** 驿站 / 地址本：从历史包裹里提取去重后的常用地点，给输入框做候选。 */
export function parcelStations(items: LocalParcel[]): string[] {
  const out: string[] = []
  for (const item of sortLocalParcels(items)) {
    if (item.station && !out.includes(item.station)) out.push(item.station)
    if (out.length >= 20) break
  }
  return out
}