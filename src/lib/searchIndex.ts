/**
 * 全局搜索索引（R01）。
 *
 * 只用浏览器自带 Intl.Segmenter 分词，不引入额外依赖：
 * - 中文按词切分，同时补单字和双字，保证「鱼」「鱼类」「鱼类学」都能命中；
 * - 英文按词切分并转小写；
 * - 倒排表按 entryId 存，增量更新一份资料时只删它的旧 entry，不重建整库。
 */

export type SearchLocator =
  | { kind: 'pdf'; page: number }
  | { kind: 'epub'; chapter: number; cfi?: string }
  | { kind: 'text'; offset: number }
  | { kind: 'office'; section?: number }
  | { kind: 'note'; noteId: string }

export type SearchEntry = {
  id: string
  /** 用来把同一份资料的多个分页结果归并；独立笔记用 note:<id> */
  ownerId: string
  docId: string | null
  source: 'doc' | 'note'
  title: string
  content: string
  tags: string[]
  noteRefs: string[]
  locator: SearchLocator
  updatedAt: number
  /** 多页资料的标题只入索引一次，避免搜文件名返回几十页；缺省 true */
  indexTitle?: boolean
}

export type SearchIndex = {
  version: 1
  entries: Record<string, SearchEntry>
  postings: Record<string, string[]>
  /** 已成功索引的文件指纹：hash + size + name + course；文件/课程元数据变了要重索引 */
  sources: Record<string, { hash: string; size: number; name: string; course?: string }>
  /** 笔记内容指纹：updatedAt + 内容哈希，避免每次启动全量重建 */
  notes: Record<string, string>
  savedAt: number
}

export type SearchHit = {
  entry: SearchEntry
  score: number
  snippet: string
  /** 命中的起始下标；没有定位到时为 -1 */
  matchStart: number
  matchLength: number
  /** 没命中的其它分页里没算进来；这里就是命中的那一页/章节 */
  locator: SearchLocator
}

export function emptySearchIndex(): SearchIndex {
  return { version: 1, entries: {}, postings: {}, sources: {}, notes: {}, savedAt: 0 }
}

let segmenter: Intl.Segmenter | null = null
function getSegmenter(): Intl.Segmenter | null {
  if (segmenter) return segmenter
  if (typeof Intl === 'undefined' || typeof Intl.Segmenter !== 'function') return null
  segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })
  return segmenter
}

const CJK_RUN = /[\u3400-\u9fff\uf900-\ufaff]+/g
const MAX_INDEXED_TEXT = 60_000

export function normalizeSearchText(text: string): string {
  return (text || '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** 把文本拆成倒排词项：词 + 中文单字 + 中文双字。 */
export function tokenize(text: string): string[] {
  const normalized = normalizeSearchText(text).slice(0, MAX_INDEXED_TEXT)
  if (!normalized) return []
  const tokens = new Set<string>()
  const seg = getSegmenter()
  if (seg) {
    for (const part of seg.segment(normalized)) {
      if (!part.isWordLike) continue
      const word = part.segment.trim()
      if (!word) continue
      tokens.add(word)
      for (const run of word.match(CJK_RUN) ?? []) {
        for (let i = 0; i < run.length; i += 1) {
          tokens.add(run[i])
          if (i + 1 < run.length) tokens.add(run.slice(i, i + 2))
        }
      }
    }
  } else {
    for (const word of normalized.match(/[a-z0-9]+|[\u3400-\u9fff]/g) ?? []) tokens.add(word)
  }
  // 标点隔开的中文串没有 isWordLike 时兜底补中文 n-gram
  for (const run of normalized.match(CJK_RUN) ?? []) {
    for (let i = 0; i < run.length; i += 1) {
      tokens.add(run[i])
      if (i + 1 < run.length) tokens.add(run.slice(i, i + 2))
    }
  }
  return [...tokens]
}

function entryText(entry: SearchEntry): string {
  const title = entry.indexTitle === false ? '' : entry.title
  const tags = entry.indexTitle === false ? '' : entry.tags.join(' ')
  return [title, tags, entry.content].filter(Boolean).join('\n').slice(0, MAX_INDEXED_TEXT)
}

function addEntryToIndex(index: SearchIndex, entry: SearchEntry) {
  index.entries[entry.id] = entry
  for (const token of tokenize(entryText(entry))) {
    const list = index.postings[token] ?? (index.postings[token] = [])
    if (!list.includes(entry.id)) list.push(entry.id)
  }
}

export function removeEntry(index: SearchIndex, entryId: string) {
  const existing = index.entries[entryId]
  if (!existing) return
  for (const token of tokenize(entryText(existing))) {
    const list = index.postings[token]
    if (!list) continue
    const at = list.indexOf(entryId)
    if (at >= 0) list.splice(at, 1)
    if (!list.length) delete index.postings[token]
  }
  delete index.entries[entryId]
}

/** 用一份资料的新分页替换旧分页；不清其它资料，也不重建全库。 */
export function setOwnerEntries(index: SearchIndex, ownerId: string, entries: SearchEntry[]) {
  const stale = Object.values(index.entries).filter(entry => entry.ownerId === ownerId).map(entry => entry.id)
  for (const id of stale) removeEntry(index, id)
  for (const entry of entries) addEntryToIndex(index, entry)
  index.savedAt = Date.now()
}

export function removeOwner(index: SearchIndex, ownerId: string) {
  const stale = Object.values(index.entries).filter(entry => entry.ownerId === ownerId).map(entry => entry.id)
  for (const id of stale) removeEntry(index, id)
  index.savedAt = Date.now()
}

export function buildSearchIndex(entries: SearchEntry[]): SearchIndex {
  const index = emptySearchIndex()
  const seen = new Set<string>()
  for (const entry of entries) {
    if (seen.has(entry.id)) removeEntry(index, entry.id)
    seen.add(entry.id)
    addEntryToIndex(index, entry)
  }
  index.savedAt = Date.now()
  return index
}

/** 旧缓存/手改坏掉的数据不往页面上炸：逐层校验条目、倒排表和指纹，坏项直接丢弃。 */
export function sanitizeSearchIndex(raw: unknown): SearchIndex {
  const empty = emptySearchIndex()
  if (!raw || typeof raw !== 'object') return empty
  const value = raw as Partial<SearchIndex>
  if (value.version !== 1 || !value.entries || !value.postings || !value.sources || !value.notes) return empty
  if (typeof value.entries !== 'object' || typeof value.postings !== 'object' || typeof value.sources !== 'object' || typeof value.notes !== 'object') return empty
  const entries: Record<string, SearchEntry> = {}
  for (const [key, rawEntry] of Object.entries(value.entries)) {
    if (!rawEntry || typeof rawEntry !== 'object') continue
    const entry = rawEntry as Partial<SearchEntry>
    if (typeof entry.id !== 'string' || entry.id !== key) continue
    if (typeof entry.ownerId !== 'string' || typeof entry.docId !== 'string' && entry.docId !== null) continue
    if (entry.source !== 'doc' && entry.source !== 'note') continue
    if (typeof entry.title !== 'string' || typeof entry.content !== 'string') continue
    if (!Array.isArray(entry.tags) || entry.tags.some(tag => typeof tag !== 'string')) continue
    if (!Array.isArray(entry.noteRefs) || entry.noteRefs.some(ref => typeof ref !== 'string')) continue
    if (!entry.locator || typeof entry.locator !== 'object' || typeof entry.locator.kind !== 'string') continue
    const loc = entry.locator
    const locatorOk =
      (loc.kind === 'pdf' && typeof loc.page === 'number' && Number.isFinite(loc.page))
      || (loc.kind === 'epub' && typeof loc.chapter === 'number' && Number.isFinite(loc.chapter))
      || (loc.kind === 'text' && typeof loc.offset === 'number' && Number.isFinite(loc.offset))
      || (loc.kind === 'office')
      || (loc.kind === 'note' && typeof loc.noteId === 'string')
    if (!locatorOk) continue
    if (typeof entry.updatedAt !== 'number' || !Number.isFinite(entry.updatedAt)) continue
    entries[key] = {
      id: entry.id,
      ownerId: entry.ownerId,
      docId: entry.docId ?? null,
      source: entry.source,
      title: entry.title,
      content: entry.content,
      tags: entry.tags,
      noteRefs: entry.noteRefs,
      locator: loc as SearchLocator,
      updatedAt: entry.updatedAt,
      indexTitle: entry.indexTitle !== false,
    }
  }
  const postings: Record<string, string[]> = {}
  for (const [token, ids] of Object.entries(value.postings)) {
    if (!Array.isArray(ids)) continue
    const clean = ids.filter((id): id is string => typeof id === 'string' && Boolean(entries[id]))
    if (clean.length) postings[token] = [...new Set(clean)]
  }
  const sources: SearchIndex['sources'] = {}
  for (const [docId, item] of Object.entries(value.sources)) {
    if (!item || typeof item !== 'object') continue
    const record = item as Partial<SearchIndex['sources'][string]>
    if (typeof record.hash !== 'string' || typeof record.size !== 'number' || !Number.isFinite(record.size) || typeof record.name !== 'string') continue
    sources[docId] = {
      hash: record.hash,
      size: record.size,
      name: record.name,
      ...(typeof record.course === 'string' ? { course: record.course } : {}),
    }
  }
  const notes: SearchIndex['notes'] = {}
  for (const [noteId, signature] of Object.entries(value.notes)) {
    if (typeof signature === 'string') notes[noteId] = signature
  }
  return {
    version: 1,
    entries,
    postings,
    sources,
    notes,
    savedAt: typeof value.savedAt === 'number' && Number.isFinite(value.savedAt) ? value.savedAt : 0,
  }
}

export function queryTokens(query: string): string[] {
  const normalized = normalizeSearchText(query)
  if (!normalized) return []
  // 以空格/标点为词边界拆成查询单元；中文长串保持整段，由子串扫描保证长词/成语能命中
  const units = normalized
    .split(/[\s,，。.;；、!?！？:："“”'‘’()（）【】\[\]《》<>]+/)
    .map(part => part.trim())
    .filter(Boolean)
  return [...new Set(units)]
}

function ownerSetForToken(index: SearchIndex, token: string): Set<string> {
  const ids = index.postings[token] ?? []
  const owners = new Set<string>()
  for (const id of ids) {
    const entry = index.entries[id]
    if (entry) owners.add(entry.ownerId)
  }
  return owners
}

function locatorKey(locator: SearchLocator): string {
  if (locator.kind === 'pdf') return `p${locator.page}`
  if (locator.kind === 'epub') return `e${locator.chapter}`
  if (locator.kind === 'text') return `t${Math.floor(locator.offset / 2000)}`
  if (locator.kind === 'note') return `n${locator.noteId}`
  return `o${locator.section ?? 0}`
}

function makeSnippet(content: string, query: string): { snippet: string; matchStart: number; matchLength: number } {
  const text = content.replace(/\s+/g, ' ').trim()
  const lower = text.toLowerCase()
  const needle = normalizeSearchText(query)
  let at = needle ? lower.indexOf(needle) : -1
  let matchLength = needle.length
  if (at < 0 && needle) {
    for (const token of queryTokens(query)) {
      const tokenAt = lower.indexOf(token)
      if (tokenAt >= 0) {
        at = tokenAt
        matchLength = token.length
        break
      }
    }
  }
  if (at < 0) return { snippet: text.slice(0, 96), matchStart: -1, matchLength: 0 }
  const start = Math.max(0, at - 36)
  const end = Math.min(text.length, at + Math.max(matchLength, 12) + 60)
  const snippet = `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
  return { snippet, matchStart: start > 0 ? at - start + 1 : at, matchLength: Math.max(matchLength, 1) }
}

/**
 * 搜索：先按倒排表做 owner 级 AND（同一份资料不同页也能命中查询词），
 * 再按「标题/标签/笔记命中」加权；没有词项命中时退回小写子串兜底。
 */
export function searchIndex(index: SearchIndex, rawQuery: string, limit = 30): SearchHit[] {
  const query = rawQuery.trim()
  if (!query) return []
  const terms = queryTokens(query)
  const lowerQuery = normalizeSearchText(query)
  const entries = Object.values(index.entries)
  if (!entries.length || !terms.length) return []

  const ownTextOf = (entry: SearchEntry) => `${entry.indexTitle === false ? '' : entry.title}\n${entry.indexTitle === false ? '' : entry.tags.join(' ')}\n${entry.content}`.toLowerCase()
  // 单个查询单元的候选 owner：倒排表 + 精确子串扫描取并集
  // （分词器可能把「气体交换」拆成 气体/交换，只查倒排会漏掉整段短语命中）
  const ownersForUnit = (unit: string): Set<string> => {
    const owners = new Set<string>(ownerSetForToken(index, unit))
    for (const entry of entries) {
      if (ownTextOf(entry).includes(unit)) owners.add(entry.ownerId)
    }
    return owners
  }

  // 多个查询单元按 owner 级 AND（同一份资料不同页/章节分别命中也可以）
  let candidates: Set<string> | null = null
  for (const term of terms) {
    const owners = ownersForUnit(term)
    if (!owners.size) {
      candidates = new Set<string>()
      break
    }
    if (candidates === null) {
      candidates = owners
    } else {
      const narrowed = new Set<string>()
      for (const owner of candidates) if (owners.has(owner)) narrowed.add(owner)
      candidates = narrowed
    }
  }
  if (!candidates || !candidates.size) return []

  const fullMatch = (entry: SearchEntry) => {
    const ownText = ownTextOf(entry)
    return ownText.includes(lowerQuery) || terms.every(term => ownText.includes(term))
  }

  const byOwner = new Map<string, SearchEntry[]>()
  for (const entry of entries) {
    if (!candidates.has(entry.ownerId)) continue
    const list = byOwner.get(entry.ownerId) ?? []
    list.push(entry)
    byOwner.set(entry.ownerId, list)
  }
  const hitIds = new Set<string>()
  for (const ownerEntries of byOwner.values()) {
    const exact = ownerEntries.filter(fullMatch)
    if (exact.length) {
      for (const entry of exact) hitIds.add(entry.id)
      continue
    }
    // 查询词分散在同一份资料的不同页：只展示命中词最多的那一页，而不是所有只含单个词的无辜页
    let bestCount = 0
    let bestEntries: SearchEntry[] = []
    for (const entry of ownerEntries) {
      const ownText = ownTextOf(entry)
      const count = terms.filter(term => ownText.includes(term)).length
      if (count > bestCount) { bestCount = count; bestEntries = [entry] }
      else if (count === bestCount && count > 0) bestEntries.push(entry)
    }
    for (const entry of bestEntries) hitIds.add(entry.id)
  }

  const hits: SearchHit[] = []
  for (const id of hitIds) {
    const entry = index.entries[id]
    if (!entry) continue
    const haystack = `${entry.title}\n${entry.tags.join(' ')}\n${entry.content}`.toLowerCase()
    const titleText = entry.indexTitle === false ? '' : entry.title.toLowerCase()
    const tagText = entry.indexTitle === false ? '' : entry.tags.join(' ').toLowerCase()
    let score = 0
    if (titleText.includes(lowerQuery)) score += 120
    if (tagText.includes(lowerQuery)) score += 60
    if (entry.source === 'note') score += 35
    for (const term of terms) {
      if (titleText.includes(term)) score += 24
      if (tagText.includes(term)) score += 12
      const first = haystack.indexOf(term)
      if (first >= 0) score += 8 - Math.min(4, first / 2000)
    }
    // 页数/章节太靠后的结果稍微降权，但同分时仍按原标题命中优先
    if (entry.locator.kind === 'pdf') score += Math.max(0, 2 - entry.locator.page / 200)
    if (entry.locator.kind === 'epub') score += Math.max(0, 2 - entry.locator.chapter / 40)
    const { snippet, matchStart, matchLength } = makeSnippet(entry.content || entry.title, query)
    hits.push({ entry, score, snippet, matchStart, matchLength, locator: entry.locator })
  }
  hits.sort((a, b) => b.score - a.score || b.entry.updatedAt - a.entry.updatedAt || a.entry.id.localeCompare(b.entry.id))
  return hits.slice(0, limit)
}

/** 把文档分页结果拼成索引条目，统一生成稳定 id：doc:<docId>:<locatorKey> */
export function sectionsToEntries(doc: { id: string; name: string; course?: string; hash: string }, sections: { content: string; locator: SearchLocator }[], now = Date.now()): SearchEntry[] {
  const cleaned = sections
    .map(section => ({ ...section, content: section.content.replace(/\s+/g, ' ').trim() }))
    .filter(section => section.content.length > 0)
  if (!cleaned.length) {
    // 图片、音频、扫描版 PDF 没有正文文本：仍建一条标题条目，保证搜文件名能出来；明确标「仅标题」避免误导。
    const ext = doc.name.split('.').pop()?.toLowerCase() ?? ''
    const locator: SearchLocator = ext === 'pdf' ? { kind: 'pdf', page: 1 } : ext === 'epub' ? { kind: 'epub', chapter: 0 } : { kind: 'text', offset: 0 }
    return [{
      id: `doc:${doc.id}:title`,
      ownerId: `doc:${doc.id}`,
      docId: doc.id,
      source: 'doc',
      title: doc.name,
      content: '',
      tags: [...(doc.course ? [doc.course] : []), '仅标题'],
      noteRefs: [] as string[],
      locator,
      updatedAt: now,
      indexTitle: true,
    }]
  }
  const byLocator = new Map<string, { content: string; locator: SearchLocator }>()
  for (const section of cleaned) {
    const key = locatorKey(section.locator)
    const existing = byLocator.get(key)
    if (existing) {
      existing.content = `${existing.content} ${section.content}`.slice(0, MAX_INDEXED_TEXT)
    } else {
      byLocator.set(key, { content: section.content, locator: section.locator })
    }
  }
  const merged = [...byLocator.values()]
  return merged.map((section, index) => ({
      id: `doc:${doc.id}:${locatorKey(section.locator)}`,
      ownerId: `doc:${doc.id}`,
      docId: doc.id,
      source: 'doc' as const,
      title: doc.name,
      content: section.content.slice(0, MAX_INDEXED_TEXT),
      tags: doc.course ? [doc.course] : [],
      noteRefs: [] as string[],
      locator: section.locator,
      updatedAt: now,
      indexTitle: index === 0,
    }))
}

/** 笔记合并进索引：标题、正文、锚点页都进 content，点结果直接打开对应笔记。 */
export function notesToEntries(notes: { id: string; title: string; content: string; updatedAt: number; documentId: string | null; anchor?: { kind: string; page?: number; chapter?: number } | null }[]): SearchEntry[] {
  return notes.map(note => ({
    id: `note:${note.id}`,
    ownerId: `note:${note.id}`,
    docId: note.documentId,
    source: 'note' as const,
    title: note.title || '未命名笔记',
    content: note.content,
    tags: note.anchor ? [`第${note.anchor.page ?? note.anchor.chapter ?? 1}${note.anchor.kind === 'pdf' ? '页' : '节'}`] : [],
    noteRefs: [note.id],
    locator: { kind: 'note' as const, noteId: note.id },
    updatedAt: note.updatedAt,
  }))
}