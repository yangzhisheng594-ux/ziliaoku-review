import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GRID_COL_COUNTS, nextGridCols, readGridCols } from './gridDensity'
import { forAll, intBetween, pick } from './propertyTestUtils'

/** 列数记忆：存储被人写脏、点了不存在的档位，都不能让网格塌成 0 列或 NaN 列 */
describe('书架列数：属性不变量', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    })
  })

  it('点多少次都只会落在 2–5 这四档里，且四下一次轮回', () => {
    forAll(2468, 200, rng => intBetween(rng, -50, 50), start => {
      let cols = start
      const seen: number[] = []
      for (let step = 0; step < 4; step += 1) {
        cols = nextGridCols(cols)
        expect(GRID_COL_COUNTS).toContain(cols as 2 | 3 | 4 | 5)
        seen.push(cols)
      }
      expect(nextGridCols(cols)).toBe(seen[0])
    })
  })

  it('存储里是任意垃圾都退回 3 列', () => {
    forAll(1357, 100, rng => pick(rng, ['', 'abc', '-1', '0', '6', '2.5', 'NaN', 'Infinity', ' 4 ', '3']), raw => {
      localStorage.setItem('zlk-grid-cols', raw)
      const cols = readGridCols()
      expect(GRID_COL_COUNTS).toContain(cols as 2 | 3 | 4 | 5)
      if (raw.trim() === '3' || raw.trim() === '4') expect(cols).toBe(Number(raw.trim()))
      else if (!GRID_COL_COUNTS.includes(Number(raw) as 2 | 3 | 4 | 5)) expect(cols).toBe(3)
    })
  })
})