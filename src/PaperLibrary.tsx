import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft, ChevronLeft, ChevronRight, Cloud, FilePlus2, FileText,
  MessageCircle, Play, Plus, ShieldCheck, SlidersHorizontal, ThumbsUp, Trash2, X,
} from 'lucide-react'
import {
  PAPER_SECTIONS, TYPE_LABELS,
  docQuestions, questionText, scoreText, splitQuery, toPaperDoc,
  type PaperDoc, type PaperQuestion, type PaperType,
} from './lib/paperBank'
import { useExamIndex } from './lib/examIndex'
import { get, put, sameAnswerSet, type ReviewItem } from './lib/localStore'
import { answerIndexes, isGradablePaperQuestion, isObjectiveQuestion, listLocalPapers, localPaperToDoc, paperQuestionReviewId, type LocalPaper } from './lib/paperStore'
import { looksLikeLegacyParse } from './lib/paperSanity'
import { PaperImport } from './components/PaperImport'
import { askConfirm } from './lib/uiConfirm'
import { scheduleAfterAttempt } from './lib/spacedRepetition'
import { addNote, addReply, notesFor, readSeedExtra, removeNote, removeReply, seedLike, seedRemoveReply, seedReply, toggleLike, type PaperNote, type PaperReply } from './lib/paperComments'
import { useGridCols, nextGridCols } from './lib/gridDensity'
import { openExternal, validNetdiskUrl } from './lib/links'
import { useCoverPreload } from './lib/coverPrefs'
import './PaperLibrary.css'

type FilterId = 'all' | 'original' | 'answer' | 'drill' | PaperType
type PaperLayout = 'tian' | 'list'
type View =
  | { kind: 'home' }
  | { kind: 'doc'; doc: PaperDoc }
  | { kind: 'practice'; doc: PaperDoc; questions: PaperQuestion[]; title: string; startAt: number }

const DOC_FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'original', label: '原卷' },
  { id: 'answer', label: '答案' },
  { id: 'drill', label: '专项' },
]

const TYPE_FILTERS: { id: FilterId; label: string }[] = [
  { id: 'choice', label: '单选' },
  { id: 'multi', label: '多选' },
  { id: 'judge', label: '判断' },
  { id: 'blank', label: '填空' },
  { id: 'term', label: '名词解释' },
  { id: 'essay', label: '简答论述' },
]

function isTypeFilter(filter: FilterId): filter is PaperType {
  return filter !== 'all' && filter !== 'original' && filter !== 'answer' && filter !== 'drill'
}

function docPasses(doc: PaperDoc, filter: FilterId): boolean {
  if (filter === 'all') return true
  if (filter === 'original' || filter === 'answer' || filter === 'drill') return doc.kind === filter
  return doc.kind === 'original' || doc.kind === 'answer' || Boolean(doc.sectionTypes?.includes(filter))
}

function docScore(doc: PaperDoc, query: string): number {
  if (!query.trim()) return 1
  const meta = scoreText(query, [doc.title, doc.subtitle, doc.course, doc.description, ...doc.tags].join(' '))
  const inside = docQuestions(doc).reduce((best, question) => Math.max(best, scoreText(query, questionText(question))), 0)
  return Math.max(meta, inside)
}

/** 纯网盘索引卡片：没有本地题目，只在网盘放资料。 */
function isNetdiskDoc(doc: PaperDoc): boolean {
  return !doc.local && doc.copyright && doc.questionCount === 0 && !doc.sections?.length
}

/** 资料封面：真题首页的视觉主体，不塞标题、按钮和说明。 */
function DocArt({ doc, withTitle = true, actual = true }: { doc: PaperDoc; withTitle?: boolean; actual?: boolean }) {
  const [broken, setBroken] = useState(false)
  const preloadCovers = useCoverPreload()
  const showActual = actual && preloadCovers && Boolean(doc.coverImage) && !broken
  return <div className="paper-doc-art" style={{ '--paper-accent': doc.accent } as React.CSSProperties}>
    {showActual
      ? <img src={doc.coverImage!} alt="" loading="lazy" onError={() => setBroken(true)} />
      : <div className="paper-doc-art-fallback">
        <span>{doc.coverChar}</span>
        <i />
      </div>}
    <span className="paper-doc-format">{doc.formatLabel}</span>
    {doc.copyright && <span className="paper-doc-badge">网盘</span>}
    {doc.kind === 'drill' && <span className="paper-doc-badge is-drill">专项</span>}
    {withTitle && <div className="paper-doc-art-foot">
      <b>{doc.title}</b>
      <small>{isNetdiskDoc(doc) ? doc.sizeLabel : `${doc.questionCount} 题`}</small>
    </div>}
  </div>
}

function MiniArt({ doc }: { doc: PaperDoc }) {
  return <div className="paper-doc-mini" style={{ '--paper-accent': doc.accent } as React.CSSProperties}>
    <span>{doc.coverChar}</span>
  </div>
}

function DocCover({ doc, onClick }: { doc: PaperDoc; onClick: () => void }) {
  return <button type="button" className="paper-doc-cover" onClick={onClick} aria-label={`打开${doc.title}`}>
    <DocArt doc={doc} />
  </button>
}

function DocRow({ doc, onClick }: { doc: PaperDoc; onClick: () => void }) {
  return <button type="button" className="paper-doc-row" onClick={onClick}>
    <MiniArt doc={doc} />
    <div className="paper-doc-row-main">
      <b>{doc.title}</b>
      <small>{doc.subtitle}</small>
      <div className="paper-doc-row-meta">
        <span>{doc.course}</span>
        <span>{doc.formatLabel}</span>
        <span>{isNetdiskDoc(doc) ? doc.sizeLabel : `${doc.questionCount} 题`}</span>
      </div>
    </div>
    <ChevronRight size={17} />
  </button>
}

/** 点进资料后先看这一页：封面、简介、直接做题入口、按题型练。 */
function PaperDocPage({ doc, onBack, onStart }: {
  doc: PaperDoc
  onBack: () => void
  onStart: (type?: PaperType) => void
}) {
  const [sourceOpen, setSourceOpen] = useState(false)
  const questions = docQuestions(doc)
  const sections = (doc.sections?.length
    ? doc.sections
    : PAPER_SECTIONS.filter(section => doc.sectionTypes?.length ? doc.sectionTypes.includes(section.type) : true))
    .filter(section => section.questions.length > 0)
  const objective = questions.filter(isGradablePaperQuestion)
  const primary = objective.length ? objective : questions
  const action = doc.kind === 'answer' ? '开始复习' : objective.length ? '直接做题' : '开始背题'
  // 旧版解析器会把整卷判成简答题、选项糊进题干；数据已经存坏了，只能提示重导
  const legacyBroken = looksLikeLegacyParse(questions)

  // 纯网盘索引卡片没有题目：点进来直接展示网盘链接页，别给「开始背题 0 题」
  if (isNetdiskDoc(doc)) {
    return <SourceSheet doc={doc} onClose={onBack} onPreview={onBack} sourceOnly />
  }

  return <div className="paper-doc-page">
    <header className="paper-doc-head">
      <button type="button" className="paper-icon-button" aria-label="返回真题资料" onClick={onBack}><ArrowLeft size={20} /></button>
      <div><small>{doc.course}</small><b>{doc.title}</b></div>
    </header>

    {legacyBroken && <div className="paper-doc-warn" role="status">
      <b>这套卷子是旧版解析导入的</b>
      <p>题型和答案可能错位。修好的解析只对新导入生效，建议删掉重导。</p>
    </div>}

    <section className="paper-doc-hero">
      <div className="paper-doc-hero-cover"><DocArt doc={doc} withTitle={false} /></div>
      <div className="paper-doc-hero-copy">
        <b>{doc.subtitle}</b>
        <div className="paper-doc-facts">
          <span>{doc.formatLabel}</span>
          <span>{doc.questionCount} 题</span>
          {/* 内置卷只收录了一部分题目：这里不写清楚，用户会拿「47 题」去对「开始复习 20 题」，以为少题了 */}
          {questions.length !== doc.questionCount && <span>可练 {questions.length} 题</span>}
          <span>{doc.updatedAt}</span>
        </div>
      </div>
    </section>

    <div className="paper-doc-actions">
      <button type="button" className="paper-primary" onClick={() => onStart()}>
        <Play size={17} />{action}<small>本次 {primary.length} 题</small>
      </button>
      {doc.copyright && <button type="button" className="paper-secondary" onClick={() => setSourceOpen(true)}>
        <Cloud size={16} />原卷在网盘
      </button>}
    </div>

    {!!sections.length && <section className="paper-doc-sections">
      <header><b>按题型练</b></header>
      {sections.map(section => <button type="button" className="paper-doc-section-row" key={`${section.type}-${section.title}`} onClick={() => onStart(section.type)}>
        <span className="paper-doc-section-label">{section.label}</span>
        <small>{section.questions.length} 题</small>
        <ChevronRight size={17} />
      </button>)}
    </section>}

    {sourceOpen && <SourceSheet doc={doc} onClose={() => setSourceOpen(false)} onPreview={() => setSourceOpen(false)} />}
  </div>
}

/** 题目下面的留言区：先做出来，再让后来人补一句。 */
/** 测试留言：正式版接云端前先用它们把评论区撑起来。 */
const PAPER_SEEDS = [
  { name: '水产 2301 老陈', body: '这题去年期末考过，题干换了个说法，答案没变。' },
  { name: '图书馆四楼', body: '先看最后一句问的什么，再回去读题干，能省一半时间。' },
  { name: '隔壁班小周', body: '老师上课强调过这个点，标在书上了，复习先看这页。' },
  { name: '夜猫子', body: '错了一遍，记下来明早再过一次。' },
  { name: '考研搭子', body: '这章的题基本都这个套路，刷完这卷就顺了。' },
  { name: '自习室钉子户', body: '别死磕选项，先把关键词圈出来。' },
]

function paperSeedsFor(docId: string, questionKey: string) {
  const text = `${docId}:${questionKey}`
  let hash = 0
  for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) % 9973
  return [PAPER_SEEDS[hash % PAPER_SEEDS.length], PAPER_SEEDS[(hash + 3) % PAPER_SEEDS.length]]
}

function commentTime(at: number) {
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function CommentReplies({ replies, onRemove }: { replies: PaperReply[]; onRemove: (replyId: number) => void }) {
  if (!replies.length) return null
  return <div className="paper-comment-replies">
    {replies.map(reply => <div className="paper-comment-reply" key={reply.id}>
      <span className="paper-comment-avatar is-mini">{reply.mine ? '我' : '他'}</span>
      <div>
        <p>{reply.text}</p>
        <small>{reply.mine ? '我' : '同学'} · {commentTime(reply.at)}</small>
      </div>
      {reply.mine && <button type="button" className="paper-comment-del" aria-label="删除这条回复" onClick={() => void askConfirm('删除这条回复', '删除后不能恢复。', '删除').then(ok => { if (ok) onRemove(reply.id) })}><Trash2 size={13} /></button>}
    </div>)}
  </div>
}

function PaperComments({ docId, docTitle, questionKey, questionNo, collapseTick, onReplyOpenChange }: {
  docId: string
  docTitle: string
  questionKey: string
  questionNo: number
  collapseTick: number
  onReplyOpenChange: (open: boolean) => void
}) {
  const [notes, setNotes] = useState<PaperNote[]>(() => notesFor(docId, questionKey))
  const [seedExtra, setSeedExtra] = useState(() => readSeedExtra())
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState('')
  const [replyDraft, setReplyDraft] = useState('')
  const [postError, setPostError] = useState('')
  const listRef = useRef<HTMLDivElement | null>(null)
  const seeds = paperSeedsFor(docId, questionKey)
  const seedRows = seeds.map((seed, order) => ({ key: `seed:${docId}:${questionKey}:${order}`, seed }))

  // 按返回键：先把展开的回复框收起来（父级靠 onReplyOpenChange 知道现在有没有展开）
  useEffect(() => { onReplyOpenChange(Boolean(replyTo)) }, [replyTo, onReplyOpenChange])
  useEffect(() => () => onReplyOpenChange(false), [onReplyOpenChange])
  useEffect(() => {
    if (!collapseTick) return
    setReplyTo('')
    setReplyDraft('')
  }, [collapseTick])

  const refresh = () => setNotes(notesFor(docId, questionKey))
  // 新留言追加在列表末尾，不滚就看不见自己刚发的那条，会以为没发出去
  const scrollToEnd = () => {
    window.setTimeout(() => {
      const list = listRef.current
      if (list) list.scrollTop = list.scrollHeight
    }, 60)
  }
  const post = () => {
    if (addNote({ docId, docTitle, questionKey, questionNo, text: draft, at: Date.now() })) {
      setPostError('')
      refresh()
      setDraft('')
      scrollToEnd()
    } else {
      setPostError(draft.trim() ? '没发出去：本机存储可能满了，清点空间再试' : '写点什么再发')
    }
  }
  const openReply = (target: string) => {
    setReplyTo(current => current === target ? '' : target)
    setReplyDraft('')
    setPostError('')
  }
  const sendReply = (target: string, isSeed: boolean) => {
    if (!replyDraft.trim()) return
    if (isSeed) {
      setSeedExtra({ ...readSeedExtra(), [target]: { ...(readSeedExtra()[target] ?? { likes: 0, liked: false }), replies: seedReply(target, replyDraft, Date.now()) } })
    } else if (!addReply(target, replyDraft, Date.now())) {
      setPostError('回复没存上：本机存储可能满了')
      return
    } else {
      refresh()
    }
    setPostError('')
    setReplyDraft('')
    setReplyTo('')
    scrollToEnd()
  }
  const removeReplyFrom = (target: string, isSeed: boolean, replyId: number) => {
    // 删掉正在回复的那条后要把回复框收起来，否则会往已删除的楼里继续写
    setReplyTo(current => current === target ? '' : current)
    setReplyDraft('')
    if (isSeed) setSeedExtra({ ...readSeedExtra(), [target]: { ...(readSeedExtra()[target] ?? { likes: 0, liked: false }), replies: seedRemoveReply(target, replyId) } })
    else if (!removeReply(target, replyId)) { setPostError('删除没保存上：本机存储可能满了'); return } else { refresh() }
  }

  const replyBox = (target: string, isSeed: boolean) => replyTo === target ? <form
    className="paper-reply-box"
    onSubmit={event => { event.preventDefault(); sendReply(target, isSeed) }}
  >
    <input value={replyDraft} maxLength={500} onChange={event => setReplyDraft(event.target.value)} placeholder="回复这一条…" aria-label="回复内容" />
    <button type="submit" disabled={!replyDraft.trim()}>发送</button>
  </form> : null

  return <section className="paper-comments">
    <div className="paper-comment-list" ref={listRef}>
      {postError && <p className="paper-comment-error" role="alert">{postError}</p>}
      {seedRows.map(row => {
        const extra = seedExtra[row.key] ?? { likes: 0, liked: false, replies: [] }
        return <div className="paper-comment is-seed" key={row.key}>
          <span className="paper-comment-avatar">{row.seed.name.slice(0, 1)}</span>
          <div className="paper-comment-main">
            <b>{row.seed.name}<small>示例留言</small></b>
            <p>{row.seed.body}</p>
            <div className="paper-comment-actions">
              <button type="button" className={extra.liked ? 'is-liked' : ''} onClick={() => setSeedExtra({ ...readSeedExtra(), [row.key]: { ...(readSeedExtra()[row.key] ?? { likes: 0, liked: false, replies: [] }), ...seedLike(row.key) } })}>
                <ThumbsUp size={13} />{extra.likes || '赞'}
              </button>
              <button type="button" onClick={() => openReply(row.key)}><MessageCircle size={13} />回复</button>
            </div>
            <CommentReplies replies={extra.replies} onRemove={replyId => removeReplyFrom(row.key, true, replyId)} />
            {replyBox(row.key, true)}
          </div>
        </div>
      })}
      {notes.map(note => <div className="paper-comment" key={note.id}>
        <span className="paper-comment-avatar is-me">我</span>
        <div className="paper-comment-main">
          <b>我<small>本机 · {commentTime(note.at)}</small></b>
          <p>{note.text}</p>
          <div className="paper-comment-actions">
            <button type="button" className={note.liked ? 'is-liked' : ''} onClick={() => { toggleLike(note.id); refresh() }}>
              <ThumbsUp size={13} />{note.likes || '赞'}
            </button>
            <button type="button" onClick={() => openReply(note.id)}><MessageCircle size={13} />回复</button>
            <button type="button" className="is-danger" onClick={() => void askConfirm('删除这条提醒', '删除后不能恢复。', '删除').then(ok => { if (!ok) return; if (removeNote(note.id)) refresh(); else setPostError('删除没保存上：本机存储可能满了') })}><Trash2 size={13} />删除</button>
          </div>
          <CommentReplies replies={note.replies} onRemove={replyId => removeReplyFrom(note.id, false, replyId)} />
          {replyBox(note.id, false)}
        </div>
      </div>)}
    </div>
    <form className="paper-comment-form" onSubmit={event => { event.preventDefault(); post() }}>
      <input value={draft} aria-label="写一句提醒" maxLength={200} onChange={event => setDraft(event.target.value)} placeholder="写一句提醒…" />
      <button type="submit" disabled={!draft.trim()}>发布</button>
    </form>
  </section>
}

/** 二级页的刷题流程：左右滑翻题，答完单题看解析，也能切背题模式直接背。 */
function PaperPractice({ doc, questions, title, startAt, onBack }: {
  doc: PaperDoc
  questions: PaperQuestion[]
  title: string
  startAt: number
  onBack: () => void
}) {
  const [index, setIndex] = useState(Math.min(Math.max(0, startAt), Math.max(0, questions.length - 1)))
  const [selected, setSelected] = useState<number[]>([])
  const [revealed, setRevealed] = useState(false)
  const [finished, setFinished] = useState(false)
  // 每题只记第一次判定，来回翻题重复点选不会把「答对」越加越多
  const [outcomes, setOutcomes] = useState<Map<number, boolean>>(() => new Map())
  const correctCount = useMemo(() => [...outcomes.values()].filter(Boolean).length, [outcomes])
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [commentsClosing, setCommentsClosing] = useState(false)
  const [jumpOpen, setJumpOpen] = useState(false)
  const [backMode, setBackMode] = useState(false)
  const [answered, setAnswered] = useState<Set<number>>(() => new Set())
  const [dragX, setDragX] = useState(0)
  const [flip, setFlip] = useState(0)
  const [flying, setFlying] = useState(false)
  const [settling, setSettling] = useState(false)
  const drag = useRef({ x: 0, y: 0, lock: '' as '' | 'x' | 'y', live: 0 })
  const swipeRef = useRef<HTMLDivElement | null>(null)
  const slideDirRef = useRef(0)
  const settleTimer = useRef<number | null>(null)
  // 留言区里回复框有没有展开：返回键先收回复框，再收抽屉
  const replyOpenRef = useRef(false)
  const [replyCollapseTick, setReplyCollapseTick] = useState(0)
  const handleReplyOpenChange = useCallback((open: boolean) => { replyOpenRef.current = open }, [])

  // 做题时把底部四个 tab 收掉：整屏都在做题，底栏只会压住题号条
  useEffect(() => {
    document.body.classList.add('paper-mode')
    return () => document.body.classList.remove('paper-mode')
  }, [])

  const openComments = () => { setCommentsClosing(false); setCommentsOpen(true) }
  const closingTimer = useRef<number | null>(null)
  const closeComments = () => {
    if (commentsClosing) return
    setCommentsClosing(true)
    if (closingTimer.current) window.clearTimeout(closingTimer.current)
    closingTimer.current = window.setTimeout(() => {
      closingTimer.current = null
      setCommentsOpen(false); setCommentsClosing(false)
    }, 190)
  }
  const pressing = useRef(false)
  const flipTimer = useRef<number | null>(null)

  useEffect(() => () => {
    if (flipTimer.current) window.clearTimeout(flipTimer.current)
    if (settleTimer.current) window.clearTimeout(settleTimer.current)
    // 关抽屉的 190ms 定时器以前没人清：退出做题后它还会 setState
    if (closingTimer.current) window.clearTimeout(closingTimer.current)
  }, [])

  const goTo = (target: number, direction = 1) => {
    if (flipTimer.current) { window.clearTimeout(flipTimer.current); flipTimer.current = null }
    if (settleTimer.current) { window.clearTimeout(settleTimer.current); settleTimer.current = null }
    setFlip(direction)
    setFlying(false)
    setSettling(false)
    setIndex(Math.max(0, Math.min(questions.length - 1, target)))
    setSelected([])
    setRevealed(false)
    drag.current.live = 0
    setDragX(0)
  }

  const step = (dir: number) => {
    if (dir > 0 && index + 1 >= questions.length) { setFinished(true); return }
    if (dir < 0 && index === 0) return
    goTo(index + dir, dir)
  }

  const startDrag = (x: number, y: number) => { drag.current = { x, y, lock: '', live: 0 } }
  const moveDrag = (x: number, y: number) => {
    const dx = x - drag.current.x
    const dy = y - drag.current.y
    if (!drag.current.lock) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) drag.current.lock = 'x'
      else if (Math.abs(dy) > 8) drag.current.lock = 'y'
    }
    if (drag.current.lock !== 'x') return
    const width = swipeRef.current?.clientWidth || 360
    drag.current.live = Math.max(-width, Math.min(width, dx))
    // 拖的方向上有邻题才出预览；边界上不给空白鬼影
    const dir = dx < 0 ? 1 : -1
    slideDirRef.current = (dir > 0 && index + 1 < questions.length) || (dir < 0 && index > 0) ? dir : 0
    setDragX(drag.current.live)
  }
  const settleBack = () => {
    setSettling(true)
    drag.current.live = 0
    setDragX(0)
    if (settleTimer.current) window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(() => { settleTimer.current = null; setSettling(false) }, 240)
  }
  const endDrag = () => {
    if (drag.current.lock === 'x' && Math.abs(drag.current.live) > 56) {
      // 左滑看下一题，右滑回上一题；最后一题左滑等于交卷
      const dir = drag.current.live < 0 ? 1 : -1
      if ((dir > 0 && index + 1 >= questions.length) || (dir < 0 && index === 0)) {
        drag.current.lock = ''
        slideDirRef.current = 0
        settleBack()
        if (dir > 0) setFinished(true)
        return
      }
      // 跟课表一个逻辑：当前卡甩出去的同时，邻题从另一侧整块滑进来，落定再换 index
      const width = swipeRef.current?.clientWidth || 360
      slideDirRef.current = dir
      setFlip(0)
      setFlying(true)
      drag.current.live = dir > 0 ? -width : width
      setDragX(drag.current.live)
      if (flipTimer.current) window.clearTimeout(flipTimer.current)
      flipTimer.current = window.setTimeout(() => {
        flipTimer.current = null
        setFlying(false)
        setSettling(false)
        setIndex(current => Math.max(0, Math.min(questions.length - 1, current + dir)))
        setSelected([])
        setRevealed(false)
        drag.current.live = 0
        setDragX(0)
      }, 230)
    } else {
      settleBack()
    }
    drag.current.lock = ''
  }

  // 桌面：鼠标拖、触控板拖、方向键都能翻页；手机还是手指滑
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    // 鼠标拖动时如果不拦默认行为，会顺带选中题干文字、触发图片原生拖拽
    if (event.pointerType === 'mouse') event.preventDefault()
    pressing.current = true
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 老 WebView 不支持就算了 */ }
    startDrag(event.clientX, event.clientY)
  }
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pressing.current) return
    moveDrag(event.clientX, event.clientY)
  }
  const onPointerUp = () => {
    if (!pressing.current) return
    pressing.current = false
    endDrag()
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (commentsOpen || jumpOpen || finished) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        if (index > 0) goTo(index - 1, -1)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        if (index + 1 < questions.length) goTo(index + 1, 1)
        else setFinished(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, commentsOpen, jumpOpen, finished, questions.length])

  // 做题时按返回：第 11 题退到第 10 题，只有第 1 题才退出去
  useEffect(() => {
    const handle = (event: Event) => {
      event.preventDefault()
      // 留言抽屉开着：先收回复框，再收抽屉，最后才轮到翻题/退出
      if (commentsOpen) {
        if (replyOpenRef.current) setReplyCollapseTick(tick => tick + 1)
        else closeComments()
        return
      }
      if (jumpOpen) { setJumpOpen(false); return }
      if (finished) { setFinished(false); return }
      if (index > 0) {
        goTo(index - 1, -1)
        return
      }
      onBack()
    }
    window.addEventListener('library-back', handle)
    return () => window.removeEventListener('library-back', handle)
  }, [index, finished, jumpOpen, commentsOpen, onBack])

  // 按题型归组：点一下直接跳到该题型第一题
  const typeGroups = useMemo(() => {
    const groups = new Map<PaperType, { label: string; first: number; count: number; points: number }>()
    questions.forEach((item, order) => {
      const known = groups.get(item.type)
      if (known) { known.count += 1; return }
      const found = PAPER_SECTIONS.find(entry => entry.type === item.type)
      groups.set(item.type, {
        label: found?.label ?? TYPE_LABELS[item.type],
        first: order,
        count: 1,
        points: found?.points ?? 0,
      })
    })
    return [...groups.entries()].map(([type, value]) => ({ type, ...value }))
  }, [questions])

  const question = questions[index]
  const section = doc.sections?.find(item => item.type === question?.type)
    ?? PAPER_SECTIONS.find(item => item.type === question?.type)
  const objective = Boolean(question && isObjectiveQuestion(question))
  const gradable = Boolean(question && isGradablePaperQuestion(question))
  const objectiveOf = (item: PaperQuestion) => isGradablePaperQuestion(item)
  const showAnswer = revealed || backMode
  const correctIndexes = useMemo(() => question ? answerIndexes(question) : [], [question])
  const isRight = gradable ? sameAnswerSet(selected, correctIndexes) : false

  // 滑动预览：跟课表一样，拖的时候邻题整块跟进来，不再是空白
  const ghostDir = (dragX !== 0 || flying || settling) ? slideDirRef.current : 0
  const ghostIndex = ghostDir ? index + ghostDir : -1
  const ghostQuestion = ghostIndex >= 0 && ghostIndex < questions.length ? questions[ghostIndex] : null

  const recordOutcome = (correct: boolean) => {
    setAnswered(prev => new Set(prev).add(index))
    setOutcomes(prev => {
      if (prev.has(index)) return prev
      const next = new Map(prev)
      next.set(index, correct)
      return next
    })
    // 实战页以前只算内存分数，错题永远进不了「错题本/今日复习」。
    // 这里把每题结果写进 reviews，和题库交卷共用同一套间隔重复调度。
    const questionId = paperQuestionReviewId(doc.id, doc.sections, question)
    void (async () => {
      const current = await get<ReviewItem>('reviews', questionId)
      const schedule = scheduleAfterAttempt(current, !correct, Date.now())
      const merged: ReviewItem = {
        questionId,
        wrongCount: (current?.wrongCount ?? 0) + (!correct ? 1 : 0),
        favorite: current?.favorite ?? 0,
        updatedAt: Date.now(),
        ...(schedule ? {
          reps: schedule.reps, intervalDays: schedule.intervalDays,
          ease: schedule.ease, dueAt: schedule.dueAt, lapses: schedule.lapses,
        } : {}),
      }
      await put('reviews', merged).catch(() => undefined)
    })()
  }

  const choose = (choice: number) => {
    if (showAnswer || !question || !gradable) return
    if (question.type === 'multi') {
      setSelected(prev => prev.includes(choice) ? prev.filter(item => item !== choice) : [...prev, choice].sort((a, b) => a - b))
      return
    }
    const picked = [choice]
    setSelected(picked)
    setRevealed(true)
    recordOutcome(sameAnswerSet(picked, correctIndexes))
  }

  const submitMulti = () => {
    if (!question || !gradable || !selected.length) return
    setRevealed(true)
    recordOutcome(sameAnswerSet(selected, correctIndexes))
  }

  const reveal = () => {
    setRevealed(true)
    setAnswered(prev => new Set(prev).add(index))
  }

  const toggleBackMode = () => {
    setBackMode(value => !value)
    setSelected([])
    setRevealed(false)
  }

  const restart = () => {
    setIndex(0)
    setSelected([])
    setRevealed(false)
    setFinished(false)
    setOutcomes(new Map())
    setAnswered(new Set())
  }

  if (!question) return <div className="paper-practice"><p className="paper-empty">这份资料还没有题目。</p></div>

  if (finished) {
    const objectiveCount = questions.filter(objectiveOf).length
    return <div className="paper-practice paper-practice-result">
      <header className="paper-doc-head">
        <button type="button" className="paper-icon-button" aria-label="返回资料" onClick={onBack}><ArrowLeft size={20} /></button>
        <div><small>{title}</small><b>做完了</b></div>
      </header>
      <div className="paper-result-card">
        <span className="paper-result-mark">✓</span>
        <h2>{objectiveCount ? `答对 ${correctCount} / ${objectiveCount} 题` : `完成了 ${questions.length} 题`}</h2>
        <button type="button" className="paper-primary" onClick={restart}><Play size={16} />再刷一遍</button>
        <button type="button" className="paper-secondary" onClick={onBack}>返回资料</button>
      </div>
    </div>
  }

  return <div className="paper-practice">
    <header className="paper-practice-head">
      <button type="button" className="paper-icon-button" aria-label="退出做题" onClick={onBack}><ArrowLeft size={20} /></button>
      <div><small>{title}</small><b>{index + 1} / {questions.length}</b></div>
      <button
        type="button"
        className={`paper-backmode${backMode ? ' is-on' : ''}`}
        aria-pressed={backMode}
        onClick={toggleBackMode}
      >背题</button>
    </header>
    <div className="paper-practice-progress"><i style={{ width: `${((index + 1) / questions.length) * 100}%` }} /></div>

    <div
      className="paper-swipe"
      ref={swipeRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {ghostQuestion && <main
        className="paper-practice-card paper-practice-ghost"
        aria-hidden="true"
        style={{
          transform: ghostDir > 0 ? `translate3d(calc(100% + ${dragX}px),0,0)` : `translate3d(calc(-100% + ${dragX}px),0,0)`,
          transition: flying || settling ? 'transform .23s cubic-bezier(.32,.72,0,1)' : 'none',
        }}
      >
        <div className="paper-practice-meta">
          <span>{TYPE_LABELS[ghostQuestion.type]}</span>
          <span>第 {ghostQuestion.no} 题</span>
        </div>
        <p className="paper-practice-stem">{ghostQuestion.stem}</p>
        {ghostQuestion.type === 'choice' || ghostQuestion.type === 'multi' ? <div className="paper-options">
          {ghostQuestion.options.map(option => <div className="paper-option" key={option}>{option}</div>)}
        </div> : ghostQuestion.type === 'judge' && <div className="paper-options paper-judge-options">
          {['正确', '错误'].map(label => <div className="paper-option" key={label}>{label}</div>)}
        </div>}
        {backMode && <div className="paper-practice-answer">
          <div className="paper-result-pill">背题</div>
          <b>答案</b><p>{ghostQuestion.answer || '暂无答案'}</p>
        </div>}
      </main>}
      <main
        key={`${question.no}-${question.stem}`}
        className={`paper-practice-card${flip > 0 ? ' is-flip-next' : flip < 0 ? ' is-flip-prev' : ''}`}
        style={{
          transform: `translate3d(${dragX}px,0,0)`,
          transition: flying ? 'transform .13s ease-in' : dragX === 0 ? 'transform .22s ease-out' : 'none',
        }}
      >
        <div className="paper-practice-meta">
          <span>{section?.label ?? TYPE_LABELS[question.type]}</span>
          <span>第 {question.no} 题</span>
          {section && <span>{section.points} 分</span>}
          <button type="button" className="paper-comment-entry" onClick={openComments}>
            <MessageCircle size={14} />留言
          </button>
        </div>
        <p className="paper-practice-stem">{question.stem}</p>

        {question.type === 'choice' || question.type === 'multi' ? <div className="paper-options">
          {question.options.map((option, optionIndex) => {
            const picked = selected.includes(optionIndex)
            const correct = showAnswer && correctIndexes.includes(optionIndex)
            const wrong = revealed && !backMode && picked && !correctIndexes.includes(optionIndex)
            return <button
              type="button"
              key={`${optionIndex}-${option}`}
              disabled={showAnswer || !gradable}
              aria-pressed={question.type === 'multi' ? picked : undefined}
              className={`paper-option${correct ? ' is-correct' : ''}${wrong ? ' is-wrong' : ''}${question.type === 'multi' && picked && !showAnswer ? ' is-selected' : ''}`}
              onClick={() => choose(optionIndex)}
            >{option}</button>
          })}
        </div> : question.type === 'judge' && <div className="paper-options paper-judge-options">
          {['正确', '错误'].map((label, optionIndex) => <button
            type="button"
            key={label}
            disabled={showAnswer || !gradable}
            className={`paper-option${showAnswer && correctIndexes.includes(optionIndex) ? ' is-correct' : ''}${revealed && !backMode && selected.includes(optionIndex) && !correctIndexes.includes(optionIndex) ? ' is-wrong' : ''}`}
            onClick={() => choose(optionIndex)}
          >{label}</button>)}
        </div>}

        {question.type === 'multi' && gradable && !showAnswer && <div className="paper-reveal">
          <button type="button" className="paper-primary" disabled={!selected.length} onClick={submitMulti}>提交答案</button>
          {selected.length > 0 && <small>已选 {selected.length} 项</small>}
        </div>}

        {(!objective || !gradable) && !showAnswer && <div className="paper-reveal">
          <button type="button" className="paper-primary" onClick={reveal}><FileText size={16} />看答案</button>
        </div>}

        {showAnswer && <div className="paper-practice-answer">
          <div className={`paper-result-pill${!backMode && objective && !isRight ? ' is-bad' : ''}`}>
            {backMode && !revealed ? '背题' : objective ? isRight ? '答对了' : '答错了' : '参考答案'}
          </div>
          <b>答案</b><p>{question.answer || '暂无答案'}</p>
          {question.analysis && <small>{question.analysis}</small>}
        </div>}
      </main>
    </div>

    <nav className="paper-nav" aria-label="题目导航">
      <button type="button" className="paper-nav-btn" disabled={index === 0} onClick={() => step(-1)}>
        <ChevronLeft size={16} />上一题
      </button>
      <button type="button" className="paper-nav-index" onClick={() => setJumpOpen(true)} aria-label="打开题目列表">
        <b key={`nav-${index}`} className="paper-nav-num">{index + 1}</b><span>/{questions.length}</span>
      </button>
      <button type="button" className="paper-nav-btn" onClick={() => step(1)}>
        {index + 1 >= questions.length ? '看结果' : '下一题'}<ChevronRight size={16} />
      </button>
    </nav>

    {jumpOpen && createPortal(
      <div className="paper-comment-sheet" role="dialog" aria-modal="true" aria-label="题目列表">
        <button type="button" className="paper-comment-mask" aria-label="关闭题目列表" onClick={() => setJumpOpen(false)} />
        <div className="paper-comment-panel paper-jump-panel">
          <header className="paper-comment-sheet-head">
            <b>题目列表<small>共 {questions.length} 题</small></b>
            <button type="button" aria-label="关闭" onClick={() => setJumpOpen(false)}><X size={18} /></button>
          </header>
          <div className="paper-jump-types">
            {typeGroups.map(group => <button
              type="button"
              key={group.type}
              className={`paper-jump-type${group.type === question.type ? ' is-current' : ''}`}
              onClick={() => { goTo(group.first); setJumpOpen(false) }}
            >
              <b>{group.label}</b>
              <small>{group.count} 题{group.points ? ` · ${group.points} 分` : ''}</small>
            </button>)}
          </div>
          <div className="paper-jump-grid">
            {questions.map((item, order) => <button
              type="button"
              key={`${item.no}-${order}`}
              className={`paper-jump-cell${order === index ? ' is-current' : ''}${answered.has(order) ? ' is-done' : ''}`}
              onClick={() => { goTo(order); setJumpOpen(false) }}
            >{order + 1}</button>)}
          </div>
        </div>
      </div>,
      document.body,
    )}

    {commentsOpen && createPortal(
      <div className="paper-comment-sheet" role="dialog" aria-modal="true" aria-label="留言">
        <button type="button" className="paper-comment-mask" aria-label="关闭留言" onClick={closeComments} />
        <div className={`paper-comment-panel${commentsClosing ? ' is-closing' : ''}`}>
          <header className="paper-comment-sheet-head">
            <b>留言<small>这道题大家怎么说</small></b>
            <button type="button" aria-label="关闭" onClick={closeComments}><X size={18} /></button>
          </header>
          <PaperComments docId={doc.id} docTitle={title} questionKey={`${question.type}:${question.no}`} questionNo={question.no} collapseTick={replyCollapseTick} onReplyOpenChange={handleReplyOpenChange} />
        </div>
      </div>,
      document.body,
    )}
  </div>
}

function SourceSheet({ doc, onClose, onPreview, sourceOnly = false }: { doc: PaperDoc; onClose: () => void; onPreview: () => void; sourceOnly?: boolean }) {
  const [url, setUrl] = useState(() => {
    try { return validNetdiskUrl(localStorage.getItem(`zlk.netdisk.${doc.id}`) || doc.netdiskUrl) } catch { return validNetdiskUrl(doc.netdiskUrl) }
  })
  const [editing, setEditing] = useState(!url)
  const save = () => {
    const next = validNetdiskUrl(url)
    if (!next) return
    try { localStorage.setItem(`zlk.netdisk.${doc.id}`, next) } catch { /* 存不了也不挡预览 */ }
    setUrl(next)
    setEditing(false)
  }

  return createPortal(<div className="paper-sheet-wrap" role="dialog" aria-modal="true" aria-label={`${doc.title} 来源`}>
    <button type="button" className="paper-sheet-mask" aria-label="关闭" onClick={onClose} />
    <section className="paper-sheet">
      <header className="paper-sheet-head">
        <button type="button" className="paper-icon-button" aria-label="返回" onClick={onClose}><ArrowLeft size={20} /></button>
        <div><b>{doc.title}</b><small>{doc.course} · {doc.formatLabel}</small></div>
        <button type="button" className="paper-icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button>
      </header>

      <div className="paper-sheet-cover">
        {doc.coverImage
          ? <img src={doc.coverImage} alt={`${doc.title} 封面`} />
          : <div className="paper-cover-art" style={{ '--paper-accent': doc.accent } as React.CSSProperties}>
            <span className="paper-cover-watermark">{doc.coverChar}</span><b>{doc.title}</b>
          </div>}
        <div className="paper-sheet-cover-copy">
          <span className="paper-format paper-format-pdf">{doc.formatLabel}</span>
          <h3>{doc.subtitle}</h3>
          <div className="paper-sheet-facts">
            <span>{doc.sizeLabel}</span>
            {sourceOnly ? <span>{doc.formatLabel}</span> : <>
              <span>{doc.questionCount} 题</span>
              {doc.updatedAt && <span>{doc.updatedAt}</span>}
            </>}
          </div>
        </div>
      </div>

      <div className="paper-why">
        <ShieldCheck size={18} />
        <div>
          <b>{sourceOnly ? '资料在网盘' : '原卷在网盘'}</b>
          <p>{sourceOnly ? '点「打开网盘」跳到百度网盘，提取码已带在链接里。' : '资料哭只放封面和题目索引。'}</p>
        </div>
      </div>

      {editing ? <div className="paper-link-editor">
        <label>网盘分享链接</label>
        <div><input value={url} maxLength={2000} aria-label="网盘分享链接" onChange={event => setUrl(event.target.value)} placeholder="粘贴百度网盘 / 夸克 / 阿里云盘链接" inputMode="url" /><button type="button" onClick={save} disabled={!validNetdiskUrl(url)}>保存</button></div>
      </div> : <>
        <div className="paper-link-ready">
          <span>网盘链接已就绪</span>
          <button type="button" className="paper-link-edit" onClick={() => setEditing(true)}>改链接</button>
        </div>
        {sourceOnly && url && <p className="paper-link-url">{url}</p>}
      </>}

      <div className="paper-sheet-actions">
        <a className="paper-primary" href={validNetdiskUrl(url) || undefined} rel="noopener noreferrer" aria-disabled={!validNetdiskUrl(url)} onClick={event => {
          event.preventDefault()
          const target = validNetdiskUrl(url)
          if (target) openExternal(target)
        }}>
          <Cloud size={17} />打开网盘{doc.netdiskDemo ? '（演示）' : ''}
        </a>
        <button type="button" className="paper-secondary" onClick={onPreview}><ArrowLeft size={17} />{sourceOnly ? '返回真题' : '返回资料'}</button>
      </div>
    </section>
  </div>, document.body)
}

function Highlight({ text, query }: { text: string; query: string }) {
  const terms = splitQuery(query)
  if (!terms.length) return <>{text}</>
  const escaped = terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean)
  if (!escaped.length) return <>{text}</>
  const pattern = new RegExp(`(${escaped.join('|')})`, 'gi')
  return <>{text.split(pattern).map((part, index) => terms.some(term => part.toLowerCase() === term.toLowerCase())
    ? <mark key={`mark-${part}-${index}-${text.length}`}>{part}</mark>
    : <span key={`text-${part}-${index}-${text.length}`}>{part}</span>)}</>
}

function truncate(value: string, length: number): string {
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > length ? `${text.slice(0, length)}…` : text
}

/** 第一层只放资料：封面是视觉主体，题目不在这里出现。 */
export function PaperLibrary({ onActiveChange, query: queryProp, onQuery }: { onActiveChange?: (open: boolean) => void; query?: string; onQuery?: (value: string) => void }) {
  const [view, setView] = useState<View>({ kind: 'home' })
  const [queryLocal, setQueryLocal] = useState('')
  // 搜索框放在页面最顶端（和书架一致），状态由外面托管；单独用组件时也还能自己管
  const query = queryProp ?? queryLocal
  const setQuery = onQuery ?? setQueryLocal
  const [filter, setFilter] = useState<FilterId>('all')
  const [layout, setLayout] = useState<PaperLayout>('tian')
  const [filterOpen, setFilterOpen] = useState(false)
  const [gridCols, setGridCols] = useGridCols()
  // 真题列表由网盘索引派生：远端索引更新后这里自动重渲染
  const { items: indexItems } = useExamIndex()
  const [localPapers, setLocalPapers] = useState<LocalPaper[]>([])
  const [importOpen, setImportOpen] = useState(false)
  const [importNotice, setImportNotice] = useState('')
  const refreshLocalPapers = useCallback(() => {
    void listLocalPapers().then(setLocalPapers).catch(() => setLocalPapers([]))
  }, [])
  useEffect(() => { refreshLocalPapers() }, [refreshLocalPapers])
  const docs = useMemo(() => [
    ...localPapers.map(localPaperToDoc),
    ...indexItems.map(toPaperDoc),
  ], [indexItems, localPapers])
  // 工具行挪到上面和「资料/今日/错题本/收藏」同一行，右侧那块空白不再留着
  const [toolsSlot, setToolsSlot] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setToolsSlot(document.getElementById('quiz-tools-slot'))
  }, [view.kind])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [view])

  // 进到资料详情/做题时，页顶三段切换让位给这一层自己的返回头
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('zlk-quiz-sub', view.kind !== 'home')
    return () => root.classList.remove('zlk-quiz-sub')
  }, [view])

  // 安卓实体返回键走 window.libraryBack：先退一层，不要一按就回书架首页
  useEffect(() => {
    const onBack = (event: Event) => {
      if (view.kind !== 'doc') return
      event.preventDefault()
      go({ kind: 'home' })
    }
    window.addEventListener('library-back', onBack)
    return () => window.removeEventListener('library-back', onBack)
  }, [view])

  const go = (next: View) => {
    setView(next)
    onActiveChange?.(next.kind !== 'home')
  }

  const startPractice = (doc: PaperDoc, type?: PaperType, focusNo?: number) => {
    const source = docQuestions(doc)
    const scoped = type
      ? source.filter(question => question.type === type)
      : source.some(question => question.type === 'choice' || question.type === 'multi' || question.type === 'judge')
        ? source.filter(question => question.type === 'choice' || question.type === 'multi' || question.type === 'judge')
        : source
    const focusIndex = focusNo ? scoped.findIndex(question => question.no === focusNo) : 0
    go({
      kind: 'practice', doc, questions: scoped,
      title: type ? `${doc.title} · ${TYPE_LABELS[type]}` : doc.title,
      startAt: focusIndex < 0 ? 0 : focusIndex,
    })
  }

  const filteredDocs = docs.filter(doc => docPasses(doc, filter))
  const docHits = filteredDocs
    .map(doc => ({ doc, score: docScore(doc, query) }))
    .filter(item => !query.trim() || item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(item => item.doc)

  const questionHits = query.trim()
    ? docs.flatMap(doc => docQuestions(doc).map(question => ({ question, doc })))
      .filter(item => !isTypeFilter(filter) || item.question.type === filter)
      .map(item => ({ ...item, score: scoreText(query, questionText(item.question)) }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
    : []

  // 一页固定两行；列数变了每页容量跟着变，多出来的资料必须切到下一页，
  // 否则 7 份只显示 6 张、切 4/5 列后直接被 overflow 裁掉。
  const tianPages = useMemo(() => {
    const perPage = Math.max(1, gridCols * 2)
    const pages: PaperDoc[][] = []
    if (query.trim()) {
      for (let start = 0; start < docHits.length; start += perPage) pages.push(docHits.slice(start, start + perPage))
      return pages.length ? pages : [[]]
    }
    // 第一页给大加号卡片留一格，像书架一样直接点加号导入；不额外多出只放加号的空白页
    const firstCapacity = Math.max(0, perPage - 1)
    if (docHits.length <= firstCapacity) pages.push(docHits)
    else {
      pages.push(docHits.slice(0, firstCapacity))
      for (let start = firstCapacity; start < docHits.length; start += perPage) pages.push(docHits.slice(start, start + perPage))
    }
    return pages.length ? pages : [[]]
  }, [docHits, gridCols, query])

  if (view.kind === 'doc') {
    return <PaperDocPage
      doc={view.doc}
      onBack={() => go({ kind: 'home' })}
      onStart={type => startPractice(view.doc, type)}
    />
  }

  if (view.kind === 'practice') {
    return <PaperPractice
      doc={view.doc}
      questions={view.questions}
      title={view.title}
      startAt={view.startAt}
      onBack={() => go({ kind: 'doc', doc: view.doc })}
    />
  }

  const tools = <div className="paper-home-tools">
    <button type="button" className={`paper-tool-text${filter !== 'all' ? ' is-on' : ''}`} onClick={() => setFilterOpen(true)}>筛选</button>
    <div className="paper-view-toggle" role="group" aria-label="资料排列">
      <button type="button" className={layout === 'tian' ? 'is-on' : ''} aria-pressed={layout === 'tian'} onClick={() => setLayout('tian')}>网格</button>
      <button type="button" className={layout === 'list' ? 'is-on' : ''} aria-pressed={layout === 'list'} onClick={() => setLayout('list')}>列表</button>
    </div>
    <button type="button" className="paper-cols-chip" aria-label={`每行 ${gridCols} 个，点一下换一档`} onClick={() => setGridCols(nextGridCols(gridCols))}>{gridCols} 列</button>
  </div>

  // 空的时候导入按钮放屏幕中间，和资料库/书架一致；右上角就不再挂一个孤零零的加号
  const emptyState = <div className="empty-state paper-empty-state">
    <span className="empty-icon"><FilePlus2 size={23} /></span>
    <b>还没有真题</b>
    <button type="button" className="button button-secondary" onClick={() => setImportOpen(true)}><Plus size={15} />导入真题</button>
  </div>

  return <div className="paper-home">
    {toolsSlot ? createPortal(tools, toolsSlot) : tools}

    {!docHits.length && !query.trim()
      ? emptyState
      : layout === 'tian'
        ? <div className="paper-doc-tian-scroll">
          {tianPages.map((page, pageIndex) => <section className="paper-doc-tian-page" key={pageIndex}>
            <div className="paper-doc-tian-grid" style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}>
              {page.map(doc => <DocCover key={doc.id} doc={doc} onClick={() => go({ kind: 'doc', doc })} />)}
              {pageIndex === 0 && !query.trim() && <button type="button" className="paper-add-tile" onClick={() => setImportOpen(true)} aria-label="导入真题"><Plus size={42} strokeWidth={1.2} /></button>}
            </div>
          </section>)}
        </div>
        : <div className="paper-doc-list">
          {docHits.map(doc => <DocRow key={doc.id} doc={doc} onClick={() => go({ kind: 'doc', doc })} />)}
          {!query.trim() && <button type="button" className="paper-add-row" onClick={() => setImportOpen(true)} aria-label="导入真题"><Plus size={26} strokeWidth={1.4} /></button>}
        </div>}

    {query.trim() && <section className="paper-search-result">
      <header><SlidersHorizontal size={15} /><b>题目命中 {questionHits.length ? `${questionHits.length}${questionHits.length === 12 ? '+' : ''}` : '0'}</b></header>
      {questionHits.length
        ? <div className="paper-hit-list">
          {questionHits.map(item => <button
            type="button"
            className="paper-hit"
            key={`${item.doc.id}-${item.question.type}-${item.question.no}`}
            onClick={() => startPractice(item.doc, item.question.type, item.question.no)}
          >
            <span className="paper-hit-type">{TYPE_LABELS[item.question.type]}</span>
            <span className="paper-hit-body">
              <Highlight text={item.question.stem} query={query} />
              <small>{item.question.answer ? `答案：${truncate(item.question.answer, 60)}` : '暂无答案'}</small>
            </span>
          </button>)}
        </div>
        : <p className="paper-no-hit">没有匹配的题目</p>}
    </section>}

    {filterOpen && createPortal(<div className="paper-filter-layer" role="dialog" aria-modal="true" aria-label="筛选资料">
      <button type="button" className="paper-filter-mask" aria-label="关闭筛选" onClick={() => setFilterOpen(false)} />
      <section className="paper-filter-sheet">
        <header><div><b>筛选</b></div><button type="button" className="paper-icon-button" aria-label="关闭" onClick={() => setFilterOpen(false)}><X size={20} /></button></header>
        <label>资料类型</label>
        <div className="paper-filter-options">{DOC_FILTERS.map(item => <button
          type="button"
          key={item.id}
          className={filter === item.id ? 'is-on' : ''}
          onClick={() => { setFilter(item.id); setQuery(''); setFilterOpen(false) }}
        >{item.label}</button>)}</div>
        <label>题型</label>
        <div className="paper-filter-options">{TYPE_FILTERS.map(item => <button
          type="button"
          key={item.id}
          className={filter === item.id ? 'is-on' : ''}
          onClick={() => { setFilter(item.id); setQuery(''); setFilterOpen(false) }}
        >{item.label}</button>)}</div>
        {filter !== 'all' && <button type="button" className="paper-filter-clear" onClick={() => { setFilter('all'); setFilterOpen(false) }}>清除筛选</button>}
      </section>
    </div>, document.body)}

    {importNotice && <p className="paper-import-note" role="status">{importNotice}</p>}
    {importOpen && <PaperImport onClose={() => setImportOpen(false)} onImported={(paper, notice) => {
        refreshLocalPapers()
        if (notice) { setImportNotice(notice); window.setTimeout(() => setImportNotice(''), 6000) }
        // 导入完直接回到这张卷子：封面、开始复习、按题型练，和原来一样
        go({ kind: 'doc', doc: localPaperToDoc(paper) })
      }} />}
  </div>
}
