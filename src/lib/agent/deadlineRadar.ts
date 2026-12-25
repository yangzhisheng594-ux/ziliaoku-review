/**
 * 4.0 Personal Agent — Deadline 雷达（纯逻辑，跨平台/组件/单测共用）。
 * 聚合考试、待办、校历倒数日、自定义截止、课醒识别的作业/考试截止、复习到期，统一风险分级与排序。
 */

export type RadarSource = 'exam' | 'todo' | 'countdown' | 'review' | 'keqing' | 'custom'
export type RadarRisk = 'critical' | 'high' | 'medium' | 'low'

export type RadarItem = {
  id: string
  source: RadarSource
  refId: string
  title: string
  dueDate: string
  /** 当天 0 点起的分钟数（考试精确到时间，其他默认 23:59 截止或 09:00 事项） */
  dueMinutes: number
  dueAt: number
  daysLeft: number
  overdue: boolean
  risk: RadarRisk
  location?: string
  note?: string
}

export type CustomDeadline = {
  id: string
  title: string
  date: string
  time?: string
  course?: string
  note?: string
  done?: boolean
  createdAt: number
}

export type RadarInputs = {
  exams: { id: string; title: string; date: string; time?: string; location?: string }[]
  todos: { id: string; title: string; due?: string; done: boolean }[]
  countdowns: { id: string; title: string; date: string }[]
  custom: CustomDeadline[]
  keqing: { id: string; title: string; dueDate: string; handled?: boolean | null }[]
  reviewDueCount: number
}

const DAY_MS = 86_400_000

export function ymdToLocalDate(ymd: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!match) return null
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  const date = new Date(year, month - 1, day, 0, 0, 0, 0)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date
}

export function ymdFromLocalDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function calendarDaysBetween(from: Date, toYmd: string): number {
  const target = ymdToLocalDate(toYmd)
  if (!target) return 0
  const base = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  return Math.round((target.getTime() - base.getTime()) / DAY_MS)
}

function parseTimeMinutes(time: string | undefined, fallback: number): number {
  if (!time) return fallback
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!match) return fallback
  const hour = Number(match[1]), minute = Number(match[2])
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return fallback
  return hour * 60 + minute
}

function riskOf(daysLeft: number, overdue: boolean): RadarRisk {
  if (overdue || daysLeft <= 0) return 'critical'
  if (daysLeft <= 2) return 'high'
  if (daysLeft <= 7) return 'medium'
  return 'low'
}

export function buildDeadlineRadar(inputs: RadarInputs, now = new Date(), horizonDays = 45): RadarItem[] {
  const items: RadarItem[] = []

  const push = (item: Omit<RadarItem, 'dueAt' | 'daysLeft' | 'overdue' | 'risk' | 'dueMinutes'> & { fallbackMinutes: number }) => {
    const base = ymdToLocalDate(item.dueDate)
    if (!base) return
    const dueAt = base.getTime() + item.fallbackMinutes * 60_000
    const daysLeft = calendarDaysBetween(now, item.dueDate)
    const overdue = daysLeft < 0 || (daysLeft === 0 && dueAt < now.getTime() && item.fallbackMinutes !== 23 * 60 + 59)
    if (daysLeft > horizonDays) return
    items.push({
      id: item.id,
      source: item.source,
      refId: item.refId,
      title: item.title,
      dueDate: item.dueDate,
      dueMinutes: item.fallbackMinutes,
      dueAt,
      daysLeft,
      overdue,
      risk: riskOf(daysLeft, overdue),
      location: item.location,
      note: item.note,
    })
  }

  for (const exam of inputs.exams) {
    const mins = parseTimeMinutes(exam.time, 9 * 60)
    push({
      id: `exam-${exam.id}`, source: 'exam', refId: exam.id,
      title: `考试：${exam.title}`, dueDate: exam.date, location: exam.location,
      note: exam.time ? `${exam.time} 开考` : undefined, fallbackMinutes: mins,
    })
  }

  for (const todo of inputs.todos) {
    if (todo.done || !todo.due) continue
    push({
      id: `todo-${todo.id}`, source: 'todo', refId: todo.id,
      title: `待办：${todo.title}`, dueDate: todo.due, fallbackMinutes: 23 * 60 + 59,
    })
  }

  for (const cd of inputs.countdowns) {
    // 校历固定事件（校运会/放假等）也纳入远期倒数参考；过期不重复提醒
    push({
      id: `cd-${cd.id}`, source: 'countdown', refId: cd.id,
      title: `倒数：${cd.title}`, dueDate: cd.date, fallbackMinutes: 9 * 60,
    })
  }

  for (const custom of inputs.custom) {
    if (custom.done) continue
    push({
      id: `custom-${custom.id}`, source: 'custom', refId: custom.id,
      title: custom.title, dueDate: custom.date, note: custom.course || custom.note,
      fallbackMinutes: parseTimeMinutes(custom.time, 23 * 60 + 59),
    })
  }

  for (const kq of inputs.keqing) {
    if (kq.handled || !kq.dueDate) continue
    const cleanTitle = kq.title.replace(/^[^：:]*[：:]/, '').trim()
    const isExam = /考试|测验|期中考|期末考/.test(kq.title)
    // 同日且同名（前 4 个字一致）的考试已在考试列表里则不重复出
    if (inputs.exams.some(exam => exam.date === kq.dueDate && (exam.title.includes(cleanTitle.slice(0, 4)) || kq.title.includes(exam.title)))) continue
    push({
      id: `keqing-${kq.id}`, source: 'keqing', refId: kq.id,
      title: `课醒：${kq.title}`, dueDate: kq.dueDate,
      fallbackMinutes: isExam ? 9 * 60 : 23 * 60 + 59,
    })
  }

  if (inputs.reviewDueCount > 0) {
    const today = ymdFromLocalDate(now)
    push({
      id: 'review-due', source: 'review', refId: 'review-due',
      title: `复习到期 ${inputs.reviewDueCount} 题`, dueDate: today, fallbackMinutes: 23 * 60 + 59,
    })
  }

  return items.sort((a, b) => (a.dueAt - b.dueAt) || (a.title.localeCompare(b.title, 'zh-CN')))
}

export type RadarSummary = {
  total: number
  critical: number
  high: number
  medium: number
  low: number
  overdue: number
  next7Days: number
}

export function summarizeRadar(items: RadarItem[]): RadarSummary {
  const summary: RadarSummary = { total: items.length, critical: 0, high: 0, medium: 0, low: 0, overdue: 0, next7Days: 0 }
  for (const item of items) {
    summary[item.risk] += 1
    if (item.overdue) summary.overdue += 1
    if (item.daysLeft >= 0 && item.daysLeft <= 7) summary.next7Days += 1
  }
  return summary
}

export function formatDaysLeft(item: Pick<RadarItem, 'daysLeft' | 'overdue'>): string {
  if (item.daysLeft < 0) return `已逾期 ${Math.abs(item.daysLeft)} 天`
  if (item.daysLeft === 0) return item.overdue ? '今日已到点' : '今天'
  if (item.daysLeft === 1) return '明天'
  if (item.daysLeft === 2) return '后天'
  return `剩 ${item.daysLeft} 天`
}

export function radarRiskLabel(risk: RadarRisk): string {
  return risk === 'critical' ? '紧急' : risk === 'high' ? '临近' : risk === 'medium' ? '一周内' : '宽裕'
}

export const RADAR_SOURCE_LABELS: Record<RadarSource, string> = {
  exam: '考试', todo: '待办', countdown: '倒数日', review: '复习', keqing: '课醒', custom: '自定义',
}

export function morningBriefingText(
  radar: RadarItem[],
  todayCourses: { name: string; startSlot: number; endSlot: number; room: string }[],
  reviewDueCount: number,
  now = new Date(),
): string {
  const dateStr = `${now.getMonth() + 1}月${now.getDate()}日`
  const lines: string[] = [`早报 · ${dateStr}`]
  if (todayCourses.length) {
    const first = todayCourses[0]
    lines.push(`今日 ${todayCourses.length} 节课，首节「${first.name}」第 ${first.startSlot}-${first.endSlot} 节${first.room ? `（${first.room}）` : ''}`)
  } else {
    lines.push('今天课表无课')
  }
  const top = radar.filter(item => item.risk !== 'low').slice(0, 4)
  if (top.length) {
    lines.push(`临近事项：${top.map(item => `${item.title.replace(/^[^：:]+[：:]/, '')}（${formatDaysLeft(item)}）`).join('、')}`)
  } else {
    lines.push('未来几天没有紧急截止事项')
  }
  if (reviewDueCount > 0) lines.push(`还有 ${reviewDueCount} 道复习题到期，碎片时间刷一组吧`)
  return lines.join('\n')
}
