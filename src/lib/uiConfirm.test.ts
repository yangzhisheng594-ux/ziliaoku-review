import { afterEach, describe, expect, it, vi } from 'vitest'
import { askConfirm, setConfirmHandler } from './uiConfirm'

/** node 环境没有 window：临时塞一个假的，模拟浏览器里的原生 confirm */
const g = globalThis as unknown as { window?: { confirm: (message: string) => boolean } }

afterEach(() => {
  setConfirmHandler(null)
  delete g.window
})

describe('askConfirm 确认入口', () => {
  it('没有宿主时退回原生 confirm，不把调用方卡死', async () => {
    const native = vi.fn(() => true)
    g.window = { confirm: native }
    await expect(askConfirm('删除', '会删掉')).resolves.toBe(true)
    expect(native).toHaveBeenCalledWith('删除\n\n会删掉')
  })

  it('挂了宿主就走应用内弹层，参数原样传过去', async () => {
    const spy = vi.fn(async () => false)
    setConfirmHandler(spy)
    await expect(askConfirm('删除资料集', '资料不会删', '删除')).resolves.toBe(false)
    expect(spy).toHaveBeenCalledWith('删除资料集', '资料不会删', '删除')
  })

  it('卸载宿主后再次退回原生 confirm', async () => {
    setConfirmHandler(vi.fn(async () => true))
    setConfirmHandler(null)
    const native = vi.fn(() => false)
    g.window = { confirm: native }
    await expect(askConfirm('删除', '不可恢复')).resolves.toBe(false)
    expect(native).toHaveBeenCalled()
  })

  it('宿主和 window 都没有时返回 false，而不是抛错', async () => {
    await expect(askConfirm('删除', '不可恢复')).resolves.toBe(false)
  })
})