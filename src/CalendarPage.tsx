import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Download, Pencil, Pin, Plus, Trash2, Upload } from 'lucide-react'
import { ICS_ACCEPT } from './lib/filetypes'
import { askConfirm } from './lib/uiConfirm'
import {
  addMonths, buildCountdownSnapshot, daysInMonth, diffDays, EVENT_KIND_LABELS,
  eventsOnDate, isValidYmd, todayYmd, upcomingEvents, weekdayLabel,
  type CalendarEvent, type CalendarEventKind,
} from './lib/schoolCalendar'
import {
  deleteCalendarEvent, exportCalendarIcsText, importCalendarIcsText, loadCalendarEvents,
  loadCountdownTarget, loadCountdowns, saveCalendarEvent, saveCountdownTarget, saveCountdowns,
  type CountdownTarget,
} from './lib/calendarStore'
import {
  countdownDays, nextCountdownDate, removeCountdown as removeCountdownItem, sortCountdowns,
  toggleCountdownPin, upsertCountdown, type CountdownItem, type CountdownRepeat,
} from './lib/countdowns'
import './CalendarPage.css'

const IS_ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)

type Props = { onChanged?: () => void }

const EMPTY_FORM = {
  title: '', date: '', endDate: '', time: '', endTime: '', kind: 'custom' as CalendarEventKind, note: '',
}

function monthOf(ymd: string): string { return ymd.slice(0, 7) }

function monthCells(month: string): string[] {
  const year = Number(month.slice(0, 4))
  const monthNumber = Number(month.slice(5, 7))
  const total = daysInMonth(year, monthNumber)
  const startWeekday = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay()
  const cells: string[] = []
  for (let index = 0; index < 42; index += 1) {
    const offset = index - startWeekday
    cells.push(offset >= 0 && offset < total ? `${month}-${String(offset + 1).padStart(2, '0')}` : '')
  }
  return cells
}

function shiftMonth(month: string, delta: number): string {
  return addMonths(`${month}-01`, delta).slice(0, 7)
}

function normalizeDateTyping(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8)
  if (digits.length <= 4) return digits
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`
}

/** OPPO/ColorOS WebView 的 <input type="date"> 会渲染成空白只露箭头，安卓改数字输入自动补横线，其它平台保留原生日期选择器。 */
function DateInput({ value, onChange, ariaLabel, placeholder = 'YYYY-MM-DD' }: {
  value: string; onChange: (value: string) => void; ariaLabel?: string; placeholder?: string
}) {
  if (IS_ANDROID) {
    return <input type="text" inputMode="numeric" enterKeyHint="done" maxLength={10} placeholder={placeholder}
      aria-label={ariaLabel} value={value} onChange={event => onChange(normalizeDateTyping(event.target.value))} />
  }
  return <input type="date" aria-label={ariaLabel} value={value} onChange={event => onChange(event.target.value)} />
}

function eventDateRange(event: CalendarEvent): string {
  return event.endDate && event.endDate !== event.date ? `${event.date} – ${event.endDate}` : event.date
}

export function CalendarPage({ onChanged }: Props) {
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [target, setTarget] = useState<CountdownTarget | null>(null)
  const [today, setToday] = useState(() => todayYmd())
  const [month, setMonth] = useState(() => todayYmd().slice(0, 7))
  const [selected, setSelected] = useState(() => todayYmd())
  const [form, setForm] = useState(EMPTY_FORM)
  const [targetForm, setTargetForm] = useState({ title: '期末周', date: '' })
  const [countdowns, setCountdowns] = useState<CountdownItem[]>([])
  const [countdownForm, setCountdownForm] = useState({ title: '', date: '', repeat: 'none' as CountdownRepeat })
  const [editingCountdownId, setEditingCountdownId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // 页面挂在前台跨零点/隔天从后台回来：刷新 today、今天高亮、默认添加日期与导出文件名
  useEffect(() => {
    const check = () => {
      const now = todayYmd()
      if (now === today) return
      setToday(now)
      setForm(prev => prev.date === today && !editingId ? { ...prev, date: now } : prev)
      setSelected(prev => prev === today ? now : prev)
    }
    const now = new Date()
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1).getTime()
    const timer = window.setTimeout(check, Math.max(1000, nextMidnight - now.getTime()))
    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', check)
    }
  }, [today, editingId])

  useEffect(() => {
    let live = true
    void Promise.all([loadCalendarEvents(), loadCountdownTarget(), loadCountdowns()]).then(([rows, saved, countdownRows]) => {
      if (!live) return
      setEvents(rows)
      setTarget(saved)
      setCountdowns(countdownRows)
      if (saved) setTargetForm({ title: saved.title, date: saved.date })
      setForm(prev => ({ ...prev, date: todayYmd() }))
    }).catch(() => { if (live) setError('读取校历失败') })
    return () => { live = false }
  }, [])

  const reload = async () => {
    const rows = await loadCalendarEvents()
    setEvents(rows)
    setToday(todayYmd())
    onChanged?.()
  }

  const UPCOMING_LIMIT = 1000
  const snapshot = useMemo(() => buildCountdownSnapshot(events, today, target), [events, today, target])
  const orderedCountdowns = useMemo(() => sortCountdowns(countdowns, today), [countdowns, today])
  const cells = useMemo(() => monthCells(month), [month])
  const selectedEvents = useMemo(() => eventsOnDate(events, selected), [events, selected])
  const upcoming = useMemo(() => upcomingEvents(events, today, UPCOMING_LIMIT), [events, today])
  const shownUpcoming = showAll ? upcoming : upcoming.slice(0, 6)
  const editingEvent = editingId ? events.find(event => event.id === editingId) ?? null : null

  const flash = (text: string) => {
    setMessage(text)
    setError('')
    window.setTimeout(() => setMessage(current => current === text ? '' : current), 3200)
  }

  const resetForm = (date = today) => {
    setEditingId(null)
    setForm({ ...EMPTY_FORM, date })
  }

  const submitEvent = async () => {
    setError('')
    if (!form.title.trim()) { setError('先写日程名称'); return }
    if (!isValidYmd(form.date)) { setError('选择正确的开始日期'); return }
    try {
      await saveCalendarEvent({
        ...form,
        kind: form.kind,
        id: editingEvent?.id,
        createdAt: editingEvent?.createdAt,
        sourceUid: editingEvent?.sourceUid,
      })
      const savedDate = form.date
      resetForm(savedDate)
      setMonth(monthOf(savedDate))
      setSelected(savedDate)
      await reload()
      flash(editingEvent ? '已保存修改' : '已添加日程')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败')
    }
  }

  const startEdit = (event: CalendarEvent) => {
    setEditingId(event.id)
    setForm({
      title: event.title,
      date: event.date,
      endDate: event.endDate ?? '',
      time: event.time ?? '',
      endTime: event.endTime ?? '',
      kind: event.kind,
      note: event.note ?? '',
    })
    setError('')
    setSelected(event.date)
    setMonth(monthOf(event.date))
  }

  const removeEvent = async (event: CalendarEvent) => {
    if (!(await askConfirm('删除日程', `删除「${event.title}」？删除后不能恢复。`))) return
    try {
      await deleteCalendarEvent(event.id)
      if (editingId === event.id) resetForm()
      await reload()
      flash('已删除')
    } catch {
      setError('删除日程失败，请重试')
    }
  }

  const importIcs = async (file: File) => {
    setBusy(true)
    setError('')
    try {
      const text = await file.text()
      const result = await importCalendarIcsText(text)
      setEvents(result.events)
      setToday(todayYmd())
      onChanged?.()
      const extra = result.errors.length ? `，${result.errors.length} 条格式有误` : ''
      const warning = result.warnings.length ? `，提示：${result.warnings[0]}${result.warnings.length > 1 ? ` 等 ${result.warnings.length} 条` : ''}` : ''
      flash(`导入 ${result.added} 条${result.skipped ? `，跳过重复 ${result.skipped} 条` : ''}${extra}${warning}`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '导入失败')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const exportIcs = async () => {
    setError('')
    try {
      const text = await exportCalendarIcsText()
      if (!events.length) { setError('还没有日程可以导出'); return }
      if (typeof document === 'undefined') return
      const fileName = `资料哭校历-${today}.ics`
      const blob = new Blob([text], { type: 'text/calendar;charset=utf-8' })
      const bridge = (window as unknown as {
        LibraryImport?: { beginExport: (name: string) => string; exportChunk: (id: string, data: string) => void; openExport: (id: string) => void }
      }).LibraryImport
      if (bridge) {
        // 手机上直接交给系统日历/WPS 打开或保存，避免 WebView 的 <a download> 无效
        const id = bridge.beginExport(fileName)
        if (!id) throw new Error('系统没有给导出分配临时文件')
        const chunkSize = 24576
        for (let offset = 0; offset < blob.size; offset += chunkSize) {
          const bytes = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer())
          bridge.exportChunk(id, btoa(String.fromCharCode(...bytes)))
        }
        bridge.openExport(id)
        flash('已生成 ICS，可选日历应用打开或保存')
        return
      }
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = fileName
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
      flash('已导出 ICS')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '导出失败')
    }
  }

  const saveTarget = async () => {
    setError('')
    if (!isValidYmd(targetForm.date)) { setError('倒计时日期格式应为 YYYY-MM-DD'); return }
    try {
      const next = { title: targetForm.title.trim() || '倒计时', date: targetForm.date }
      await saveCountdownTarget(next)
      setTarget(next)
      onChanged?.()
      flash('倒计时目标已保存')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败')
    }
  }

  const resetCountdownForm = () => {
    setEditingCountdownId(null)
    setCountdownForm({ title: '', date: '', repeat: 'none' })
  }

  const submitCountdown = async () => {
    setError('')
    try {
      const next = upsertCountdown(countdowns, {
        id: editingCountdownId ?? undefined,
        title: countdownForm.title,
        date: countdownForm.date,
        repeat: countdownForm.repeat,
      }, Date.now())
      await saveCountdowns(next)
      setCountdowns(next)
      const wasEditing = Boolean(editingCountdownId)
      resetCountdownForm()
      onChanged?.()
      flash(wasEditing ? '已保存倒数日修改' : '已添加倒数日')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存倒数日失败')
    }
  }

  const editCountdown = (item: CountdownItem) => {
    setEditingCountdownId(item.id)
    setCountdownForm({ title: item.title, date: item.date, repeat: item.repeat })
    setError('')
  }

  const deleteCountdown = async (item: CountdownItem) => {
    if (!(await askConfirm('删除倒数日', `删除「${item.title}」？删除后不能恢复。`))) return
    try {
      const next = removeCountdownItem(countdowns, item.id)
      await saveCountdowns(next)
      setCountdowns(next)
      if (editingCountdownId === item.id) resetCountdownForm()
      onChanged?.()
      flash('已删除倒数日')
    } catch {
      setError('删除倒数日失败，请重试')
    }
  }

  const pinCountdown = async (item: CountdownItem) => {
    try {
      const next = toggleCountdownPin(countdowns, item.id)
      await saveCountdowns(next)
      setCountdowns(next)
    } catch {
      setError('置顶失败，请重试')
    }
  }

  const clearTarget = async () => {
    try {
      await saveCountdownTarget(null)
      setTarget(null)
      setTargetForm({ title: '期末周', date: '' })
      onChanged?.()
      flash('已改为自动取最近日程')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败')
    }
  }

  const jumpToday = () => {
    const now = todayYmd()
    setToday(now)
    setSelected(now)
    setMonth(now.slice(0, 7))
  }

  return <section className="calendar-page">
    <div className="calendar-head">
      <div>
        <h1><CalendarDays size={20} />校历与倒计时</h1>
        <p>考试、放假、校历和自定义日程，本地日期计算，支持 ICS 导入导出与多个倒数日。</p>
      </div>
      <div className="calendar-head-actions">
        <input ref={fileRef} className="calendar-file" type="file" accept={IS_ANDROID ? '*/*' : ICS_ACCEPT}
          aria-label="选择 ICS 文件" onChange={event => { const file = event.target.files?.[0]; if (file) void importIcs(file) }} />
        <button type="button" className="button" disabled={busy} onClick={() => fileRef.current?.click()}><Upload size={15} />导入 ICS</button>
        <button type="button" className="button" disabled={!events.length} onClick={() => void exportIcs()}><Download size={15} />导出 ICS</button>
      </div>
    </div>

    {(message || error) && <div className={`calendar-notice${error ? ' is-error' : ''}`} role="status">{error || message}</div>}

    <div className="calendar-top">
      <div className="calendar-countdown">
        <span className="calendar-countdown-label">倒计时</span>
        {snapshot ? <>
          <b>{snapshot.title}</b>
          <div className="calendar-countdown-days">
            <strong>{snapshot.days}</strong>
            <span>{snapshot.label}<small>{snapshot.date} {weekdayLabel(snapshot.date)}</small></span>
          </div>
          <small>{target ? '手填目标' : '自动取最近日程'}</small>
        </> : <>
          <b>还没有日程</b>
          <p>添加一条考试/放假，或在右侧手动设一个倒计时目标。</p>
        </>}
      </div>

      <div className="calendar-target-card">
        <span className="calendar-countdown-label">手动倒计时目标</span>
        <div className="calendar-inline-form">
          <input value={targetForm.title} maxLength={24} placeholder="名称，如 考研初试" aria-label="倒计时名称"
            onChange={event => setTargetForm(prev => ({ ...prev, title: event.target.value }))} />
          <DateInput value={targetForm.date} ariaLabel="倒计时日期" placeholder="2026-12-18"
            onChange={value => setTargetForm(prev => ({ ...prev, date: value }))} />
        </div>
        <div className="calendar-card-actions">
          <button type="button" className="button button-primary" onClick={() => void saveTarget()}><Plus size={15} />保存目标</button>
          {target && <button type="button" className="button" onClick={() => void clearTarget()}>改成自动</button>}
          {targetForm.date && isValidYmd(targetForm.date) && <span className="calendar-hint">
            距目标 {Math.max(0, diffDays(todayYmd(), targetForm.date))} 天
          </span>}
        </div>
      </div>
    </div>

    <div className="calendar-countdowns-card">
      <div className="calendar-list-title"><b>倒数日</b><small>{countdowns.length ? `${countdowns.length} 个` : '考试 / 放假 / 纪念日'}</small></div>
      <div className="calendar-countdown-add">
        <input value={countdownForm.title} maxLength={24} placeholder="名称，如 四六级考试" aria-label="倒数日名称"
          onChange={event => setCountdownForm(prev => ({ ...prev, title: event.target.value }))} />
        <DateInput value={countdownForm.date} ariaLabel="倒数日日期" placeholder="2026-12-26"
          onChange={value => setCountdownForm(prev => ({ ...prev, date: value }))} />
        <label className="calendar-repeat-toggle">
          <input type="checkbox" checked={countdownForm.repeat === 'yearly'}
            onChange={event => setCountdownForm(prev => ({ ...prev, repeat: event.target.checked ? 'yearly' : 'none' }))} />
          <span>每年重复</span>
        </label>
        <button type="button" className="button button-primary" onClick={() => void submitCountdown()}><Plus size={15} />{editingCountdownId ? '保存修改' : '添加'}</button>
        {editingCountdownId && <button type="button" className="button" onClick={resetCountdownForm}>取消</button>}
      </div>
      {orderedCountdowns.length === 0
        ? <p className="calendar-empty-line">还没有倒数日。考试、放假、生日都能倒着数。</p>
        : <div className="calendar-countdown-grid">
          {orderedCountdowns.map(item => {
            const days = countdownDays(item, today)
            const targetDate = nextCountdownDate(item, today)
            return <article key={item.id} data-countdown-id={item.id}
              className={`calendar-countdown-item${item.pinned ? ' is-pinned' : ''}${days === 0 ? ' is-today' : ''}${days < 0 ? ' is-past' : ''}`}>
              <div className="calendar-countdown-item-head">
                <b>{item.title}</b>
                {item.pinned && <span className="calendar-pin-tag">置顶</span>}
              </div>
              <div className="calendar-countdown-item-days">
                {days === 0
                  ? <strong className="is-today-text">就是今天</strong>
                  : <><strong>{Math.abs(days)}</strong><span>{days > 0 ? '天后' : '天前已过'}</span></>}
              </div>
              <small>{targetDate} {weekdayLabel(targetDate)}{item.repeat === 'yearly' ? ' · 每年重复' : ''}</small>
              <div className="calendar-countdown-item-actions">
                <button type="button" className={`calendar-icon-button${item.pinned ? ' is-pinned' : ''}`} aria-pressed={item.pinned}
                  aria-label={item.pinned ? `取消置顶 ${item.title}` : `置顶 ${item.title}`} onClick={() => void pinCountdown(item)}><Pin size={14} /></button>
                <button type="button" className="calendar-icon-button" aria-label={`编辑倒数日 ${item.title}`} onClick={() => editCountdown(item)}><Pencil size={14} /></button>
                <button type="button" className="calendar-icon-button is-danger" aria-label={`删除倒数日 ${item.title}`} onClick={() => void deleteCountdown(item)}><Trash2 size={14} /></button>
              </div>
            </article>
          })}
        </div>}
    </div>

    <div className="calendar-layout">
      <div className="calendar-month-card">
        <div className="calendar-month-bar">
          <button type="button" className="calendar-icon-button" aria-label="上个月" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={18} /></button>
          <b>{month.slice(0, 4)} 年 {Number(month.slice(5, 7))} 月</b>
          <div className="calendar-month-actions">
            <button type="button" className="calendar-today-button" onClick={jumpToday}>今天</button>
            <button type="button" className="calendar-icon-button" aria-label="下个月" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={18} /></button>
          </div>
        </div>
        <div className="calendar-weekdays">
          {['日', '一', '二', '三', '四', '五', '六'].map(day => <span key={day}>{day}</span>)}
        </div>
        <div className="calendar-grid">
          {cells.map((ymd, index) => {
            const day = ymd ? Number(ymd.slice(8, 10)) : ''
            const inMonth = Boolean(ymd) && monthOf(ymd) === month
            const dayEvents = ymd ? events.filter(event => event.date <= ymd && (event.endDate || event.date) >= ymd) : []
            return <button type="button" key={`${ymd}-${index}`} disabled={!ymd}
              className={`calendar-cell${ymd === today ? ' is-today' : ''}${ymd === selected ? ' is-selected' : ''}${inMonth ? '' : ' is-out'}`}
              aria-label={ymd ? `${ymd}${dayEvents.length ? `，${dayEvents.length} 条日程` : ''}` : '空白'} aria-pressed={ymd === selected}
              onClick={() => { if (ymd) { setSelected(ymd); setForm(prev => ({ ...prev, date: ymd })) } }}>
              <span>{day}</span>
              {dayEvents.length > 0 && <i className="calendar-dots">
                {dayEvents.slice(0, 3).map(event => <b key={event.id} className={`kind-${event.kind}`} />)}
              </i>}
            </button>
          })}
        </div>
        <div className="calendar-selected-list">
          <div className="calendar-list-title">
            <b>{selected} {weekdayLabel(selected)}</b>
            <small>{selectedEvents.length ? `${selectedEvents.length} 条` : '当天没有日程'}</small>
          </div>
          {selectedEvents.map(event => <div key={event.id} className={`calendar-event-row kind-${event.kind}`}>
            <span className="calendar-kind-tag">{EVENT_KIND_LABELS[event.kind]}</span>
            <div>
              <b>{event.title}</b>
              <small>{eventDateRange(event)} · {event.time ? `${event.time}${event.endTime ? `–${event.endTime}` : ''}` : '全天'}{event.note ? ` · ${event.note}` : ''}</small>
            </div>
            <button type="button" className="calendar-icon-button" aria-label={`编辑 ${event.title}`} onClick={() => startEdit(event)}><Pencil size={15} /></button>
            <button type="button" className="calendar-icon-button is-danger" aria-label={`删除 ${event.title}`} onClick={() => void removeEvent(event)}><Trash2 size={15} /></button>
          </div>)}
        </div>
      </div>

      <div className="calendar-side">
        <div className="calendar-form-card">
          <span className="calendar-list-title"><b>{editingEvent ? '编辑日程' : '添加日程'}</b></span>
          <label>名称<input value={form.title} maxLength={60} placeholder="如 水生生物学期末考试"
            onChange={event => setForm(prev => ({ ...prev, title: event.target.value }))} /></label>
          <div className="calendar-form-row">
            <label>开始日期<DateInput value={form.date} ariaLabel="开始日期" onChange={value => setForm(prev => ({ ...prev, date: value }))} /></label>
            <label>结束日期（可选）<DateInput value={form.endDate} ariaLabel="结束日期" onChange={value => setForm(prev => ({ ...prev, endDate: value }))} /></label>
          </div>
          <div className="calendar-form-row">
            <label>开始时间（可选）<input type="time" value={form.time} onChange={event => setForm(prev => ({ ...prev, time: event.target.value }))} /></label>
            <label>结束时间（可选）<input type="time" value={form.endTime} min={form.time}
              onChange={event => setForm(prev => ({ ...prev, endTime: event.target.value }))} /></label>
          </div>
          <div className="calendar-form-row">
            <label>类型<select value={form.kind} onChange={event => setForm(prev => ({ ...prev, kind: event.target.value as CalendarEventKind }))}>
              {(Object.keys(EVENT_KIND_LABELS) as CalendarEventKind[]).map(kind => <option key={kind} value={kind}>{EVENT_KIND_LABELS[kind]}</option>)}
            </select></label>
            <label>备注（可选）<input value={form.note} maxLength={120} placeholder="考场、范围…"
              onChange={event => setForm(prev => ({ ...prev, note: event.target.value }))} /></label>
          </div>
          <div className="calendar-form-actions">
            <button type="button" className="button button-primary calendar-submit" onClick={() => void submitEvent()}><Plus size={16} />{editingEvent ? '保存修改' : '添加日程'}</button>
            {editingEvent && <button type="button" className="button" onClick={() => resetForm()}>取消编辑</button>}
          </div>
        </div>

        <div className="calendar-upcoming-card">
          <div className="calendar-list-title"><b>接下来</b><small>{upcoming.length >= UPCOMING_LIMIT ? `仅展示前 ${UPCOMING_LIMIT} 条` : `${upcoming.length} 条`}</small></div>
          {shownUpcoming.length === 0 && <p className="calendar-empty-line">今天起没有待办日程。</p>}
          {shownUpcoming.map(event => {
            const days = diffDays(today, event.date)
            return <div key={event.id} className="calendar-upcoming-row">
              <button type="button" className="calendar-upcoming-main" onClick={() => { setSelected(event.date); setMonth(monthOf(event.date)) }}>
                <span className={`calendar-kind-tag kind-${event.kind}`}>{EVENT_KIND_LABELS[event.kind]}</span>
                <b>{event.title}</b>
                <small>{eventDateRange(event)} {weekdayLabel(event.date)} · {event.time || '全天'}</small>
              </button>
              <span className="calendar-days-badge">{days < 0 ? '进行中' : days === 0 ? '今天' : `${days} 天`}</span>
            </div>
          })}
          {upcoming.length > 6 && <button type="button" className="calendar-more-button" onClick={() => setShowAll(value => !value)}>
            {showAll ? '收起' : `查看全部 ${upcoming.length} 条`}
          </button>}
          {upcoming.length >= UPCOMING_LIMIT && <p className="calendar-empty-line">日程较多，仅展示前 {UPCOMING_LIMIT} 条；导出 ICS 可查看完整列表。</p>}
        </div>

        <details className="calendar-help">
          <summary>ICS 说明</summary>
          <p>从教务/手机日历导出的 .ics 可直接导入；同一份重复导入按 UID 去重。导出的 ICS 可再导回手机系统日历。课表页的课程 ICS 导入不受影响。</p>
        </details>
      </div>
    </div>
  </section>
}