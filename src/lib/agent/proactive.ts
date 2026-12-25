/**
 * 4.0 主动跟进引擎（学 Mika ProactiveRuntime / ProactiveLockPolicy / NoticeDedup.kt 与 senara/mika 的预算门禁）：
 * - 默认关闭：用户显式开启才跑，未开启返回 skippedBy='disabled'。
 * - 每次评估先报拦截原因（静默时段 / 今日预算用完），UI 如实展示「为什么现在没推」。
 * - 静默时段跨午夜正确处理（默认 22:30–07:30）；晨报、晚间跟进、临期提醒、课醒提醒各自独立去重键与冷却窗口。
 * - 只存去重键哈希（学 NoticeDedup 键哈希化），重启从持久化 notices 恢复判断，不重复轰炸。
 * 纯函数，不读 window/localStorage，单测直接跑。
 */
import type { RadarItem } from './deadlineRadar'
import { morningBriefingText, formatDaysLeft, ymdFromLocalDate } from './deadlineRadar'

export type ProactiveNoticeKind = 'morning' | 'due_soon' | 'evening_followup' | 'keqing'

export type ProactiveNotice = {
  id: string
  kind: ProactiveNoticeKind
  title: string
  body: string
  createdAt: number
  read: boolean
  dedupHash: string
  /** 关联雷达项，供点击定位或一键改期 */
  refId?: string
}

export type ProactiveSettings = {
  enabled: boolean
  quietStart: string
  quietEnd: string
  /** 每天最多主动产生多少条提醒卡 */
  dailyBudget: number
  /** 同一事项两轮提醒最小间隔（分钟） */
  cooldownMinutes: number
  /** 晨报最早小时（0-23），且需过了静默期 */
  morningHour: number
  /** 晚间跟进小时（0-23） */
  eveningHour: number
  followUpUnfinished: boolean
  remindDueSoon: boolean
}

export const DEFAULT_PROACTIVE_SETTINGS: ProactiveSettings = {
  enabled: false,
  quietStart: '22:30',
  quietEnd: '07:30',
  dailyBudget: 5,
  cooldownMinutes: 240,
  morningHour: 7,
  eveningHour: 20,
  followUpUnfinished: true,
  remindDueSoon: true,
}

export function sanitizeProactiveSettings(raw: unknown): ProactiveSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PROACTIVE_SETTINGS }
  const row = raw as Partial<ProactiveSettings>
  const hm = (value: unknown, fallback: string) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback
  const int = (value: unknown, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback
  return {
    enabled: row.enabled === true,
    quietStart: hm(row.quietStart, DEFAULT_PROACTIVE_SETTINGS.quietStart),
    quietEnd: hm(row.quietEnd, DEFAULT_PROACTIVE_SETTINGS.quietEnd),
    dailyBudget: int(row.dailyBudget, 5, 1, 20),
    cooldownMinutes: int(row.cooldownMinutes, 240, 15, 1440),
    morningHour: int(row.morningHour, 7, 0, 23),
    eveningHour: int(row.eveningHour, 20, 0, 23),
    followUpUnfinished: row.followUpUnfinished !== false,
    remindDueSoon: row.remindDueSoon !== false,
  }
}

function hmMinutes(hm: string): number {
  const [h, m] = hm.split(':').map(Number)
  return h * 60 + m
}

/** 支持跨午夜区间，如 22:30–07:30。 */
export function isQuietTime(now: Date, quietStart: string, quietEnd: string): boolean {
  const cur = now.getHours() * 60 + now.getMinutes()
  const start = hmMinutes(quietStart), end = hmMinutes(quietEnd)
  if (start === end) return false
  if (start > end) return cur >= start || cur < end
  return cur >= start && cur < end
}

export function fnv1aHash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16)
}

export type ProactiveInput = {
  now: Date
  settings: ProactiveSettings
  radar: RadarItem[]
  todayCourses: { name: string; startSlot: number; endSlot: number; room: string }[]
  tomorrowCoursesCount: number
  reviewDueCount: number
  unfinishedTodayTodos: { id: string; title: string }[]
  notices: ProactiveNotice[]
  /** 用户手动点「立即生成晨报」时绕过静默期与开关检查（仍受预算保护） */
  manual?: boolean
}

export type ProactiveEvalResult = {
  fresh: ProactiveNotice[]
  skippedBy: string | null
}

export function evaluateProactive(input: ProactiveInput): ProactiveEvalResult {
  const { now, settings, notices } = input
  const nowMs = now.getTime()
  if (!settings.enabled && !input.manual) return { fresh: [], skippedBy: '主动跟进尚未开启（默认关闭，需你在设置里打开）' }
  if (!input.manual && isQuietTime(now, settings.quietStart, settings.quietEnd)) {
    return { fresh: [], skippedBy: `当前在免打扰时段（${settings.quietStart}–${settings.quietEnd}）` }
  }

  const todayYmd = ymdFromLocalDate(now)
  const sentToday = notices.filter(n => ymdFromLocalDate(new Date(n.createdAt)) === todayYmd).length
  let remaining = Math.max(0, settings.dailyBudget - sentToday)
  if (remaining <= 0) return { fresh: [], skippedBy: `今日主动提醒已达上限（${settings.dailyBudget} 条），明天再提醒` }

  const fresh: ProactiveNotice[] = []
  const existingHashes = new Set(notices.map(n => n.dedupHash))
  const push = (kind: ProactiveNoticeKind, key: string, title: string, body: string, refId?: string) => {
    if (remaining <= 0) return
    const dedupHash = fnv1aHash(key)
    if (existingHashes.has(dedupHash)) return
    existingHashes.add(dedupHash)
    remaining -= 1
    fresh.push({
      id: `pn-${nowMs}-${fresh.length}-${Math.random().toString(36).slice(2, 6)}`,
      kind, title, body, createdAt: nowMs, read: false, dedupHash, refId,
    })
  }

  // 1) 晨报：过了 morningHour 且不在静默期（或手动触发）
  const hour = now.getHours()
  const morningKey = `morning:${todayYmd}`
  if ((input.manual || (hour >= settings.morningHour && hour < settings.eveningHour)) && !existingHashes.has(fnv1aHash(morningKey))) {
    const body = morningBriefingText(input.radar, input.todayCourses, input.reviewDueCount, now)
    push('morning', morningKey, `今日学习早报`, body)
  }

  // 2) 临期提醒：紧急/临近项；同事项冷却窗口内不重复，且风险阶段变化（如从临近→今天）允许更新提醒
  if (settings.remindDueSoon) {
    const hot = input.radar.filter(item => item.risk === 'critical' || item.risk === 'high').slice(0, 6)
    for (const item of hot) {
      if (fresh.length >= 3) break // 单轮最多出 3 张临期卡，防刷屏（Mika 单次预算精神）
      const lastSameItem = notices
        .filter(n => n.kind === 'due_soon' && n.refId === item.id)
        .reduce((max, n) => Math.max(max, n.createdAt), 0)
      if (lastSameItem && nowMs - lastSameItem < settings.cooldownMinutes * 60_000) continue
      const stage = item.overdue ? 'overdue' : item.daysLeft === 0 ? 'today' : item.daysLeft <= 1 ? 'within1d' : 'soon'
      const title = item.overdue ? `逾期提醒：${stripPrefix(item.title)}` : `${formatDaysLeft(item)}：${stripPrefix(item.title)}`
      push('due_soon', `due_soon:${item.id}:${stage}:${todayYmd}`, title, `来源：${item.source}。建议现在排一个 25 分钟番茄钟先动起来。`, item.id)
    }
  }

  // 3) 晚间跟进（「照上次那样」的未办完跟进闭环：列出今天没做完的待办，可一键改到明天）
  if (settings.followUpUnfinished && hour >= settings.eveningHour) {
    const unfinished = input.unfinishedTodayTodos
    if (unfinished.length) {
      const list = unfinished.slice(0, 5).map(t => `· ${t.title}`).join('\n')
      push('evening_followup', `evening:${todayYmd}`, `晚间跟进：还有 ${unfinished.length} 件事没勾掉`, `${list}${unfinished.length > 5 ? `\n…等共 ${unfinished.length} 件` : ''}\n没做完不丢人，点下方「改期到明天」我帮你排过去。`)
    }
  }

  // 4) 课醒新发现的截止事项
  for (const item of input.radar.filter(r => r.source === 'keqing').slice(0, 3)) {
    push('keqing', `keqing:${item.refId}:${item.dueDate}`, `课醒抓到截止：${stripPrefix(item.title)}`, `老师课堂上提到的时间点（${item.dueDate}，${formatDaysLeft(item)}），已放进 Deadline 雷达，别忘看。`, item.id)
  }

  if (!fresh.length && !input.manual) {
    return { fresh: [], skippedBy: '暂无新的待提醒事项（同主题在冷却期内或今天已推过）' }
  }
  return { fresh, skippedBy: null }
}

function stripPrefix(title: string): string {
  return title.replace(/^[^：:]{1,6}[：:]/, '')
}

export function unreadNoticeCount(notices: ProactiveNotice[]): number {
  return notices.filter(n => !n.read).length
}

/** 把今天还没做完或已逾期的待办统一改到明天（主动跟进「一键改期」闭环，返回新数组不改原引用）。 */
export function rescheduleDueTodosToTomorrow<T extends { id: string; due?: string; done: boolean }>(todos: T[], now: Date, includeToday = true): { next: T[]; movedIds: string[] } {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const tomorrowYmd = ymdFromLocalDate(tomorrow)
  const todayYmd = ymdFromLocalDate(now)
  const movedIds: string[] = []
  const next = todos.map(item => {
    if (item.done || !item.due) return item
    const shouldMove = includeToday ? item.due <= todayYmd : item.due < todayYmd
    if (!shouldMove || item.due >= tomorrowYmd) return item
    movedIds.push(item.id)
    return { ...item, due: tomorrowYmd }
  })
  return { next, movedIds }
}
