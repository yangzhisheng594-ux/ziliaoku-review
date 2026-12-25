/**
 * 多个倒数日（考试 / 放假 / 纪念日）。
 *
 * 纯逻辑都放这里，方便单测；持久化走 calendarStore 的 meta 存储。
 * 日期一律用本地 'YYYY-MM-DD' 字符串比较，天数差走 schoolCalendar.diffDays（UTC 毫秒，不受时区/夏令时影响）。
 */
import { addYears, diffDays, isValidYmd } from './schoolCalendar'

export type CountdownRepeat = 'none' | 'yearly'

export type CountdownItem = {
  id: string
  title: string
  /** 目标日期 YYYY-MM-DD；repeat=yearly 时表示每年这一天 */
  date: string
  repeat: CountdownRepeat
  pinned: boolean
  createdAt: number
}

export const COUNTDOWN_TITLE_MAX = 24
export const COUNTDOWN_MAX_ITEMS = 30

export function normalizeCountdownTitle(raw: string): string {
  return (raw || '').replace(/\s+/g, ' ').trim().slice(0, COUNTDOWN_TITLE_MAX)
}

/** 每年重复：取今天（含）之后最近的一次；2 月 29 日在平年落到 2 月 28 日；非重复原样返回。 */
export function nextCountdownDate(item: Pick<CountdownItem, 'date' | 'repeat'>, today: string): string {
  if (item.repeat !== 'yearly' || !isValidYmd(item.date) || !isValidYmd(today)) return item.date
  if (item.date >= today) return item.date
  const targetYear = Number(today.slice(0, 4))
  const originYear = Number(item.date.slice(0, 4))
  let candidate = addYears(item.date, targetYear - originYear)
  if (candidate < today) candidate = addYears(item.date, targetYear - originYear + 1)
  return candidate
}

/** 距离下一次目标还有几天：正数=还有，0=就是今天，负数=已过。 */
export function countdownDays(item: Pick<CountdownItem, 'date' | 'repeat'>, today: string): number {
  return diffDays(today, nextCountdownDate(item, today))
}

export function countdownLabel(item: Pick<CountdownItem, 'date' | 'repeat'>, today: string): string {
  const days = countdownDays(item, today)
  if (days === 0) return '就是今天'
  return days > 0 ? `${days} 天后` : `${Math.abs(days)} 天前已过`
}

/** 置顶优先；其余未过期的按临近程度排前面，已过期的排最后（最近过的在前）。 */
export function sortCountdowns(items: CountdownItem[], today: string): CountdownItem[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    const daysA = countdownDays(a, today)
    const daysB = countdownDays(b, today)
    const upcomingA = daysA >= 0
    const upcomingB = daysB >= 0
    if (upcomingA !== upcomingB) return upcomingA ? -1 : 1
    if (daysA !== daysB) return upcomingA ? daysA - daysB : daysB - daysA
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    return a.createdAt - b.createdAt
  })
}

/** 清洗本地/外部传入的数据：非法项丢弃，重复 id 只留第一条，封顶 30 个。 */
export function sanitizeCountdowns(raw: unknown): CountdownItem[] {
  if (!Array.isArray(raw)) return []
  const result: CountdownItem[] = []
  const seen = new Set<string>()
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue
    const item = value as Partial<CountdownItem>
    const id = typeof item.id === 'string' ? item.id.trim().slice(0, 80) : ''
    const title = normalizeCountdownTitle(typeof item.title === 'string' ? item.title : '')
    const date = typeof item.date === 'string' ? item.date : ''
    if (!id || seen.has(id) || !title || !isValidYmd(date)) continue
    seen.add(id)
    result.push({
      id,
      title,
      date,
      repeat: item.repeat === 'yearly' ? 'yearly' : 'none',
      pinned: item.pinned === true,
      createdAt: typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : 0,
    })
    if (result.length >= COUNTDOWN_MAX_ITEMS) break
  }
  return result
}

export type CountdownInput = {
  id?: string
  title: string
  date: string
  repeat: CountdownRepeat
}

/** 新增或修改一条倒数日（按 id 判断），返回新数组；校验失败抛中文原因给界面直接显示。 */
export function upsertCountdown(items: CountdownItem[], input: CountdownInput, now: number): CountdownItem[] {
  const title = normalizeCountdownTitle(input.title)
  if (!title) throw new Error('先写倒数日名称')
  if (!isValidYmd(input.date)) throw new Error('倒数日日期格式应为 YYYY-MM-DD')
  const repeat: CountdownRepeat = input.repeat === 'yearly' ? 'yearly' : 'none'
  const existingIndex = input.id ? items.findIndex(item => item.id === input.id) : -1
  if (existingIndex >= 0) {
    return items.map((item, index) => index === existingIndex
      ? { ...item, title, date: input.date, repeat }
      : item)
  }
  if (items.length >= COUNTDOWN_MAX_ITEMS) throw new Error(`倒数日最多存 ${COUNTDOWN_MAX_ITEMS} 个`)
  let id = `cd-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  while (items.some(item => item.id === id)) id = `cd-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  return [...items, { id, title, date: input.date, repeat, pinned: false, createdAt: now }]
}

export function removeCountdown(items: CountdownItem[], id: string): CountdownItem[] {
  return items.filter(item => item.id !== id)
}

export function toggleCountdownPin(items: CountdownItem[], id: string): CountdownItem[] {
  return items.map(item => item.id === id ? { ...item, pinned: !item.pinned } : item)
}