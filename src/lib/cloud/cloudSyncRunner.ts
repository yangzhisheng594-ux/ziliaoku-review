/**
 * 2.0 云同步执行器：把 computeSyncPlan 纯计划器与本地存储、CloudClient 串起来。
 * 原则：先算计划 → 推服务器（失败即中止不写本地合并结果，保护离线可用性）→ 写回本地 → 拉取游标推进 → commit meta。
 * 增强：防并发重入、推送被拒项不污染哈希、在途本地编辑不被写回覆盖、远端墓碑真实删本地笔记、写回后按落盘真实行对齐哈希。
 */
import { computeSyncPlan, commitSyncCursor, realignMetaHashesToLocal, sanitizeSyncMeta, itemKey, SYNC_META_KEY, type SyncMeta } from './cloudSync'
import { cloudClient } from './cloudClient'
import { loadTodos, saveTodos } from '../tools'
import { loadExams, saveExams } from '../campus'
import { loadLedger, saveLedger } from '../ledger'
import { getNotes, putNote, deleteNote } from '../storage'
import { readJson, writeJson } from '../safeStorage'
import { loadCustomDeadlines, saveCustomDeadlines } from '../agent/localAgentData'
import type { CustomDeadline } from '../agent/deadlineRadar'

export const SYNC_COLLECTIONS = ['todos', 'exams', 'ledger', 'custom_deadlines', 'notes'] as const

export function readSyncMeta(): SyncMeta {
  return sanitizeSyncMeta(readJson<unknown>(SYNC_META_KEY, null))
}
export function writeSyncMeta(meta: SyncMeta): boolean {
  return writeJson(SYNC_META_KEY, meta)
}

type GenericRow = Record<string, unknown>

async function readLocalRows(): Promise<Record<string, GenericRow[]>> {
  const todos = loadTodos().map(t => {
    const updatedAt = t.doneAt || t.createdAt || 0
    return { ...t, updatedAt } as GenericRow
  })
  const exams = loadExams().map(e => ({ ...e, updatedAt: e.createdAt || 0 }) as GenericRow)
  const ledger = loadLedger().map(row => {
    const r = row as unknown as GenericRow
    return { ...r, updatedAt: Number(r.updatedAt || r.createdAt || Date.parse(String(r.date || '')) || 0) } as GenericRow
  })
  const custom = loadCustomDeadlines().map(c => ({ ...c, updatedAt: c.createdAt || 0 }) as GenericRow)
  const notes = (await getNotes()).map(n => ({ ...n } as GenericRow))
  return { todos, exams, ledger, custom_deadlines: custom, notes }
}

/**
 * 防止同步 HTTP 往返期间用户新做的本地编辑被写回覆盖：
 * - 本地在途新建的行：若合并未包含则补回；
 * - 本地在途改过的行（相对同步开始快照变了）：保留当前最新内容（下次同步按 hash 差异自动推上云）；
 * - 本地在途删掉的行（同步开始时有、现在没了）：从写回列表移除（下次同步自动推墓碑）。
 */
export function preserveConcurrentLocalEdits(initialLocal: GenericRow[], merged: GenericRow[], currentLocal: GenericRow[]): GenericRow[] {
  const initialById = new Map(initialLocal.map(r => [String(r.id), r]))
  const currentIds = new Set(currentLocal.map(r => String(r.id)))
  const out: GenericRow[] = []
  for (const row of merged) {
    const id = String(row.id)
    if (initialById.has(id) && !currentIds.has(id)) continue // 在途被本地删除
    out.push(row)
  }
  const outIndex = new Map(out.map((r, i) => [String(r.id), i]))
  for (const cur of currentLocal) {
    const id = String(cur.id)
    const ini = initialById.get(id)
    if (!ini) {
      if (!outIndex.has(id)) { outIndex.set(id, out.length); out.push(cur) } // 在途本地新建
      continue
    }
    if (JSON.stringify(cur) !== JSON.stringify(ini)) {
      const idx = outIndex.get(id)
      if (idx !== undefined) out[idx] = cur
      else { outIndex.set(id, out.length); out.push(cur) }
    }
  }
  return out
}

/** 推送未获服务端 ack 的项（超限/非法被拒）恢复其 baseMeta 哈希与更新时间，保证下次重推且不谎报已同步 */
export function reconcilePushedMeta(baseMeta: SyncMeta, candidateNext: SyncMeta, pushItems: { coll: string; id: string }[], acceptedIds?: string[], legacyNoAckList = false): { meta: SyncMeta; failedKeys: string[] } {
  const meta: SyncMeta = { hashes: { ...candidateNext.hashes }, updatedAt: { ...candidateNext.updatedAt }, tombstones: { ...candidateNext.tombstones }, cursor: candidateNext.cursor }
  if (legacyNoAckList || !acceptedIds) return { meta, failedKeys: [] }
  const accepted = new Set(acceptedIds)
  const failedKeys: string[] = []
  for (const item of pushItems) {
    const key = itemKey(item.coll, String(item.id))
    if (accepted.has(key)) continue
    failedKeys.push(key)
    if (baseMeta.hashes[key] !== undefined) meta.hashes[key] = baseMeta.hashes[key]
    else delete meta.hashes[key]
    if (baseMeta.updatedAt[key] !== undefined) meta.updatedAt[key] = baseMeta.updatedAt[key]
    else delete meta.updatedAt[key]
    if (baseMeta.tombstones[key] !== undefined) meta.tombstones[key] = baseMeta.tombstones[key]
    else delete meta.tombstones[key]
  }
  return { meta, failedKeys }
}

function writeBackCollections(merged: Record<string, GenericRow[]>) {
  if (merged.todos) {
    saveTodos(merged.todos.map(r => ({
      id: String(r.id), title: String(r.title || ''), due: r.due ? String(r.due) : undefined,
      done: Boolean(r.done), createdAt: Number(r.createdAt || Date.now()),
      ...(r.done && r.doneAt ? { doneAt: Number(r.doneAt) } : {}),
    })))
  }
  if (merged.exams) {
    saveExams(merged.exams.map(r => ({
      id: String(r.id), title: String(r.title || ''), date: String(r.date || ''),
      ...(r.time ? { time: String(r.time) } : {}), ...(r.location ? { location: String(r.location) } : {}),
      ...(r.seat ? { seat: String(r.seat) } : {}), createdAt: Number(r.createdAt || Date.now()),
    })))
  }
  if (merged.ledger) {
    saveLedger(merged.ledger.map(r => ({
      id: String(r.id), kind: r.kind === 'income' ? 'income' : 'expense', amount: Number(r.amount || 0),
      category: String(r.category || '其他'), note: String(r.note || ''), date: String(r.date || ''),
      createdAt: Number(r.createdAt || Date.now()),
    })) as unknown as Parameters<typeof saveLedger>[0])
  }
  if (merged.custom_deadlines) {
    saveCustomDeadlines(merged.custom_deadlines.map(r => ({
      ...r,
      id: String(r.id), title: String(r.title || ''), date: String(r.date || ''),
      createdAt: Number(r.createdAt || Date.now()),
      ...(r.done !== undefined ? { done: Boolean(r.done) } : {}),
    })) as CustomDeadline[])
  }
}

export type SyncRunReport = {
  pushed: number
  pushedBytesSkipped: number
  rejectedPushCount: number
  appliedRemote: number
  appliedTombstones: number
  deletedLocalNotes: number
  localKept: number
  serverTime: number
  cursor: number
  noteWriteFailures: number
}

let activeRun: Promise<SyncRunReport> | null = null

/** 同一时刻只允许一轮同步；重复点击直接复用在途 Promise，防并发覆盖 */
export function runCloudSyncNow(): Promise<SyncRunReport> {
  if (activeRun) return activeRun
  activeRun = runCloudSyncInner().finally(() => { activeRun = null })
  return activeRun
}

async function runCloudSyncInner(): Promise<SyncRunReport> {
  const meta = readSyncMeta()
  const localByColl = await readLocalRows()
  const pulledRes = await cloudClient.syncPull(meta.cursor)
  const plan = computeSyncPlan({ localByColl, meta, pulled: pulledRes.items, nowMs: Date.now() })

  let pushed = 0
  const allAcceptedIds: string[] = []
  let legacyNoAckList = false
  if (plan.pushItems.length) {
    for (let i = 0; i < plan.pushItems.length; i += 500) {
      const batch = plan.pushItems.slice(i, i + 500)
      const pushRes = await cloudClient.syncPush(batch)
      pushed += pushRes.accepted || 0
      if (Array.isArray(pushRes.acceptedIds)) allAcceptedIds.push(...pushRes.acceptedIds)
      else legacyNoAckList = true
    }
  }
  const reconciled = reconcilePushedMeta(meta, plan.nextMeta, plan.pushItems, allAcceptedIds, legacyNoAckList)
  const serverTime = pulledRes.serverTime || Date.now()

  // 写回前先重读当前本地行，保护同步 HTTP 期间用户做的在途编辑
  const freshCurrent = await readLocalRows()
  const safeMerged: Record<string, GenericRow[]> = {}
  for (const coll of SYNC_COLLECTIONS) {
    safeMerged[coll] = preserveConcurrentLocalEdits(localByColl[coll] || [], plan.mergedByColl[coll] || [], freshCurrent[coll] || [])
  }

  // 服务器确认推送成功后才写回本地合并结果
  writeBackCollections(safeMerged)

  let noteWriteFailures = 0
  let deletedLocalNotes = 0
  const initialNotesById = new Map((localByColl.notes || []).map(r => [String(r.id), r]))
  const mergedNoteIds = new Set((safeMerged.notes || []).map(r => String(r.id)))
  // 远端墓碑删掉且本地未在途改动的笔记：真正删本地库（旧实现只过滤数组没删库导致下次复活）
  for (const id of initialNotesById.keys()) {
    if (mergedNoteIds.has(id)) continue
    const stillCurrent = freshCurrent.notes.some(r => String(r.id) === id)
    if (!stillCurrent) continue // 用户在同步期间已自己删过
    try { await deleteNote(id); deletedLocalNotes += 1 } catch { noteWriteFailures += 1 }
  }
  for (const row of safeMerged.notes || []) {
    const id = String(row.id)
    const prev = initialNotesById.get(id)
    const changedVsInitial = !prev || prev.content !== row.content || prev.title !== row.title || prev.updatedAt !== row.updatedAt || prev.documentId !== row.documentId
    if (!changedVsInitial) continue // 只写真正变化的新增/远端更新笔记
    try {
      await putNote({
        id, title: String(row.title || '未命名笔记'), content: String(row.content || ''),
        updatedAt: Number(row.updatedAt || Date.now()),
        documentId: row.documentId ? String(row.documentId) : null,
        anchor: (row.anchor as never) ?? null,
      })
    } catch { noteWriteFailures += 1 }
  }

  // 写回完成后再读一次真实落盘行对齐 meta 哈希（消除 sanitizer 字段裁剪/金额取整导致的假脏哈希循环）
  const persistedRows = await readLocalRows()
  const alignedMeta = realignMetaHashesToLocal(reconciled.meta, persistedRows)
  const nextMeta = commitSyncCursor(alignedMeta, serverTime)
  writeSyncMeta(nextMeta)

  // 被拒收 = 推送项里没拿到服务端 acceptedIds 确认的全部条目（含超限被拒与漏确认），不能只看 rejectedIds 子集而少报
  const rejectedPushCount = legacyNoAckList ? Math.max(0, plan.pushItems.length - pushed) : reconciled.failedKeys.length

  return {
    pushed,
    pushedBytesSkipped: Math.max(0, plan.pushItems.length - pushed),
    rejectedPushCount,
    appliedRemote: plan.stats.appliedRemoteCount,
    appliedTombstones: plan.stats.appliedTombstoneCount,
    deletedLocalNotes,
    localKept: plan.stats.localKeptCount,
    serverTime,
    cursor: nextMeta.cursor,
    noteWriteFailures,
  }
}
