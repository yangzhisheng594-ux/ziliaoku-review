/**
 * 手动添课页：从课表空白格点出的加号进来。
 *
 * 结构参照《狮山有你》的「手动添课」，颜色回到资料哭主题：
 * 纯白顶栏、单一强调蓝、hairline 分隔，不用绿色渐变。
 * 我们只多一行「课程资料」，选的文件在保存课程后直接导入这门课的资料夹。
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, FileText, Plus, Trash2, X } from 'lucide-react'
import { DEFAULT_SLOTS, WEEKDAY_LABELS, parseWeeks } from './lib/timetable'
import { PICKER_ACCEPT } from './lib/filetypes'
import { askConfirm } from './lib/uiConfirm'
import './AddCoursePage.css'

export type CourseSegment = { weekday: number; startSlot: number; endSlot: number }

export type AddCourseValues = {
  name: string
  teacher: string
  room: string
  weeks: string
  segments: CourseSegment[]
  files: File[]
}

type Props = {
  initial: CourseSegment
  week: number
  /** 新建课程时预填的周次；空字符串表示「每周都上」 */
  defaultWeeks?: string
  onBack: () => void
  onSave: (values: AddCourseValues) => void
}

const slotText = (segment: CourseSegment) => {
  const from = Math.min(segment.startSlot, segment.endSlot)
  const to = Math.max(segment.startSlot, segment.endSlot)
  return from === to
    ? `周${WEEKDAY_LABELS[segment.weekday - 1]}，第${from}节`
    : `周${WEEKDAY_LABELS[segment.weekday - 1]}，第${from}–${to}节`
}

const cleanWeekText = (value: string) => {
  const text = value.trim()
  if (!text) return '每周'
  return text.endsWith('周') ? text : `${text}周`
}

export function AddCoursePage({ initial, week, defaultWeeks, onBack, onSave }: Props) {
  const [name, setName] = useState('')
  const [teacher, setTeacher] = useState('')
  const [room, setRoom] = useState('')
  // 顶部「+」新建的课默认每周都上；只在某一周的空白格加课，才预填那一周
  const [weeks, setWeeks] = useState(defaultWeeks ?? String(week))
  const [segments, setSegments] = useState<CourseSegment[]>([{ ...initial }])
  const [files, setFiles] = useState<File[]>([])
  const [sheet, setSheet] = useState<'time' | 'weeks' | null>(null)
  const [weekError, setWeekError] = useState(false)
  const [activeSegment, setActiveSegment] = useState(0)
  const [timeDraft, setTimeDraft] = useState<CourseSegment>({ ...initial })
  const [weekDraft, setWeekDraft] = useState('')
  const materialRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  // 安卓实体返回键 / Esc：先关这一页，别直接退回书架或退出。
  useEffect(() => {
    const back = (event: Event) => {
      event.preventDefault()
      onBack()
    }
    window.addEventListener('library-back', back)
    return () => window.removeEventListener('library-back', back)
  }, [onBack])

  const openTime = (index: number) => {
    setActiveSegment(index)
    setTimeDraft({ ...segments[index] })
    setSheet('time')
  }

  const confirmTime = () => {
    const from = Math.min(timeDraft.startSlot, timeDraft.endSlot)
    const to = Math.max(timeDraft.startSlot, timeDraft.endSlot)
    setSegments(current => current.map((item, index) => index === activeSegment ? { weekday: timeDraft.weekday, startSlot: from, endSlot: to } : item))
    setSheet(null)
  }

  const addOtherTime = () => {
    const base = segments[0] ?? initial
    const next: CourseSegment = { weekday: base.weekday, startSlot: 1, endSlot: 2 }
    setSegments(current => [...current, next])
    setActiveSegment(segments.length)
    setTimeDraft(next)
    setSheet('time')
  }

  const removeSegment = (index: number) => {
    if (segments.length <= 1) return
    setSegments(current => current.filter((_, item) => item !== index))
  }

  const openWeeks = () => {
    setWeekDraft(weeks)
    setWeekError(false)
    setSheet('weeks')
  }

  const confirmWeeks = () => {
    const text = weekDraft.trim()
    if (text && !parseWeeks(text)) {
      setWeekError(true)
      return
    }
    setWeeks(text)
    setWeekError(false)
    setSheet(null)
  }

  const addFiles = (next: File[]) => {
    if (!next.length) return
    setFiles(current => {
      const names = new Set(current.map(file => `${file.name}-${file.size}`))
      return [...current, ...next.filter(file => !names.has(`${file.name}-${file.size}`))]
    })
  }

  const submit = () => {
    if (!name.trim()) {
      nameRef.current?.focus()
      return
    }
    onSave({
      name: name.trim(),
      teacher: teacher.trim(),
      room: room.trim(),
      weeks: weeks.trim(),
      segments,
      files,
    })
  }

  return createPortal(<div className="addp">
    <header className="addp-head">
      <button type="button" className="addp-back" onClick={onBack} aria-label="返回课表"><ChevronLeft size={22} />返回</button>
      <b>手动添课</b>
    </header>

    <div className="addp-body">
      <div className="addp-card addp-name">
        <span>课程名</span>
        <input ref={nameRef} value={name} placeholder="未填写" maxLength={60} aria-label="课程名称" onChange={event => setName(event.target.value)} />
      </div>

      <div className="addp-card">
        <div className="addp-row">
          <span>教室</span>
          <input value={room} placeholder="未填写" maxLength={40} aria-label="教室" onChange={event => setRoom(event.target.value)} />
          <button type="button" className="addp-trash" aria-label="清空教室" onClick={() => setRoom('')}><Trash2 size={18} /></button>
        </div>
        <div className="addp-row">
          <span>教师</span>
          <input value={teacher} placeholder="未填写" maxLength={40} aria-label="教师" onChange={event => setTeacher(event.target.value)} />
          <em>(可不填)</em>
        </div>
        <button type="button" className="addp-row addp-link" onClick={openWeeks}>
          <span>周数</span>
          <b>{cleanWeekText(weeks)}</b>
        </button>
        {segments.map((segment, index) => <div className="addp-row addp-seg" key={`${segment.weekday}-${segment.startSlot}-${segment.endSlot}-${index}`}>
          <span>{index === 0 ? '节数' : ''}</span>
          <button type="button" className="addp-seg-value" onClick={() => openTime(index)}>
            {slotText(segment)}
            <ChevronRight size={19} />
          </button>
          {segments.length > 1 && <button type="button" className="addp-trash" aria-label="删除这个时间段" onClick={() => void askConfirm('删除这个时间段', '保存后只保留剩下的时间段。', '删除').then(ok => { if (ok) removeSegment(index) })}><Trash2 size={18} /></button>}
        </div>)}
        <button type="button" className="addp-row addp-material" onClick={() => materialRef.current?.click()}>
          <span>课程课件</span>
          <b>{files.length ? `已选 ${files.length} 个` : '从手机里面导入文件'}</b>
          <Plus size={19} />
        </button>
        {files.length > 0 && <div className="addp-files">
          {files.map((file, index) => <div className="addp-file" key={`${file.name}-${file.size}-${index}`}>
            <FileText size={15} />
            <span>{file.name}</span>
            <button type="button" aria-label={`移除 ${file.name}`} onClick={() => setFiles(current => current.filter((_, item) => item !== index))}><X size={14} /></button>
          </div>)}
        </div>}
      </div>
      <input ref={materialRef} className="addp-file-input" type="file" multiple
        accept={PICKER_ACCEPT}
        onChange={event => {
          const selected = Array.from(event.target.files ?? [])
          event.target.value = ''
          addFiles(selected)
        }} />
    </div>

    <footer className="addp-foot">
      <button type="button" className="addp-other" onClick={addOtherTime}>添加其它时间段</button>
      <button type="button" className="addp-save" onClick={submit}>保存</button>
    </footer>

    {sheet && <div className="addp-mask" onClick={() => setSheet(null)}>
      <div className="addp-sheet" onClick={event => event.stopPropagation()}>
        {sheet === 'time' ? <>
          <header><b>选择节数</b><button type="button" onClick={() => setSheet(null)}>取消</button></header>
          <div className="addp-picker">
            <label><span>星期</span><select value={timeDraft.weekday} onChange={event => setTimeDraft({ ...timeDraft, weekday: Number(event.target.value) })}>
              {WEEKDAY_LABELS.map((label, index) => <option key={label} value={index + 1}>周{label}</option>)}
            </select></label>
            <label><span>开始</span><select value={timeDraft.startSlot} onChange={event => {
              const startSlot = Number(event.target.value)
              setTimeDraft({ ...timeDraft, startSlot, endSlot: Math.max(startSlot, timeDraft.endSlot) })
            }}>
              {DEFAULT_SLOTS.map(item => <option key={item.slot} value={item.slot}>第 {item.slot} 节</option>)}
            </select></label>
            <label><span>结束</span><select value={timeDraft.endSlot} onChange={event => {
              const endSlot = Number(event.target.value)
              setTimeDraft({ ...timeDraft, endSlot, startSlot: Math.min(endSlot, timeDraft.startSlot) })
            }}>
              {DEFAULT_SLOTS.map(item => <option key={item.slot} value={item.slot}>第 {item.slot} 节</option>)}
            </select></label>
          </div>
          <button type="button" className="addp-confirm" onClick={confirmTime}>确定</button>
        </> : <>
          <header><b>上课周数</b><button type="button" onClick={() => setSheet(null)}>取消</button></header>
          <input className="addp-week-input" value={weekDraft} placeholder="如 15 或 1-16" maxLength={40} aria-label="上课周数" onChange={event => setWeekDraft(event.target.value)} />
          {weekError && <p className="addp-week-error">周数格式不对，填 15 或 1-16 这种。</p>}
          <button type="button" className="addp-confirm" onClick={confirmWeeks}>确定</button>
        </>}
      </div>
    </div>}
  </div>, document.body)
}
