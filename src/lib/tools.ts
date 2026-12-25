/**
 * 学习工具（1.5.0）：待办清单、成绩加权绩点、学习计时与补录。
 *
 * 全部只存本机（safeStorage），不登录、不联网、不代替教务系统做官方结论。
 */
import { readJson, writeJson } from './safeStorage'
import { diffDays, isValidYmd, todayYmd } from './schoolCalendar'
import { newId } from './ids'

// ---------------- 待办清单（B3 精简版） ----------------

export type TodoItem = {
  id: string
  title: string
  due?: string
  done: boolean
  createdAt: number
  doneAt?: number
}

export const TODO_TITLE_MAX = 60
export const TODO_MAX = 200
const TODO_KEY = 'ziliaoku-todos-v1'

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function cleanDue(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return undefined
  return isValidYmd(text) ? text : undefined
}

export function sanitizeTodos(raw: unknown): TodoItem[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: TodoItem[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    const title = cleanText(row.title, TODO_TITLE_MAX)
    if (!id || !title || seen.has(id)) continue
    const rawDue = typeof row.due === 'string' ? row.due.trim() : ''
    if (rawDue && !isValidYmd(rawDue)) continue
    seen.add(id)
    const item: TodoItem = {
      id,
      title,
      done: row.done === true,
      createdAt: typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? row.createdAt : Date.now(),
    }
    const due = cleanDue(row.due)
    if (due) item.due = due
    if (item.done && typeof row.doneAt === 'number' && Number.isFinite(row.doneAt)) item.doneAt = row.doneAt
    result.push(item)
    if (result.length >= TODO_MAX) break
  }
  return result
}

export function loadTodos(): TodoItem[] {
  return sanitizeTodos(readJson<unknown>(TODO_KEY, []))
}

export function saveTodos(items: TodoItem[]): boolean {
  return writeJson(TODO_KEY, items)
}

export type TodoInput = { title: string; due?: string }

function validateTodoInput(input: TodoInput): { title: string; due?: string } {
  const title = cleanText(input.title, TODO_TITLE_MAX)
  if (!title) throw new Error('先写待办内容')
  const rawDue = typeof input.due === 'string' ? input.due.trim() : ''
  if (rawDue && !isValidYmd(rawDue)) throw new Error('日期格式应为 YYYY-MM-DD')
  return rawDue ? { title, due: rawDue } : { title }
}

export function addTodo(items: TodoItem[], input: TodoInput, now = Date.now()): TodoItem[] {
  const clean = validateTodoInput(input)
  if (items.length >= TODO_MAX) throw new Error(`待办最多存 ${TODO_MAX} 条`)
  const item: TodoItem = {
    id: newId('todo-'),
    title: clean.title,
    done: false,
    createdAt: now,
  }
  if (clean.due) item.due = clean.due
  return [item, ...items]
}

export function updateTodo(items: TodoItem[], id: string, input: TodoInput): TodoItem[] {
  const clean = validateTodoInput(input)
  return items.map(item => {
    if (item.id !== id) return item
    const next: TodoItem = { ...item, title: clean.title }
    if (clean.due) next.due = clean.due
    else delete next.due
    return next
  })
}

export function toggleTodo(items: TodoItem[], id: string, now = Date.now()): TodoItem[] {
  return items.map(item => {
    if (item.id !== id) return item
    if (item.done) {
      const next = { ...item, done: false }
      delete next.doneAt
      return next
    }
    return { ...item, done: true, doneAt: now }
  })
}

export function removeTodo(items: TodoItem[], id: string): TodoItem[] {
  return items.filter(item => item.id !== id)
}

export function sortTodos(items: TodoItem[], today: string): TodoItem[] {
  return [...items].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1
    if (a.done) return (b.doneAt ?? b.createdAt) - (a.doneAt ?? a.createdAt)
    if (a.due && b.due && a.due !== b.due) return a.due < b.due ? -1 : 1
    if (Boolean(a.due) !== Boolean(b.due)) return a.due ? -1 : 1
    if (a.due && b.due && a.due === today) return a.createdAt - b.createdAt
    return a.createdAt - b.createdAt
  })
}

export function todoDueLabel(item: Pick<TodoItem, 'due' | 'done'>, today: string): string {
  if (!item.due) return ''
  const days = diffDays(today, item.due)
  if (days === 0) return '今天'
  if (days > 0) return `${days} 天后`
  return item.done ? `${-days} 天前完成` : `${-days} 天前已过`
}

// ---------------- 成绩与加权绩点（A11 离线） ----------------

export type GpaScale = 4 | 5

export type CourseGrade = {
  id: string
  name: string
  credits: number
  score: number
  required: boolean
  createdAt: number
}

export const COURSE_MAX = 100
const GRADES_KEY = 'ziliaoku-grades-v1'

/** 常见 4.0 分段（多校通用近似）；5.0 为 (分数-50)/10。只用于本机估算，以本校教务规则为准。 */
export function scoreToGpa(score: number, scale: GpaScale): number {
  const clamped = Math.max(0, Math.min(100, score))
  if (scale === 5) return clamped >= 60 ? Math.min(5, (clamped - 50) / 10) : 0
  if (clamped >= 90) return 4
  if (clamped >= 85) return 3.7
  if (clamped >= 82) return 3.3
  if (clamped >= 78) return 3
  if (clamped >= 75) return 2.7
  if (clamped >= 72) return 2.3
  if (clamped >= 68) return 2
  if (clamped >= 64) return 1.5
  if (clamped >= 60) return 1
  return 0
}

export function sanitizeCourses(raw: unknown): CourseGrade[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: CourseGrade[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    const name = cleanText(row.name, 40)
    const credits = typeof row.credits === 'number' ? row.credits : NaN
    const score = typeof row.score === 'number' ? row.score : NaN
    if (!id || !name || seen.has(id)) continue
    if (!Number.isFinite(credits) || credits < 0.5 || credits > 20) continue
    if (!Number.isFinite(score) || score < 0 || score > 100) continue
    seen.add(id)
    result.push({
      id,
      name,
      credits,
      score,
      required: row.required !== false,
      createdAt: typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? row.createdAt : Date.now(),
    })
    if (result.length >= COURSE_MAX) break
  }
  return result
}

export function loadCourses(): CourseGrade[] {
  return sanitizeCourses(readJson<unknown>(GRADES_KEY, []))
}

export function saveCourses(items: CourseGrade[]): boolean {
  return writeJson(GRADES_KEY, items)
}

export type CourseInput = { id?: string; name: string; credits: number | string; score: number | string; required: boolean }

function parseNumber(value: number | string): number {
  if (typeof value === 'number') return value
  const trimmed = value.trim()
  return trimmed ? Number(trimmed) : NaN
}

export function upsertCourse(items: CourseGrade[], input: CourseInput, now = Date.now()): CourseGrade[] {
  const name = cleanText(input.name, 40)
  if (!name) throw new Error('先写课程名称')
  const credits = parseNumber(input.credits)
  if (!Number.isFinite(credits) || credits < 0.5 || credits > 20) throw new Error('学分应在 0.5 到 20 之间')
  const score = parseNumber(input.score)
  if (!Number.isFinite(score) || score < 0 || score > 100) throw new Error('成绩应在 0 到 100 之间')
  const existingIndex = input.id ? items.findIndex(item => item.id === input.id) : -1
  if (existingIndex >= 0) {
    return items.map((item, index) => index === existingIndex
      ? { ...item, name, credits, score, required: input.required }
      : item)
  }
  if (items.length >= COURSE_MAX) throw new Error(`成绩最多存 ${COURSE_MAX} 门`)
  return [{ id: newId('grade-'), name, credits, score, required: input.required, createdAt: now }, ...items]
}

export function removeCourse(items: CourseGrade[], id: string): CourseGrade[] {
  return items.filter(item => item.id !== id)
}

export type GpaSummary = {
  credits: number
  weightedAverage: number | null
  gpa: number | null
  requiredCredits: number
  requiredGpa: number | null
}

const round2 = (value: number) => Math.round(value * 100) / 100

export function gpaSummary(items: CourseGrade[], scale: GpaScale): GpaSummary {
  const credits = items.reduce((sum, item) => sum + item.credits, 0)
  const required = items.filter(item => item.required)
  const requiredCredits = required.reduce((sum, item) => sum + item.credits, 0)
  if (credits <= 0) return { credits: 0, weightedAverage: null, gpa: null, requiredCredits: 0, requiredGpa: null }
  const weightedAverage = items.reduce((sum, item) => sum + item.credits * item.score, 0) / credits
  const gpa = items.reduce((sum, item) => sum + item.credits * scoreToGpa(item.score, scale), 0) / credits
  const requiredGpa = requiredCredits > 0
    ? required.reduce((sum, item) => sum + item.credits * scoreToGpa(item.score, scale), 0) / requiredCredits
    : null
  return {
    credits: round2(credits),
    weightedAverage: round2(weightedAverage),
    gpa: round2(gpa),
    requiredCredits: round2(requiredCredits),
    requiredGpa: requiredGpa === null ? null : round2(requiredGpa),
  }
}

// ---------------- 学习计时与补录（B4 精简版） ----------------

export type StudySession = {
  id: string
  subject: string
  seconds: number
  date: string
  createdAt: number
}

export const STUDY_SUBJECT_MAX = 30
export const STUDY_MINUTES_MAX = 600
export const STUDY_MAX = 500
const STUDY_KEY = 'ziliaoku-study-sessions-v1'

export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

export function sanitizeSessions(raw: unknown): StudySession[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: StudySession[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    const subject = cleanText(row.subject, STUDY_SUBJECT_MAX)
    const seconds = typeof row.seconds === 'number' ? row.seconds : NaN
    const date = typeof row.date === 'string' ? row.date : ''
    if (!id || !subject || seen.has(id)) continue
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > STUDY_MINUTES_MAX * 60) continue
    if (!isValidYmd(date)) continue
    seen.add(id)
    result.push({
      id,
      subject,
      seconds: Math.round(seconds),
      date,
      createdAt: typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? row.createdAt : Date.now(),
    })
    if (result.length >= STUDY_MAX) break
  }
  return result
}

export function loadSessions(): StudySession[] {
  return sanitizeSessions(readJson<unknown>(STUDY_KEY, []))
}

export function saveSessions(items: StudySession[]): boolean {
  return writeJson(STUDY_KEY, items)
}

export type StudySessionInput = { subject: string; minutes: number | string; date: string }

export function addStudySession(items: StudySession[], input: StudySessionInput, now = Date.now()): StudySession[] {
  const subject = cleanText(input.subject, STUDY_SUBJECT_MAX)
  if (!subject) throw new Error('先写学习内容')
  const minutes = parseNumber(input.minutes)
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > STUDY_MINUTES_MAX) {
    throw new Error(`时长应在 1 到 ${STUDY_MINUTES_MAX} 分钟之间`)
  }
  if (!isValidYmd(input.date)) throw new Error('日期格式应为 YYYY-MM-DD')
  if (items.length >= STUDY_MAX) throw new Error(`学习记录最多存 ${STUDY_MAX} 条`)
  const session: StudySession = {
    id: newId('study-'),
    subject,
    seconds: Math.max(1, Math.round(minutes * 60)),
    date: input.date,
    createdAt: now,
  }
  return [session, ...items]
}

export function removeStudySession(items: StudySession[], id: string): StudySession[] {
  return items.filter(item => item.id !== id)
}

export function studyStats(items: StudySession[], today = todayYmd()): { todayMinutes: number; totalMinutes: number; todayCount: number; totalCount: number } {
  let todaySeconds = 0
  let totalSeconds = 0
  let todayCount = 0
  for (const item of items) {
    totalSeconds += item.seconds
    if (item.date === today) {
      todaySeconds += item.seconds
      todayCount += 1
    }
  }
  return {
    todayMinutes: Math.floor(todaySeconds / 60),
    totalMinutes: Math.floor(totalSeconds / 60),
    todayCount,
    totalCount: items.length,
  }
}

export type TargetGpaPlan =
  | { ok: true; requiredGpa: number; feasible: boolean }
  | { ok: false; error: string }

/**
 * 目标绩点计算：已有 currentCredits 学分、当前绩点 currentGpa，
 * 再修 plannedCredits 学分，要把总绩点拉到 targetGpa，新课程平均绩点需要多少。
 */
export function targetGpaPlan(
  currentGpa: number,
  currentCredits: number,
  targetGpa: number,
  plannedCredits: number,
  scale: GpaScale,
): TargetGpaPlan {
  if (!Number.isFinite(targetGpa) || targetGpa <= 0 || targetGpa > scale) return { ok: false, error: `目标绩点应在 0 到 ${scale}.0 之间` }
  if (!Number.isFinite(plannedCredits) || plannedCredits <= 0 || plannedCredits > 60) return { ok: false, error: '计划新增学分应在 0.5 到 60 之间' }
  if (!Number.isFinite(currentGpa) || currentGpa < 0 || !Number.isFinite(currentCredits) || currentCredits < 0) {
    return { ok: false, error: '当前绩点数据不完整' }
  }
  const raw = (targetGpa * (currentCredits + plannedCredits) - currentGpa * currentCredits) / plannedCredits
  const requiredGpa = round2(Math.max(0, raw))
  return { ok: true, requiredGpa, feasible: raw <= scale + 1e-9 }
}

/** 学习记录导出 CSV（B4 增强）：按日期倒序，带 BOM 方便 Excel 打开中文。 */
export function studySessionsToCsv(items: StudySession[]): string {
  const sorted = [...items].sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1))
  const cell = (value: string) => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
  const lines = ['日期,学习内容,分钟']
  for (const item of sorted) lines.push([item.date, cell(item.subject), String(Math.round(item.seconds / 60))].join(','))
  return `\uFEFF${lines.join('\r\n')}\r\n`
}