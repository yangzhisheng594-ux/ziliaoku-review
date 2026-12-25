/**
 * 课表 JSON 导入导出（schema: ziliaoku.timetable v1）。
 *
 * 格式说明见 docs/课表JSON格式.md。原则：
 * - 导出字段固定、顺序稳定、带 exportedAt，便于用户备份和发给同学；
 * - 导入严格校验 schema / schemaVersion，坏课程跳过并报数量，不整份悄悄吞掉；
 * - 不做任何网络或云同步，文件只在本机读写。
 */
import { DEFAULT_SLOTS, DEFAULT_TERM, sanitizeBlocks, type CourseBlock, type Term } from './timetable'

export const TIMETABLE_SCHEMA = 'ziliaoku.timetable'
export const TIMETABLE_SCHEMA_VERSION = 1

export type TimetableFile = {
  schema: typeof TIMETABLE_SCHEMA
  schemaVersion: number
  exportedAt: string
  term: Term
  courses: CourseBlock[]
}

export type TimetableImportResult =
  | { ok: true; blocks: CourseBlock[]; term: Term; skipped: number }
  | { ok: false; error: string }

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_SLOT = DEFAULT_SLOTS.length
const MAX_COURSES = 500

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

function clampWeeks(raw: unknown): number {
  const weeks = Number(raw)
  return Number.isFinite(weeks) && weeks > 0 ? Math.min(40, Math.floor(weeks)) : DEFAULT_TERM.totalWeeks
}

export function buildTimetableFile(blocks: CourseBlock[], term: Term, now = new Date()): TimetableFile {
  return {
    schema: TIMETABLE_SCHEMA,
    schemaVersion: TIMETABLE_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    term: {
      startDate: YMD_RE.test(term.startDate) ? term.startDate : '',
      totalWeeks: clampWeeks(term.totalWeeks),
    },
    courses: blocks.map(block => ({
      id: block.id,
      name: block.name,
      teacher: block.teacher ?? '',
      weekday: block.weekday,
      startSlot: block.startSlot,
      endSlot: block.endSlot,
      room: block.room ?? '',
      weeks: block.weeks ?? '',
    })),
  }
}

export function exportTimetableJson(blocks: CourseBlock[], term: Term, now = new Date()): string {
  return `${JSON.stringify(buildTimetableFile(blocks, term, now), null, 2)}\n`
}

export function parseTimetableJson(text: string): TimetableImportResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: '不是有效的 JSON 文件' }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '课表 JSON 顶层应为对象' }
  }
  const root = raw as Record<string, unknown>
  if (root.schema !== TIMETABLE_SCHEMA) {
    return { ok: false, error: `不是资料哭课表文件（schema 应为 ${TIMETABLE_SCHEMA}）` }
  }
  if (root.schemaVersion !== TIMETABLE_SCHEMA_VERSION) {
    const version = typeof root.schemaVersion === 'number' ? String(root.schemaVersion) : '缺失'
    return { ok: false, error: `课表文件版本不支持（schemaVersion=${version}，当前只支持 ${TIMETABLE_SCHEMA_VERSION}）` }
  }
  if (!Array.isArray(root.courses)) {
    return { ok: false, error: '课表文件缺少 courses 数组' }
  }
  if (root.courses.length > MAX_COURSES) {
    return { ok: false, error: `课表课程数超过 ${MAX_COURSES} 条，不像正常的课表文件` }
  }

  const termRaw = root.term && typeof root.term === 'object' && !Array.isArray(root.term)
    ? root.term as Record<string, unknown>
    : {}
  const term: Term = {
    startDate: typeof termRaw.startDate === 'string' && YMD_RE.test(termRaw.startDate) ? termRaw.startDate : '',
    totalWeeks: clampWeeks(termRaw.totalWeeks),
  }

  const seen = new Set<string>()
  const cleaned: CourseBlock[] = []
  let skipped = 0
  root.courses.forEach((entry, index) => {
    const course = entry && typeof entry === 'object' && !Array.isArray(entry)
      ? entry as Record<string, unknown>
      : null
    const name = cleanText(course?.name, 60)
    const weekday = Number(course?.weekday)
    const startSlot = Number(course?.startSlot)
    const endSlot = Number(course?.endSlot)
    const valid = Boolean(course)
      && name.length > 0
      && Number.isInteger(weekday) && weekday >= 1 && weekday <= 7
      && Number.isInteger(startSlot) && Number.isInteger(endSlot)
      && startSlot >= 1 && endSlot >= startSlot && endSlot <= MAX_SLOT
    if (!valid) {
      skipped += 1
      return
    }
    let id = cleanText(course?.id, 80) || `import-${index + 1}`
    while (seen.has(id)) id = `${id}-${index + 1}`
    seen.add(id)
    cleaned.push({
      id,
      name,
      teacher: cleanText(course?.teacher, 40),
      weekday,
      startSlot,
      endSlot,
      room: cleanText(course?.room, 40),
      weeks: cleanText(course?.weeks, 80),
    })
  })

  const sanitized = sanitizeBlocks(cleaned)
  skipped += sanitized.dropped
  if (skipped > 0 && !sanitized.valid.length) {
    return { ok: false, error: `课表里有 ${skipped} 条无效课程，没有可导入的内容` }
  }
  return { ok: true, blocks: sanitized.valid, term, skipped }
}