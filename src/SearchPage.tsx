import { useEffect, useMemo, useState } from 'react'
import { Search, FileText, NotebookPen, ChevronRight, LoaderCircle, AlertCircle } from 'lucide-react'
import type { DocumentRecord, NoteRecord } from './lib/storage'
import type { SearchHit, SearchIndex, SearchLocator } from './lib/searchIndex'
import { searchIndex } from './lib/searchIndex'
import type { SearchSyncProgress } from './lib/searchService'
import './SearchPage.css'

type Props = {
  documents: DocumentRecord[]
  notes: NoteRecord[]
  index: SearchIndex | null
  query: string
  onQueryChange: (value: string) => void
  progress: SearchSyncProgress | null
  indexing: boolean
  onOpenDocument: (document: DocumentRecord, locator: SearchLocator) => void
  onOpenNote: (note: NoteRecord) => void
}

function locatorLabel(locator: SearchLocator): string {
  if (locator.kind === 'pdf') return `第 ${locator.page} 页`
  if (locator.kind === 'epub') return `第 ${locator.chapter + 1} 节`
  if (locator.kind === 'office') return locator.section ? `第 ${locator.section} 节` : '文档正文'
  if (locator.kind === 'text') return '正文'
  return '笔记'
}

function Highlighted({ hit }: { hit: SearchHit }) {
  if (hit.matchStart < 0 || hit.matchLength <= 0) return <>{hit.snippet}</>
  const start = Math.max(0, Math.min(hit.snippet.length, hit.matchStart))
  const end = Math.min(hit.snippet.length, start + hit.matchLength)
  return <>
    {hit.snippet.slice(0, start)}
    <mark>{hit.snippet.slice(start, end)}</mark>
    {hit.snippet.slice(end)}
  </>
}

const PAGE_SIZE = 30
const MAX_HITS = 300

export function SearchPage({ documents, notes, index, query, onQueryChange, progress, indexing, onOpenDocument, onOpenNote }: Props) {
  const trimmed = query.trim()
  const [deferredQuery, setDeferredQuery] = useState(query)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  useEffect(() => {
    const timer = window.setTimeout(() => setDeferredQuery(query), 180)
    return () => window.clearTimeout(timer)
  }, [query])
  useEffect(() => { setVisibleCount(PAGE_SIZE) }, [deferredQuery, index])
  const effectiveQuery = deferredQuery.trim()
  // 输入防抖后再搜，避免大资料库每敲一个字都全量倒排扫描卡住输入框
  const hits = useMemo(() => (index && effectiveQuery ? searchIndex(index, effectiveQuery, MAX_HITS) : []), [index, effectiveQuery])
  const docCount = index ? Object.keys(index.sources).length : 0
  const noteCount = index ? Object.keys(index.notes).length : 0
  const docById = new Map(documents.map(document => [document.id, document]))
  const noteById = new Map(notes.map(note => [note.id, note]))

  const visibleHits = hits.flatMap((hit): { hit: SearchHit; doc: DocumentRecord | null; note: NoteRecord | null }[] => {
    if (hit.entry.source === 'note') {
      const noteId = hit.locator.kind === 'note' ? hit.locator.noteId : hit.entry.noteRefs[0]
      const found = noteId ? noteById.get(noteId) : undefined
      return found ? [{ hit, doc: null, note: found }] : []
    }
    const doc = hit.entry.docId ? docById.get(hit.entry.docId) : undefined
    return doc ? [{ hit, doc, note: null }] : []
  })
  const shownHits = visibleHits.slice(0, visibleCount)
  const searching = trimmed !== deferredQuery.trim()

  return <section className="search-page">
    <div className="search-page-head">
      <h1>全局搜索</h1>
      <p>{docCount ? `已索引 ${docCount} 份资料 · ${noteCount} 条笔记` : '正在准备索引'}</p>
    </div>
    <label className="search-page-input">
      <Search size={18} />
      <input
        autoFocus
        value={query}
        maxLength={120}
        aria-label="搜索资料正文、标题、课程或笔记"
        placeholder="搜正文、标题、课程、笔记…"
        onChange={event => onQueryChange(event.target.value)}
      />
      {(indexing || searching) && <LoaderCircle size={18} className="search-spin" aria-label={searching ? '正在搜索' : '正在建立索引'} />}
    </label>

    {indexing && <div className="search-index-progress" role="status">
      <span>正在建立全文索引{progress && progress.total ? ` ${progress.done}/${progress.total}` : ''}</span>
      {progress?.current && <small>{progress.current}</small>}
      <i><b style={{ width: `${progress?.total ? Math.round(progress.done / progress.total * 100) : 0}%` }} /></i>
    </div>}

    {trimmed && !index && !indexing && <div className="search-page-empty" role="status">
      <LoaderCircle size={28} strokeWidth={1.5} />
      <b>索引还没准备好</b>
      <small>回到资料库或重新打开搜索页会自动重建索引。</small>
    </div>}

    {!trimmed && <div className="search-page-empty">
      <Search size={30} strokeWidth={1.4} />
      <b>输入关键词，搜全书架</b>
      <small>能搜到 PDF 每一页、EPUB 每一节、文本正文、课程名和笔记；点结果直接跳到那一页。</small>
    </div>}

    {trimmed && index && !indexing && !searching && visibleHits.length === 0 && <div className="search-page-empty">
      <AlertCircle size={28} strokeWidth={1.5} />
      <b>没找到「{trimmed}」</b>
      <small>试试短一点的关键词，或者等索引把新导入的资料处理完。</small>
    </div>}

    {visibleHits.length > 0 && <div className="search-result-list" role="list">
      {shownHits.map(({ hit, doc, note }) => {
        const source = hit.entry.source
        return <button
          type="button"
          role="listitem"
          key={hit.entry.id}
          className="search-result"
          onClick={() => {
            if (source === 'note' && note) onOpenNote(note)
            else if (doc) onOpenDocument(doc, hit.locator)
          }}
        >
          <span className={`search-result-icon ${source}`}>
            {source === 'note' ? <NotebookPen size={17} /> : <FileText size={17} />}
          </span>
          <span className="search-result-main">
            <b>{hit.entry.title}</b>
            <small className="search-result-snippet"><Highlighted hit={hit} /></small>
            <span className="search-result-meta">
              <em>{locatorLabel(hit.locator)}</em>
              {hit.entry.tags.filter(tag => !/^第\d+[页节]$/.test(tag)).map(tag => <i key={tag}>{tag}</i>)}
              {source === 'note' && <i>笔记</i>}
            </span>
          </span>
          <ChevronRight size={17} className="search-result-arrow" />
        </button>
      })}
      {visibleHits.length > visibleCount && <button type="button" className="button search-load-more" onClick={() => setVisibleCount(count => count + PAGE_SIZE)}>
        加载更多（剩余 {visibleHits.length - visibleCount} 条）
      </button>}
      {visibleHits.length >= MAX_HITS && visibleCount >= visibleHits.length && <p className="search-result-more-note">最多显示 {MAX_HITS} 条，换个更精确的关键词试试。</p>}
    </div>}
  </section>
}