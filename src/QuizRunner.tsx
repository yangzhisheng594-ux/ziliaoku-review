import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Bookmark, BookmarkCheck, Check, ChevronLeft, ChevronRight, Clock3, MessageSquare, RotateCcw, X } from 'lucide-react'
import { formatDuration, correctIndexes, pickedIndexes, sameAnswerSet, type Comment, type QuizQuestion } from './lib/localStore'

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

/** 测试评论：正式版接后端前先用它们把评论区撑起来，让人看得出这块是干什么的。 */
const SEED_COMMENTS = [
  { name: '备考搭子', body: '这题我也踩过，记住关键词就够了。' },
  { name: '图书馆常客', body: '做错别急着看答案，先回想一遍题干再对。' },
  { name: '隔壁班同学', body: '老师上课强调过这个点，考试大概率还会出。' },
  { name: '夜猫子', body: '错题本里又多了我一份，明天再刷一遍。' },
  { name: '自习室钉子户', body: '选项别全读，先看最后一句问的是什么。' },
]

function seedFor(questionId: string) {
  let hash = 0
  for (let index = 0; index < questionId.length; index += 1) hash = (hash * 31 + questionId.charCodeAt(index)) % 9973
  return [SEED_COMMENTS[hash % SEED_COMMENTS.length], SEED_COMMENTS[(hash + 3) % SEED_COMMENTS.length]]
}

export type QuizPaper = { setId: string; title: string; questions: QuizQuestion[] }

/**
 * 刷题器：一次只放一道题，左右滑翻题。
 * - 左滑下一题 / 右滑上一题，手感照驾校宝典；桌面端也能用底部按钮和题号条。
 * - touch-action: pan-y，垂直滚动仍交给浏览器，不会被横滑手势吃掉。
 */
export function QuizRunner({
  paper, reviewing, answers, elapsedMs, scoreCorrect,
  isStarred, onStar, comments, onComment, onPick, onSubmit, onRetry, onBack, hint,
}: {
  paper: QuizPaper
  reviewing: boolean
  answers: number[][]
  elapsedMs: number
  scoreCorrect: number
  isStarred: (questionId: string) => boolean
  onStar: (questionId: string) => void
  comments: Comment[]
  onComment: (questionId: string, body: string) => void
  onPick: (index: number, choice: number) => void
  onSubmit: () => void
  onRetry: () => void
  onBack: () => void
  hint: string
}) {
  const total = paper.questions.length
  const [current, setCurrent] = useState(0)
  const [dragX, setDragX] = useState(0)
  const [commentOpen, setCommentOpen] = useState(false)
  const drag = useRef({ x: 0, y: 0, lock: '' as '' | 'x' | 'y', live: 0 })

  const goTo = (index: number) => {
    const next = Math.max(0, Math.min(total - 1, index))
    setCurrent(next)
    drag.current.live = 0
    setDragX(0)
  }

  const start = (clientX: number, clientY: number) => {
    drag.current = { x: clientX, y: clientY, lock: '', live: 0 }
  }
  const move = (clientX: number, clientY: number) => {
    const dx = clientX - drag.current.x
    const dy = clientY - drag.current.y
    if (!drag.current.lock) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) drag.current.lock = 'x'
      else if (Math.abs(dy) > 8) drag.current.lock = 'y'
    }
    if (drag.current.lock !== 'x') return
    drag.current.live = Math.max(-140, Math.min(140, dx))
    setDragX(drag.current.live)
  }
  const end = () => {
    if (drag.current.lock === 'x' && Math.abs(drag.current.live) > 56) {
      if (drag.current.live < 0) goTo(current + 1)
      else goTo(current - 1)
    } else {
      drag.current.live = 0
      setDragX(0)
    }
    drag.current.lock = ''
  }

  const question = paper.questions[current]
  const chosen = pickedIndexes(answers[current])
  const correct = correctIndexes(question)
  const right = sameAnswerSet(chosen, correct)
  const notes = comments.filter(item => item.targetId === question.id && item.status === 'visible')
  const star = isStarred(question.id)
  const answered = (answers as unknown[]).filter(value => pickedIndexes(value as number[] | number).length > 0).length

  return <section className="quiz">
    <header className="quiz-head">
      <button type="button" className="icon-button" aria-label="返回套题列表" onClick={onBack}><ArrowLeft size={20} /></button>
      <div className="quiz-head-main">
        <b>{paper.title}</b>
        <small>{total} 题{reviewing ? ` · 答对 ${scoreCorrect}` : ' · 交卷后统一出答案'}</small>
      </div>
      <span className={`quiz-timer${reviewing ? ' is-done' : ''}`}>
        <Clock3 size={14} />{formatDuration(elapsedMs)}
      </span>
    </header>

    {reviewing && <div className={`quiz-score${scoreCorrect === total ? ' is-full' : ''}`}>
      <strong>{scoreCorrect}<span>/{total}</span></strong>
      <p>{scoreCorrect === total ? '全对' : `${total - scoreCorrect} 道进了错题本`}</p>
    </div>}

    <div className="quiz-progress">
      <i style={{ width: `${((current + 1) / total) * 100}%` }} />
      <span>{current + 1}/{total}</span>
    </div>

    <div
      className={`quiz-swipe${dragX !== 0 ? ' is-dragging' : ''}`}
      onTouchStart={event => start(event.touches[0].clientX, event.touches[0].clientY)}
      onTouchMove={event => move(event.touches[0].clientX, event.touches[0].clientY)}
      onTouchEnd={end}
      onTouchCancel={end}
    >
      <div className="quiz-swipe-track" style={{ transform: `translate3d(${dragX}px,0,0)`, transition: dragX === 0 ? 'transform .22s ease-out' : 'none' }}>
        <article className={`quiz-item${reviewing ? (right ? ' is-right' : ' is-wrong') : ''}`}>
          <div className="quiz-stem">
            <span className="quiz-index">{current + 1}</span>
            <p>{question.stem}</p>
            <button type="button" className="quiz-star" aria-label={star ? '取消收藏' : '收藏这道题'} onClick={() => onStar(question.id)}>
              {star ? <BookmarkCheck size={17} /> : <Bookmark size={17} />}
            </button>
          </div>
          {question.type === 'multi' && <p className="quiz-multi-tip">多选题 · 可选多项</p>}
          <div className="quiz-options">
            {question.options.map((option, optionIndex) => {
              const picked = chosen.includes(optionIndex)
              const isAnswer = reviewing && correct.includes(optionIndex)
              return <button type="button"
                key={optionIndex}
                className={`quiz-option${picked ? ' is-picked' : ''}${isAnswer ? ' is-answer' : ''}`}
                onClick={() => onPick(current, optionIndex)}
                disabled={reviewing}
                aria-pressed={picked}
              >
                <span className="quiz-letter">{LETTERS[optionIndex] ?? optionIndex + 1}</span>
                <span>{option}</span>
                {isAnswer && <Check size={15} className="quiz-option-check" />}
                {picked && !isAnswer && reviewing && <X size={15} className="quiz-option-cross" />}
              </button>
            })}
          </div>
          {reviewing && <div className="quiz-analysis">
            <b>{right ? '答对' : `答错，正确答案 ${correct.map(index => LETTERS[index] ?? index + 1).join('、') || '—'}`}</b>
            <p>{question.analysis || '这道题还没有解析。'}</p>
          </div>}
        </article>
      </div>
    </div>

    <div className="quiz-flip">
      <button type="button" className="quiz-flip-btn" disabled={current === 0} onClick={() => goTo(current - 1)}><ChevronLeft size={16} />上一题</button>
      <button type="button" className="quiz-flip-btn" disabled={current >= total - 1} onClick={() => goTo(current + 1)}>下一题<ChevronRight size={16} /></button>
    </div>

    <div className="quiz-comment-bar">
      <button type="button" className="quiz-comment-entry" onClick={() => setCommentOpen(true)}>
        <MessageSquare size={15} />评论 {notes.length + seedFor(question.id).length}
      </button>
    </div>

    <nav className="quiz-dots" aria-label="题号">
      {paper.questions.map((item, index) => <button type="button"
        key={item.id}
        className={`${index === current ? 'active' : ''}${pickedIndexes(answers[index]).length > 0 ? ' done' : ''}${reviewing ? (sameAnswerSet(answers[index], correctIndexes(item)) ? ' right' : ' wrong') : ''}`}
        onClick={() => goTo(index)}
      >{index + 1}</button>)}
    </nav>

    <footer className="quiz-foot">
      {hint && <p className="quiz-hint">{hint}</p>}
      {reviewing
        ? <div className="quiz-foot-actions">
          <button type="button" className="button button-secondary" onClick={onRetry}><RotateCcw size={15} />再做一遍</button>
          <button type="button" className="button button-primary" onClick={onBack}>回到套题</button>
        </div>
        : <button type="button" className="button button-primary quiz-submit" onClick={onSubmit} disabled={answered === 0}>
          交卷{answered < total ? `（还有 ${total - answered} 题没答）` : ''}
        </button>}
    </footer>

    {commentOpen && typeof document !== 'undefined' && createPortal(
      <div className="quiz-comment-sheet" role="dialog" aria-label="评论区">
        <div className="quiz-comment-mask" onClick={() => setCommentOpen(false)} />
        <div className="quiz-comment-panel">
          <div className="quiz-comment-sheet-head">
            <b>评论区<small>共 {notes.length + seedFor(question.id).length} 条</small></b>
            <button type="button" aria-label="关闭评论" onClick={() => setCommentOpen(false)}><X size={18} /></button>
          </div>
          <CommentBoard notes={notes} seed={seedFor(question.id)} onSend={body => onComment(question.id, body)} />
        </div>
      </div>,
      document.body,
    )}
  </section>
}

function formatTime(at: number) {
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 评论区：照驾考宝典——点「评论」弹出来就是列表 + 输入框。
 * 自己的评论存本机；另外挂两条示例评论，避免空荡荡。
 */
function CommentBoard({ notes, seed, onSend }: { notes: Comment[]; seed: { name: string; body: string }[]; onSend: (body: string) => void }) {
  const [value, setValue] = useState('')

  const submit = () => {
    const text = value.trim()
    if (!text) return
    onSend(text)
    setValue('')
  }

  return <div className="quiz-comments">
    <div className="quiz-comment-editor">
      <textarea
        value={value}
        rows={3}
        maxLength={2000}
        aria-label="写一句思路"
        placeholder="说说你的思路，只存本机"
        onChange={event => setValue(event.target.value)}
      />
      <button type="button" onClick={submit} disabled={!value.trim()}>发表</button>
    </div>

    <ul className="quiz-comment-list">
      {notes.map(note => <li key={note.id}>
        <span className="quiz-comment-avatar">我</span>
        <div><b>我</b><p>{note.body}</p><small>{formatTime(note.createdAt)} · 本机</small></div>
      </li>)}
      {seed.map((item, index) => <li key={`${item.name}-${index}`} className="is-seed">
        <span className="quiz-comment-avatar">{item.name.slice(0, 1)}</span>
        <div><b>{item.name}</b><p>{item.body}</p><small>示例评论</small></div>
      </li>)}
    </ul>
  </div>
}
