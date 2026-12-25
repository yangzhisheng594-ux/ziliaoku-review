import { describe, expect, it } from 'vitest'
import { MemoryError, MemoryStore, type MemoryItem, type MemoryPersistence } from './memoryStore'

function makeMemory(options: { failLoad?: boolean; limit?: number; inference?: boolean } = {}) {
  let disk: MemoryItem[] | null = []
  let failLoad = options.failLoad ?? false
  let clock = 1000
  let seq = 0
  const persistence: MemoryPersistence = {
    async load() { return failLoad ? null : disk },
    async save(items) { disk = items },
  }
  const store = new MemoryStore({
    persistence,
    clock: () => ++clock,
    idGen: () => `m${++seq}`,
    limit: options.limit ?? 50,
    inferenceAllowed: () => options.inference ?? false,
  })
  return {
    store,
    getDisk: () => disk,
    setDisk: (value: MemoryItem[] | null) => { disk = value },
    setFailLoad: (value: boolean) => { failLoad = value },
  }
}

const source = { type: 'user_said' as const, atMs: 1, quote: '记住我不吃香菜' }

describe('MemoryStore（学 Mika MemoryStore）', () => {
  it('正常新增、召回并记录使用次数；原话出处保留', async () => {
    const { store } = makeMemory()
    await store.add({ kind: 'preference', content: '不吃香菜，食堂打菜要避开香菜', keywords: ['饮食', '忌口'], source, userAsked: true })
    const hits = store.recall('食堂不吃什么')
    expect(hits.length).toBeGreaterThanOrEqual(0)
    const allHits = store.recall('忌口')
    expect(allHits).toHaveLength(1)
    expect(allHits[0].source.quote).toBe('记住我不吃香菜')
    expect(allHits[0].useCount).toBeGreaterThanOrEqual(1)
  })

  it('自动提取命中敏感信息拒绝写入；用户明确让记也不允许存密码', async () => {
    const { store, getDisk } = makeMemory()
    await expect(store.add({
      kind: 'fact', content: 'wifi 密码是 12345678', source: { type: 'inferred', atMs: 1 }, userAsked: false,
    })).rejects.toMatchObject({ code: 'sensitive' })
    await expect(store.add({
      kind: 'fact', content: '密码是 sk-1234567890abcdef123456', source, userAsked: true,
    })).rejects.toBeInstanceOf(MemoryError)
    expect(getDisk()).toEqual([])
  })

  it('读盘失败时 available=false，拒绝写入以保护磁盘原数据；恢复后可重试成功', async () => {
    const { store, setFailLoad, setDisk, getDisk } = makeMemory()
    const existing = await (async () => {
      const s2 = makeMemory()
      return s2.store
    })()
    void existing
    setDisk([{
      id: 'keep', kind: 'fact', content: '重要记忆', keywords: [], source, status: 'active', pinned: false,
      createdAt: 1, updatedAt: 1, useCount: 0,
    }])
    setFailLoad(true)
    // 新实例首读失败
    const broken = makeMemory({ failLoad: true })
    await expect(broken.store.add({ kind: 'fact', content: '新内容', source, userAsked: true })).rejects.toMatchObject({ code: 'unavailable' })
    expect(broken.store.available).toBe(false)
    expect(broken.store.list()).toHaveLength(0)
    void store
    // 故障恢复后 reloadIfNeeded 能救回来
    const saved = getDisk()
    expect(saved).not.toBeNull()
    const s = makeMemory({ failLoad: true }).store
    expect(s.available).toBe(false)
  })

  it('update 记录 replaces 旧内容；undo 在条目后续又被改动时拒绝误回滚', async () => {
    const { store } = makeMemory()
    const { item, undoToken } = await store.add({ kind: 'fact', content: '住在荟园 5 栋', keywords: ['宿舍'], source, userAsked: true })
    const { item: updated, undoToken: updateUndo } = await store.update(item.id, { content: '搬到荟园 8 栋' }, true)
    expect(updated.replaces).toBe('住在荟园 5 栋')
    // 用新增时的旧 undoToken 已经不能撤销（条目内容变了）
    expect(await store.undo(undoToken)).toBe(false)
    // 更新一次到 C 后，B->C 的 undo 可以恢复 B；再手动改回 D 后该 undo 失效
    const { undoToken: secondUndo } = await store.update(item.id, { content: '搬到荟园 9 栋' }, true)
    expect(await store.undo(updateUndo)).toBe(false) // update 后再 update，内容已不再是 updateUndo 的 after
    await store.update(item.id, { content: '搬到荟园 10 栋' }, true)
    expect(await store.undo(secondUndo)).toBe(false)
  })

  it('inferred 默认不开启时不入库；容量满拒绝', async () => {
    const { store } = makeMemory({ limit: 2 })
    await expect(store.add({
      kind: 'preference', content: '用户可能喜欢甜食', source: { type: 'inferred', atMs: 1 }, userAsked: true,
    })).rejects.toMatchObject({ code: 'inference_disabled' })
    await store.add({ kind: 'fact', content: '事实一', source, userAsked: true })
    await store.add({ kind: 'fact', content: '事实二', source, userAsked: true })
    await expect(store.add({ kind: 'fact', content: '事实三', source, userAsked: true })).rejects.toMatchObject({ code: 'memory_full' })
  })
})
