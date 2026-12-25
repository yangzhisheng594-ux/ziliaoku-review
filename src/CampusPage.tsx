/**
 * 校园服务页（1.4.0）：网课 / 考试 / 馆藏 / 攻略。
 * 轻入口版：只做官方链接跳转和本机记录，不登录、不抓学校账号数据；样式只用 theme.css token。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen, CalendarDays, ChevronDown, ChevronUp, Compass, ExternalLink, Library, Pencil, Plus,
} from 'lucide-react'
import {
  CAMPUS_GUIDES, CAMPUS_LIBRARY_LINKS, CAMPUS_ONLINE_PLATFORMS, examCountdownTitle, examDaysLabel,
  loadExams, removeExam, saveExams, sortExams, upsertExam, type CampusLink, type ExamItem,
} from './lib/campus'
import { loadCountdowns, saveCountdowns } from './lib/calendarStore'
import { upsertCountdown } from './lib/countdowns'
import { todayYmd } from './lib/schoolCalendar'
import { openExternal } from './lib/links'
import './CampusPage.css'

type CampusTab = 'online' | 'exams' | 'library' | 'guides'

const TABS: { id: CampusTab; label: string }[] = [
  { id: 'online', label: '网课' },
  { id: 'exams', label: '考试' },
  { id: 'library', label: '馆藏' },
  { id: 'guides', label: '校园攻略' },
]

const EMPTY_FORM = { title: '', date: '', time: '', location: '', seat: '' }

export function CampusPage() {
  const [tab, setTab] = useState<CampusTab>('online')
  const [today, setToday] = useState(() => todayYmd())
  const [exams, setExams] = useState<ExamItem[]>(() => loadExams())
  const [editingId, setEditingId] = useState('')
  const [form, setForm] = useState(EMPTY_FORM)
  const [openGuide, setOpenGuide] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const flashTimer = useRef<number | null>(null)

  useEffect(() => () => {
    if (flashTimer.current) window.clearTimeout(flashTimer.current)
  }, [])

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') setToday(todayYmd()) }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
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

  const switchTab = (next: CampusTab) => {
    setTab(next)
    setMessage('')
    setError('')
  }

  const sortedExams = useMemo(() => sortExams(exams, today), [exams, today])
  const nextExam = sortedExams.find(exam => exam.date >= today) ?? null

  const handleOpenLink = (item: CampusLink) => {
    if (openExternal(item.url)) flash(`正在打开「${item.title}」`)
    else fail(`没打开浏览器，稍后再试，或手动访问 ${item.url}`)
  }

  const resetForm = () => {
    setEditingId('')
    setForm(EMPTY_FORM)
  }

  const persistExams = (next: ExamItem[]): boolean => {
    if (!saveExams(next)) {
      fail('没保存上，手机存储空间可能满了')
      return false
    }
    setExams(loadExams())
    return true
  }

  const submitExam = () => {
    try {
      const editing = Boolean(editingId)
      const next = upsertExam(exams, { id: editingId || undefined, ...form }, Date.now())
      if (!persistExams(next)) return
      resetForm()
      flash(editing ? '已保存修改' : '已添加考试')
    } catch (err) {
      fail(err instanceof Error ? err.message : '考试信息没保存上')
    }
  }

  const startEditExam = (exam: ExamItem) => {
    setEditingId(exam.id)
    setForm({ title: exam.title, date: exam.date, time: exam.time ?? '', location: exam.location ?? '', seat: exam.seat ?? '' })
    setMessage('')
    setError('')
  }

  const deleteExam = (id: string) => {
    if (!persistExams(removeExam(exams, id))) return
    if (editingId === id) resetForm()
    flash('已删除这场考试')
  }

  const addToCountdown = async (exam: ExamItem) => {
    try {
      const existing = await loadCountdowns()
      const title = examCountdownTitle(exam)
      if (existing.some(item => item.title === title && item.date === exam.date)) {
        flash('这场考试已经在倒数日里')
        return
      }
      const next = upsertCountdown(existing, { title, date: exam.date, repeat: 'none' }, Date.now())
      await saveCountdowns(next)
      flash('已加入校历倒数日')
    } catch (err) {
      fail(err instanceof Error ? err.message : '加入倒数日失败')
    }
  }

  return <section className="campus-page">
    <div className="campus-head">
      <div>
        <h1><Compass size={20} />校园服务</h1>
        <p>网课、考试、馆藏和攻略集中放一处。只做本地记录和官方入口跳转，不登录、不抓学校账号数据。</p>
      </div>
    </div>

    {(message || error) && <div className={`campus-notice${error ? ' is-error' : ''}`} role="status">{error || message}</div>}

    <div className="campus-tabs" role="tablist" aria-label="校园服务分类">
      {TABS.map(item => <button
        type="button"
        key={item.id}
        role="tab"
        aria-selected={tab === item.id}
        data-campus-tab={item.id}
        className={`campus-tab${tab === item.id ? ' is-active' : ''}`}
        onClick={() => switchTab(item.id)}
      >{item.label}</button>)}
    </div>

    {tab === 'online' && <div className="campus-panel" role="tabpanel" data-campus-panel="online">
      <div className="campus-section-title"><b>网课平台</b><small>点开去官方网页或 App</small></div>
      <div className="campus-link-list">
        {CAMPUS_ONLINE_PLATFORMS.map(item => <button
          type="button"
          key={item.key}
          className="campus-link-row"
          data-platform-key={item.key}
          onClick={() => handleOpenLink(item)}
        >
          <span className="campus-link-icon"><BookOpen size={18} /></span>
          <span className="campus-link-main"><b>{item.title}</b><small>{item.subtitle}</small></span>
          <span className="campus-tag">{item.tag}</span>
          <ExternalLink size={16} />
        </button>)}
      </div>
      <p className="campus-foot">网课账号、作业提交和小节进度都在官方平台里完成，资料哭不保存账号。</p>
    </div>}

    {tab === 'exams' && <div className="campus-panel" role="tabpanel" data-campus-panel="exams">
      <div className="campus-exam-summary">
        <CalendarDays size={18} />
        {nextExam
          ? <p>下一场：<b>{nextExam.title}</b><span>{nextExam.date}{nextExam.time ? ` ${nextExam.time}` : ''} · {examDaysLabel(nextExam, today)}</span></p>
          : <p>还没有待考安排，下面记一场。</p>}
      </div>

      <div className="campus-exam-form">
        <label className="campus-field is-wide">考试名称
          <input aria-label="考试名称" value={form.title} maxLength={40} placeholder="例如：高等数学期末"
            onChange={event => setForm(prev => ({ ...prev, title: event.target.value }))} />
        </label>
        <label className="campus-field">考试日期
          <input type="date" aria-label="考试日期" value={form.date}
            onChange={event => setForm(prev => ({ ...prev, date: event.target.value }))} />
        </label>
        <label className="campus-field">考试时间（可选）
          <input type="time" aria-label="考试时间" value={form.time}
            onChange={event => setForm(prev => ({ ...prev, time: event.target.value }))} />
        </label>
        <label className="campus-field">考试地点
          <input aria-label="考试地点" value={form.location} maxLength={40} placeholder="例如：一教 101"
            onChange={event => setForm(prev => ({ ...prev, location: event.target.value }))} />
        </label>
        <label className="campus-field">考场座位
          <input aria-label="考场座位" value={form.seat} maxLength={20} placeholder="例如：12"
            onChange={event => setForm(prev => ({ ...prev, seat: event.target.value }))} />
        </label>
        <div className="campus-exam-form-actions is-wide">
          <button type="button" className="button button-primary" onClick={submitExam}>
            {editingId ? <Pencil size={15} /> : <Plus size={15} />}{editingId ? '保存修改' : '添加考试'}
          </button>
          {editingId && <button type="button" className="button" onClick={resetForm}>取消编辑</button>}
        </div>
      </div>

      <div className="campus-section-title"><b>我的考试</b><small>{exams.length ? `共 ${exams.length} 场` : '存本机'}</small></div>
      {sortedExams.length === 0
        ? <p className="campus-empty">还没有考试记录。</p>
        : <div className="campus-exam-list">
          {sortedExams.map(exam => {
            const past = exam.date < today
            return <article key={exam.id} className={`campus-exam-item${past ? ' is-past' : ''}`} data-exam-id={exam.id}>
              <div className="campus-exam-item-head">
                <div>
                  <b>{exam.title}</b>
                  <small>{exam.date}{exam.time ? ` ${exam.time}` : ''}</small>
                </div>
                <span className={`campus-exam-days${exam.date === today ? ' is-today' : ''}`}>{examDaysLabel(exam, today)}</span>
              </div>
              {(exam.location || exam.seat) && <p className="campus-exam-meta">
                {exam.location && <span>地点：{exam.location}</span>}
                {exam.seat && <span>座位：{exam.seat}</span>}
              </p>}
              <div className="campus-exam-actions">
                <button type="button" className="campus-mini-button is-accent" onClick={() => void addToCountdown(exam)}>加入倒数日</button>
                <button type="button" className="campus-mini-button" onClick={() => startEditExam(exam)}>编辑</button>
                <button type="button" className="campus-mini-button is-danger" onClick={() => deleteExam(exam.id)}>删除</button>
              </div>
            </article>
          })}
        </div>}
      <p className="campus-foot">考试信息只存在这台设备上；要考试倒计时，点「加入倒数日」后会出现在校历里。</p>
    </div>}

    {tab === 'library' && <div className="campus-panel" role="tabpanel" data-campus-panel="library">
      <div className="campus-section-title"><b>馆藏与教务入口</b><small>华中农业大学优先</small></div>
      <div className="campus-link-list">
        {CAMPUS_LIBRARY_LINKS.map(item => <button
          type="button"
          key={item.key}
          className="campus-link-row"
          data-library-key={item.key}
          onClick={() => handleOpenLink(item)}
        >
          <span className="campus-link-icon"><Library size={18} /></span>
          <span className="campus-link-main"><b>{item.title}</b><small>{item.subtitle}</small></span>
          <span className="campus-tag">{item.tag}</span>
          <ExternalLink size={16} />
        </button>)}
      </div>
      <p className="campus-foot">查书、查论文和校外访问都需要在官方页面登录统一身份认证，资料哭不接触账号密码。</p>
    </div>}

    {tab === 'guides' && <div className="campus-panel" role="tabpanel" data-campus-panel="guides">
      <div className="campus-section-title"><b>校园攻略</b><small>{CAMPUS_GUIDES.length} 篇 · 本地可看</small></div>
      <div className="campus-guide-list">
        {CAMPUS_GUIDES.map(guide => {
          const open = openGuide === guide.id
          return <article key={guide.id} className={`campus-guide${open ? ' is-open' : ''}`} data-guide-id={guide.id}>
            <button type="button" className="campus-guide-head" aria-expanded={open} onClick={() => setOpenGuide(open ? '' : guide.id)}>
              <span className="campus-tag">{guide.tag}</span>
              <span className="campus-guide-title"><b>{guide.title}</b><small>{guide.summary}</small></span>
              {open ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
            </button>
            {open && <ol className="campus-guide-steps" data-guide-body>
              {guide.steps.map(step => <li key={step}>{step}</li>)}
            </ol>}
          </article>
        })}
      </div>
      <p className="campus-foot">攻略是本地通用建议，具体时间、地点和规则以学校与学院最新通知为准。</p>
    </div>}
  </section>
}