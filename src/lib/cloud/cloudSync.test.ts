import { describe, expect, it, vi } from 'vitest'
import { CloudClient, CloudApiError } from './cloudClient'
import { computeSyncPlan, commitSyncCursor, realignMetaHashesToLocal, type SyncMeta } from './cloudSync'
import { preserveConcurrentLocalEdits, reconcilePushedMeta } from './cloudSyncRunner'

function makeStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)) },
    removeItem: (k: string) => { map.delete(k) },
  }
}

describe('2.0 云端客户端与云同步计划器', () => {
  it('cloudClient 未配置服务器地址时给明确提示；连不上时给不可达中文错误；正常请求带 Bearer', async () => {
    const store = makeStorage()
    const g = globalThis as unknown as { localStorage?: Storage }
    const prev = g.localStorage
    g.localStorage = store as unknown as Storage
    try {
      const client = new CloudClient()
      await expect(client.listPosts()).rejects.toMatchObject({ code: 'not_configured' })

      store.setItem('zlk.cloud.settings.v1', JSON.stringify({ baseUrl: 'http://cloud.test', autoSync: false, modelMode: 'direct' }))
      const unreachable = new CloudClient({ fetchFn: vi.fn(async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch })
      await expect(unreachable.listPosts()).rejects.toMatchObject({ code: 'unreachable' })

      const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        void url
        expect(init?.headers).toMatchObject({ Authorization: 'Bearer tok-abc' })
        return new Response(JSON.stringify({ posts: [] }), { status: 200 })
      }) as unknown as typeof fetch
      store.setItem('zlk.cloud.token.v1', JSON.stringify('tok-abc'))
      const okClient = new CloudClient({ fetchFn: fetchMock })
      await okClient.listPosts()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(new CloudApiError(402, 'payment_required', '需解锁').status).toBe(402)
    } finally {
      g.localStorage = prev
    }
  })

  it('默认 CloudClient 不注入 fetchFn 也能正常请求（回归：this.fetchFn 未绑定触发 Illegal invocation 被误报连不上服务器）', async () => {
    const store = makeStorage()
    store.setItem('zlk.cloud.settings.v1', JSON.stringify({ baseUrl: 'http://cloud.test', autoSync: false, modelMode: 'direct' }))
    const g = globalThis as unknown as { localStorage?: Storage }
    const prev = g.localStorage
    const prevFetch = globalThis.fetch
    g.localStorage = store as unknown as Storage
    const seenThis: unknown[] = []
    globalThis.fetch = function (this: unknown, ...args: unknown[]) {
      void args
      seenThis.push(this)
      if (this !== undefined && this !== globalThis) throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")
      return Promise.resolve(new Response(JSON.stringify({ ok: true, modelConfigured: false, voiceprintConfigured: false }), { status: 200 }))
    } as unknown as typeof fetch
    try {
      const res = await new CloudClient().health()
      expect(res.ok).toBe(true)
      expect(seenThis).toHaveLength(1)
    } finally {
      globalThis.fetch = prevFetch
      g.localStorage = prev
    }
  })

  it('同步计划：本地修改推送、本地删除发墓碑、远端新版本覆盖、远端墓碑删除本地', () => {
    const baseMeta: SyncMeta = { hashes: {}, updatedAt: {}, tombstones: {}, cursor: 0 }
    // 第 1 轮：两台设备都只有初始数据，第 1 台本地把 t1 改成「改后」，t2 本地删掉
    const firstSync = computeSyncPlan({
      localByColl: { todos: [{ id: 't1', title: 'v1' }, { id: 't2', title: '将被我删掉' }] },
      meta: baseMeta, pulled: [], nowMs: 1000,
    })
    expect(firstSync.pushItems.length).toBe(2) // 首次全部未对齐项会推送
    const alignedMeta = commitSyncCursor(firstSync.nextMeta, 1000)

    const step2 = computeSyncPlan({
      localByColl: { todos: [{ id: 't1', title: '改后', done: false }] },
      meta: alignedMeta, pulled: [], nowMs: 2000,
    })
    expect(step2.pushItems).toEqual([
      { coll: 'todos', id: 't1', data: { id: 't1', title: '改后', done: false }, updatedAt: 2000 },
      { coll: 'todos', id: 't2', data: {}, updatedAt: 2000, deleted: true },
    ])

    // 第 2 台设备拉到了 t1 的新版本和 t2 墓碑 → 本地应用
    const step3 = computeSyncPlan({
      localByColl: { todos: [{ id: 't1', title: '旧版' }, { id: 't2', title: '将被我删掉' }] },
      meta: commitSyncCursor(alignedMeta, 1500),
      pulled: [
        { coll: 'todos', id: 't1', data: { title: '改后', done: false }, updatedAt: 2000, deleted: false },
        { coll: 'todos', id: 't2', data: {}, updatedAt: 2000, deleted: true },
      ],
      nowMs: 2500,
    })
    expect(step3.mergedByColl.todos).toEqual([{ id: 't1', title: '改后', done: false }])
    expect(step3.stats.appliedTombstoneCount).toBe(1)
    expect(step3.mergedByColl.todos[0].title).toBe('改后')
    expect(step3.pushItems).toEqual([]) // 已对齐元数据的远端拉取不得产生回声推送
  })
})

describe('云同步可靠性加固（防分页丢失/在途覆盖/墓碑复活/假脏回声）', () => {
  it('cloudClient.syncPull 自动翻完所有增量页并只取首屏高水位 serverTime', async () => {
    const store = makeStorage()
    store.setItem('zlk.cloud.settings.v1', JSON.stringify({ baseUrl: 'http://cloud.test', autoSync: false, modelMode: 'direct' }))
    const g = globalThis as unknown as { localStorage?: Storage }
    const prev = g.localStorage
    g.localStorage = store as unknown as Storage
    try {
      const urls: string[] = []
      const fetchMock = vi.fn(async (url: string | URL | Request) => {
        urls.push(String(url))
        if (urls.length === 1) return new Response(JSON.stringify({ serverTime: 7777, hasMore: true, lastUpdatedAt: 100, lastSeq: 10, items: [{ coll: 'todos', id: 'a', data: {}, updatedAt: 100, deleted: false }] }), { status: 200 })
        return new Response(JSON.stringify({ serverTime: 9999, hasMore: false, items: [{ coll: 'todos', id: 'b', data: {}, updatedAt: 101, deleted: false }] }), { status: 200 })
      }) as unknown as typeof fetch
      const res = await new CloudClient({ fetchFn: fetchMock }).syncPull(50)
      expect(res.serverTime).toBe(7777)
      expect(res.items.map(x => x.id)).toEqual(['a', 'b'])
      expect(urls[1]).toContain('pageSince=100')
      expect(urls[1]).toContain('afterSeq=10')
    } finally {
      g.localStorage = prev
    }
  })

  it('401 unauthorized 自动清理过期 token，超时给出明确中文提示', async () => {
    const store = makeStorage()
    store.setItem('zlk.cloud.settings.v1', JSON.stringify({ baseUrl: 'http://cloud.test', autoSync: false, modelMode: 'direct' }))
    store.setItem('zlk.cloud.token.v1', JSON.stringify('expired-token'))
    const g = globalThis as unknown as { localStorage?: Storage }
    const prev = g.localStorage
    g.localStorage = store as unknown as Storage
    try {
      const unauth = new CloudClient({ fetchFn: (async () => new Response(JSON.stringify({ error: { code: 'unauthorized', message: '登录已过期' } }), { status: 401 })) as unknown as typeof fetch })
      await expect(unauth.me()).rejects.toMatchObject({ status: 401, message: '登录状态已失效，请重新登录后再操作' })
      expect(store.getItem('zlk.cloud.token.v1')).toBeNull()

      const hanging = new CloudClient({ fetchFn: ((_u: unknown, init?: RequestInit) => new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))
      })) as unknown as typeof fetch })
      const hangingAsClient = hanging as unknown as { request: (m: string, p: string, o?: { timeoutMs?: number }) => Promise<unknown> }
      await expect(hangingAsClient.request('GET', '/api/health', { timeoutMs: 20 })).rejects.toMatchObject({ code: 'timeout' })
    } finally {
      g.localStorage = prev
    }
  })

  it('在途本地编辑保护：新建保留、改动不被旧快照覆盖、在途删除不被远端写回复活', () => {
    const initial = [{ id: '1', title: '旧' }, { id: '2', title: '会被用户同步中删掉' }]
    const merged = [{ id: '1', title: '远端旧版覆盖' }, { id: '2', title: '会被用户同步中删掉' }, { id: '3', title: '远端新增' }]
    const current = [{ id: '1', title: '用户在同步期间刚改的标题' }, { id: '4', title: '用户在同步期间新建的' }]
    const out = preserveConcurrentLocalEdits(initial, merged, current)
    const byId = Object.fromEntries(out.map(r => [r.id, r.title]))
    expect(byId['1']).toBe('用户在同步期间刚改的标题')
    expect(byId['2']).toBeUndefined()
    expect(byId['3']).toBe('远端新增')
    expect(byId['4']).toBe('用户在同步期间新建的')
  })

  it('被拒推送项恢复 baseMeta 脏状态下次重推，已接受项保留已同步哈希', () => {
    const base: SyncMeta = { hashes: { 'todos::a': 'old-hash' }, updatedAt: { 'todos::a': 100 }, tombstones: {}, cursor: 10 }
    const cand: SyncMeta = { hashes: { 'todos::a': 'new-hash', 'todos::b': 'hash-b' }, updatedAt: { 'todos::a': 200, 'todos::b': 200 }, tombstones: {}, cursor: 10 }
    const { meta, failedKeys } = reconcilePushedMeta(base, cand, [{ coll: 'todos', id: 'a' }, { coll: 'todos', id: 'b' }], ['todos::a'])
    expect(failedKeys).toEqual(['todos::b'])
    expect(meta.hashes['todos::a']).toBe('new-hash')
    expect(meta.hashes['todos::b']).toBeUndefined()
    expect(meta.updatedAt['todos::b']).toBeUndefined()
  })

  it('写回后按真实落盘行对齐哈希：sanitizer 裁剪字段/取整金额后下一轮 0 回声推送', () => {
    const inputLocal = { todos: [{ id: 't1', title: '待办A', amount: 12.345, note: '会被裁掉' }], exams: [], ledger: [], custom_deadlines: [], notes: [] }
    const p1 = computeSyncPlan({ localByColl: inputLocal, meta: { hashes: {}, updatedAt: {}, tombstones: {}, cursor: 0 }, pulled: [], nowMs: 1000 })
    // 模拟本地存储 sanitizer：金额取整、丢掉 note 字段
    const persisted = { todos: [{ id: 't1', title: '待办A', amount: 12.35 }], exams: [], ledger: [], custom_deadlines: [], notes: [] }
    const aligned = realignMetaHashesToLocal(commitSyncCursor(p1.nextMeta, 500), persisted)
    const p2 = computeSyncPlan({ localByColl: persisted, meta: aligned, pulled: [], nowMs: 2000 })
    expect(p2.pushItems).toEqual([])
  })
})