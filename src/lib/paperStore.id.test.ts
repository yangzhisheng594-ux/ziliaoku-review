import { describe, expect, it } from 'vitest'
import { newLocalPaperId } from './paperStore'

/**
 * 回归：以前 id 用 `local-paper-${Date.now()}`，同一毫秒连存两次会落到同一个主键上，
 * 后一次导入直接把前一次顶掉（用户看到「导入了但题库里没有」）。
 */
describe('newLocalPaperId', () => {
  it('同一毫秒内多次生成也不重复', () => {
    const ids = new Set(Array.from({ length: 2000 }, () => newLocalPaperId()))
    expect(ids.size).toBe(2000)
  })

  it('保留 local-paper 前缀，便于和内置题区分', () => {
    expect(newLocalPaperId().startsWith('local-paper-')).toBe(true)
  })
})