import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  PENDING_TURN_KEY, clearPendingTurn, interpretTurnRecord, loadPendingTurn, newTurnId, savePendingTurn,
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
})