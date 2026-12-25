/**
 * 课表表格导入（1.6.0，A5）。
 *
 * 支持 CSV / TSV / Excel(.xlsx)。xlsx 用现有 JSZip 读 sharedStrings 和第一张工作表，不引新依赖；
 * 表头允许任意列顺序和常见别名，解析后统一交给 mergeBlocks 合并。
 */
import JSZip from 'jszip'
import { DEFAULT_SLOTS, parseWeeksDetail, sanitizeBlocks, type CourseBlock } from './timetable'

export type TimetableTableResult =
  | { ok: true; blocks: CourseBlock[]; skipped: number }
  | { ok: false; error: string }

type HeaderMap = {
  name: number
  weekday: number
  slots: number
  start: number
  end: number
  weeks: number
  room: number
  teacher: number
}

const MAX_ROWS = 2000
const MAX_SLOTS = DEFAULT_SLOTS.length

const HEADER_ALIASES: Record<keyof HeaderMap, string[]> = {
  name: ['课程名', '课程名称', '课程', '科目', '名称', 'coursename', 'course', 'name'],
  weekday: ['星期', '星期几', '周几', 'weekday', 'day'],
  slots: ['节次', '节数', '节', 'slot', 'slots'],
  start: ['开始节', '起始节', '开始节次', '起始节次', '开始', 'start', 'startslot'],
  end: ['结束节', '终止节', '结束节次', '终止节次', '结束', 'end', 'endslot'],
  weeks: ['周次', '周', 'weeks', 'week'],
  room: ['教室', '地点', '上课地点', 'room', 'location', 'place'],
  teacher: ['老师', '教师', '任课教师', 'teacher'],
}

function normalizeHeader(raw: string): string {
  return (raw || '').trim().toLowerCase().replace(/[\s（）()_\-：:]/g, '')
}

function matchColumn(cell: string, aliases: string[]): boolean {
  const text = normalizeHeader(cell)
  return Boolean(text) && aliases.includes(text)
}

function detectHeader(row: string[]): HeaderMap | null {
  const columns = { name: -1, weekday: -1, slots: -1, start: -1, end: -1, weeks: -1, room: -1, teacher: -1 } as HeaderMap
  row.forEach((cell, index) => {
    (Object.keys(HEADER_ALIASES) as (keyof HeaderMap)[]).forEach(key => {
      if (columns[key] === -1 && matchColumn(cell, HEADER_ALIASES[key])) columns[key] = index
    })
  })
  if (columns.name < 0 || columns.weekday < 0) return null
  if (columns.slots < 0 && (columns.start < 0 || columns.end < 0)) return null
  return columns
}

function parseWeekday(raw: string): number | null {
  let text = (raw || '').trim().replace(/\s+/g, '')
  if (!text) return null
  text = text.replace(/^(星期|礼拜|周)/, '')
  if (/^[1-7]$/.test(text)) return Number(text)
  const map: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }
  if (map[text]) return map[text]
  const lower = text.toLowerCase()
  const eng: Array<[string, number]> = [['mon', 1], ['tue', 2], ['wed', 3], ['thu', 4], ['fri', 5], ['sat', 6], ['sun', 7]]
  for (const [prefix, day] of eng) if (lower.startsWith(prefix)) return day
  return null
}

function parseSlotRange(raw: string): { start: number; end: number } | null {
  const text = (raw || '').trim().replace(/\s+/g, '').replace(/第/g, '').replace(/[节次]/g, '')
  if (!text) return null
  const match = /^(\d+)(?:[-~—–−至到](\d+))?$/.exec(text)
  if (!match) return null
  let start = Number(match[1])
  let end = match[2] ? Number(match[2]) : start
  if (start > end) [start, end] = [end, start]
  if (start < 1 || end > MAX_SLOTS) return null
  return { start, end }
}

function parseSlotNumber(raw: string): number | null {
  const text = (raw || '').trim().replace(/\s+/g, '').replace(/第/g, '').replace(/[节次]/g, '')
  if (!/^\d+$/.test(text)) return null
  const value = Number(text)
  return value >= 1 && value <= MAX_SLOTS ? value : null
}

function cleanWeeks(raw: string): string | null {
  const text = (raw || '').trim().replace(/[０-９]/g, char => String(char.charCodeAt(0) - 0xFF10))
    .replace(/\s+/g, '').replace(/[—–−]/g, '-')
  if (!text) return ''
  return parseWeeksDetail(text).invalid ? null : text
}

/**
 * 把二维表转成课表块。首行（最多前 5 行里）必须能识别出表头：
 * 至少包含「课程名」「星期」以及「节次」或「开始节+结束节」。
 */
export function parseCourseTableRows(rows: string[][]): TimetableTableResult {
  if (!Array.isArray(rows) || !rows.length) return { ok: false, error: '表格是空的，没有可导入的内容。' }
  if (rows.length > MAX_ROWS) return { ok: false, error: `表格超过 ${MAX_ROWS} 行，请只保留课程数据再导入。` }
  let headerRow = -1
  let header: HeaderMap | null = null
  for (let index = 0; index < Math.min(rows.length, 5); index += 1) {
    const found = detectHeader(rows[index] || [])
    if (found) { header = found; headerRow = index; break }
  }
  if (!header) {
    return { ok: false, error: '没有找到表头：第一行请包含「课程名」「星期」「开始节」「结束节」（或「节次」），也可先下载模板照着填。' }
  }

  const drafts: CourseBlock[] = []
  let skipped = 0
  for (let index = headerRow + 1; index < rows.length; index += 1) {
    const row = rows[index] || []
    if (row.every(cell => !(cell || '').trim())) continue
    const name = (row[header.name] || '').trim().slice(0, 80)
    const weekday = parseWeekday(row[header.weekday] || '')
    let range: { start: number; end: number } | null = null
    if (header.slots >= 0) range = parseSlotRange(row[header.slots] || '')
    if (!range && header.start >= 0) {
      const start = parseSlotNumber(row[header.start] || '')
      const end = header.end >= 0 ? parseSlotNumber(row[header.end] || '') : start
      if (start !== null && end !== null && end >= start) range = { start, end }
    }
    const weeks = header.weeks >= 0 ? cleanWeeks(row[header.weeks] || '') : ''
    if (!name || !weekday || !range || weeks === null) { skipped += 1; continue }
    drafts.push({
      id: `table-${index + 1}`,
      name,
      teacher: header.teacher >= 0 ? (row[header.teacher] || '').trim().slice(0, 40) : '',
      weekday,
      startSlot: range.start,
      endSlot: range.end,
      room: header.room >= 0 ? (row[header.room] || '').trim().slice(0, 60) : '',
      weeks,
    })
  }
  const { valid, dropped } = sanitizeBlocks(drafts)
  skipped += dropped
  if (!valid.length) {
    return { ok: false, error: skipped ? `表格里有 ${skipped} 行数据无法识别（检查星期、节次 1-${MAX_SLOTS}、周次写法）。` : '表格里没有课程数据。' }
  }
  return { ok: true, blocks: valid, skipped }
}

/** 模板：用户填好后另存为 CSV 或直接粘进 Excel。 */
export function courseTableTemplateCsv(): string {
  return [
    '课程名,星期,开始节,结束节,周次,教室,老师',
    '高等数学,周一,1,2,1-16,一教101,张老师',
    '大学英语,星期三,3,4,1-16,教二203,李老师',
    '水产养殖学,周五,5,6,1-8,主楼305,王老师',
    '',
  ].join('\r\n')
}

/** 解析 CSV / TSV：支持引号包裹、引号内逗号换行、BOM。 */
export function parseDelimited(text: string): string[][] {
  const clean = (text || '').replace(/^\uFEFF/, '')
  const firstLine = clean.split(/\r?\n/)[0] || ''
  const counts: Array<[string, number]> = [
    ['\t', (firstLine.match(/\t/g) || []).length],
    [',', (firstLine.match(/,/g) || []).length],
    [';', (firstLine.match(/;/g) || []).length],
  ]
  counts.sort((a, b) => b[1] - a[1])
  const delimiter = counts[0][1] > 0 ? counts[0][0] : ','
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index]
    if (inQuotes) {
      if (char === '"') {
        if (clean[index + 1] === '"') { field += '"'; index += 1 } else inQuotes = false
      } else field += char
      continue
    }
    if (char === '"') { inQuotes = true; continue }
    if (char === delimiter) { row.push(field); field = ''; continue }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && clean[index + 1] === '\n') index += 1
      row.push(field); rows.push(row); row = []; field = ''
      continue
    }
    field += char
  }
  if (field.length || row.length) { row.push(field); rows.push(row) }
  return rows
}

function decodeXml(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number(dec)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

function xmlTexts(xml: string): string {
  const parts: string[] = []
  const re = /<t\b[^>]*>([\s\S]*?)<\/t>/g
  let match: RegExpExecArray | null
  while ((match = re.exec(xml))) parts.push(decodeXml(match[1]))
  return parts.join('')
}

function columnIndex(ref: string): number {
  const letters = /^([A-Z]+)/i.exec(ref || '')?.[1]?.toUpperCase() || ''
  let index = 0
  for (let i = 0; i < letters.length; i += 1) index = index * 26 + (letters.charCodeAt(i) - 64)
  return Math.max(0, index - 1)
}

async function firstSheetPath(zip: JSZip): Promise<string> {
  const fallback = 'xl/worksheets/sheet1.xml'
  const workbookFile = zip.file('xl/workbook.xml')
  const relsFile = zip.file('xl/_rels/workbook.xml.rels')
  if (!workbookFile || !relsFile) return fallback
  const workbook = await workbookFile.async('string')
  const relsXml = await relsFile.async('string')
  const sheetTag = /<sheet\b[^>]*>/i.exec(workbook)?.[0] || ''
  const relId = /\br:id="([^"]+)"/i.exec(sheetTag)?.[1] || /id="([^"]+)"/i.exec(sheetTag)?.[1]
  if (!relId) return fallback
  const relTags = relsXml.match(/<Relationship\b[^>]*>/gi) || []
  for (const tag of relTags) {
    const id = /\bId="([^"]+)"/i.exec(tag)?.[1]
    if (id !== relId) continue
    const target = /\bTarget="([^"]+)"/i.exec(tag)?.[1]
    if (!target) break
    const clean = target.replace(/^\/+/, '')
    const candidate = clean.startsWith('xl/') ? clean : `xl/${clean.replace(/^\.\//, '')}`
    if (zip.file(candidate)) return candidate
    if (zip.file(clean)) return clean
  }
  return fallback
}

/** 读取 .xlsx 第一张工作表，返回二维文本表。 */
export async function parseXlsxRows(input: ArrayBuffer | Uint8Array): Promise<string[][]> {
  const zip = await JSZip.loadAsync(input)
  const shared: string[] = []
  const sharedFile = zip.file('xl/sharedStrings.xml')
  if (sharedFile) {
    const xml = await sharedFile.async('string')
    const re = /<si\b[^>]*>([\s\S]*?)<\/si>/g
    let match: RegExpExecArray | null
    while ((match = re.exec(xml))) shared.push(xmlTexts(match[1]))
  }
  const sheetPath = await firstSheetPath(zip)
  const sheetFile = zip.file(sheetPath)
  if (!sheetFile) throw new Error('Excel 文件里没有找到工作表')
  const xml = await sheetFile.async('string')
  const rows: string[][] = []
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g
  let rowMatch: RegExpExecArray | null
  while ((rowMatch = rowRe.exec(xml))) {
    const row: string[] = []
    let nextColumn = 0
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
    let cellMatch: RegExpExecArray | null
    while ((cellMatch = cellRe.exec(rowMatch[1]))) {
      const attrs = cellMatch[1] || ''
      const inner = cellMatch[2] || ''
      const ref = /\br="([^"]+)"/.exec(attrs)?.[1]
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] || ''
      const column = ref ? columnIndex(ref) : nextColumn
      nextColumn = column + 1
      let value = ''
      if (type === 'inlineStr') value = xmlTexts(inner)
      else {
        const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1] || ''
        const decoded = decodeXml(raw)
        if (type === 's') value = shared[Number(decoded)] ?? ''
        else if (type === 'b') value = decoded === '1' ? 'TRUE' : 'FALSE'
        else value = decoded
      }
      while (row.length < column) row.push('')
      row[column] = value.trim()
    }
    while (row.length && !row[row.length - 1]) row.pop()
    if (row.length) rows.push(row)
  }
  return rows
}

type FileLike = { name: string; size?: number; arrayBuffer: () => Promise<ArrayBuffer>; text: () => Promise<string> }

export async function parseCourseTableFile(file: FileLike): Promise<TimetableTableResult> {
  if (file.size !== undefined && file.size > 2 * 1024 * 1024) return { ok: false, error: '表格文件超过 2MB，不像正常课表文件。' }
  const name = (file.name || '').toLowerCase()
  try {
    if (name.endsWith('.xlsx')) {
      const rows = await parseXlsxRows(await file.arrayBuffer())
      return parseCourseTableRows(rows)
    }
    if (name.endsWith('.csv') || name.endsWith('.tsv') || name.endsWith('.txt')) {
      return parseCourseTableRows(parseDelimited(await file.text()))
    }
  } catch (error) {
    return { ok: false, error: `读取表格失败：${error instanceof Error ? error.message : '文件格式不对'}` }
  }
  return { ok: false, error: '只支持 CSV / TSV / Excel(.xlsx) 课表文件；旧版 .xls 请先另存为 .xlsx。' }
}