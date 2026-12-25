/**
 * 学习计时器属性测试 —— 对应 4.1.4 审计 #1：
 * 计时中切页导致 ToolsPage 卸载，进行中的计时（base/startedAt 纯内存）丢失。
 * 持久化与脏数据收敛之外，重点保证“暂停/继续/结算”的时间算术在任意操作序列下不回退、不重复计段。
 */
import { describe, expect, it } from 'vitest'
import * as fc from 'fast-check'
import {
  IDLE_TIMER, elapsedSeconds, parseTimerState, pauseTimer, resumeTimer, type TimerState,
} from '../studyTimer'

describe('studyTimer 时间算术', () => {
  it('空闲态 elapsed 恒为 0；运行态等于 base 加墙钟差值，时钟回拨不产生负数', () => {
    fc.assert(fc.property(
      fc.double({ min: 0, max: 1e6, noNaN: true }),
      fc.integer({ min: 0, max: 1e12 }),
      fc.integer({ min: 0, max: 1e12 }),
      (base, startedAt, now) => {
        expect(elapsedSeconds(IDLE_TIMER, now)).toBe(0)
        const running: TimerState = { baseSeconds: base, startedAt }
        const expected = base + Math.max(0, (now - startedAt) / 1000)
        expect(elapsedSeconds(running, now)).toBeCloseTo(expected, 9)
        expect(elapsedSeconds(running, now)).toBeGreaterThanOrEqual(base)
      },
    ))
  })

  it('暂停结算：startedAt 清空、base 增加且增量非负；暂停后时间不再增长', () => {
    fc.assert(fc.property(
      fc.double({ min: 0, max: 1e5, noNaN: true }),
      fc.integer({ min: 0, max: 1e12 }),
      fc.integer({ min: 0, max: 1e12 }),
      (base, startedAt, now) => {
        const paused = pauseTimer({ baseSeconds: base, startedAt }, now)
        expect(paused.startedAt).toBeNull()
        expect(paused.baseSeconds).toBeGreaterThanOrEqual(base)
        const frozenNow = now + 10_000_000
        expect(elapsedSeconds(paused, frozenNow)).toBe(paused.baseSeconds)
      },
    ))
  })

  it('暂停/继续幂等：已暂停再暂停、运行中再继续都不改变状态', () => {
    fc.assert(fc.property(
      fc.double({ min: 0, max: 1e5, noNaN: true }),
      fc.integer({ min: 1, max: 1e12 }),
      (base, now) => {
        const paused: TimerState = { baseSeconds: base, startedAt: null }
        expect(pauseTimer(paused, now)).toBe(paused)
        const running: TimerState = { baseSeconds: base, startedAt: now }
        expect(resumeTimer(running, now + 1)).toBe(running)
      },
    ))
  })

  it('任意运行段序列：暂停-继续交替后累计时长等于各段时长之和（不重复、不丢失）', () => {
    // 每段时长取整数毫秒，避免长链路浮点误差累积
    const segmentsArb = fc.array(fc.integer({ min: 0, max: 600_000 }), { maxLength: 30 })
    fc.assert(fc.property(segmentsArb, (segments) => {
      let now = 1_000_000_000_000
      let timer = resumeTimer(IDLE_TIMER, now)
      let totalMs = 0
      for (const durationMs of segments) {
        now += durationMs
        totalMs += durationMs
        timer = pauseTimer(timer, now)
        if (durationMs > 0 || timer.startedAt === null) {
          now += 1 // 暂停间隔
          timer = resumeTimer(timer, now)
        }
      }
      // 末尾若停在运行态，先结算到当前 now（最后一段已在 pause 中结算，这里幂等）
      const settled = timer.startedAt === null ? timer : pauseTimer(timer, now)
      expect(settled.baseSeconds).toBeCloseTo(totalMs / 1000, 6)
    }))
  })

  it('parseTimerState 对任意脏输入都收敛为合法状态，不抛异常', () => {
    fc.assert(fc.property(fc.anything(), (raw) => {
      const parsed = parseTimerState(raw)
      expect(Number.isFinite(parsed.baseSeconds)).toBe(true)
      expect(parsed.baseSeconds).toBeGreaterThanOrEqual(0)
      if (parsed.startedAt !== null) {
        expect(Number.isFinite(parsed.startedAt)).toBe(true)
        expect(parsed.startedAt).toBeGreaterThanOrEqual(0)
      }
    }))
  })

  it('合法持久化数据可往返解析', () => {
    fc.assert(fc.property(
      fc.double({ min: 0, max: 1e7, noNaN: true }),
      fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 1e12 })),
      (baseSeconds, startedAt) => {
        const parsed = parseTimerState(JSON.parse(JSON.stringify({ baseSeconds, startedAt })))
        expect(parsed.baseSeconds).toBeCloseTo(baseSeconds, 9)
        expect(parsed.startedAt).toBe(startedAt)
      },
    ))
  })
})
