/**
 * 学习工具页（1.6.0）：待办清单（B3）/ 加权绩点（A11 + 目标绩点）/ 学习计时（B4）/ 校园流水记账（D10）。
 * 全部只存本机；样式只用 theme.css token，无投影无渐变。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, Download, ListChecks, Pause, Pencil, Play, Plus, Square, Trash2,
} from 'lucide-react'
import {
  STUDY_SUBJECT_MAX, addStudySession, addTodo, formatClock, gpaSummary, loadCourses, loadSessions, loadTodos,
  removeCourse, removeStudySession, removeTodo, saveCourses, saveSessions, saveTodos,
  scoreToGpa, sortTodos, studySessionsToCsv, studyStats, targetGpaPlan, todoDueLabel, toggleTodo, updateTodo, upsertCourse,
  type CourseGrade, type GpaScale, type StudySession, type TodoItem,
} from './lib/tools'
import {
  LEDGER_CATEGORIES, addLedgerEntry, ledgerSummary, ledgerToCsv, loadLedger, removeLedgerEntry, saveLedger,
  sortLedger, type LedgerEntry,
} from './lib/ledger'
import { saveTextFile } from './lib/saveTextFile'
import { todayYmd } from './lib/schoolCalendar'
import {
  elapsedSeconds, loadTimer, pauseTimer as settleTimerPause, resumeTimer, saveTimer,
} from './lib/studyTimer'
import './ToolsPage.css'

type ToolsTab = 'todos' | 'gpa' | 'study' | 'ledger'

const TOOLS_TAB_KEY = 'zlk-tools-active-tab'
function loadToolsTab(): ToolsTab {
  try {
    const value = localStorage.getItem(TOOLS_TAB_KEY)
    return value === 'gpa' || value === 'study' || value === 'ledger' || value === 'todos' ? value : 'todos'
  } catch {
    return 'todos'
  }
}

const TABS: { id: ToolsTab; label: string }[] = [
  { id: 'todos', label: '待办' },
  { id: 'gpa', label: '绩点' },
  { id: 'study', label: '学习计时' },
  { id: 'ledger', label: '记账' },
]

const EMPTY_GRADE = { name: '', credits: '', score: '', required: true }

export function ToolsPage() {
  const [tab, setTab] = useState<ToolsTab>(loadToolsTab)
  const [today, setToday] = useState(() => todayYmd())
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const flashTimer = useRef<number | null>(null)

  const [todos, setTodos] = useState<TodoItem[]>(() => loadTodos())
  const [todoTitle, setTodoTitle] = useState('')
  const [todoDue, setTodoDue] = useState('')
  const [editingTodoId, setEditingTodoId] = useState('')

  const [courses, setCourses] = useState<CourseGrade[]>(() => loadCourses())
  const [scale, setScale] = useState<GpaScale>(4)
  const [gradeForm, setGradeForm] = useState(EMPTY_GRADE)
  const [editingGradeId, setEditingGradeId] = useState('')
  const [goalGpa, setGoalGpa] = useState('2.5')
  const [goalCredits, setGoalCredits] = useState('30')

  const [sessions, setSessions] = useState<StudySession[]>(() => loadSessions())
  const [timerSubject, setTimerSubject] = useState('学习')
  // 计时状态持久化：切页/组件卸载后再回来，进行中的计时不丢（4.1.4 #1）。
  const [persistedTimer] = useState(loadTimer)
  const [timerBase, setTimerBase] = useState(persistedTimer.baseSeconds)
  const [timerStartedAt, setTimerStartedAt] = useState<number | null>(persistedTimer.startedAt)
  const [, setTimerNow] = useState(() => Date.now())
  const [manualSubject, setManualSubject] = useState('')
  const [manualMinutes, setManualMinutes] = useState('')
  const [manualDate, setManualDate] = useState(() => todayYmd())

  // 校园流水记账（D10）
  const [ledger, setLedger] = useState<LedgerEntry[]>(() => loadLedger())
  const [ledgerKind, setLedgerKind] = useState<'expense' | 'income'>('expense')
  const [ledgerAmount, setLedgerAmount] = useState('')
  const [ledgerCategory, setLedgerCategory] = useState<string>(LEDGER_CATEGORIES[0])
  const [ledgerNote, setLedgerNote] = useState('')
  const [ledgerDate, setLedgerDate] = useState(() => todayYmd())

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') setToday(todayYmd()) }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  useEffect(() => {
    try { localStorage.setItem(TOOLS_TAB_KEY, tab) } catch { /* 存储不可用时只保留在内存 */ }
  }, [tab])

  useEffect(() => {
    saveTimer({ baseSeconds: timerBase, startedAt: timerStartedAt })
  }, [timerBase, timerStartedAt])

  useEffect(() => {
    if (timerStartedAt === null) return
    const timer = window.setInterval(() => setTimerNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [timerStartedAt])

  useEffect(() => () => {
    if (flashTimer.current) window.clearTimeout(flashTimer.current)
  }, [])

  const flash = (text: string) => {
    setMessage(text)
    setError('')
    if (flashTimer.current) window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setMessage(current => current === text ? '' : current), 3200)
  }

  const fail = (text: string) => {
    setError(text)
    setMessage('')
  }

  const switchTab = (next: ToolsTab) => {
    setTab(next)
    setMessage('')
    setError('')
  }

  const sortedTodos = useMemo(() => sortTodos(todos, today), [todos, today])
  const summary = useMemo(() => gpaSummary(courses, scale), [courses, scale])
  const goalPlan = useMemo(() => {
    if (summary.gpa === null) return null
    return targetGpaPlan(summary.gpa, summary.credits, Number(goalGpa), Number(goalCredits), scale)
  }, [summary, goalGpa, goalCredits, scale])
  const stats = useMemo(() => studyStats(sessions, today), [sessions, today])
  const ledgerDay = useMemo(() => {
    const [year, month, day] = today.split('-').map(Number)
    return new Date(year || 2026, (month || 1) - 1, day || 1)
  }, [today])
  const ledgerTotals = useMemo(() => ledgerSummary(ledger, ledgerDay), [ledger, ledgerDay])
  const elapsed = elapsedSeconds({ baseSeconds: timerBase, startedAt: timerStartedAt }, Date.now())
  const timerRunning = timerStartedAt !== null

  // ---------------- 待办 ----------------
  const persistTodos = (next: TodoItem[]): boolean => {
    if (!saveTodos(next)) {
      fail('没保存上，手机存储空间可能满了')
      return false
    }
    setTodos(loadTodos())
    return true
  }

  const resetTodoForm = () => {
    setEditingTodoId('')
    setTodoTitle('')
    setTodoDue('')
  }

  const submitTodo = () => {
    try {
      const editing = Boolean(editingTodoId)
      const next = editing
        ? updateTodo(todos, editingTodoId, { title: todoTitle, due: todoDue })
        : addTodo(todos, { title: todoTitle, due: todoDue }, Date.now())
      if (!persistTodos(next)) return
      resetTodoForm()
      flash(editing ? '已保存修改' : '已添加待办')
    } catch (err) {
      fail(err instanceof Error ? err.message : '待办没保存上')
    }
  }

  const startEditTodo = (item: TodoItem) => {
    setEditingTodoId(item.id)
    setTodoTitle(item.title)
    setTodoDue(item.due ?? '')
    setMessage('')
    setError('')
  }

  const handleToggleTodo = (id: string) => {
    persistTodos(toggleTodo(todos, id, Date.now()))
  }

  const handleDeleteTodo = (id: string) => {
    if (!persistTodos(removeTodo(todos, id))) return
    if (editingTodoId === id) resetTodoForm()
    flash('已删除待办')
  }

  // ---------------- 绩点 ----------------
  const persistCourses = (next: CourseGrade[]): boolean => {
    if (!saveCourses(next)) {
      fail('没保存上，手机存储空间可能满了')
      return false
    }
    setCourses(loadCourses())
    return true
  }

  const resetGradeForm = () => {
    setEditingGradeId('')
    setGradeForm(EMPTY_GRADE)
  }

  const submitGrade = () => {
    try {
      const editing = Boolean(editingGradeId)
      const next = upsertCourse(courses, { id: editingGradeId || undefined, ...gradeForm }, Date.now())
      if (!persistCourses(next)) return
      resetGradeForm()
      flash(editing ? '已保存修改' : '已添加课程')
    } catch (err) {
      fail(err instanceof Error ? err.message : '成绩没保存上')
    }
  }

  const startEditGrade = (item: CourseGrade) => {
    setEditingGradeId(item.id)
    setGradeForm({ name: item.name, credits: String(item.credits), score: String(item.score), required: item.required })
    setMessage('')
    setError('')
  }

  const handleDeleteGrade = (id: string) => {
    if (!persistCourses(removeCourse(courses, id))) return
    if (editingGradeId === id) resetGradeForm()
    flash('已删除这门课')
  }

  // ---------------- 学习计时 ----------------
  const persistSessions = (next: StudySession[]): boolean => {
    if (!saveSessions(next)) {
      fail('没保存上，手机存储空间可能满了')
      return false
    }
    setSessions(loadSessions())
    return true
  }

  const startTimer = () => {
    if (timerRunning) return
    const now = Date.now()
    setTimerNow(now)
    const next = resumeTimer({ baseSeconds: timerBase, startedAt: timerStartedAt }, now)
    setTimerBase(next.baseSeconds)
    setTimerStartedAt(next.startedAt)
    setError('')
  }

  const pauseTimer = () => {
    if (timerStartedAt === null) return
    const next = settleTimerPause({ baseSeconds: timerBase, startedAt: timerStartedAt }, Date.now())
    setTimerBase(next.baseSeconds)
    setTimerStartedAt(next.startedAt)
  }

  const finishTimer = () => {
    const totalSeconds = Math.round(elapsed)
    if (totalSeconds < 1) {
      fail('先开始计时再保存')
      return
    }
    const minutes = Math.max(1, Math.round(totalSeconds / 60))
    try {
      const next = addStudySession(sessions, { subject: timerSubject.trim() || '学习', minutes, date: todayYmd() }, Date.now())
      if (!persistSessions(next)) return
      setTimerBase(0)
      setTimerStartedAt(null)
      flash(`已记入 ${minutes} 分钟`)
    } catch (err) {
      fail(err instanceof Error ? err.message : '学习记录没保存上')
    }
  }

  const submitManual = () => {
    try {
      const next = addStudySession(sessions, { subject: manualSubject, minutes: manualMinutes, date: manualDate }, Date.now())
      if (!persistSessions(next)) return
      setManualSubject('')
      setManualMinutes('')
      flash('已补录学习记录')
    } catch (err) {
      fail(err instanceof Error ? err.message : '补录没保存上')
    }
  }

  const handleDeleteSession = (id: string) => {
    if (!persistSessions(removeStudySession(sessions, id))) return
    flash('已删除这条记录')
  }

  const sessionDuration = (seconds: number): string => {
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.round((seconds % 3600) / 60)
    if (hours > 0) return minutes > 0 ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`
    return `${Math.max(1, minutes)} 分钟`
  }

  const exportStudyCsv = async () => {
    try {
      const result = await saveTextFile(`资料哭学习记录-${today}.csv`, studySessionsToCsv(sessions), 'text/csv;charset=utf-8')
      if (result === 'none') { fail('导出失败：当前环境不支持保存文件'); return }
      flash(result === 'export' ? '已生成学习记录 CSV，可选保存或分享' : '学习记录 CSV 已导出')
    } catch (err) {
      fail(err instanceof Error ? err.message : '导出学习记录失败')
    }
  }

  // ---------------- 校园流水记账 ----------------
  const persistLedger = (next: LedgerEntry[]): boolean => {
    if (!saveLedger(next)) {
      fail('没保存上，手机存储空间可能满了')
      return false
    }
    setLedger(loadLedger())
    return true
  }

  const submitLedger = () => {
    const result = addLedgerEntry(ledger, {
      kind: ledgerKind, amount: ledgerAmount, category: ledgerCategory, note: ledgerNote, date: ledgerDate,
    })
    if (!result.ok) { fail(result.error); return }
    if (!persistLedger(result.items)) return
    setLedgerAmount('')
    setLedgerNote('')
    flash(`已记一笔${result.entry.kind === 'expense' ? '支出' : '收入'} ¥${result.entry.amount.toFixed(2)}`)
  }

  const deleteLedger = (id: string) => {
    if (!persistLedger(removeLedgerEntry(ledger, id))) return
    flash('已删除这条记账')
  }

  const exportLedgerCsv = async () => {
    try {
      const result = await saveTextFile(`资料哭记账-${today}.csv`, ledgerToCsv(ledger), 'text/csv;charset=utf-8')
      if (result === 'none') { fail('导出失败：当前环境不支持保存文件'); return }
      flash(result === 'export' ? '已生成记账 CSV，可选保存或分享' : '记账 CSV 已导出')
    } catch (err) {
      fail(err instanceof Error ? err.message : '导出记账失败')
    }
  }

  return <section className="tools-page">
    <div className="tools-head">
      <div>
        <h1><ListChecks size={20} />学习工具</h1>
        <p>待办、加权绩点、学习计时和校园记账，全部只存本机。绩点按常见分段估算，最终以本校教务规则为准。</p>
      </div>
    </div>

    {(message || error) && <div className={`tools-notice${error ? ' is-error' : ''}`} role="status">{error || message}</div>}

    <div className="tools-tabs" role="tablist" aria-label="学习工具分类">
      {TABS.map(item => <button
        type="button"
        key={item.id}
        role="tab"
        aria-selected={tab === item.id}
        data-tools-tab={item.id}
        className={`tools-tab${tab === item.id ? ' is-active' : ''}`}
        onClick={() => switchTab(item.id)}
      >{item.label}</button>)}
    </div>

    {tab === 'todos' && <div className="tools-panel" role="tabpanel" data-tools-panel="todos">
      <div className="tools-section-title"><b>待办清单</b><small>{todos.filter(item => !item.done).length} 条未完成</small></div>
      <div className="tools-form tools-form-todo">
        <label className="tools-field is-wide">
          <span>待办内容</span>
          <input
            type="text"
            value={todoTitle}
            maxLength={60}
            aria-label="待办内容"
            placeholder="例如：交实验报告"
            onChange={event => setTodoTitle(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') submitTodo() }}
          />
        </label>
        <label className="tools-field">
          <span>截止日期（可不填）</span>
          <input type="date" aria-label="待办截止日期" value={todoDue} onChange={event => setTodoDue(event.target.value)} />
        </label>
        <div className="tools-form-actions">
          <button type="button" className="tools-button is-accent" onClick={submitTodo}>
            {editingTodoId ? <Check size={15} /> : <Plus size={15} />}{editingTodoId ? '保存修改' : '添加待办'}
          </button>
          {editingTodoId && <button type="button" className="tools-button" onClick={resetTodoForm}>取消</button>}
        </div>
      </div>
      {sortedTodos.length === 0
        ? <p className="tools-empty">还没有待办，先加一条。</p>
        : <div className="tools-list">
          {sortedTodos.map(item => <div key={item.id} className={`tools-row${item.done ? ' is-done' : ''}`}>
            <button
              type="button"
              className={`tools-check${item.done ? ' is-checked' : ''}`}
              aria-label={item.done ? `取消完成：${item.title}` : `完成：${item.title}`}
              aria-pressed={item.done}
              onClick={() => handleToggleTodo(item.id)}
            >{item.done && <Check size={15} />}</button>
            <div className="tools-row-main">
              <b>{item.title}</b>
              {item.due && <small className={!item.done && item.due < today ? 'is-overdue' : ''}>{todoDueLabel(item, today)} · {item.due}</small>}
            </div>
            <div className="tools-row-actions">
              <button type="button" className="tools-icon-button" aria-label={`编辑：${item.title}`} onClick={() => startEditTodo(item)}><Pencil size={15} /></button>
              <button type="button" className="tools-icon-button is-danger" aria-label={`删除：${item.title}`} onClick={() => handleDeleteTodo(item.id)}><Trash2 size={15} /></button>
            </div>
          </div>)}
        </div>}
    </div>}

    {tab === 'gpa' && <div className="tools-panel" role="tabpanel" data-tools-panel="gpa">
      <div className="tools-section-title">
        <b>成绩与加权绩点</b>
        <div className="tools-scale" role="group" aria-label="绩点换算标准">
          {([4, 5] as GpaScale[]).map(value => <button
            type="button"
            key={value}
            className={`tools-scale-button${scale === value ? ' is-active' : ''}`}
            aria-pressed={scale === value}
            onClick={() => setScale(value)}
          >{value}.0 制</button>)}
        </div>
      </div>
      <div className="tools-stat-grid">
        <div className="tools-stat"><small>加权平均</small><b>{summary.weightedAverage === null ? '—' : summary.weightedAverage.toFixed(2)}</b></div>
        <div className="tools-stat"><small>{scale}.0 制绩点</small><b>{summary.gpa === null ? '—' : summary.gpa.toFixed(2)}</b></div>
        <div className="tools-stat"><small>已算学分</small><b>{summary.credits || '—'}</b></div>
        <div className="tools-stat"><small>必修绩点</small><b>{summary.requiredGpa === null ? '—' : summary.requiredGpa.toFixed(2)}</b></div>
      </div>
      <div className="tools-form">
        <label className="tools-field is-wide">
          <span>课程名称</span>
          <input type="text" value={gradeForm.name} maxLength={40} aria-label="课程名称" placeholder="例如：高等数学" onChange={event => setGradeForm(form => ({ ...form, name: event.target.value }))} />
        </label>
        <label className="tools-field">
          <span>学分</span>
          <input type="number" aria-label="学分" inputMode="decimal" step="0.5" min="0.5" max="20" value={gradeForm.credits} placeholder="4" onChange={event => setGradeForm(form => ({ ...form, credits: event.target.value }))} />
        </label>
        <label className="tools-field">
          <span>百分制成绩</span>
          <input type="number" aria-label="成绩" inputMode="decimal" step="1" min="0" max="100" value={gradeForm.score} placeholder="85" onChange={event => setGradeForm(form => ({ ...form, score: event.target.value }))} />
        </label>
        <label className="tools-checkbox is-wide">
          <input type="checkbox" checked={gradeForm.required} onChange={event => setGradeForm(form => ({ ...form, required: event.target.checked }))} />
          <span>必修课（参与必修绩点计算）</span>
        </label>
        <div className="tools-form-actions is-wide">
          <button type="button" className="tools-button is-accent" onClick={submitGrade}>
            {editingGradeId ? <Check size={15} /> : <Plus size={15} />}{editingGradeId ? '保存修改' : '添加成绩'}
          </button>
          {editingGradeId && <button type="button" className="tools-button" onClick={resetGradeForm}>取消</button>}
        </div>
      </div>
      {courses.length === 0
        ? <p className="tools-empty">还没有成绩，先加一门课。</p>
        : <div className="tools-list">
          {courses.map(item => <div key={item.id} className="tools-row">
            <div className="tools-row-main">
              <b>{item.name} <span className={`tools-tag${item.required ? ' is-required' : ''}`}>{item.required ? '必修' : '选修'}</span></b>
              <small>{item.credits} 学分 · {item.score} 分 · 绩点 {scoreToGpa(item.score, scale).toFixed(1)}</small>
            </div>
            <div className="tools-row-actions">
              <button type="button" className="tools-icon-button" aria-label={`编辑：${item.name}`} onClick={() => startEditGrade(item)}><Pencil size={15} /></button>
              <button type="button" className="tools-icon-button is-danger" aria-label={`删除：${item.name}`} onClick={() => handleDeleteGrade(item.id)}><Trash2 size={15} /></button>
            </div>
          </div>)}
        </div>}
      <div className="tools-goal-card" data-gpa-goal>
        <div className="tools-goal-head">
          <b>目标绩点</b>
          <small>按已录成绩估算：还差多少分能拉到目标</small>
        </div>
        <div className="tools-goal-form">
          <label className="tools-field">
            <span>目标绩点（{scale}.0 制）</span>
            <input type="text" inputMode="decimal" aria-label="目标绩点" value={goalGpa} maxLength={4} placeholder="2.5" onChange={event => setGoalGpa(event.target.value)} />
          </label>
          <label className="tools-field">
            <span>计划新增学分</span>
            <input type="text" inputMode="decimal" aria-label="计划新增学分" value={goalCredits} maxLength={4} placeholder="30" onChange={event => setGoalCredits(event.target.value)} />
          </label>
        </div>
        {summary.gpa === null
          ? <p className="tools-goal-result">先在上面录几门成绩，再算目标绩点。</p>
          : goalPlan && !goalPlan.ok
            ? <p className="tools-goal-result is-danger" role="alert">{goalPlan.error}</p>
            : goalPlan && goalPlan.feasible
              ? <p className="tools-goal-result" data-gpa-goal-result>{goalPlan.requiredGpa <= 0
                ? `当前 ${summary.gpa.toFixed(2)} 已达标，新课程别低于 0 分即可保持`
                : `新增课程平均绩点需达到 ${goalPlan.requiredGpa.toFixed(2)}（${scale}.0 制）`}</p>
              : goalPlan
                ? <p className="tools-goal-result is-danger" data-gpa-goal-result role="alert">需要 {goalPlan.requiredGpa.toFixed(2)}，超过 {scale}.0 制上限，按这个学分数还拉不到目标</p>
                : null}
      </div>
      <p className="tools-foot">4.0 制按 90/85/82/78/75/72/68/64/60 分段近似；5.0 制为 (分数−50)/10，低于 60 记 0。只在本机计算，不连接教务系统。</p>
    </div>}

    {tab === 'study' && <div className="tools-panel" role="tabpanel" data-tools-panel="study">
      <div className="tools-section-title">
        <b>学习计时</b>
        <div className="tools-inline-actions">
          <small>今日 {stats.todayMinutes} 分钟 · 累计 {stats.totalMinutes} 分钟</small>
          <button type="button" className="tools-button" data-study-export disabled={!sessions.length} onClick={() => void exportStudyCsv()}><Download size={15} />导出 CSV</button>
        </div>
      </div>
      <div className="tools-timer-card">
        <label className="tools-field">
          <span>这次学什么</span>
          <input type="text" value={timerSubject} maxLength={STUDY_SUBJECT_MAX} aria-label="学习内容" placeholder="例如：高数" onChange={event => setTimerSubject(event.target.value)} />
        </label>
        <div className="tools-timer-clock" aria-live="off">{formatClock(elapsed)}</div>
        <div className="tools-form-actions">
          {!timerRunning && timerBase === 0 && <button type="button" className="tools-button is-accent" onClick={startTimer}><Play size={15} />开始</button>}
          {timerRunning && <button type="button" className="tools-button is-accent" onClick={pauseTimer}><Pause size={15} />暂停</button>}
          {!timerRunning && timerBase > 0 && <button type="button" className="tools-button is-accent" onClick={startTimer}><Play size={15} />继续</button>}
          {(timerRunning || timerBase > 0) && <button type="button" className="tools-button" onClick={finishTimer}><Square size={14} />结束并记入</button>}
        </div>
      </div>
      <div className="tools-form">
        <label className="tools-field">
          <span>补录内容</span>
          <input type="text" value={manualSubject} maxLength={STUDY_SUBJECT_MAX} aria-label="补录内容" placeholder="例如：英语阅读" onChange={event => setManualSubject(event.target.value)} />
        </label>
        <label className="tools-field">
          <span>分钟数（1–600）</span>
          <input type="number" aria-label="补录分钟" inputMode="numeric" min="1" max="600" value={manualMinutes} placeholder="45" onChange={event => setManualMinutes(event.target.value)} />
        </label>
        <label className="tools-field">
          <span>日期</span>
          <input type="date" aria-label="补录日期" value={manualDate} onChange={event => setManualDate(event.target.value)} />
        </label>
        <div className="tools-form-actions is-wide">
          <button type="button" className="tools-button" onClick={submitManual}><Plus size={15} />补录一条</button>
        </div>
      </div>
      {sessions.length === 0
        ? <p className="tools-empty">还没有学习记录。开始计时，或手动补录一条。</p>
        : <div className="tools-list">
          {sessions.slice(0, 30).map(item => <div key={item.id} className="tools-row">
            <div className="tools-row-main">
              <b>{item.subject}</b>
              <small>{item.date} · {sessionDuration(item.seconds)}</small>
            </div>
            <div className="tools-row-actions">
              <button type="button" className="tools-icon-button is-danger" aria-label={`删除记录：${item.subject}`} onClick={() => handleDeleteSession(item.id)}><Trash2 size={15} /></button>
            </div>
          </div>)}
        </div>}
      {sessions.length > 30 && <p className="tools-foot">只显示最近 30 条；今日 {stats.todayCount} 次，累计 {stats.totalCount} 次。</p>}
    </div>}

    {tab === 'ledger' && <div className="tools-panel" role="tabpanel" data-tools-panel="ledger">
      <div className="tools-section-title">
        <b>校园流水记账</b>
        <div className="tools-inline-actions">
          <small>共 {ledger.length} 笔</small>
          <button type="button" className="tools-button" data-ledger-export disabled={!ledger.length} onClick={() => void exportLedgerCsv()}><Download size={15} />导出 CSV</button>
        </div>
      </div>
      <div className="tools-stat-grid">
        <div className="tools-stat"><small>今日支出</small><b>¥{ledgerTotals.todayExpense.toFixed(2)}</b></div>
        <div className="tools-stat"><small>本月支出</small><b>¥{ledgerTotals.monthExpense.toFixed(2)}</b></div>
        <div className="tools-stat"><small>本月收入</small><b>¥{ledgerTotals.monthIncome.toFixed(2)}</b></div>
        <div className="tools-stat"><small>本月结余</small><b>¥{ledgerTotals.monthBalance.toFixed(2)}</b></div>
      </div>
      <div className="tools-form">
        <label className="tools-field">
          <span>类型</span>
          <select aria-label="记账类型" value={ledgerKind} onChange={event => setLedgerKind(event.target.value === 'income' ? 'income' : 'expense')}>
            <option value="expense">支出</option>
            <option value="income">收入</option>
          </select>
        </label>
        <label className="tools-field">
          <span>金额（元）</span>
          <input type="text" inputMode="decimal" aria-label="记账金额" value={ledgerAmount} maxLength={10} placeholder="例如 12.50" onChange={event => setLedgerAmount(event.target.value)} />
        </label>
        <label className="tools-field">
          <span>分类</span>
          <select aria-label="记账分类" value={ledgerCategory} onChange={event => setLedgerCategory(event.target.value)}>
            {LEDGER_CATEGORIES.map(category => <option key={category} value={category}>{category}</option>)}
          </select>
        </label>
        <label className="tools-field">
          <span>日期</span>
          <input type="date" aria-label="记账日期" value={ledgerDate} onChange={event => setLedgerDate(event.target.value)} />
        </label>
        <label className="tools-field is-wide">
          <span>备注（可不填）</span>
          <input type="text" aria-label="记账备注" value={ledgerNote} maxLength={60} placeholder="例如：食堂午饭 / 打印资料" onChange={event => setLedgerNote(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') submitLedger() }} />
        </label>
        <div className="tools-form-actions is-wide">
          <button type="button" className="tools-button is-accent" data-ledger-add onClick={submitLedger}><Plus size={15} />记一笔</button>
        </div>
      </div>
      {ledger.length === 0
        ? <p className="tools-empty">还没有记录，先记一笔。</p>
        : <div className="tools-list">
          {sortLedger(ledger).slice(0, 50).map(item => <div key={item.id} className="tools-row">
            <div className="tools-row-main">
              <b>{item.category}{item.note ? ` · ${item.note}` : ''}</b>
              <small>{item.date} · {item.kind === 'expense' ? '支出' : '收入'}</small>
            </div>
            <b className={`tools-ledger-amount${item.kind === 'income' ? ' is-income' : ''}`}>{item.kind === 'expense' ? '-' : '+'}¥{item.amount.toFixed(2)}</b>
            <div className="tools-row-actions">
              <button type="button" className="tools-icon-button is-danger" aria-label={`删除记账：${item.category} ${item.amount}`} onClick={() => deleteLedger(item.id)}><Trash2 size={15} /></button>
            </div>
          </div>)}
        </div>}
      {ledger.length > 50 && <p className="tools-foot">只显示最近 50 条。</p>}
      <p className="tools-foot">只记在本机，不关联支付账号；数据随 .zlkpack 备份。</p>
    </div>}
  </section>
}