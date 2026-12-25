/**
 * 滚动位置记忆属性测试 —— 对应 4.1.4 审计：
 *  #3 一级页返回后滚动位置丢失；#4 录音小条返回也被强制回顶。
 * React 层负责监听/恢复，这里保证“按页存取、隔离、覆盖、非法值不污染”的核心约定。
 */
import { describe, expect, it } from 'vitest'
import * as fc from 'fast-check'
import { ScrollMemory } from '../scrollMemory'

const PAGES = ['home', 'tools', 'life', 'agent', 'settings'] as const
type P = (typeof PAGES)[number]
const pageArb = fc.constantFrom(...PAGES)
const validY = fc.double({ min: 0, max: 1e8, noNaN: true })
const invalidY = fc.oneof(
  fc.constant(Number.NaN),
  fc.constant(Number.POSITIVE_INFINITY),
  fc.constant(Number.NEGATIVE_INFINITY),
  fc.double({ max: -1e-6, noNaN: true }),
)

describe('ScrollMemory', () => {
  it('合法滚动值存取往返一致', () => {
    fc.assert(fc.property(pageArb, validY, (page, y) => {
      const mem = new ScrollMemory<P>()
      mem.save(page, y)
      expect(mem.restore(page)).toBe(y)
      expect(mem.has(page)).toBe(true)
    }))
  })

  it('不同页面的位置互相隔离', () => {
    const twoPages = fc.tuple(pageArb, pageArb).filter(([a, b]) => a !== b)
    fc.assert(fc.property(twoPages, validY, validY, ([a, b], ya, yb) => {
      const mem = new ScrollMemory<P>()
      mem.save(a, ya)
      mem.save(b, yb)
      expect(mem.restore(a)).toBe(ya)
      expect(mem.restore(b)).toBe(yb)
    }))
  })

  it('同一页面多次保存以最后一个合法值为准', () => {
    fc.assert(fc.property(pageArb, fc.array(validY, { minLength: 1, maxLength: 20 }), (page, ys) => {
      const mem = new ScrollMemory<P>()
      for (const y of ys) mem.save(page, y)
      expect(mem.restore(page)).toBe(ys[ys.length - 1])
    }))
  })

  it('非法值被忽略：首次非法回退 0；已有合法值时非法值不覆盖', () => {
    fc.assert(fc.property(pageArb, validY, invalidY, (page, good, bad) => {
      const fresh = new ScrollMemory<P>()
      fresh.save(page, bad)
      expect(fresh.restore(page)).toBe(0)
      expect(fresh.has(page)).toBe(false)

      const seeded = new ScrollMemory<P>()
      seeded.save(page, good)
      seeded.save(page, bad)
      expect(seeded.restore(page)).toBe(good)
    }))
  })

  it('从未记录的页面默认回到顶部 0（保留“进新页面回顶”的原行为）', () => {
    fc.assert(fc.property(pageArb, (page) => {
      const mem = new ScrollMemory<P>()
      expect(mem.restore(page)).toBe(0)
    }))
  })
})
