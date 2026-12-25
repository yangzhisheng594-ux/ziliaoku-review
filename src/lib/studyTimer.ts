/**
 * 学习计时器纯逻辑与本机持久化（4.1.4：切页卸载后进行中的计时丢失）。
 * startedAt 为墙钟时间戳；运行中 elapsed 随真实时间增长，暂停时把累计秒数结算进 baseSeconds。
 */

export type TimerState = {
  /** 已暂停/已累计的秒数（浮点）。 */
  baseSeconds: number
  /** 本次开始/继续计时的时间戳；null 表示当前暂停。 */
  startedAt: number | null
}

export const IDLE_TIMER: TimerState = { baseSeconds: 0, startedAt: null }

const STORAGE_KEY = 'zlk-tools-study-timer-v1'

export function elapsedSeconds(timer: TimerState, now: number): number {
  const running = timer.startedAt === null ? 0 : Math.max(0, (now - timer.startedAt) / 1000)
  return timer.baseSeconds + running
}

export function pauseTimer(timer: TimerState, now: number): TimerState {
  if (timer.startedAt === null) return timer
  const segment = Math.max(0, (now - timer.startedAt) / 1000)
  return { baseSeconds: timer.baseSeconds + segment, startedAt: null }
}

export function resumeTimer(timer: TimerState, now: number): TimerState {
  if (timer.startedAt !== null) return timer
  return { baseSeconds: timer.baseSeconds, startedAt: now }
}

/** 把任意来源（localStorage / 旧版本 / 损坏数据）收敛成合法 TimerState，绝不抛异常。 */
export function parseTimerState(raw: unknown): TimerState {
  if (!raw || typeof raw !== 'object') return IDLE_TIMER
  const obj = raw as Record<string, unknown>
  const base = typeof obj.baseSeconds === 'number' && Number.isFinite(obj.baseSeconds) && obj.baseSeconds >= 0
    ? obj.baseSeconds
    : 0
  const startedAt = typeof obj.startedAt === 'number' && Number.isFinite(obj.startedAt) && obj.startedAt >= 0
    ? obj.startedAt
    : null
  return { baseSeconds: base, startedAt }
}

export function loadTimer(): TimerState {
  try {
    const text = localStorage.getItem(STORAGE_KEY)
    return text ? parseTimerState(JSON.parse(text)) : IDLE_TIMER
  } catch {
    return IDLE_TIMER
  }
}

export function saveTimer(timer: TimerState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(timer))
  } catch {
    /* 隐私模式 / 存储满：忽略，计时仍在内存中可用 */
  }
}

export function clearTimer(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* ignore */
  }
}
