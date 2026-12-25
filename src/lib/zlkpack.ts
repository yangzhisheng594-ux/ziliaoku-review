/**
 * .zlkpack 备份包（R03）。
 *
 * 结构：ZIP = manifest.json + library.json + shelves/notes 在 library.json + learning/*.json + blobs。
 * manifest 记录每个 payload 文件的 size 和 SHA-256；导入时先完整校验全部文件再动本地数据，
 * 坏包/缺文件/哈希不符直接拒绝，绝不覆盖现有数据。写入过程中途异常则回滚到恢复前的快照。
 */
import JSZip from 'jszip'
import {
  deleteDocument, deleteNote, deleteShelf, getDocuments, getNotes, getShelves,
  loadDocumentBlob, putDocument, putNote, putShelf,
  type DocumentRecord, type NoteRecord, type ShelfRecord,
} from './storage'
import { clear, get, getAll, put, remove } from './localStore'
import { readText, removeKey, writeText } from './safeStorage'
import { resolveMime } from './filetypes'

export const ZLKPACK_FORMAT = 'zlkpack' as const
export const ZLKPACK_VERSION = 1

const LEARNING_STORES = [
  'recordings', 'recording-audio', 'recorder-drafts', 'annotations', 'materials',
  'questions', 'attempts', 'reviews', 'comments', 'feedbacks', 'papers',
  'calendar_events', 'fitness_records',
] as const
type LearningStore = typeof LEARNING_STORES[number]
/** 用户级 meta 白名单：换机/恢复需要带走，但不打包搜索索引、小组件缓存等本机诊断/派生数据。 */
const BACKUP_META_KEYS = ['calendar-countdown-target', 'calendar-countdowns', 'fitness-custom-tables-v1'] as const
type BackupMetaKey = typeof BACKUP_META_KEYS[number]
type MetaRow = { id: BackupMetaKey; value: string }
/** 1.7.0（F7）：在 1.6.0 基础上把空教室、洗衣房、浴室、座位预约、考研、地图收藏也纳入本机备份。 */
export const BACKUP_LOCAL_KEYS = [
  'ziliaoku-timetable-blocks', 'ziliaoku-timetable-term',
  'ziliaoku-exams-v1', 'ziliaoku-todos-v1', 'ziliaoku-grades-v1', 'ziliaoku-study-sessions-v1',
  'ziliaoku-pickup-links-v1', 'ziliaoku-parcels-v1', 'ziliaoku-ledger-v1',
  'ziliaoku-empty-rooms-v1', 'ziliaoku-room-blocks-v1', 'ziliaoku-laundry-v1',
  'ziliaoku-shower-spots-v1', 'ziliaoku-shower-logs-v1', 'ziliaoku-shower-active-v1',
  'ziliaoku-seat-bookings-v1', 'ziliaoku-kaoyan-v1', 'ziliaoku-map-favorites-v1',
  // 2.0–4.0 非凭据新配置/事件（绝不放 zlk.cloud.token.v1、API Key 或 sessionStorage）
  'zlk.radar.custom.v1', 'zlk.keqing.events.v1', 'zlk.keqing.highlights.v1',
  'zlk.agent.proactive.v1', 'zlk.agent.settings.v1', 'zlk.agent.chat.v1',
  'zlk.widgets.layout.v1', 'zlk.cloud.settings.v1', 'zlk.cloud.sync-meta.v1',
] as const
type BackupLocalKey = typeof BACKUP_LOCAL_KEYS[number]
const BLOB_MARKER = '__zlkpack_blob__'
const MAX_ARCHIVE_FILES = 4000
const MAX_TOTAL_UNCOMPRESSED = 512 * 1024 * 1024
const MAX_SINGLE_FILE_BYTES = 256 * 1024 * 1024
const MAX_JSON_FILE_BYTES = 64 * 1024 * 1024

export type ZlkpackManifest = {
  format: typeof ZLKPACK_FORMAT
  version: number
  appVersion: string
  createdAt: number
  counts: Record<string, number>
  files: { path: string; size: number; sha256: string }[]
}

type LibraryDocument = Omit<DocumentRecord, 'blob' | 'cover'> & {
  blobPath: string | null
  coverPath: string | null
}
type LibraryPayload = { documents: LibraryDocument[]; shelves: ShelfRecord[]; notes: NoteRecord[] }
type LearningPayload = Record<string, unknown[]>

export type ZlkpackContents = {
  manifest: ZlkpackManifest
  library: LibraryPayload
  learning: LearningPayload
  meta: MetaRow[]
  /** 白名单内的本机 localStorage JSON 原文（1.6.0 新增，旧备份没有时为空对象） */
  local: Record<string, string>
  blobs: Map<string, Uint8Array>
  blobTypes: Map<string, string>
}

export type ZlkpackProgress = { phase: string; done: number; total: number }

function toHex(bytes: Uint8Array): string {
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer)
  return toHex(new Uint8Array(digest))
}

function assertSafePath(path: string) {
  if (!path || path.startsWith('/') || path.includes('..') || path.includes('\\') || path.startsWith('__')) {
    throw new Error(`备份包里有非法路径：${path}`)
  }
}

type AddFile = (path: string, bytes: Uint8Array, type?: string) => Promise<void>

async function extractBlobs(value: unknown, basePath: string, add: AddFile, counter: { n: number }): Promise<unknown> {
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    const path = `${basePath}/blob-${counter.n++}`
    const bytes = new Uint8Array(await value.arrayBuffer())
    await add(path, bytes, value.type)
    return { [BLOB_MARKER]: path, type: value.type }
  }
  if (Array.isArray(value)) {
    const out: unknown[] = []
    for (const item of value) out.push(await extractBlobs(item, basePath, add, counter))
    return out
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = await extractBlobs(item, basePath, add, counter)
    }
    return out
  }
  return value
}

function rehydrateBlobs(value: unknown, blobs: Map<string, Uint8Array>, blobTypes: Map<string, string>): unknown {
  if (Array.isArray(value)) return value.map(item => rehydrateBlobs(item, blobs, blobTypes))
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const marker = record[BLOB_MARKER]
    if (typeof marker === 'string') {
      const bytes = blobs.get(marker)
      if (!bytes) throw new Error(`备份包缺少数据文件：${marker}`)
      const type = typeof record.type === 'string' ? record.type : blobTypes.get(marker) ?? 'application/octet-stream'
      return new Blob([bytes.slice().buffer as ArrayBuffer], { type })
    }
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(record)) out[key] = rehydrateBlobs(item, blobs, blobTypes)
    return out
  }
  return value
}

function cleanDocumentMeta(document: DocumentRecord, blobPath: string | null, coverPath: string | null): LibraryDocument {
  const { blob: _blob, cover: _cover, ...meta } = document
  void _blob; void _cover
  return { ...meta, blobPath, coverPath }
}

/**
 * 打包导出：返回 Blob 和 manifest，供下载/分享；不修改本地数据。
 */
export async function createZlkpack(appVersion: string, onProgress?: (progress: ZlkpackProgress) => void): Promise<{ blob: Blob; manifest: ZlkpackManifest }> {
  const zip = new JSZip()
  const files: ZlkpackManifest['files'] = []
  const add: AddFile = async (path, bytes, _type) => {
    assertSafePath(path)
    files.push({ path, size: bytes.length, sha256: await sha256Hex(bytes) })
    zip.file(path, bytes)
  }
  const addJson = async (path: string, value: unknown) => {
    const bytes = new TextEncoder().encode(JSON.stringify(value))
    await add(path, bytes, 'application/json')
  }

  onProgress?.({ phase: '读取资料库', done: 0, total: 1 })
  const [documents, shelves, notes] = await Promise.all([getDocuments(), getShelves(), getNotes()])
  const libraryDocs: LibraryDocument[] = []
  for (let index = 0; index < documents.length; index += 1) {
    const document = documents[index]
    onProgress?.({ phase: `打包资料 ${index + 1}/${documents.length}`, done: index, total: documents.length })
    const blob = await loadDocumentBlob(document)
    const blobPath = blob.size > 0 ? `documents/${document.id}.bin` : null
    if (blobPath) await add(blobPath, new Uint8Array(await blob.arrayBuffer()), blob.type)
    let coverPath: string | null = null
    if (document.cover && document.cover.size > 0) {
      coverPath = `covers/${document.id}.jpg`
      await add(coverPath, new Uint8Array(await document.cover.arrayBuffer()), document.cover.type || 'image/jpeg')
    }
    libraryDocs.push(cleanDocumentMeta(document, blobPath, coverPath))
  }
  const library: LibraryPayload = { documents: libraryDocs, shelves, notes }
  await addJson('library.json', library)

  const learning: LearningPayload = {}
  const counts: Record<string, number> = { documents: documents.length, shelves: shelves.length, notes: notes.length }
  for (const store of LEARNING_STORES) {
    onProgress?.({ phase: `打包 ${store}`, done: 0, total: 1 })
    let rows: unknown[]
    try {
      rows = await getAll<unknown>(store)
    } catch (error) {
      throw new Error(`读取「${store}」失败，已中止备份：${error instanceof Error ? error.message : String(error)}`)
    }
    const counter = { n: 0 }
    const safe = []
    for (const row of rows) safe.push(await extractBlobs(row, `learning/${store}`, add, counter))
    learning[store] = safe
    counts[store] = rows.length
    await addJson(`learning/${store}.json`, safe)
  }

  const metaRows: MetaRow[] = []
  for (const key of BACKUP_META_KEYS) {
    const row = await get<MetaRow>('meta', key)
    if (row && typeof row.value === 'string') metaRows.push({ id: key, value: row.value })
  }
  await addJson('meta.json', metaRows)
  counts.meta = metaRows.length

  const local: Record<string, string> = {}
  for (const key of BACKUP_LOCAL_KEYS) {
    const value = readText(key)
    if (typeof value !== 'string' || value.length > MAX_JSON_FILE_BYTES) continue
    try {
      JSON.parse(value)
      local[key] = value
    } catch {
      // 坏掉的旧数据不塞进备份包，恢复时会被当作不存在
    }
  }
  await addJson('local.json', local)
  counts.local = Object.keys(local).length

  const manifest: ZlkpackManifest = {
    format: ZLKPACK_FORMAT,
    version: ZLKPACK_VERSION,
    appVersion,
    createdAt: Date.now(),
    counts,
    files,
  }
  zip.file('manifest.json', new TextEncoder().encode(JSON.stringify(manifest)))
  onProgress?.({ phase: '压缩备份包', done: 0, total: 1 })
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  return { blob, manifest }
}

function parseManifest(raw: unknown): ZlkpackManifest {
  if (!raw || typeof raw !== 'object') throw new Error('备份包缺少 manifest.json')
  const manifest = raw as Partial<ZlkpackManifest>
  if (manifest.format !== ZLKPACK_FORMAT) throw new Error('这不是资料哭备份包（format 不对）')
  if (manifest.version !== ZLKPACK_VERSION) throw new Error(`备份包版本不支持：${String(manifest.version)}`)
  if (!Array.isArray(manifest.files)) throw new Error('备份包 manifest 缺少文件清单')
  if (manifest.files.length > MAX_ARCHIVE_FILES) throw new Error('备份包文件数量超过上限，已拒绝')
  const seen = new Set<string>()
  let totalSize = 0
  for (const file of manifest.files) {
    if (!file || typeof file.path !== 'string' || typeof file.sha256 !== 'string' || typeof file.size !== 'number') {
      throw new Error('备份包 manifest 文件项损坏')
    }
    if (!Number.isInteger(file.size) || file.size < 0 || file.size > MAX_SINGLE_FILE_BYTES) throw new Error(`备份包文件大小异常：${file.path}`)
    if (!/^[0-9a-f]{64}$/i.test(file.sha256)) throw new Error(`备份包 manifest 校验值格式错误：${file.path}`)
    totalSize += file.size
    if (totalSize > MAX_TOTAL_UNCOMPRESSED) throw new Error('备份包解压后体积超过上限，已拒绝')
    assertSafePath(file.path)
    if (seen.has(file.path)) throw new Error(`备份包文件重复：${file.path}`)
    seen.add(file.path)
  }
  if (!seen.has('library.json')) throw new Error('备份包缺少 library.json')
  return manifest as ZlkpackManifest
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isValidNoteAnchor(value: Record<string, unknown>): boolean {
  if (typeof value.fileHash !== 'string' || !value.fileHash) return false
  if (value.versionLabel !== undefined && typeof value.versionLabel !== 'string') return false
  if (value.kind === 'pdf') {
    if (!Number.isInteger(value.page) || (value.page as number) < 1) return false
    if (value.relativeRect !== undefined) {
      const rect = value.relativeRect
      if (!isRecord(rect) || !['x', 'y', 'w', 'h'].every(key => isFiniteNumber(rect[key]))) return false
    }
    return true
  }
  if (value.kind === 'epub') {
    if (!Number.isInteger(value.chapter) || (value.chapter as number) < 0) return false
    if (value.cfi !== undefined && typeof value.cfi !== 'string') return false
    return true
  }
  if (value.kind === 'text') {
    return Number.isInteger(value.offset) && (value.offset as number) >= 0
  }
  return false
}

const LEARNING_REQUIRED_STRINGS: Partial<Record<LearningStore, string[]>> = {
  recordings: ['id', 'title'],
  'recording-audio': ['id'],
  'recorder-drafts': ['id', 'mode'],
  annotations: ['id', 'documentId'],
  materials: ['id', 'title', 'kind'],
  questions: ['id', 'setId', 'stem'],
  attempts: ['id', 'setId'],
  comments: ['id', 'targetId', 'body'],
  feedbacks: ['id', 'type', 'body'],
  papers: ['id', 'title'],
  calendar_events: ['id', 'title', 'date', 'kind'],
  fitness_records: ['id', 'sex', 'standardId'],
}
const LEARNING_REQUIRED_NUMBERS: Partial<Record<LearningStore, string[]>> = {
  recordings: ['createdAt', 'durationMs'],
  'recorder-drafts': ['startedAt', 'elapsedMs', 'savedAt'],
  annotations: ['page', 'updatedAt'],
  questions: ['answer'],
  attempts: ['submittedAt'],
  reviews: ['wrongCount', 'updatedAt'],
  comments: ['createdAt'],
  feedbacks: ['createdAt'],
  papers: ['createdAt'],
  calendar_events: ['createdAt', 'updatedAt'],
  fitness_records: ['createdAt', 'total'],
}
const LEARNING_REQUIRED_ARRAYS: Partial<Record<LearningStore, string[]>> = {
  'recorder-drafts': ['marks', 'lines'],
  annotations: ['strokes'],
  questions: ['options'],
  attempts: ['answers'],
  papers: ['sections'],
  fitness_records: ['items'],
}

function checkBlobRefs(value: unknown, paths: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) checkBlobRefs(item, paths)
    return
  }
  if (!isRecord(value)) return
  if (BLOB_MARKER in value) {
    const marker = value[BLOB_MARKER]
    if (typeof marker !== 'string' || !paths.has(marker)) throw new Error(`备份包引用了不存在的数据文件：${String(marker)}`)
    return
  }
  for (const item of Object.values(value)) checkBlobRefs(item, paths)
}

function validateLearningRow(store: LearningStore, row: unknown, paths: Set<string>): void {
  if (!isRecord(row)) throw new Error(`备份包 learning/${store} 含损坏记录`)
  for (const field of LEARNING_REQUIRED_STRINGS[store] ?? []) {
    if (typeof row[field] !== 'string' || !(row[field] as string)) throw new Error(`备份包 learning/${store} 记录缺少字段 ${field}`)
  }
  for (const field of LEARNING_REQUIRED_NUMBERS[store] ?? []) {
    if (!isFiniteNumber(row[field])) throw new Error(`备份包 learning/${store} 记录字段 ${field} 类型错误`)
  }
  for (const field of LEARNING_REQUIRED_ARRAYS[store] ?? []) {
    if (!Array.isArray(row[field])) throw new Error(`备份包 learning/${store} 记录字段 ${field} 应为数组`)
  }
  if (store === 'recording-audio' && !isRecord(row.blob)) throw new Error('备份包 learning/recording-audio 缺少音频数据')
  checkBlobRefs(row, paths)
}

/**
 * 只解析和校验，不写本地数据；任何一项校验失败都抛错。
 */
export async function validateZlkpack(input: Blob | ArrayBuffer | Uint8Array): Promise<ZlkpackContents> {
  const inputBytes = input instanceof Blob ? input.size : input instanceof Uint8Array ? input.byteLength : input.byteLength
  if (!Number.isFinite(inputBytes) || inputBytes > MAX_TOTAL_UNCOMPRESSED) throw new Error('备份包体积超过上限，已拒绝')
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(input)
  } catch {
    throw new Error('备份包不是有效的 ZIP 文件')
  }
  const manifestFile = zip.file('manifest.json')
  if (!manifestFile) throw new Error('备份包缺少 manifest.json')
  let manifestRaw: unknown
  try { manifestRaw = JSON.parse(await manifestFile.async('string')) } catch { throw new Error('manifest.json 已损坏') }
  const manifest = parseManifest(manifestRaw)

  const listed = new Set(manifest.files.map(file => file.path))
  const archiveFiles = Object.values(zip.files).filter(entry => !entry.dir).map(entry => entry.name)
  if (archiveFiles.length > MAX_ARCHIVE_FILES + 1) throw new Error('备份包文件数量超过上限，已拒绝')
  for (const name of archiveFiles) {
    if (name === 'manifest.json') continue
    if (!listed.has(name)) throw new Error(`备份包含有多余文件：${name}`)
  }
  // JSZip 的条目会记录中心目录声明的大小：先拦掉压缩炸弹，再逐个解出来校验实际长度。
  for (const name of archiveFiles) {
    const entry = zip.files[name] as unknown as { _data?: { uncompressedSize?: number } }
    const declared = entry?._data?.uncompressedSize
    if (typeof declared === 'number' && (!Number.isFinite(declared) || declared > MAX_SINGLE_FILE_BYTES)) {
      throw new Error(`备份包内文件过大：${name}`)
    }
  }

  const blobs = new Map<string, Uint8Array>()
  const blobTypes = new Map<string, string>()
  let extractedTotal = 0
  for (let index = 0; index < manifest.files.length; index += 1) {
    const entry = manifest.files[index]
    const file = zip.file(entry.path)
    if (!file) throw new Error(`备份包缺少文件：${entry.path}`)
    const bytes = await file.async('uint8array')
    if (bytes.length !== entry.size) throw new Error(`备份包文件大小不符：${entry.path}`)
    if (bytes.length > MAX_SINGLE_FILE_BYTES) throw new Error(`备份包内文件过大：${entry.path}`)
    extractedTotal += bytes.length
    if (extractedTotal > MAX_TOTAL_UNCOMPRESSED) throw new Error('备份包解压后体积超过上限，已拒绝')
    if (entry.path.endsWith('.json') && bytes.length > MAX_JSON_FILE_BYTES) throw new Error(`备份包 JSON 文件过大：${entry.path}`)
    const digest = await sha256Hex(bytes)
    if (digest !== entry.sha256.toLowerCase()) throw new Error(`备份包文件损坏（SHA-256 不符）：${entry.path}`)
    blobs.set(entry.path, bytes)
  }

  const decodeJson = (path: string): unknown => {
    const bytes = blobs.get(path)
    if (!bytes) throw new Error(`备份包缺少 ${path}`)
    try { return JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new Error(`${path} 已损坏`) }
  }

  const libraryRaw = decodeJson('library.json') as Partial<LibraryPayload>
  if (!libraryRaw || !Array.isArray(libraryRaw.documents) || !Array.isArray(libraryRaw.shelves) || !Array.isArray(libraryRaw.notes)) {
    throw new Error('library.json 结构不完整')
  }
  const docIds = new Set<string>()
  for (const document of libraryRaw.documents) {
    if (!isRecord(document)) throw new Error('备份里的资料记录损坏')
    if (typeof document.id !== 'string' || !document.id || typeof document.name !== 'string') throw new Error('备份里的资料记录损坏')
    if (typeof document.extension !== 'string' || typeof document.hash !== 'string' || !isFiniteNumber(document.importedAt) || !isFiniteNumber(document.progress)) throw new Error('备份里的资料记录字段损坏')
    if (document.shelfIds !== undefined && !Array.isArray(document.shelfIds)) throw new Error('备份里的资料书架字段损坏')
    if (document.blobPath !== null && document.blobPath !== undefined && typeof document.blobPath !== 'string') throw new Error('备份里的资料文件字段损坏')
    if (document.coverPath !== null && document.coverPath !== undefined && typeof document.coverPath !== 'string') throw new Error('备份里的资料封面字段损坏')
    if (docIds.has(document.id)) throw new Error(`备份里的资料 id 重复：${document.id}`)
    docIds.add(document.id)
    if (typeof document.blobPath === 'string' && !blobs.has(document.blobPath)) throw new Error(`备份缺少资料文件：${document.blobPath}`)
    if (typeof document.coverPath === 'string' && !blobs.has(document.coverPath)) throw new Error(`备份缺少封面文件：${document.coverPath}`)
  }
  const shelfIds = new Set<string>()
  for (const shelf of libraryRaw.shelves) {
    if (!isRecord(shelf) || typeof shelf.id !== 'string' || !shelf.id || typeof shelf.name !== 'string' || !isFiniteNumber(shelf.createdAt)) throw new Error('备份里的书架记录损坏')
    if (shelfIds.has(shelf.id)) throw new Error(`备份里的书架 id 重复：${shelf.id}`)
    shelfIds.add(shelf.id)
  }
  const noteIds = new Set<string>()
  for (const note of libraryRaw.notes) {
    if (!isRecord(note) || typeof note.id !== 'string' || !note.id) throw new Error('备份里的笔记记录损坏')
    if (noteIds.has(note.id)) throw new Error(`备份里的笔记 id 重复：${note.id}`)
    noteIds.add(note.id)
    if (typeof note.title !== 'string' || typeof note.content !== 'string' || !isFiniteNumber(note.updatedAt)) throw new Error('备份里的笔记字段损坏')
    if (note.documentId !== null && note.documentId !== undefined && typeof note.documentId !== 'string') throw new Error('备份里的笔记资料引用损坏')
    if (typeof note.documentId === 'string' && note.documentId && !docIds.has(note.documentId)) throw new Error(`笔记「${note.title || note.id}」引用了不存在的资料`)
    if (note.anchor !== null && note.anchor !== undefined && (!isRecord(note.anchor) || !isValidNoteAnchor(note.anchor))) throw new Error(`笔记「${note.title || note.id}」的页锚已损坏`)
  }

  const pathSet = new Set(manifest.files.map(file => file.path))
  const learning: LearningPayload = {}
  for (const store of LEARNING_STORES) {
    const path = `learning/${store}.json`
    if (!blobs.has(path)) continue
    const rows = decodeJson(path)
    if (!Array.isArray(rows)) throw new Error(`${path} 结构损坏`)
    const keyField = store === 'reviews' ? 'questionId' : 'id'
    const keys = new Set<string>()
    for (const row of rows) {
      validateLearningRow(store, row, pathSet)
      const key = String((row as Record<string, unknown>)[keyField])
      if (keys.has(key)) throw new Error(`${path} 主键重复：${key}`)
      keys.add(key)
    }
    learning[store] = rows
  }

  const meta: MetaRow[] = []
  if (blobs.has('meta.json')) {
    const rawMeta = decodeJson('meta.json')
    if (!Array.isArray(rawMeta)) throw new Error('meta.json 结构损坏')
    const seenMeta = new Set<string>()
    for (const row of rawMeta) {
      if (!isRecord(row) || typeof row.id !== 'string' || !(BACKUP_META_KEYS as readonly string[]).includes(row.id) || typeof row.value !== 'string') throw new Error('备份包包含不支持的设置项')
      if (seenMeta.has(row.id)) throw new Error(`备份包设置项重复：${row.id}`)
      try { JSON.parse(row.value) } catch { throw new Error(`备份包设置项已损坏：${row.id}`) }
      seenMeta.add(row.id)
      meta.push({ id: row.id as BackupMetaKey, value: row.value })
    }
  }

  let local: Record<string, string> = {}
  if (blobs.has('local.json')) {
    const rawLocal = decodeJson('local.json')
    if (!isRecord(rawLocal)) throw new Error('local.json 结构损坏')
    const entries = Object.entries(rawLocal)
    if (entries.length > BACKUP_LOCAL_KEYS.length) throw new Error('local.json 数据项过多')
    for (const [key, value] of entries) {
      if (!(BACKUP_LOCAL_KEYS as readonly string[]).includes(key)) throw new Error(`备份包包含不支持的本地数据项：${key}`)
      if (typeof value !== 'string' || value.length > MAX_JSON_FILE_BYTES) throw new Error(`备份包本地数据项损坏：${key}`)
      try { JSON.parse(value) } catch { throw new Error(`备份包本地数据项已损坏：${key}`) }
      local[key] = value
    }
  }

  return {
    manifest,
    library: libraryRaw as LibraryPayload,
    learning,
    meta,
    local,
    blobs,
    blobTypes,
  }
}

async function captureLibrarySnapshot(): Promise<{ documents: DocumentRecord[]; shelves: ShelfRecord[]; notes: NoteRecord[] }> {
  const [documents, shelves, notes] = await Promise.all([getDocuments(), getShelves(), getNotes()])
  const withBlobs: DocumentRecord[] = []
  for (const document of documents) {
    let blob: Blob
    try {
      blob = await loadDocumentBlob(document)
    } catch (error) {
      // 读不到原文件时绝不能拿空 Blob 进入回滚快照，否则恢复失败回滚会用空文件覆盖原资料。
      throw new Error(`读取当前资料「${document.name}」失败，已中止恢复：${error instanceof Error ? error.message : String(error)}`)
    }
    if (!(blob instanceof Blob)) throw new Error(`当前资料「${document.name}」的原始文件不可用，已中止恢复`)
    withBlobs.push({ ...document, blob })
  }
  return { documents: withBlobs, shelves, notes }
}

async function captureLearningSnapshot(): Promise<Record<LearningStore, unknown[]>> {
  const out = {} as Record<LearningStore, unknown[]>
  for (const store of LEARNING_STORES) {
    try {
      out[store] = await getAll<unknown>(store)
    } catch (error) {
      throw new Error(`读取当前「${store}」学习数据失败，已中止恢复：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return out
}

async function captureMetaSnapshot(): Promise<MetaRow[]> {
  const rows: MetaRow[] = []
  for (const key of BACKUP_META_KEYS) {
    try {
      const row = await get<MetaRow>('meta', key)
      if (row && typeof row.value === 'string') rows.push({ id: key, value: row.value })
    } catch (error) {
      throw new Error(`读取当前设置项「${key}」失败，已中止恢复：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return rows
}

function captureLocalSnapshot(): Record<BackupLocalKey, string | null> {
  const out = {} as Record<BackupLocalKey, string | null>
  for (const key of BACKUP_LOCAL_KEYS) out[key] = readText(key)
  return out
}

function writeLocalBackup(local: Record<string, string>) {
  for (const key of BACKUP_LOCAL_KEYS) {
    const value = local[key]
    if (typeof value === 'string') {
      if (!writeText(key, value)) throw new Error(`写入本地数据失败：${key}`)
    } else {
      removeKey(key)
    }
  }
}

function restoreLocalSnapshot(snapshot: Record<BackupLocalKey, string | null>) {
  for (const key of BACKUP_LOCAL_KEYS) {
    const value = snapshot[key]
    if (value === null) removeKey(key)
    else writeText(key, value)
  }
}

async function clearAllLibrary() {
  const [documents, shelves, notes] = await Promise.all([getDocuments(), getShelves(), getNotes()])
  for (const document of documents) await deleteDocument(document)
  for (const shelf of shelves) await deleteShelf(shelf.id)
  for (const note of notes) await deleteNote(note.id)
}

async function writeLibrary(payload: { documents: DocumentRecord[]; shelves: ShelfRecord[]; notes: NoteRecord[] }) {
  for (const shelf of payload.shelves) await putShelf(shelf)
  for (const document of payload.documents) await putDocument(document)
  for (const note of payload.notes) await putNote(note)
}

async function clearLearning() {
  for (const store of LEARNING_STORES) await clear(store)
}

async function writeLearning(rows: Record<string, unknown[]>) {
  for (const store of LEARNING_STORES) {
    const list = rows[store] ?? []
    for (const row of list) await put(store, row)
  }
}

async function clearMetaWhitelist() {
  for (const key of BACKUP_META_KEYS) await remove('meta', key)
}

async function writeMeta(rows: MetaRow[]) {
  for (const row of rows) await put('meta', row)
}

/**
 * 应用已校验的备份：先在内存里还原全部内容并快照当前数据，再清空写入；中途失败则回滚。
 * 旧资料文件/学习记录任一项读不到都直接中止，绝不拿空快照做回滚。
 */
export async function applyZlkpack(contents: ZlkpackContents): Promise<void> {
  const oldLibrary = await captureLibrarySnapshot()
  const oldLearning = await captureLearningSnapshot()
  const oldMeta = await captureMetaSnapshot()
  const oldLocal = captureLocalSnapshot()

  // 写入前完成全部 Blob 还原：清空之后不再做可能抛错的数据转换。
  const restoredDocs: DocumentRecord[] = contents.library.documents.map(meta => {
    const { blobPath, coverPath, ...base } = meta
    const bytes = blobPath ? contents.blobs.get(blobPath) : undefined
    if (blobPath && !bytes) throw new Error(`备份包缺少资料文件：${blobPath}`)
    const head = bytes ? bytes.slice(0, 16) : undefined
    const blob = bytes
      ? new Blob([new Uint8Array(bytes).buffer], { type: resolveMime(base.name, null, head) })
      : new Blob([], { type: resolveMime(base.name, null) })
    const coverBytes = coverPath ? contents.blobs.get(coverPath) : undefined
    if (coverPath && !coverBytes) throw new Error(`备份包缺少封面文件：${coverPath}`)
    const cover = coverBytes ? new Blob([new Uint8Array(coverBytes).buffer], { type: 'image/jpeg' }) : null
    return { ...base, blob, cover }
  })
  const rehydrated: Record<string, unknown[]> = {}
  for (const store of LEARNING_STORES) {
    const rows = contents.learning[store] ?? []
    rehydrated[store] = rows.map(row => rehydrateBlobs(row, contents.blobs, contents.blobTypes))
  }

  try {
    await clearAllLibrary()
    await writeLibrary({ documents: restoredDocs, shelves: contents.library.shelves, notes: contents.library.notes })
    await clearLearning()
    await writeLearning(rehydrated)
    await clearMetaWhitelist()
    await writeMeta(contents.meta)
    writeLocalBackup(contents.local ?? {})
  } catch (error) {
    let rollbackError: unknown = null
    try {
      await clearAllLibrary()
      await writeLibrary(oldLibrary)
      await clearLearning()
      await writeLearning(oldLearning)
      await clearMetaWhitelist()
      await writeMeta(oldMeta)
      restoreLocalSnapshot(oldLocal)
    } catch (failure) {
      rollbackError = failure
      console.error('[zlkpack] rollback failed', failure)
    }
    if (rollbackError) {
      throw new Error(`恢复失败，且回滚未完成，当前数据可能不完整。请勿继续写入，可重试恢复或联系开发者并附上诊断日志。原始错误：${error instanceof Error ? error.message : String(error)}；回滚错误：${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`)
    }
    throw new Error(`恢复失败，已回滚到恢复前的数据：${error instanceof Error ? error.message : String(error)}`)
  }
}

export function backupFileName(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `资料哭备份-${y}${m}${d}.zlkpack`
}

/** 浏览器/安卓 WebView 下载备份包；安卓优先走现有 LibraryImport 导出桥。 */
export async function saveZlkpack(blob: Blob, fileName = backupFileName()): Promise<void> {
  const bridge = (window as unknown as {
    LibraryImport?: {
      beginExport: (name: string) => string
      exportChunk: (id: string, data: string) => void
      openExport: (id: string) => void
      cancelExport?: (id: string) => void
    }
  }).LibraryImport
  if (bridge) {
    const id = bridge.beginExport(fileName)
    if (!id) throw new Error('系统没有给导出分配临时文件')
    let opened = false
    try {
      const CHUNK = 24576
      for (let offset = 0; offset < blob.size; offset += CHUNK) {
        const bytes = new Uint8Array(await blob.slice(offset, offset + CHUNK).arrayBuffer())
        bridge.exportChunk(id, btoa(String.fromCharCode(...bytes)))
      }
      bridge.openExport(id)
      opened = true
    } finally {
      if (!opened) {
        try { bridge.cancelExport?.(id) } catch { /* 清理失败不覆盖原始错误 */ }
      }
    }
    return
  }
  const url = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}