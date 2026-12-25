/**
 * 离线真题题库。
 *
 * 1.0 的边界（见 docs/CURRENT_REQUIREMENTS.md 2.3）：
 * - 套题、计时、整套交卷后统一出答案、错题本、收藏、本机评论
 * - 不做投稿 / 审核 / 点赞 / 社区排序（2.0）
 *
 * 数据全在本机 IndexedDB：questions（题目）、attempts（作答记录）、reviews（错题与收藏）。
 * 交卷前不给任何对错反馈——这是需求里写死的，考场感就靠这一点。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import {
  getAll, newId, put, correctIndexes, sameAnswerSet,
  type Comment, type QuizAttempt, type QuizQuestion, type ReviewItem,
} from './lib/localStore'
import { EMPTY_SCHEDULE, dueScore, nextSchedule, scheduleAfterAttempt, type Grade } from './lib/spacedRepetition'
import { PaperLibrary } from './PaperLibrary'
import { ShelfTabs } from './ShelfTabs'
import { QuizRunner } from './QuizRunner'
import './Quiz.css'

type Paper = {
  setId: string
  title: string
  questions: QuizQuestion[]
}

type AttemptView = { attempt: QuizAttempt; answers: number[][] }

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

export function QuizPage() {
  const [questions, setQuestions] = useState<QuizQuestion[]>([])
  const [, setAttempts] = useState<QuizAttempt[]>([])
  const [reviews, setReviews] = useState<ReviewItem[]>([])
  const [comments, setComments] = useState<Comment[]>([])
  const [tab, setTab] = useState<'sets' | 'due' | 'wrong' | 'star'>('sets')
  // 搜索框跟书架一样放页面最顶端，输入直接筛真题资料
  const [query, setQuery] = useState('')
  const [paperOpen, setPaperOpen] = useState(false)
  const [paper, setPaper] = useState<Paper | null>(null)
  const [answers, setAnswers] = useState<number[][]>([])
  const [submitted, setSubmitted] = useState<AttemptView | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [loading, setLoading] = useState(true)
  const [hint, setHint] = useState('')
  const startedAt = useRef(0)
  const tickTimer = useRef(0)
  const submittedRef = useRef(false)

  const load = useCallback(async () => {
    const [nextQuestions, nextAttempts, nextReviews, nextComments] = await Promise.all([
      getAll<QuizQuestion>('questions'),
      getAll<QuizAttempt>('attempts'),
      getAll<ReviewItem>('reviews'),
      getAll<Comment>('comments'),
    ])
    setQuestions(nextQuestions)
    setAttempts(nextAttempts)
    setReviews(nextReviews)
    setComments(nextComments)
    setLoading(false)
  }, [])

  useEffect(() => { void load().catch(() => setLoading(false)) }, [load])

  // 计时只在「答题中且还没交卷」时走，交卷后立刻停，避免成绩单上的用时一直涨
  useEffect(() => {
    if (!paper || submitted) return
    startedAt.current = Date.now()
    setElapsed(0)
    tickTimer.current = window.setInterval(() => setElapsed(Date.now() - startedAt.current), 1000)
    return () => window.clearInterval(tickTimer.current)
  }, [paper, submitted])

  const reviewOf = (questionId: string) => reviews.find(item => item.questionId === questionId)

  const pick = (index: number, choice: number) => {
    if (submitted || !paper) return
    const multi = paper.questions[index]?.type === 'multi'
    setAnswers(previous => {
      const next = [...previous]
      const current = [...(next[index] ?? [])]
      next[index] = multi
        ? (current.includes(choice) ? current.filter(item => item !== choice) : [...current, choice].sort((a, b) => a - b))
        : [choice]
      return next
    })
  }

  const correctCount = useMemo(() => {
    if (!paper) return 0
    return paper.questions.reduce((total, question, index) => total + (sameAnswerSet(answers[index], correctIndexes(question)) ? 1 : 0), 0)
  }, [paper, answers])

  /** 交卷：写作答记录 + 逐题更新错题本，然后进入复盘态。只允许交一次。 */
  const submit = async () => {
    if (!paper || submittedRef.current) return
    if (answers.every(value => !value || value.length === 0)) { setHint('还一道题都没答'); return }
    submittedRef.current = true
    window.clearInterval(tickTimer.current)
    const attempt: QuizAttempt = {
      id: newId('attempt'),
      setId: paper.setId,
      answers: answers.map(value => [...(value ?? [])]),
      elapsedMs: Date.now() - startedAt.current,
      submittedAt: Date.now(),
      correct: correctCount,
      total: paper.questions.length,
    }
    const nextReviews = [...reviews]
    for (const [index, question] of paper.questions.entries()) {
      const wrong = !sameAnswerSet(answers[index], correctIndexes(question))
      const current = nextReviews.find(item => item.questionId === question.id)
      // 只排「答错的」和「本来就在队列里的」，不然全卷答对也全进队列，明天直接爆仓
      const schedule = scheduleAfterAttempt(current, wrong, Date.now())
      const merged: ReviewItem = {
        questionId: question.id,
        wrongCount: (current?.wrongCount ?? 0) + (wrong ? 1 : 0),
        favorite: current?.favorite ?? 0,
        updatedAt: Date.now(),
        ...(schedule ? {
          reps: schedule.reps,
          intervalDays: schedule.intervalDays,
          ease: schedule.ease,
          dueAt: schedule.dueAt,
          lapses: schedule.lapses,
        } : {}),
      }
      if (current) Object.assign(current, merged)
      else nextReviews.push(merged)
      await put('reviews', merged)
    }
    await put('attempts', attempt)
    setReviews(nextReviews)
    setAttempts(previous => [...previous, attempt])
    setSubmitted({ attempt, answers: answers.map(value => [...(value ?? [])]) })
    setHint('')
  }

  const toggleStar = async (questionId: string) => {
    const current = reviews.find(item => item.questionId === questionId)
    // 收藏只改 favorite，绝不能重建对象把 reps/intervalDays/ease/dueAt/lapses 洗掉，
    // 否则一标星就把复习排期清零、没到期的题也跳进今日队列。
    const next: ReviewItem = current
      ? { ...current, favorite: current.favorite ? 0 : 1, updatedAt: Date.now() }
      : { questionId, wrongCount: 0, favorite: 1, updatedAt: Date.now() }
    await put('reviews', next)
    setReviews(previous => previous.some(item => item.questionId === questionId)
      ? previous.map(item => (item.questionId === questionId ? next : item))
      : [...previous, next])
  }

  const addComment = async (questionId: string, body: string) => {
    const text = body.trim()
    if (!text) return
    const comment: Comment = { id: newId('cmt'), targetId: questionId, body: text, createdAt: Date.now(), status: 'visible' }
    await put('comments', comment)
    setComments(previous => [...previous, comment])
  }

  const wrongList = questions.filter(question => (reviewOf(question.id)?.wrongCount ?? 0) > 0)
  const starList = questions.filter(question => reviewOf(question.id)?.favorite)

  /** 今日该复习的题：没排期的新错题 + 到期题，错得多的排前面 */
  const dueList = useMemo(() => {
    const now = Date.now()
    return questions
      .filter(question => {
        const item = reviews.find(entry => entry.questionId === question.id)
        if (!item) return false
        // 只收藏、从没排过期的新题不该自动进「今日复习」；有错题记录的照旧进
        if (!item.dueAt) return item.wrongCount > 0
        return item.dueAt <= now
      })
      .sort((a, b) => {
        const left = reviews.find(item => item.questionId === a.id) ?? EMPTY_SCHEDULE
        const right = reviews.find(item => item.questionId === b.id) ?? EMPTY_SCHEDULE
        return dueScore({ ...EMPTY_SCHEDULE, ...right }, now) - dueScore({ ...EMPTY_SCHEDULE, ...left }, now)
      })
  }, [questions, reviews])

  /** 三档自评：只改排期，不动对错统计（对错已经被交卷那一刻定了） */
  const gradeReview = async (questionId: string, grade: Grade) => {
    const current = reviews.find(item => item.questionId === questionId)
    const schedule = nextSchedule({ ...EMPTY_SCHEDULE, ...current }, grade, Date.now())
    const next: ReviewItem = {
      questionId,
      wrongCount: current?.wrongCount ?? 0,
      favorite: current?.favorite ?? 0,
      updatedAt: Date.now(),
      reps: schedule.reps,
      intervalDays: schedule.intervalDays,
      ease: schedule.ease,
      dueAt: schedule.dueAt,
      lapses: schedule.lapses,
    }
    await put('reviews', next)
    setReviews(previous => previous.some(item => item.questionId === questionId)
      ? previous.map(item => (item.questionId === questionId ? next : item))
      : [...previous, next])
  }

  /* ───── 答题 / 复盘：单题左右滑，具体交给 QuizRunner ───── */
  if (paper) {
    const reviewing = Boolean(submitted)
    return <QuizRunner
      paper={paper}
      reviewing={reviewing}
      answers={reviewing && submitted ? submitted.answers : answers}
      elapsedMs={reviewing && submitted ? submitted.attempt.elapsedMs : elapsed}
      scoreCorrect={correctCount}
      isStarred={questionId => Boolean(reviewOf(questionId)?.favorite)}
      onStar={questionId => void toggleStar(questionId)}
      comments={comments}
      onComment={(questionId, body) => void addComment(questionId, body)}
      onPick={pick}
      onSubmit={() => void submit()}
      onRetry={() => { setSubmitted(null); setAnswers(Array.from({ length: paper.questions.length }, () => [])); submittedRef.current = false }}
      onBack={() => { setPaper(null); setSubmitted(null); window.clearInterval(tickTimer.current) }}
      hint={hint}
    />
  }

  /* ───── 列表 ───── */
  const list = tab === 'wrong' ? wrongList : tab === 'star' ? starList : null
  return <section className={`quiz${!paperOpen ? ' quiz-home' : ''}`}>
    {!paperOpen && <>
    {tab === 'sets' && <div className="mobile-home-search"><Search size={18} /><input value={query} maxLength={100} onChange={event => setQuery(event.target.value)} placeholder="搜真题、题干" aria-label="搜索真题" /></div>}
    {tab === 'sets' && <ShelfTabs current="quiz" />}
    <div className="quiz-tabs-row">
      <div className="quiz-tabs" role="tablist">
        {([['sets', '资料'], ['due', '今日'], ['wrong', '错题本'], ['star', '收藏']] as const).map(([id, label]) =>
          <button type="button" key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      <div id="quiz-tools-slot" className="quiz-tools-slot" />
    </div>
    </>}

    {loading ? <div className="quiz-empty">正在读取题库…</div> : tab === 'sets' ? (
      <PaperLibrary onActiveChange={setPaperOpen} query={query} onQuery={setQuery} />
    ) : tab === 'due' ? <div className="quiz-bank">
      {dueList.length ? <>
        <p className="quiz-hint">答不上来点「忘了」，明天再来；答得顺点「会了」，下次隔更久。</p>
        {dueList.map(question => <article className="quiz-bank-item" key={question.id}>
          <p>{question.stem}</p>
          <small>{question.course} · 已连对 {reviewOf(question.id)?.reps ?? 0} 次 · 错过 {reviewOf(question.id)?.lapses ?? 0} 次</small>
          <details><summary>看答案与解析</summary>
            <p className="quiz-bank-answer">{correctIndexes(question).map(index => `${LETTERS[index] ?? index}. ${question.options[index] ?? ''}`).join('；') || '暂无答案'}</p>
            <p>{question.analysis || '暂无解析。'}</p>
          </details>
          <div className="quiz-grade">
            {([['again', '忘了'], ['good', '一般'], ['easy', '会了']] as const).map(([grade, label]) =>
              <button type="button" key={grade} className={`quiz-grade-${grade}`} onClick={() => void gradeReview(question.id, grade)}>{label}</button>)}
          </div>
        </article>)}
      </> : <div className="quiz-empty">今天没有要复习的题</div>}
    </div> : <div className="quiz-bank">
      {list?.length ? list.map(question => <article className="quiz-bank-item" key={question.id}>
        <p>{question.stem}</p>
        <small>{question.course} · {reviewOf(question.id)?.wrongCount ? `错 ${reviewOf(question.id)?.wrongCount ?? 0} 次` : '收藏'}</small>
        <details><summary>看答案与解析</summary>
          <p className="quiz-bank-answer">{correctIndexes(question).map(index => `${LETTERS[index] ?? index}. ${question.options[index] ?? ''}`).join('；') || '暂无答案'}</p>
          <p>{question.analysis || '暂无解析。'}</p>
        </details>
      </article>) : <div className="quiz-empty">{tab === 'wrong' ? '还没有错题，做完一套就有了' : '还没有收藏的题'}</div>}
    </div>}
  </section>
}
