import type { ClassNoteResult } from './classAi'

/**
 * 学习模块本地存储层。
 * 浏览器预览与 Tauri WebView 都走 IndexedDB；音频、批注、错题、投稿只存本机，不上云。
 * 与资料库原有的 ziliaoku-library 库隔离，避免升级时破坏已有数据。
 */

const DATABASE = 'ziliaoku-learning'
// v2：新增 recorder-drafts（录音中的草稿，应用崩溃/断电能找回文稿与音频）
// v3：录音音频拆到 recording-audio，recordings 只留轻量元数据，开录音页不再把几百 MB 音频读进内存
// v4：新增 papers（本地导入试卷），题目文本量小，跟资料库一起走 IndexedDB
// v5：新增 calendar_events（校历事件）与 fitness_records（体测记录）
const VERSION = 5

export type Mark = { id: string; offsetMs: number; label: string }
/** 录音文稿里的一句话：说话人、文本、起点（毫秒）。点时间戳能跳回音频对应位置。 */
export type TranscriptEntry = { speaker: string; text: string; offsetMs: number; endMs?: number }
export type RecordingClassAi = { noteId: string; result: ClassNoteResult; updatedAt: number }
export type Recording = {
  id: string
  title: string
  createdAt: number
  durationMs: number
  /** 手机端系统语音与录音抢麦克风时只存文稿，没有音频文件 */
  blob?: Blob
  /** 音频在 recording-audio 里是否有内容；列表不读 blob，只认这个标记 */
  hasAudio?: boolean
  marks: Mark[]
  transcript: string
  /** 结构化文稿（旧记录没有）；有了它才能点时间戳跳转 */
  lines?: TranscriptEntry[]
  /** 这条录音里说话人显示名（spk-1 → 老师），旧记录没有 */
  speakerNames?: Record<string, string>
  /**
   * 采集时顺手落盘的裸 PCM 路径（16k/16bit/mono）。
   * 只有安卓本机录音才有；分说话人时拿它跑聚类，跑完由原生侧删掉。
   */
  pcmPath?: string
  /** 我的复习标记：已读 / 再看 / 再读。可选，旧记录没有就是没标过。 */
  reviewStatus?: 'read' | 'again' | 'reread' | null
  reviewedAt?: number | null
  /** 最近一次 AI 课堂整理的结果与对应笔记 id；旧记录没有。 */
  classAi?: RecordingClassAi
}

/** 录音中定期落盘的草稿：正常结束会删掉，只有崩溃/断电时它才会留下来。
 *  id 按会话区分（draft-<startedAt>）：固定成 'draft' 时，新录音的第一个 tick 就会覆盖上次崩溃的草稿。 */
export type RecordingDraft = {
  id: string
  mode: string
  startedAt: number
  elapsedMs: number
  savedAt: number
  marks: Mark[]
  lines: TranscriptEntry[]
  blob?: Blob
}

export type Point = { x: number; y: number }
export type Stroke = {
  id: string
  tool: 'pen' | 'highlight'
  color: string
  width: number
  points: Point[]
}
export type Annotation = {
  id: string
  documentId: string
  page: number
  strokes: Stroke[]
  updatedAt: number
}

export type Material = {
  id: string
  title: string
  course: string
  subject: string
  kind: 'pdf' | 'image'
  source: 'seed' | 'user'
  netdiskUrl: string
  tags: string[]
  likes: number
  createdAt: number
  status: 'approved' | 'pending'
  fileName: string
  blob?: Blob
}

export type QuizQuestion = {
  id: string
  setId: string
  source: 'real' | 'ai'
  course: string
  stem: string
  options: string[]
  /** 单选/判断的首个正确答案下标；多选只是兼容字段，真实答案看 answers */
  answer: number
  /** 多选的全部正确答案下标；不填时退回 [answer] */
  answers?: number[]
  type?: 'single' | 'multi' | 'judge'
  analysis: string
}

/** 一道题的全部正确答案下标（老数据只有 answer 也能读）。 */
export function correctIndexes(question: Pick<QuizQuestion, 'answer' | 'answers' | 'options'>): number[] {
  const raw = Array.isArray(question.answers) && question.answers.length ? question.answers : [question.answer]
  return [...new Set(raw)].filter(index => Number.isInteger(index) && index >= 0 && index < question.options.length).sort((a, b) => a - b)
}

export function pickedIndexes(value: number[] | number | undefined | null): number[] {
  if (Array.isArray(value)) return value.filter(index => Number.isInteger(index) && index >= 0)
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? [value] : []
}

export function sameAnswerSet(picked: number[] | number | undefined | null, correct: number[]): boolean {
  const left = [...new Set(pickedIndexes(picked))].sort((a, b) => a - b)
  const right = [...new Set(correct)].sort((a, b) => a - b)
  return left.length === right.length && left.every((value, index) => value === right[index])
}

export type QuizAttempt = {
  id: string
  setId: string
  /** 每题所选项下标数组；单选只有一项，多选可多项 */
  answers: number[][]
  elapsedMs: number
  submittedAt: number
  correct: number
  total: number
}

export type ReviewItem = {
  questionId: string
  wrongCount: number
  favorite: number
  updatedAt: number
  /** 间隔重复的调度状态；旧数据没有这三个字段，读的时候按「今天到期」处理 */
  reps?: number
  intervalDays?: number
  ease?: number
  dueAt?: number
  lapses?: number
}

export type Comment = {
  id: string
  targetId: string
  body: string
  createdAt: number
  status: 'visible' | 'hidden'
}

export type Feedback = {
  id: string
  type: 'bug' | 'idea'
  body: string
  createdAt: number
}

type StoreName = 'recordings' | 'recording-audio' | 'recorder-drafts' | 'annotations' | 'materials' | 'questions' | 'attempts' | 'reviews' | 'comments' | 'feedbacks' | 'papers' | 'calendar_events' | 'fitness_records' | 'meta'

const STORES: StoreName[] = ['recordings', 'recording-audio', 'recorder-drafts', 'annotations', 'materials', 'questions', 'attempts', 'reviews', 'comments', 'feedbacks', 'papers', 'calendar_events', 'fitness_records', 'meta']

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      for (const store of STORES) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: store === 'reviews' ? 'questionId' : 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('本地存储打不开'))
    // 另一标签页/旧连接占着升级时 open 会永远挂着：不处理 blocked 的话页面就是无限加载态
    request.onblocked = () => reject(new Error('本地存储被其他窗口占用，关掉其它资料哭窗口后重试'))
  })
}

async function requestResult<T>(storeName: StoreName, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase()
  let tx: IDBTransaction
  try {
    tx = db.transaction(storeName, mode)
  } catch (error) {
    // 建事务同步抛错（库结构不对/连接已关）时 Promise executor 不会帮我们收尾，连接必须手动关
    db.close()
    throw error
  }
  return new Promise<T>((resolve, reject) => {
    const request = operation(tx.objectStore(storeName))
    let result: T
    request.onsuccess = () => { result = request.result }
    request.onerror = () => reject(request.error)
    tx.oncomplete = () => { db.close(); resolve(result) }
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error('本地存储事务已取消')) }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('本地存储事务失败')) }
  })
}

/**
 * 整卷替换题目：同一个事务里先删该卷旧题、再写新题。
 * 旧做法是每题一次 put/remove（每题开一个新连接），既会把连接数打爆，
 * 又是先删后写两个阶段，中途被杀会留下「卷子在、题没了」。
 */
export async function replaceQuestions(setId: string, rows: QuizQuestion[]): Promise<void> {
  const db = await openDatabase()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('questions', 'readwrite')
    const store = tx.objectStore('questions')
    const cursorReq = store.openCursor()
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result
      if (cursor) {
        if ((cursor.value as QuizQuestion).setId === setId) cursor.delete()
        cursor.continue()
        return
      }
      // 旧题删干净后再写新题：同主键先 put 后 delete 会把刚写进去的也删掉
      for (const row of rows) store.put(row)
    }
    cursorReq.onerror = () => reject(cursorReq.error)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error('本地存储事务已取消')) }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('本地存储事务失败')) }
  })
}

export function getAll<T>(store: StoreName): Promise<T[]> {
  // 录音列表永远先保证音频已拆分到独立 store，避免把几百 MB blob 全读进内存
  if (store === 'recordings') return ensureRecordingAudioSplit().then(() => requestResult<T[]>(store, 'readonly', s => s.getAll()))
  return requestResult<T[]>(store, 'readonly', s => s.getAll())
}

/** 按主键取单条：连续滚动里一页挂一个批注层，用 getAll 全表扫会把主线程拖住。 */
export function get<T>(store: StoreName, id: string): Promise<T | undefined> {
  return requestResult<T | undefined>(store, 'readonly', s => s.get(id) as IDBRequest<T | undefined>)
}

/** 只要主键：判断资料夹里的引用还存不存在，不必把整段录音/批注读进内存。 */
export function getAllKeys(store: StoreName): Promise<IDBValidKey[]> {
  return requestResult<IDBValidKey[]>(store, 'readonly', s => s.getAllKeys())
}

export function put(store: StoreName, record: unknown): Promise<IDBValidKey> {
  return requestResult<IDBValidKey>(store, 'readwrite', s => s.put(record as Record<string, unknown>))
}

/** 同一个事务里批量写入并删除旧记录：要么全部生效，要么全部回滚，用于 ICS 导入替换旧系列。 */
export async function applyStoreChanges(store: StoreName, changes: { puts?: unknown[]; deletes?: string[] }): Promise<void> {
  const puts = changes.puts ?? []
  const deletes = changes.deletes ?? []
  if (!puts.length && !deletes.length) return
  const db = await openDatabase()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    const objectStore = tx.objectStore(store)
    for (const id of deletes) objectStore.delete(id)
    for (const row of puts) objectStore.put(row as Record<string, unknown>)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error('本地存储事务已取消')) }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('本地存储事务失败')) }
  })
}

export function remove(store: StoreName, id: string): Promise<undefined> {
  return requestResult<undefined>(store, 'readwrite', s => s.delete(id))
}

export function clear(store: StoreName): Promise<undefined> {
  return requestResult<undefined>(store, 'readwrite', s => s.clear())
}

/** 录音音频独立存放：列表只读元数据，播放时才按 id 取这一条的 blob。 */
export type RecordingAudio = { id: string; blob: Blob }

let splitPromise: Promise<void> | null = null

/**
 * 一次性迁移：把旧记录里的 blob 搬到 recording-audio，recordings 只留元数据。
 * 逐条游标处理，不整表读入内存；失败不写完成标记，下次再试。
 */
export function ensureRecordingAudioSplit(): Promise<void> {
  splitPromise ??= (async () => {
    const db = await openDatabase()
    const done = await new Promise<boolean>(resolve => {
      const req = db.transaction('meta', 'readonly').objectStore('meta').get('rec-audio-split-v1')
      req.onsuccess = () => resolve((req.result as { value?: string } | undefined)?.value === '1')
      req.onerror = () => resolve(false)
    })
    if (done) { db.close(); return }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['recordings', 'recording-audio', 'meta'], 'readwrite')
      const records = tx.objectStore('recordings')
      const audio = tx.objectStore('recording-audio')
      const cursorReq = records.openCursor()
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (!cursor) return
        const value = cursor.value as Recording & { blob?: Blob }
        if (value.blob && value.blob.size) {
          audio.put({ id: value.id, blob: value.blob } satisfies RecordingAudio)
          const { blob: _blob, ...meta } = value
          cursor.update({ ...meta, hasAudio: true })
        }
        cursor.continue()
      }
      cursorReq.onerror = () => reject(cursorReq.error)
      tx.objectStore('meta').put({ id: 'rec-audio-split-v1', value: '1' })
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error('录音迁移事务已取消')) }
      tx.onerror = () => { db.close(); reject(tx.error ?? new Error('录音迁移事务失败')) }
    })
  })()
  // 迁移失败不能把失败的 Promise 留着：否则这次会话里录音列表每次打开都在等同一个坏结果，再也出不来
  splitPromise.catch(() => { splitPromise = null })
  return splitPromise
}

export async function getRecordingAudio(id: string): Promise<Blob | undefined> {
  const row = await get<RecordingAudio>('recording-audio', id)
  return row?.blob
}

/** 新录音落库：音频进独立 store，元数据进 recordings。 */
export async function putRecording(record: Recording): Promise<void> {
  const { blob, ...meta } = record
  const hasAudio = Boolean(blob?.size) || Boolean(record.hasAudio)
  if (blob && blob.size) await put('recording-audio', { id: record.id, blob } satisfies RecordingAudio)
  await put('recordings', { ...meta, hasAudio })
}

export async function deleteRecordingAudio(id: string): Promise<void> {
  await remove('recording-audio', id)
}

export async function deleteRecording(id: string): Promise<void> {
  await Promise.all([remove('recordings', id), deleteRecordingAudio(id)])
}

export function newId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export async function getMeta<T>(id: string, fallback: T): Promise<T> {
  const row = await requestResult<{ id: string; value: string } | undefined>('meta', 'readonly', s => s.get(id))
  if (!row) return fallback
  try { return JSON.parse(row.value) as T } catch { return fallback }
}

export async function setMeta(id: string, value: unknown) {
  await put('meta', { id, value: JSON.stringify(value) })
}

const SENSITIVE = ['加微信', '加V信', '私下交易', '代考', '代写', '作弊', '答案出售', 'vx:', 'QQ群']

/** 匹配前归一：全角转半角、去空白、转小写。「加 微 信」「ｖｘ：」这类绕过就是靠空隙和全角字符 */
function normalizeForMatch(text: string): string {
  return (text || '')
    .replace(/[\uFF01-\uFF5E]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, '')
}

const SENSITIVE_KEYS = SENSITIVE.map(normalizeForMatch)

export function filterSensitive(text: string) {
  const normalized = normalizeForMatch(text)
  return SENSITIVE_KEYS.some(word => normalized.includes(word))
}

export const BAD_WORDS = SENSITIVE

const seedMaterials: Omit<Material, 'id'>[] = [
  { title: '水域生态学 · 期末复习提纲', course: '水域生态学', subject: '专业课', kind: 'pdf', source: 'seed', netdiskUrl: '', tags: ['期末', '提纲'], likes: 0, createdAt: Date.now() - 86400000 * 2, status: 'approved', fileName: '' },
  { title: '高等数学（下）· 历年真题合集', course: '高等数学', subject: '公共课', kind: 'pdf', source: 'seed', netdiskUrl: '', tags: ['真题', '高数'], likes: 0, createdAt: Date.now() - 86400000 * 5, status: 'approved', fileName: '' },
  { title: '大学英语四级 · 写作模板', course: '大学英语', subject: '公共课', kind: 'image', source: 'seed', netdiskUrl: '', tags: ['四级', '写作'], likes: 0, createdAt: Date.now() - 86400000 * 8, status: 'approved', fileName: '' },
  { title: '普通生物学 · 章节思维导图', course: '普通生物学', subject: '专业课', kind: 'image', source: 'seed', netdiskUrl: '', tags: ['导图'], likes: 0, createdAt: Date.now() - 86400000 * 12, status: 'approved', fileName: '' },
]

const seedQuestions: Omit<QuizQuestion, 'id'>[] = [
  { setId: 'set-water', source: 'ai', course: '水域生态学', stem: '水体富营养化的主要限制因子通常是下列哪一项？', options: ['溶解氧', '氮、磷', '水温', '光照强度'], answer: 1, analysis: '淡水水体中氮、磷输入增加是富营养化的主要成因，其中磷常为限制因子。' },
  { setId: 'set-water', source: 'ai', course: '水域生态学', stem: '下列哪一项最能反映水体生态系统的初级生产力？', options: ['鱼类生物量', '浮游植物光合速率', '底泥有机质含量', '水体透明度'], answer: 1, analysis: '初级生产力指自养生物固定太阳能的速率，浮游植物光合速率是直接指标。' },
  { setId: 'set-water', source: 'ai', course: '水域生态学', stem: '溶解氧垂直分层中，表水层与深水层之间的过渡带称为？', options: ['温跃层', '补偿深度', '真光层', '底栖层'], answer: 0, analysis: '温跃层是水温随深度急剧变化的水层，常伴随溶氧梯度。' },
  { setId: 'set-math', source: 'ai', course: '高等数学', stem: '设 f(x)=x³-3x，则 f(x) 的极小值点为？', options: ['x=-1', 'x=0', 'x=1', '不存在'], answer: 2, analysis: "f'(x)=3x²-3，驻点 x=±1；f''=6x，x=1 时二阶导为正，为极小值点。" },
  { setId: 'set-math', source: 'ai', course: '高等数学', stem: '∫₀¹ 2x dx 的值为？', options: ['0', '1', '2', '1/2'], answer: 1, analysis: '原函数为 x²，代入上下限得 1-0=1。' },
  { setId: 'set-english', source: 'ai', course: '大学英语', stem: 'The report suggests that the policy ___ effective since 2020.', options: ['is', 'was', 'has been', 'had been'], answer: 2, analysis: 'since 2020 与现在完成时连用，主语 policy 为单数，用 has been。' },
]

let seedPromise: Promise<void> | null = null

export function ensureSeed(): Promise<void> {
  // React StrictMode 会重复挂载 effect；用模块级 Promise 保证种子只写一次。
  seedPromise ??= (async () => {
    const seeded = await requestResult<{ id: string; value: string } | undefined>('meta', 'readonly', s => s.get('seeded'))
    if (seeded) return
    await Promise.all([
      ...seedMaterials.map(item => put('materials', { ...item, id: newId('mat') })),
      ...seedQuestions.map((item, index) => put('questions', { ...item, id: `q-seed-${index + 1}` })),
    ])
    await put('meta', { id: 'seeded', value: String(Date.now()) })
  })().catch(error => { seedPromise = null; throw error })
  return seedPromise
}

export const QUESTION_SETS = [
  { id: 'set-water', title: '水域生态学 · 模拟套题', count: 3 },
  { id: 'set-math', title: '高等数学 · 模拟套题', count: 2 },
  { id: 'set-english', title: '大学英语 · 模拟套题', count: 1 },
]

export function formatDuration(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

