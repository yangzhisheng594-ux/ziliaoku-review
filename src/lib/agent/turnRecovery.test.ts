import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  PENDING_TURN_KEY, clearPendingTurn, interpretTurnRecord, loadPendingTurn, newTurnId, recoverTurnResult, savePendingTurn,
} from './turnRecovery'

function memStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => { map.delete(key) },
    setItem: (key: string, value: string) => { map.set(key, value) },
  }
}

const g = globalThis as unknown as { window?: unknown }

describe('turnRecovery（P2 存档与恢复）', () => {
  beforeEach(() => { g.window = { localStorage: memStorage() } })
  afterEach(() => { delete g.window })

  it('轮次 id 合法且各不相同', () => {
    const a = newTurnId()
    const b = newTurnId()
    expect(a).toMatch(/^[A-Za-z0-9_-]{6,64}$/)
    expect(a).not.toBe(b)
  })

  it('存档 → 读回 → 清掉；坏数据当没有', () => {
    expect(loadPendingTurn()).toBeNull()
    savePendingTurn({ id: 't-abc123', text: '武汉今天多少度', startedAt: 1700000000000 })
    expect(loadPendingTurn()).toEqual({ id: 't-abc123', text: '武汉今天多少度', startedAt: 1700000000000 })
    clearPendingTurn()
    expect(loadPendingTurn()).toBeNull()
    window.localStorage.setItem(PENDING_TURN_KEY, '{bad json')
    expect(loadPendingTurn()).toBeNull()
    window.localStorage.setItem(PENDING_TURN_KEY, JSON.stringify({ id: 'bad id!!', text: 'x' }))
    expect(loadPendingTurn()).toBeNull()
  })

  it('电脑端记录翻译：running 继续等 / done 拿正文 / error 拿原因 / 其余算没记录', () => {
    expect(interpretTurnRecord({ status: 'running' })).toEqual({ state: 'pending', text: '' })
    expect(interpretTurnRecord({ status: 'done', text: '  答案在此  ' })).toEqual({ state: 'done', text: '答案在此' })
    expect(interpretTurnRecord({ status: 'done', text: '', tool_calls: ['add_todo'] })).toEqual({ state: 'incomplete', text: '' })
    expect(interpretTurnRecord({ status: 'error', error: '电脑端模型没回话' })).toEqual({ state: 'error', text: '电脑端模型没回话' })
    expect(interpretTurnRecord({ status: 'error' })).toEqual({ state: 'error', text: '电脑那边报错了' })
    expect(interpretTurnRecord({ id: 'x', status: 'missing' })).toEqual({ state: 'missing', text: '' })
    expect(interpretTurnRecord({ status: 'stale' })).toEqual({ state: 'missing', text: '' })
    expect(interpretTurnRecord(null)).toEqual({ state: 'missing', text: '' })
  })

  it('4.4.22 P0-3：手机失败后凭 turnId 取回——电脑已算完就直接拿答案，不再重问', async () => {
    const got = await recoverTurnResult('t-abc123', {
      getRecord: async () => ({ id: 't-abc123', status: 'done', text: '答案来了' }),
      now: () => 1000,
      sleep: async () => {},
    })
    expect(got).toBe('答案来了')
  })

  it('4.4.22 P0-3：还在算就继续轮询；一直没有这轮记录（超过宽限）或等到超时返回 null', async () => {
    let t = 0
    const seq = [{ status: 'running' }, { status: 'running' }, { status: 'done', text: '终于好了' }]
    let i = 0
    const got = await recoverTurnResult('t-abc123', {
      getRecord: async () => seq[Math.min(i++, seq.length - 1)],
      now: () => t,
      sleep: async () => { t += 1500 },
    })
    expect(got).toBe('终于好了')

    let t2 = 0
    const miss = await recoverTurnResult('t-abc123', {
      getRecord: async () => ({ id: 't-abc123', status: 'missing' }),
      now: () => t2,
      sleep: async () => { t2 += 1500 },
      timeoutMs: 60_000,
      missingGraceMs: 20_000,
    })
    expect(miss).toBeNull()
    expect(t2).toBeGreaterThanOrEqual(21_000)

    let t3 = 0
    const still = await recoverTurnResult('t-abc123', {
      getRecord: async () => ({ status: 'running' }),
      now: () => t3,
      sleep: async () => { t3 += 1500 },
      timeoutMs: 6000,
    })
    expect(still).toBeNull()
  })
})