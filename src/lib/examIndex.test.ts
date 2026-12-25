import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * 隐私模式 / 存储被禁用时 localStorage.getItem 会直接抛。
 * 「题库多旧了」只是辅助信息，不能因为它把整页带崩。
 */
describe('examIndexAgeMs', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  // 动态 import 会连带加载题库 JSON，机器忙的时候能跑到几秒；默认 5s 会偶发超时，不是逻辑问题
  it('localStorage 抛错时返回 Infinity，不往上抛', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('storage denied') },
      setItem: () => { throw new Error('storage denied') },
      removeItem: () => undefined,
    })
    const { examIndexAgeMs } = await import('./examIndex')
    expect(() => examIndexAgeMs()).not.toThrow()
    expect(examIndexAgeMs()).toBe(Number.POSITIVE_INFINITY)
  }, 20000)
})