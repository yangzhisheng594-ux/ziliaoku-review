/**
 * 全局搜索索引的持久化与增量同步（R01）。
 * 索引存在学习库的 meta store，不占 localStorage 5MB 配额；每处理完一份资料就落盘，
 * 中途切后台/杀进程后下次启动接着补，不会每次从头扫全库。
 */
import { getMeta, setMeta } from './localStore'
import { loadDocumentBlob, type DocumentRecord, type NoteRecord } from './storage'
import { extractDocumentSections } from './searchExtract'
import {
  emptySearchIndex, notesToEntries, removeOwner, sanitizeSearchIndex,
  sectionsToEntries, setOwnerEntries, type SearchIndex,
} from './searchIndex'

const INDEX_META_KEY = 'search-index-v1'

export type SearchSyncProgress = { done: number; total: number; current: string }

let syncChain: Promise<unknown> = Promise.resolve()
let activeIndex: SearchIndex | null = null
let activeSave: Promise<void> = Promise.resolve()
let indexGeneration = 0

function signatureHash(text: string): string {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

export async function loadSearchIndex(): Promise<SearchIndex> {
  if (activeIndex) return activeIndex
  try {
    const stored = await getMeta<unknown>(INDEX_META_KEY, null)
    const cleaned = sanitizeSearchIndex(stored)
    activeIndex = cleaned
    // 读到脏索引清洗后立刻回写，避免每次启动重复清
    if (stored !== null && JSON.stringify(stored) !== JSON.stringify(cleaned)) {
      void scheduleSave(cleaned)
    }
  } catch {
    activeIndex = emptySearchIndex()
  }
  return activeIndex
}

function scheduleSave(index: SearchIndex) {
  activeSave = activeSave.then(() => setMeta(INDEX_META_KEY, index)).catch(error => {
    console.warn('[search-index] save failed', String(error))
  })
  return activeSave
}

export async function clearSearchIndex() {
  indexGeneration += 1
  activeIndex = emptySearchIndex()
  // 排队到之前的落盘之后，确保空的索引最终覆盖旧的
  await activeSave.catch(() => undefined)
  await scheduleSave(activeIndex)
}

function noteSignature(note: NoteRecord) {
  return `${note.updatedAt}:${note.documentId ?? ''}:${signatureHash(`${note.title}\n${note.content}`)}`
}

function yieldToMain(): Promise<void> {
  return new Promise(resolve => {
    const scheduler = (globalThis as unknown as { scheduler?: { yield?: () => Promise<void> } }).scheduler
    if (scheduler && typeof scheduler.yield === 'function') {
      void scheduler.yield().then(() => resolve(), () => resolve())
      return
    }
    setTimeout(resolve, 0)
  })
}

/**
 * 增量同步：只处理没索引过或指纹变了的资料；
 * 每份资料把 blobs / PDF 文本拆成按页 sections，存入倒排索引。
 */
export async function syncSearchIndex(
  documents: DocumentRecord[],
  notes: NoteRecord[],
  options?: { onProgress?: (progress: SearchSyncProgress) => void; isCancelled?: () => boolean },
): Promise<{ index: SearchIndex; processed: number }> {
  const run = async () => {
    const runGeneration = indexGeneration
    const index = await loadSearchIndex()
    if (runGeneration !== indexGeneration) return { index: activeIndex ?? emptySearchIndex(), processed: 0 }
    const liveDocs = documents.filter(document => !document.deletedAt)
    const liveDocIds = new Set(liveDocs.map(document => document.id))
    let changed = false
    let processed = 0

    // 清理已删除/移入回收站的资料
    for (const docId of Object.keys(index.sources)) {
      if (liveDocIds.has(docId)) continue
      removeOwner(index, `doc:${docId}`)
      delete index.sources[docId]
      changed = true
    }
    const pendingDocs = liveDocs.filter(document => {
      const old = index.sources[document.id]
      const course = String(document.course || '').trim()
      return !old || old.hash !== document.hash || old.size !== document.size || old.name !== document.name || (old.course ?? '') !== course
    })

    const liveNoteIds = new Set(notes.map(note => note.id))
    for (const noteId of Object.keys(index.notes)) {
      if (liveNoteIds.has(noteId)) continue
      removeOwner(index, `note:${noteId}`)
      delete index.notes[noteId]
      changed = true
    }
    // 资料条目要先于笔记计数吗？进度只算资料，笔记很快
    const total = pendingDocs.length
    let done = 0
    let lastSavedAt = Date.now()
    options?.onProgress?.({ done, total, current: '' })

    for (const document of pendingDocs) {
      if (options?.isCancelled?.() || runGeneration !== indexGeneration) break
      options?.onProgress?.({ done, total, current: document.name })
      try {
        const blob = await loadDocumentBlob(document)
        if (runGeneration !== indexGeneration) break
        const sections = await extractDocumentSections(blob, document.name, document.extension)
        if (runGeneration !== indexGeneration) break
        setOwnerEntries(index, `doc:${document.id}`, sectionsToEntries(document, sections))
        index.sources[document.id] = {
          hash: document.hash, size: document.size, name: document.name,
          course: String(document.course || '').trim(),
        }
        changed = true
      } catch (error) {
        console.warn('[search-index] document failed', document.name, String(error))
        // 失败不能记成功指纹，否则一次临时失败会永久漏索引；清掉旧条目，下次同步继续重试
        removeOwner(index, `doc:${document.id}`)
        delete index.sources[document.id]
        changed = true
      }
      processed += 1
      done += 1
      options?.onProgress?.({ done, total, current: document.name })
      // 批量落盘：每份都整包 JSON.stringify 会让 1000 份资料的索引变慢，5 份或 1.5 秒存一次。
      if (done % 5 === 0 || Date.now() - lastSavedAt > 1500) {
        if (runGeneration === indexGeneration) await scheduleSave(index)
        lastSavedAt = Date.now()
      }
      await yieldToMain()
    }
    if (runGeneration !== indexGeneration) return { index: activeIndex ?? emptySearchIndex(), processed }

    for (const note of notes) {
      if (options?.isCancelled?.() || runGeneration !== indexGeneration) break
      const signature = noteSignature(note)
      if (index.notes[note.id] === signature) continue
      removeOwner(index, `note:${note.id}`)
      setOwnerEntries(index, `note:${note.id}`, notesToEntries([note]))
      index.notes[note.id] = signature
      changed = true
      await yieldToMain()
    }
    // 笔记锚点/内容变了，但文档共享条目的 noteRefs 未重建；搜索仍由独立 note entry 承担，结果可直接跳笔记。
    if (runGeneration !== indexGeneration) return { index: activeIndex ?? emptySearchIndex(), processed }

    if (changed) await scheduleSave(index)
    return { index, processed }
  }
  // 串行化：重复触发（导入同时切页）不并发写同一个索引对象
  syncChain = syncChain.then(run, run)
  return syncChain as Promise<{ index: SearchIndex; processed: number }>
}