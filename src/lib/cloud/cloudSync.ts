/**
 * 2.0 云同步纯计划器（LWW + 删除墓碑 + 基于内容哈希识别本地变更，不依赖单调递增时钟假设）。
 * 逻辑：
 * - meta.hashes[key] 记录上次与云端对齐时的内容哈希；meta.updatedAt[key] 记录该内容最后一次修改的时间戳。
 * - 本次本地哈希 != meta.hashes[key] → 本地改过 → 更新 updatedAt（若尚未更新）加入待推送队列。
 * - meta 里有记录、本地列表里没了 → 本地删除 → 生成墓碑推送。
 * - 拉回来的远端项：远端 updatedAt > meta.updatedAt[key] 时应用到本地（墓碑则本地也删）；否则本地更新或一样新，保留本地等推送。
 */
import type { PulledSyncItem } from './cloudClient'
import { fnv1aHash } from '../agent/proactive'

export const SYNC_META_KEY = 'zlk.cloud.sync-meta.v1'

export type SyncMeta = {
  /** 只记录当前在本地存在的存活项的内容哈希 */
  hashes: Record<string, string>
  updatedAt: Record<string, number>
  /** 已推过（或已对齐）的删除墓碑时间戳，防止墓碑被当成新删除无限重推 */
  tombstones: Record<string, number>
  cursor: number
}

export const EMPTY_SYNC_META: SyncMeta = { hashes: {}, updatedAt: {}, tombstones: {}, cursor: 0 }

export function itemKey(coll: string, id: string): string { return `${coll}::${id}` }

export function hashSyncRow(data: unknown): string { return hashData(data) }
function hashData(data: unknown): string {
  const text = JSON.stringify(data ?? {})
  return fnv1aHash(text) + ':' + text.length
}

export function sanitizeSyncMeta(raw: unknown): SyncMeta {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_SYNC_META, hashes: {}, updatedAt: {}, tombstones: {} }
  const row = raw as Partial<SyncMeta>
  return {
    hashes: row.hashes && typeof row.hashes === 'object' ? { ...row.hashes } : {},
    updatedAt: row.updatedAt && typeof row.updatedAt === 'object' ? { ...row.updatedAt } : {},
    tombstones: row.tombstones && typeof row.tombstones === 'object' ? { ...row.tombstones } : {},
    cursor: typeof row.cursor === 'number' && Number.isFinite(row.cursor) ? row.cursor : 0,
  }
}

export type SyncPlanInput = {
  /** 本地各集合当前完整行（每行必须带 id 字段） */
  localByColl: Record<string, Record<string, unknown>[]>
  meta: SyncMeta
  pulled: PulledSyncItem[]
  nowMs: number
}

export type SyncPlanResult = {
  pushItems: { coll: string; id: string; data: Record<string, unknown>; updatedAt: number; deleted?: boolean }[]
  mergedByColl: Record<string, Record<string, unknown>[]>
  nextMeta: SyncMeta
  stats: { toPushCount: number; appliedRemoteCount: number; appliedTombstoneCount: number; localKeptCount: number }
}

export function computeSyncPlan(input: SyncPlanInput): SyncPlanResult {
  const meta: SyncMeta = {
    hashes: { ...input.meta.hashes },
    updatedAt: { ...input.meta.updatedAt },
    tombstones: { ...input.meta.tombstones },
    cursor: input.meta.cursor,
  }

  // 深拷贝本地行，避免污染原引用
  const mergedByColl: Record<string, Record<string, unknown>[]> = {}
  for (const [coll, rows] of Object.entries(input.localByColl)) {
    mergedByColl[coll] = rows.map(r => ({ ...r }))
  }
  const indexByKey = new Map<string, number>()
  for (const [coll, rows] of Object.entries(mergedByColl)) {
    rows.forEach((r, idx) => indexByKey.set(itemKey(coll, String(r.id)), idx))
  }

  let appliedRemoteCount = 0
  let appliedTombstoneCount = 0
  let localKeptCount = 0

  // 1) 先应用远端拉取（仅当远端版本严格新于上次对齐时本地记录的版本）
  for (const item of input.pulled) {
    if (!(item.coll in mergedByColl)) continue
    const key = itemKey(item.coll, item.id)
    const localBaseStamp = meta.updatedAt[key] || 0
    if (item.updatedAt <= localBaseStamp) continue // 远端不比本地新，本地稍后推上去

    if (item.deleted) {
      // 远端删除：若本地在上次同步后没改动过则跟着删；本地若又改过则保留下次复活（最后写入胜）
      const localRow = mergedByColl[item.coll][indexByKey.get(key) ?? -1]
      const localHash = localRow ? hashData(localRow) : null
      if (!localRow || localHash === meta.hashes[key]) {
        const idx = indexByKey.get(key)
        if (idx !== undefined) {
          mergedByColl[item.coll].splice(idx, 1)
          indexByKey.clear()
          for (const [c, rows] of Object.entries(mergedByColl)) rows.forEach((r, i) => indexByKey.set(itemKey(c, String(r.id)), i))
        }
        delete meta.hashes[key]
        meta.tombstones[key] = item.updatedAt
        meta.updatedAt[key] = item.updatedAt
        appliedTombstoneCount += 1
      } else {
        localKeptCount += 1
      }
      continue
    }

    const incoming = { ...item.data, id: item.id }
    const idx = indexByKey.get(key)
    if (idx !== undefined) mergedByColl[item.coll][idx] = incoming
    else {
      mergedByColl[item.coll].push(incoming)
      indexByKey.set(key, mergedByColl[item.coll].length - 1)
    }
    meta.hashes[key] = hashData(incoming)
    meta.updatedAt[key] = item.updatedAt
    appliedRemoteCount += 1
  }

  // 2) 计算本地相对上次对齐的增删改，生成推送队列
  const pushItems: SyncPlanResult['pushItems'] = []
  const presentKeys = new Set<string>()

  for (const [coll, rows] of Object.entries(mergedByColl)) {
    for (const row of rows) {
      const id = String(row.id || '')
      if (!id) continue
      const key = itemKey(coll, id)
      presentKeys.add(key)
      const data = { ...row }
      delete (data as Record<string, unknown>).tombstone
      const h = hashData(data)
      if (meta.hashes[key] !== h) {
        // 本地新增、本地改过，或在墓碑之后重新创建（复活）→ 打新的更新时间戳
        const prevStamp = meta.updatedAt[key] || 0
        const stamp = prevStamp === 0 ? input.nowMs : Math.max(prevStamp + 1, input.nowMs)
        pushItems.push({ coll, id, data, updatedAt: stamp })
        meta.hashes[key] = h
        delete meta.tombstones[key]
        meta.updatedAt[key] = stamp
      }
    }
  }

  // 3) 上次同步时存活的项（input.meta.hashes）这次本地没了 → 发墓碑（只推一次，推完移入 tombstones）
  const tombstoneTargets = new Set(Object.keys(mergedByColl))
  for (const key of Object.keys(input.meta.hashes)) {
    if (presentKeys.has(key) || meta.tombstones[key] !== undefined) continue
    const sep = key.indexOf('::')
    if (sep < 0) continue
    const coll = key.slice(0, sep), id = key.slice(sep + 2)
    if (!tombstoneTargets.has(coll)) continue
    pushItems.push({ coll, id, data: {}, updatedAt: input.nowMs, deleted: true })
    delete meta.hashes[key]
    meta.tombstones[key] = input.nowMs
    meta.updatedAt[key] = input.nowMs
  }

  return {
    pushItems,
    mergedByColl,
    nextMeta: meta,
    stats: {
      toPushCount: pushItems.length,
      appliedRemoteCount,
      appliedTombstoneCount,
      localKeptCount,
    },
  }
}

/** 写回本地存储后按真实重读行重算哈希：消除 sanitizer 裁剪/金额取整造成的假脏哈希死循环，写回失败的项保持脏待重推 */
export function realignMetaHashesToLocal(meta: SyncMeta, persistedLocalByColl: Record<string, Record<string, unknown>[]>): SyncMeta {
  const rowByKey = new Map<string, Record<string, unknown>>()
  for (const [coll, rows] of Object.entries(persistedLocalByColl)) {
    for (const r of rows) if (r?.id != null) rowByKey.set(itemKey(coll, String(r.id)), r)
  }
  const hashes: Record<string, string> = {}
  for (const key of Object.keys(meta.hashes)) {
    const row = rowByKey.get(key)
    if (row) hashes[key] = hashData(row)
  }
  return { ...meta, hashes }
}

/** 把 computeSyncPlan 产出的 nextMeta 与服务器 serverTime 对齐（推送/拉取都成功后才调用，防中途失败丢本地变更）。 */
export function commitSyncCursor(meta: SyncMeta, serverTime: number): SyncMeta {
  return { ...meta, cursor: Math.max(meta.cursor, serverTime) }
}
