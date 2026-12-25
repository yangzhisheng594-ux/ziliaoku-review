/**
 * 考研（1.7.0，B6 离线版）：初试倒计时 + 意向院校/专业备忘。
 *
 * 全部本机保存，不查研招网接口、不抓招生目录；院校信息自己维护，官方信息以研招网/学校研究生院为准。
 */
import { readJson, removeKey, writeJson } from './safeStorage'
import { diffDays, isValidYmd } from './schoolCalendar'

export type KaoyanSchool = {
  id: string
  school: string
  major: string
  subjects: string
  scoreLine: string
  note: string
  createdAt: number
}

export type KaoyanState = {
  /** YYYY-MM-DD，空字符串表示还没定 */
  targetDate: string
  schools: KaoyanSchool[]
}

export const KAOYAN_KEY = 'ziliaoku-kaoyan-v1'
export const KAOYAN_DEFAULT_DATE = '2027-12-18'
export const KAOYAN_SCHOOL_MAX = 100
const TEXT_MAX = 40
const NOTE_MAX = 80

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

export function sanitizeKaoyanSchools(raw: unknown): KaoyanSchool[] {
  if (!Array.isArray(raw)) return []
  const out: KaoyanSchool[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id || seen.has(record.id)) continue
    const school = clean(record.school, TEXT_MAX)
    const major = clean(record.major, TEXT_MAX)
    if (!school && !major) continue
    seen.add(record.id)
    out.push({
      id: record.id.slice(0, 64),
      school: school || '未填院校',
      major,
      subjects: clean(record.subjects, NOTE_MAX),
      scoreLine: clean(record.scoreLine, TEXT_MAX),
      note: clean(record.note, NOTE_MAX),
      createdAt: typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0,
    })
    if (out.length >= KAOYAN_SCHOOL_MAX) break
  }
  return out
}

export function sanitizeKaoyan(raw: unknown): KaoyanState {
  if (!raw || typeof raw !== 'object') return { targetDate: '', schools: [] }
  const record = raw as Record<string, unknown>
  const date = typeof record.targetDate === 'string' && isValidYmd(record.targetDate.trim()) ? record.targetDate.trim() : ''
  return { targetDate: date, schools: sanitizeKaoyanSchools(record.schools) }
}

export function loadKaoyan(): KaoyanState {
  return sanitizeKaoyan(readJson<unknown>(KAOYAN_KEY, null))
}

export function saveKaoyan(state: KaoyanState): boolean {
  const cleanState = sanitizeKaoyan(state)
  if (!cleanState.targetDate && !cleanState.schools.length) { removeKey(KAOYAN_KEY); return true }
  return writeJson(KAOYAN_KEY, cleanState)
}

export function setKaoyanDate(state: KaoyanState, date: string): KaoyanState {
  const trimmed = (date || '').trim()
  if (trimmed && !isValidYmd(trimmed)) throw new Error('初试日期格式应为 YYYY-MM-DD')
  return { ...state, targetDate: trimmed }
}

export type KaoyanSchoolAddResult = { ok: true; item: KaoyanSchool; state: KaoyanState } | { ok: false; error: string }

export function addKaoyanSchool(
  state: KaoyanState,
  input: { school: string; major?: string; subjects?: string; scoreLine?: string; note?: string },
  now = Date.now(),
): KaoyanSchoolAddResult {
  const school = clean(input.school, TEXT_MAX)
  const major = clean(input.major, TEXT_MAX)
  if (!school) return { ok: false, error: '先填意向院校' }
  if (state.schools.length >= KAOYAN_SCHOOL_MAX) return { ok: false, error: `意向院校已满（最多 ${KAOYAN_SCHOOL_MAX} 个）` }
  if (state.schools.some(item => item.school === school && item.major === major)) {
    return { ok: false, error: '这个院校专业已经在清单里了' }
  }
  const item: KaoyanSchool = {
    id: `ky-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    school,
    major,
    subjects: clean(input.subjects, NOTE_MAX),
    scoreLine: clean(input.scoreLine, TEXT_MAX),
    note: clean(input.note, NOTE_MAX),
    createdAt: now,
  }
  return { ok: true, item, state: { ...state, schools: [item, ...state.schools] } }
}

export function removeKaoyanSchool(state: KaoyanState, id: string): KaoyanState {
  return { ...state, schools: state.schools.filter(item => item.id !== id) }
}

export function kaoyanDaysLabel(date: string, today: string): string {
  if (!date || !isValidYmd(date)) return '还没定初试日期'
  const days = diffDays(today, date)
  if (days === 0) return '今天初试'
  return days > 0 ? `还有 ${days} 天` : `已过 ${Math.abs(days)} 天`
}