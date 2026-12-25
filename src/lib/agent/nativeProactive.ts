/**
 * 4.0 原生后台主动提醒桥：把设置和真实本地数据算出的候选提醒推给安卓原生 AlarmManager，
 * 即使 App 进程被系统杀掉、息屏或手机重启，到点也能弹系统通知（点击深链直达对应页）。
 * 纯函数构建候选列表供单测直接验证，不碰 localStorage 的地方均可直接跑。
 */
import type { RadarItem } from './deadlineRadar'
import { formatDaysLeft, ymdFromLocalDate } from './deadlineRadar'
import type { ProactiveSettings } from './proactive'
import { loadProactiveState } from './localAgentData'
import { collectRadarNow } from './localAgentData'
import { getAll, type ReviewItem } from '../localStore'
import { isDue } from '../spacedRepetition'

export type NativeProactiveCandidate = {
  id: string
  title: string
  body: string
  fireAtMs: number
  page: string
  onceOnly?: boolean
}

function hmMinutes(hm: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim())
  if (!m) return fallback
  return Number(m[1]) * 60 + Number(m[2])
}

/** 把一个候选时间推挤出免打扰时段（跨午夜区间正确处理），且保证晚于当前时间。 */
export function nextFireOutsideQuiet(now: Date, desiredFireMs: number, quietStart: string, quietEnd: string): number {
  const nowMs = now.getTime()
  let target = new Date(Math.max(nowMs + 5 * 60_000, desiredFireMs))
  const qs = hmMinutes(quietStart, 22 * 60 + 30)
  const qe = hmMinutes(quietEnd, 7 * 60 + 30)
  if (qs === qe) return target.getTime()

  const inQuiet = (m: number) => (qs > qe ? m >= qs || m < qe : m >= qs && m < qe)
  for (let i = 0; i < 4; i += 1) {
    const curMin = target.getHours() * 60 + target.getMinutes()
    if (!inQuiet(curMin)) return target.getTime()
    // 推到免打扰结束点 qe；若跨午夜且当前在晚间段，qe 落在第二天
    const nextEnd = new Date(target.getFullYear(), target.getMonth(), target.getDate(), Math.floor(qe / 60), qe % 60, 0, 0)
    if (nextEnd.getTime() <= target.getTime()) nextEnd.setDate(nextEnd.getDate() + 1)
    target = nextEnd
  }
  return target.getTime()
}

export function buildNativeProactiveCandidates(input: {
  now: Date
  settings: ProactiveSettings
  radar: RadarItem[]
  reviewDueCount: number
}): NativeProactiveCandidate[] {
  const { now, settings, radar, reviewDueCount } = input
  const nowMs = now.getTime()
  const out: NativeProactiveCandidate[] = []

  // 1) 下一场早报（每天一次，到 morningHour:30，若在免打扰内自动顺延到免打扰结束）
  const desiredMorning = new Date(now.getFullYear(), now.getMonth(), now.getDate(), settings.morningHour, 30, 0, 0).getTime()
  const morningFire = nextFireOutsideQuiet(now, desiredMorning <= nowMs ? desiredMorning + 86_400_000 : desiredMorning, settings.quietStart, settings.quietEnd)
  const morningDate = new Date(morningFire)
  out.push({
    id: `morning:${ymdFromLocalDate(morningDate)}`,
    title: '今日学习早报',
    body: `早安！复习卡到期 ${reviewDueCount} 道，点这里看今日课程、临期截止与昨日未办完跟进。`,
    fireAtMs: morningFire,
    page: 'agent',
    onceOnly: true,
  })

  // 2) 临期/逾期截止候选（错峰 20 分钟，配合原生冷却与预算防刷屏）
  const hot = radar.filter(r => r.risk === 'critical' || r.risk === 'high').slice(0, 10)
  hot.forEach((item, idx) => {
    const stage = item.overdue ? 'overdue' : item.daysLeft === 0 ? 'today' : 'soon'
    const desired = nowMs + (10 + idx * 20) * 60_000
    const fireAt = nextFireOutsideQuiet(now, desired, settings.quietStart, settings.quietEnd)
    out.push({
      id: `due:${item.id}:${item.dueDate}:${stage}`,
      title: `${item.overdue ? '逾期提醒' : formatDaysLeft(item)}：${item.title.replace(/^[^：:]{1,6}[：:]/, '')}`.slice(0, 40),
      body: `来源：${item.source} · 截止日 ${item.dueDate}。点击查看详情并排一个番茄钟先动起来。`,
      fireAtMs: fireAt,
      page: 'radar',
    })
  })

  // 3) 复习到期提醒（每晚 19:00 档，到点非静默才发；跨午夜顺延到明天的不重复发，避免与次日早报同点双弹）
  if (reviewDueCount > 0) {
    const desiredReview = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 19, 0, 0, 0).getTime()
    const reviewFire = nextFireOutsideQuiet(now, desiredReview, settings.quietStart, settings.quietEnd)
    const sameDayAsNow = ymdFromLocalDate(new Date(reviewFire)) === ymdFromLocalDate(now)
    const farFromMorning = Math.abs(reviewFire - morningFire) > 2 * 60 * 60_000
    if (sameDayAsNow && farFromMorning) {
      out.push({
        id: `review-due:${ymdFromLocalDate(new Date(reviewFire))}`,
        title: `今日复习还有 ${reviewDueCount} 道到期`,
        body: '错题/复习卡到了该巩固的时间，每天清一点比期末突击轻松得多。',
        fireAtMs: reviewFire,
        page: 'review',
        onceOnly: true,
      })
    }
  }

  return out.slice(0, 40)
}

type ZlkProactiveBridge = { configure?: (json: string) => boolean; status?: () => string; runOnce?: () => number }

function getBridge(): ZlkProactiveBridge | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { ZlkProactive?: ZlkProactiveBridge }).ZlkProactive || null
}

export function isNativeProactiveSupported(): boolean {
  const b = getBridge()
  return Boolean(b && typeof b.configure === 'function')
}

export type NativeProactiveStatus = { supported: boolean; enabled: boolean; candidateCount: number; alarmActive: boolean; dayCount: number; lastTickAt: number; lastResult: string }

export function readNativeProactiveStatus(): NativeProactiveStatus | null {
  const b = getBridge()
  if (!b?.status) return null
  try {
    const parsed = JSON.parse(b.status()) as Partial<NativeProactiveStatus>
    return {
      supported: parsed.supported !== false,
      enabled: Boolean(parsed.enabled),
      candidateCount: Number(parsed.candidateCount || 0),
      alarmActive: Boolean(parsed.alarmActive),
      dayCount: Number(parsed.dayCount || 0),
      lastTickAt: Number(parsed.lastTickAt || 0),
      lastResult: typeof parsed.lastResult === 'string' ? parsed.lastResult : '',
    }
  } catch { return null }
}

/** 同步候选提醒到原生桥（关闭开关时也推送 enabled:false 让原生取消闹钟）。返回是否成功写入原生。 */
export async function syncNativeProactive(): Promise<boolean> {
  const b = getBridge()
  if (!b?.configure) return false
  try {
    const state = loadProactiveState()
    const s = state.settings
    // 关闭时不用拉 IndexedDB，直接写空候选并关闭原生闹钟，最省资源
    if (!s.enabled) {
      return b.configure(JSON.stringify({
        enabled: false, quietStart: s.quietStart, quietEnd: s.quietEnd,
        dailyBudget: s.dailyBudget, cooldownMinutes: s.cooldownMinutes, candidates: [],
      })) === true
    }
    const [radar, reviews] = await Promise.all([
      collectRadarNow().catch(() => [] as RadarItem[]),
      getAll<ReviewItem>('reviews').catch(() => [] as ReviewItem[]),
    ])
    const nowMs = Date.now()
    const reviewDueCount = reviews.filter(r => isDue(r, nowMs)).length
    const candidates = buildNativeProactiveCandidates({ now: new Date(nowMs), settings: s, radar, reviewDueCount })
    return b.configure(JSON.stringify({
      enabled: s.enabled, quietStart: s.quietStart, quietEnd: s.quietEnd,
      dailyBudget: s.dailyBudget, cooldownMinutes: s.cooldownMinutes, candidates,
    })) === true
  } catch {
    return false
  }
}
