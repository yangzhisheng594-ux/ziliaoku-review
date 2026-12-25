/**
 * 课表（1.0 骨架）。
 *
 * 这一版不接学校教务系统：真实课表来源每个学校都不一样，硬啃接口的性价比太低。
 * 先把「数据结构 + 周次推算 + 按天展示 + 课程↔资料对应」这层做扎实，
 * 以后不管是导 ics、还是对接教务，都只是往里面灌数据，页面不用重写。
 *
 * 全部存 localStorage：课表很小，几十条，用不着上 IndexedDB。
 */

export type CourseBlock = {
  id: string
  name: string
  teacher: string
  /** 1=周一 … 7=周日 */
  weekday: number
  /** 第几节开始（1 起） */
  startSlot: number
  /** 第几节结束（含） */
  endSlot: number
  room: string
  /** 周次范围，如 "1-16"、"1-8,10-16"；空字符串表示每周都上 */
  weeks: string
}

export type Term = {
  /** 第一周周一，格式 YYYY-MM-DD */
  startDate: string
  /** 一共几周 */
  totalWeeks: number
}

export type SlotTime = { slot: number; start: string; end: string }

/** 默认节次时间。不同学校不同，后面在设置里能改，这里给一份最常见的。 */
export const DEFAULT_SLOTS: SlotTime[] = [
  { slot: 1, start: '08:00', end: '08:45' },
  { slot: 2, start: '08:55', end: '09:40' },
  { slot: 3, start: '10:00', end: '10:45' },
  { slot: 4, start: '10:55', end: '11:40' },
  { slot: 5, start: '14:30', end: '15:15' },
  { slot: 6, start: '15:25', end: '16:10' },
  { slot: 7, start: '16:30', end: '17:15' },
  { slot: 8, start: '17:25', end: '18:10' },
  { slot: 9, start: '19:00', end: '19:45' },
  { slot: 10, start: '19:50', end: '20:35' },
  { slot: 11, start: '20:40', end: '21:25' },
  { slot: 12, start: '21:30', end: '22:15' },
]

export const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']

const KEY_BLOCKS = 'ziliaoku-timetable-blocks'
const KEY_TERM = 'ziliaoku-timetable-term'

export const DEFAULT_TERM: Term = { startDate: '', totalWeeks: 18 }

/** 把用户手写的周次收拾成解析器认的写法。
 *  学校页面常写成「第 3 周」「3周,10周,15周」，直接 Number() 会全变 NaN，
 *  整门课就被当成「每周都上」——这是最隐蔽的一种课表错位。 */
function normalizeWeekChunk(raw: string): string {
  return raw
    .trim()
    .replace(/[０-９]/g, char => String(char.charCodeAt(0) - 0xFF10))
    .replace(/^第\s*/, '')
    .replace(/\s*(?:周次|周)\s*$/, '')
    .replace(/[—–−]/g, '-')
    .replace(/\s+/g, '')
}

/** 末尾的「单/双」标记："1-16单周"、"2-16(双)"、"3-15周(单)" */
const PARITY_RE = /(?:[(（]?\s*(单|双)\s*周?\s*[)）]?)$/

/** 把 "1-16" 或 "1-8,10-16" 展开成周次集合；空串表示每周。支持「1-16单周」「2-16(双)」 */
export function parseWeeksDetail(spec: string): { weeks: Set<number> | null; invalid: boolean } {
  const text = (spec || '').trim()
  if (!text) return { weeks: null, invalid: false }
  const weeks = new Set<number>()
  for (const part of text.split(/[,，、;；]/)) {
    let chunk = normalizeWeekChunk(part)
    if (!chunk) continue
    let parity: 'odd' | 'even' | null = null
    const flag = PARITY_RE.exec(chunk)
    if (flag) {
      parity = flag[1] === '单' ? 'odd' : 'even'
      chunk = normalizeWeekChunk(chunk.slice(0, chunk.length - flag[0].length))
    }
    if (!chunk) continue
    const range = chunk.match(/^(\d+)[-~到](\d+)$/)
    const fromRaw = range ? Number(range[1]) : Number(chunk)
    const toRaw = range ? Number(range[2]) : fromRaw
    if (!Number.isFinite(fromRaw) || !Number.isFinite(toRaw)) continue
    const from = Math.min(fromRaw, toRaw)
    const to = Math.max(fromRaw, toRaw)
    for (let week = from; week <= to; week += 1) {
      if (week <= 0) continue
      if (parity === 'odd' && week % 2 === 0) continue
      if (parity === 'even' && week % 2 === 1) continue
      weeks.add(week)
    }
  }
  // B037：空串是「没写周次（每周）」，非空却一个周次都解析不出来是「写错了」，调用方需要区分
  return weeks.size ? { weeks, invalid: false } : { weeks: null, invalid: true }
}

export function parseWeeks(spec: string): Set<number> | null {
  return parseWeeksDetail(spec).weeks
}

/** 周次集合解析缓存：78 格 × 几十门课每帧重解析字符串太浪费（B030）。
 *  用 WeakMap 跟块对象绑定：saveBlocks/导入产生新对象，旧缓存自动回收，不存在脏读。 */
const weekCache = new WeakMap<CourseBlock, Set<number> | null>()

function weeksOf(block: CourseBlock): Set<number> | null {
  const cached = weekCache.get(block)
  if (cached !== undefined) return cached
  const parsed = parseWeeks(block.weeks)
  weekCache.set(block, parsed)
  return parsed
}

/** 这门课在第 week 周上不上 */
export function runsInWeek(block: CourseBlock, week: number): boolean {
  const weeks = weeksOf(block)
  if (!weeks) return true
  return weeks.has(week)
}

/** 给定「第一周周一」和某个时间，算出是第几周（1 起）。算不出来返回 0 */
export function weekOf(term: Term, now: Date): number {
  const start = parseDate(term.startDate)
  if (!start) return 0
  const days = Math.floor((startOfDay(now).getTime() - start.getTime()) / 86_400_000)
  if (days < 0) return 0
  return Math.floor(days / 7) + 1
}

/** 课表最多翻到第几周：有课就按课表里写到的最大周次（16 周学期不再翻出两页空白，B033），
 *  没课才回落到学期配置；当前周永远可见。 */
export function maxWeekFor(blocks: CourseBlock[], term: Term, currentWeek: number): number {
  const blockMax = maxWeekOf(blocks)
  const configured = blocks.length && blockMax > 0 ? 0 : (term.totalWeeks || 18)
  return Math.max(blockMax, configured, currentWeek, 1)
}

/** 课表里写到的最大周次：导进来的课表已经带周次，学期一共几周不该再让人手填一遍 */
export function maxWeekOf(blocks: CourseBlock[]): number {
  let max = 0
  for (const block of blocks) {
    const weeks = parseWeeks(block.weeks)
    if (!weeks) continue
    for (const week of weeks) if (week > max) max = week
  }
  return max
}

function parseDate(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((text || '').trim())
  if (!match) return null
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  const date = new Date(year, month - 1, day)
  // JS Date 会把 2026-02-30 进位成 3-2 且不报错，必须回读校验，否则周次整学期偏移
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return startOfDay(date)
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/** 周一是 1，周日是 7（JS 的 getDay() 里周日是 0，这里转一下省得到处打补丁） */
export function weekdayOf(date: Date): number {
  const day = date.getDay()
  return day === 0 ? 7 : day
}

/** 某节课的起止时刻文本；找不到节次就返回空 */
export function slotTime(slot: number, slots: SlotTime[] = DEFAULT_SLOTS): SlotTime | undefined {
  return slots.find(item => item.slot === slot)
}

/** 一周里按天分组，只保留这一周真正要上的课 */
export function weekSchedule(
  blocks: CourseBlock[],
  week: number,
  onInvalid?: (dropped: number) => void,
): CourseBlock[][] {
  const groups: CourseBlock[][] = [[], [], [], [], [], [], []]
  let dropped = 0
  for (const block of blocks) {
    if (!runsInWeek(block, week)) continue
    if (!Number.isInteger(block.weekday) || block.weekday < 1 || block.weekday > 7) { dropped += 1; continue }
    groups[block.weekday - 1].push(block)
  }
  if (dropped > 0) onInvalid?.(dropped)
  for (const group of groups) group.sort((a, b) => a.startSlot - b.startSlot)
  return groups
}

/** 清洗脏课表数据：返回可用块、被丢弃的条数和原因汇总，不再静默吞数据（B035/B037） */
export function sanitizeBlocks(blocks: CourseBlock[]): { valid: CourseBlock[]; dropped: number; invalidWeeks: number } {
  const valid: CourseBlock[] = []
  let dropped = 0
  let invalidWeeks = 0
  for (const block of blocks) {
    if (!isBlock(block)) { dropped += 1; continue }
    if (parseWeeksDetail(block.weeks).invalid) invalidWeeks += 1
    valid.push(block)
  }
  return { valid, dropped, invalidWeeks }
}

/** 今天还剩几节课没上完（用于首页提示） */
export function todayBlocks(blocks: CourseBlock[], week: number, now: Date): CourseBlock[] {
  const today = weekdayOf(now)
  return weekSchedule(blocks, week)[today - 1] ?? []
}

export function loadBlocks(): CourseBlock[] {
  try {
    const raw = localStorage.getItem(KEY_BLOCKS)
    if (!raw) return []
    const parsed = JSON.parse(raw) as CourseBlock[]
    return Array.isArray(parsed) ? parsed.filter(isBlock) : []
  } catch { return [] }
}

export function saveBlocks(blocks: CourseBlock[]): boolean {
  try {
    localStorage.setItem(KEY_BLOCKS, JSON.stringify(blocks))
    // 桌面小组件快照依赖课表：存一次就通知 App 立刻重推，不用等 30 秒兜底轮询
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('zlk:timetable-changed'))
    return true
  } catch {
    // 存不下必须让界面知道，否则用户以为保存成功，刷新后全丢。
    return false
  }
}

export function loadTerm(): Term {
  try {
    const raw = localStorage.getItem(KEY_TERM)
    if (!raw) return DEFAULT_TERM
    const parsed = JSON.parse(raw) as Term
    const rawWeeks = Number(parsed?.totalWeeks)
    return {
      startDate: typeof parsed?.startDate === 'string' ? parsed.startDate : '',
      // 手改/脏数据可能是 1.5 或 999999：取整并封顶 40 周，否则周导航能翻到离谱的周次
      totalWeeks: Number.isFinite(rawWeeks) && rawWeeks > 0 ? Math.min(40, Math.floor(rawWeeks)) : 18,
    }
  } catch { return DEFAULT_TERM }
}

export function saveTerm(term: Term) {
  try {
    localStorage.setItem(KEY_TERM, JSON.stringify(term))
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('zlk:timetable-changed'))
  } catch { /* 同上 */ }
}

function isBlock(value: unknown): value is CourseBlock {
  const block = value as CourseBlock
  return Boolean(block)
    && typeof block.id === 'string'
    && typeof block.name === 'string'
    && Number.isInteger(block.weekday) && block.weekday >= 1 && block.weekday <= 7
    && Number.isInteger(block.startSlot) && block.startSlot >= 1
    && Number.isInteger(block.endSlot) && block.endSlot >= block.startSlot
}

/** 课程名比对：忽略空格、括号里的内容（"高等数学（上）" 和 "高等数学" 算同一门） */
export function courseKey(name: string): string {
  return (name || '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s+/g, '')
    .replace(/[·・.|/-]/g, '')
    .toLowerCase()
}

/** 课表里的课 → 资料库里的课程分类，找得到就返回资料里那个原始写法。
 *  先全等；包含匹配要求较短名至少 4 个字，避免「英语」误配「大学英语（四）」（B034）。 */
export function matchCourseName(blockName: string, courseNames: string[]): string | null {
  const key = courseKey(blockName)
  if (!key) return null
  const exact = courseNames.find(name => courseKey(name) === key)
  if (exact) return exact
  const contained = courseNames
    .map(name => ({ name, key: courseKey(name) }))
    .filter(item => {
      if (!item.key) return false
      if (!item.key.includes(key) && !key.includes(item.key)) return false
      return Math.min(item.key.length, key.length) >= 4
    })
    .sort((a, b) => Math.abs(a.key.length - key.length) - Math.abs(b.key.length - key.length))
  return contained[0]?.name ?? null
}
