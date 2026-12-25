import { describe, expect, it } from 'vitest'
import { buildNativeProactiveCandidates, nextFireOutsideQuiet } from './nativeProactive'
import { DEFAULT_PROACTIVE_SETTINGS } from './proactive'
import type { RadarItem } from './deadlineRadar'

describe('4.0 原生后台提醒候选纯逻辑', () => {
  it('免打扰跨午夜：晚间落入免打扰推到明早结束点，上午不受影响', () => {
    const now = new Date('2026-12-23T10:00:00')
    const pushed = nextFireOutsideQuiet(now, new Date('2026-12-23T23:00:00').getTime(), '22:30', '07:30')
    const d = new Date(pushed)
    expect(d.getDate()).toBe(24)
    expect(d.getHours()).toBe(7)
    expect(d.getMinutes()).toBe(30)

    const morningInQuiet = nextFireOutsideQuiet(new Date('2026-12-23T05:00:00'), new Date('2026-12-23T06:00:00').getTime(), '22:30', '07:30')
    expect(new Date(morningInQuiet).getHours()).toBe(7)
    // 白天不落在免打扰内，保持原值（不早于 now+5min）
    const noonMs = new Date('2026-12-23T12:00:00').getTime()
    expect(nextFireOutsideQuiet(now, noonMs, '22:30', '07:30')).toBe(noonMs)
  })

  it('候选包含早报、临期雷达项与复习到期，页面参数真实可跳', () => {
    const now = new Date('2026-12-23T08:00:00')
    const radar = [
      { id: 'r1', refId: 'r1', source: 'exam', title: '考试：水产生物学', dueDate: '2026-12-23', daysLeft: 0, overdue: false, risk: 'critical' },
      { id: 'r2', refId: 'r2', source: 'todo', title: '低优先级', dueDate: '2026-12-30', daysLeft: 7, overdue: false, risk: 'low' },
    ] as unknown as RadarItem[]
    const s = { ...DEFAULT_PROACTIVE_SETTINGS, enabled: true }
    const cands = buildNativeProactiveCandidates({ now, settings: s, radar, reviewDueCount: 9 })
    expect(cands.some(c => c.id.startsWith('morning:') && c.page === 'agent')).toBe(true)
    expect(cands.some(c => c.id.startsWith('due:r1:') && c.page === 'radar' && c.title.includes('水产生物学'))).toBe(true)
    expect(cands.some(c => c.id.startsWith('due:r2:'))).toBe(false) // low 风险不进后台候选
    expect(cands.some(c => c.id.startsWith('review-due:') && c.page === 'review')).toBe(true)
    for (const c of cands) expect(c.fireAtMs).toBeGreaterThan(now.getTime())
  })

  it('复习已清完时不生成复习提醒候选', () => {
    const cands = buildNativeProactiveCandidates({ now: new Date('2026-12-23T08:00:00'), settings: { ...DEFAULT_PROACTIVE_SETTINGS, enabled: true }, radar: [], reviewDueCount: 0 })
    expect(cands.some(c => c.id.startsWith('review-due:'))).toBe(false)
  })

  it('早报与晚复习标记 onceOnly；跨午夜时复习候选不与次日早报同点双弹', () => {
    const s = { ...DEFAULT_PROACTIVE_SETTINGS, enabled: true }
    const night = new Date('2026-12-23T23:00:00') // 免打扰内：复习提醒若顺延到明早 07:30 会与早报撞车
    const cands = buildNativeProactiveCandidates({ now: night, settings: s, radar: [], reviewDueCount: 5 })
    const morning = cands.find(c => c.id.startsWith('morning:'))
    expect(morning?.onceOnly).toBe(true)
    expect(cands.some(c => c.id.startsWith('review-due:'))).toBe(false)

    // 上午 10 点（非静默）：当晚 19:00 的复习提醒保留且标记 onceOnly，id 日期与触发日一致
    const day = buildNativeProactiveCandidates({ now: new Date('2026-12-23T10:00:00'), settings: s, radar: [], reviewDueCount: 5 })
    const rev = day.find(c => c.id.startsWith('review-due:'))
    expect(rev?.onceOnly).toBe(true)
    expect(new Date(rev!.fireAtMs).getHours()).toBe(19)
    expect(rev!.id).toBe('review-due:2026-12-23')
  })
})
