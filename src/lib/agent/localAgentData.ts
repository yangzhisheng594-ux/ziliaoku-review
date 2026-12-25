/**
 * Agent 本地数据粘合层（把纯逻辑模块接到 App 真实的 localStorage / IndexedDB / SQLite 存储）。
 * 本文件里的 localStorage 键除了明确列出的非敏感设置外不含任何凭据；凭据一律走 classAi 的 Keystore 或云端独立 token 键（不进备份）。
 */
import { readJson, writeJson } from '../safeStorage'
import { loadTodos, saveTodos } from '../tools'
import { loadExams, saveExams } from '../campus'
import { loadBlocks, loadTerm, parseWeeks } from '../timetable'
import { loadLedger, addLedgerEntry, saveLedger } from '../ledger'
import { getNotes, putNote, type NoteRecord, getDocuments, loadDocumentBlob } from '../storage'
import { getAll, get, getMeta, setMeta, type Material, type ReviewItem, type Recording } from '../localStore'
import { isDue } from '../spacedRepetition'
import { MemoryStore, type MemoryItem } from './memoryStore'
import {
  buildDeadlineRadar, ymdFromLocalDate,
  type CustomDeadline, type RadarItem, type RadarInputs,
} from './deadlineRadar'
import { sanitizeKeqingEvents, type KeqingEvent } from './keqing'
import { sanitizeProactiveSettings, type ProactiveNotice, type ProactiveSettings } from './proactive'
import { normalizeAgentPersona, type AgentPersona } from './persona'
import { createPhonePort } from './phoneControl'
import type { ToolContext } from './tools'

export const CUSTOM_DEADLINE_KEY = 'zlk.radar.custom.v1'
export const KEQING_EVENTS_KEY = 'zlk.keqing.events.v1'
export const KEQING_HIGHLIGHTS_KEY = 'zlk.keqing.highlights.v1'
export const PROACTIVE_STATE_KEY = 'zlk.agent.proactive.v1'
export const AGENT_SETTINGS_KEY = 'zlk.agent.settings.v1'
export const WIDGET_LAYOUT_KEY = 'zlk.widgets.layout.v1'

const MEMORY_META_ID = 'agent-memory-v1'
const MEMORY_INFERENCE_KEY = 'zlk.agent.memory-inference.v1'

export function loadCustomDeadlines(): CustomDeadline[] {
  const raw = readJson<unknown>(CUSTOM_DEADLINE_KEY, [])
  if (!Array.isArray(raw)) return []
  return raw.filter((x): x is CustomDeadline => Boolean(x && typeof x === 'object' && typeof (x as CustomDeadline).id === 'string' && typeof (x as CustomDeadline).title === 'string' && /^\d{4}-\d{2}-\d{2}$/.test((x as CustomDeadline).date)))
}
export function saveCustomDeadlines(items: CustomDeadline[]): boolean {
  return writeJson(CUSTOM_DEADLINE_KEY, items.slice(0, 200))
}

export function loadKeqingEvents(): KeqingEvent[] {
  return sanitizeKeqingEvents(readJson<unknown>(KEQING_EVENTS_KEY, []))
}
export function saveKeqingEvents(items: KeqingEvent[]): boolean {
  return writeJson(KEQING_EVENTS_KEY, sanitizeKeqingEvents(items))
}

export function loadKeqingHighlights(): string[] {
  const raw = readJson<unknown>(KEQING_HIGHLIGHTS_KEY, [])
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && s.length > 0).slice(0, 80) : []
}
export function saveKeqingHighlights(terms: string[]): boolean {
  return writeJson(KEQING_HIGHLIGHTS_KEY, terms.slice(0, 80))
}

export type ProactiveState = { settings: ProactiveSettings; notices: ProactiveNotice[] }
export function loadProactiveState(): ProactiveState {
  const raw = readJson<Partial<ProactiveState>>(PROACTIVE_STATE_KEY, {})
  const settings = sanitizeProactiveSettings(raw.settings)
  const notices = Array.isArray(raw.notices) ? raw.notices.filter(n => n && typeof n.id === 'string' && typeof n.dedupHash === 'string').slice(0, 120) : []
  return { settings, notices }
}
export function saveProactiveState(state: ProactiveState): boolean {
  return writeJson(PROACTIVE_STATE_KEY, { settings: state.settings, notices: state.notices.slice(0, 120) })
}

export type AgentSettings = { modelMode: 'direct' | 'cloud'; enableAutoRecall: boolean; maxSteps: number }
export function loadAgentSettings(): AgentSettings {
  const raw = readJson<Partial<AgentSettings>>(AGENT_SETTINGS_KEY, {})
  return {
    modelMode: raw.modelMode === 'cloud' ? 'cloud' : 'direct',
    enableAutoRecall: raw.enableAutoRecall !== false,
    maxSteps: typeof raw.maxSteps === 'number' ? Math.min(20, Math.max(2, Math.round(raw.maxSteps))) : 10,
  }
}
export function saveAgentSettings(settings: AgentSettings): boolean {
  return writeJson(AGENT_SETTINGS_KEY, settings)
}

export const AGENT_PERSONA_KEY = 'zlk.agent.persona.v1'
export function loadAgentPersona(): AgentPersona {
  return normalizeAgentPersona(readJson<unknown>(AGENT_PERSONA_KEY, null))
}
export function saveAgentPersona(persona: AgentPersona): boolean {
  return writeJson(AGENT_PERSONA_KEY, normalizeAgentPersona(persona))
}

let sharedMemory: MemoryStore | null = null
export function getSharedMemoryStore(): MemoryStore {
  if (!sharedMemory) {
    sharedMemory = new MemoryStore({
      persistence: {
        load: async (): Promise<MemoryItem[] | null> => {
          const value = await getMeta<unknown>(MEMORY_META_ID, [])
          return Array.isArray(value) ? (value as MemoryItem[]) : []
        },
        save: async items => { await setMeta(MEMORY_META_ID, items) },
      },
      inferenceAllowed: () => readJson<boolean>(MEMORY_INFERENCE_KEY, false) === true,
    })
  }
  return sharedMemory
}
export function isMemoryInferenceAllowed(): boolean { return readJson<boolean>(MEMORY_INFERENCE_KEY, false) === true }
export function setMemoryInferenceAllowed(allowed: boolean): void { writeJson(MEMORY_INFERENCE_KEY, allowed) }

export async function buildRadarInputsAsync(): Promise<RadarInputs> {
  const reviews = await getAll<ReviewItem>('reviews').catch(() => [])
  const nowMs = Date.now()
  return {
    exams: loadExams(),
    todos: loadTodos(),
    countdowns: await loadCountdownsSafe(),
    custom: loadCustomDeadlines(),
    keqing: loadKeqingEvents().filter(e => !e.handled && (e.kind === 'assignment' || e.kind === 'exam' || e.kind === 'deadline')).map(e => ({ id: e.id, title: e.summary, dueDate: e.dueDate || ymdFromLocalDate(new Date()), done: false, handled: Boolean(e.handled) })),
    reviewDueCount: reviews.filter(r => isDue(r, nowMs)).length,
  }
}

async function loadCountdownsSafe(): Promise<{ id: string; title: string; date: string }[]> {
  try {
    const raw = await getMeta<unknown>('calendar-countdowns', [])
    if (!Array.isArray(raw)) return []
    return raw.filter((r): r is { id: string; title: string; date: string } => Boolean(r && typeof r === 'object' && typeof (r as { date?: unknown }).date === 'string')).map(r => ({ id: String(r.id), title: String(r.title || r.date), date: r.date }))
  } catch {
    return []
  }
}

export async function collectRadarNow(): Promise<RadarItem[]> {
  const inputs = await buildRadarInputsAsync()
  return buildDeadlineRadar(inputs, new Date())
}

export function buildToolContext(memoryStore: MemoryStore, initialReviewDue = 0, initialReviewTotal = 0): ToolContext {
  let latestReviewDue = initialReviewDue
  let latestReviewTotal = initialReviewTotal
  let cachedCountdowns: { id: string; title: string; date: string }[] = []
  // 后台预热倒数日与最新复习数，保证同步版 get_deadline_radar 数据完整
  void loadCountdownsSafe().then(c => { cachedCountdowns = c }).catch(() => {})
  void getAll<ReviewItem>('reviews').then(rows => {
    latestReviewTotal = rows.length
    latestReviewDue = rows.filter(r => isDue(r, Date.now())).length
  }).catch(() => {})
  return {
    now: () => new Date(),
    todos: {
      list: () => loadTodos().map(t => ({ ...t })),
      save: items => { saveTodos(items.map(t => ({ id: t.id, title: t.title, due: t.due, done: t.done, createdAt: t.createdAt || Date.now(), ...(t.done ? { doneAt: (t as { doneAt?: number }).doneAt || Date.now() } : {}) }))) },
    },
    exams: {
      list: () => loadExams(),
      save: items => saveExams(items.map(e => ({ id: e.id, title: e.title, date: e.date, time: e.time, location: e.location, seat: e.seat, createdAt: e.createdAt || Date.now() }))),
    },
    courses: {
      list: () => loadBlocks().map(b => ({ ...b, weeks: Array.from(parseWeeks(b.weeks) ?? []) })),
      termStart: () => loadTerm().startDate,
      totalWeeks: () => loadTerm().totalWeeks,
    },
    notes: {
      list: async () => (await getNotes()).map(n => ({ id: n.id, title: n.title, content: n.content, updatedAt: n.updatedAt })),
      create: async (title, content) => {
        const record: NoteRecord = { id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, title, content, updatedAt: Date.now(), documentId: null, anchor: null }
        await putNote(record)
        return record.id
      },
    },
    materials: {
      list: async () => {
        const [mats, docs] = await Promise.all([
          getAll<Material>('materials').catch(() => [] as Material[]),
          getDocuments().catch(() => []),
        ])
        const fromLib = (docs || []).filter(d => !d.deletedAt).map(d => ({ id: d.id, title: d.name, course: d.course, subject: '', fileName: d.name }))
        const fromStore = mats.map(m => ({ id: m.id, title: m.title, course: m.course, subject: m.subject, fileName: m.title }))
        const seen = new Set<string>()
        return [...fromLib, ...fromStore].filter(m => (seen.has(m.id) ? false : (seen.add(m.id), true)))
      },
    },
    readMaterial: async (id) => {
      const docs = (await getDocuments().catch(() => [])).filter(d => !d.deletedAt)
      const doc = docs.find(d => d.id === id)
      let blob: Blob | null = null
      let fileName = ''
      let title = ''
      if (doc) {
        blob = await loadDocumentBlob(doc)
        fileName = doc.name
        title = doc.name
      } else {
        // 真题库 localStore materials（用户上传 PDF/图片）也有独立 id，不能去 documents 表查不到就误报无文字层
        const mat = await get<Material>('materials', id).catch(() => undefined)
        if (!mat || !mat.blob || !(mat.blob instanceof Blob) || !mat.blob.size) return null
        blob = mat.blob
        fileName = mat.fileName || `${mat.title}.pdf`
        title = mat.title || mat.fileName
      }
      if (!blob || !blob.size) return null
      const { extractDocumentSections } = await import('../searchExtract')
      const secs = await extractDocumentSections(blob, fileName, fileName.split('.').pop() || 'pdf')
      const pageNums = new Set<number>()
      const text = secs.map(s => {
        if (s.locator.kind === 'pdf') { pageNums.add(s.locator.page); return `[第${s.locator.page}页] ${s.content}` }
        return s.content
      }).join('\n')
      return { title, pages: pageNums.size || 1, text }
    },
    ledger: {
      list: () => loadLedger(),
      add: entry => {
        const current = loadLedger()
        const res = addLedgerEntry(current, entry)
        if (!res.ok) throw new Error(res.error)
        saveLedger(res.items)
        return res.entry
      },
    },
    customDeadlines: {
      list: () => loadCustomDeadlines(),
      save: items => { saveCustomDeadlines(items) },
    },
    reviews: {
      dueCount: async () => {
        try {
          const reviews = await getAll<ReviewItem>('reviews')
          latestReviewDue = reviews.filter(r => isDue(r, Date.now())).length
          latestReviewTotal = reviews.length
          return latestReviewDue // 修：复习全清完后 due=0 不能再被 `0 || initialReviewDue` 顶回旧值
        } catch {
          return latestReviewDue
        }
      },
      totalCount: async () => {
        try {
          const reviews = await getAll<ReviewItem>('reviews')
          latestReviewTotal = reviews.length
          return latestReviewTotal
        } catch {
          return latestReviewTotal
        }
      },
    },
    memory: {
      recall: async (q, limit) => memoryStore.recall(q, limit ?? 5).map(m => ({ id: m.id, content: m.content, kind: m.kind })),
      list: () => memoryStore.list().map(m => ({ id: m.id, content: m.content, kind: m.kind })),
      remember: async (content, kind) => {
        const { item } = await memoryStore.add({
          kind, content,
          source: { type: 'user_said', quote: content, atMs: Date.now() },
          userAsked: true,
        })
        return { id: item.id, content: item.content }
      },
      forget: async id => { await memoryStore.forget(id) },
    },
    radar: () => {
      return buildDeadlineRadar({
        exams: loadExams(),
        todos: loadTodos(),
        countdowns: cachedCountdowns,
        custom: loadCustomDeadlines(),
        keqing: loadKeqingEvents().filter(e => !e.handled && (e.kind === 'assignment' || e.kind === 'exam' || e.kind === 'deadline')).map(e => ({ id: e.id, title: e.summary, dueDate: e.dueDate || ymdFromLocalDate(new Date()), done: false, handled: Boolean(e.handled) })),
        reviewDueCount: latestReviewDue,
      }, new Date())
    },
    // 4.2 手机操控 P0：每次构建上下文拿一个新端口（元素编号缓存只在本轮任务里有效）
    phone: createPhonePort(),
  }
}

export async function loadRecentTranscripts(): Promise<{ id: string; title: string; transcript: string; createdAt: number }[]> {
  const list = await getAll<Recording>('recordings').catch(() => [])
  return list.filter(r => r.transcript && r.transcript.trim().length > 10)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 20)
    .map(r => ({ id: r.id, title: r.title || '课堂录音', transcript: r.transcript, createdAt: r.createdAt }))
}
