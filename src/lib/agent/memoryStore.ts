/**
 * 长期记忆库（学 Mika MemoryStore.kt 的核心经验）：
 * 1. 单一写入口 + Promise 串行锁：并发写入排队执行，绝不互相覆盖。
 * 2. 读失败不盲写：首次 load 返回 null（损坏/读取异常）时 available=false，拒绝一切写入，
 *    防止用空表把用户真实记忆文件盖掉；reloadIfNeeded 下次可重试恢复。
 * 3. 来源与可撤销：区分 user_said（带原话 quote）/ manual（用户手填）/ inferred（默认关，需开关）；
 *    update 保留 replaces 旧版本；undo 令牌只在条目仍是本次改动后的样子才生效（学 MemoryStore.undo 防误抹后续修改）。
 * 4. 自动提取（userAsked=false）写入前过 SensitiveFilter；用户亲口要求记的事实也不存密码与 Key。
 */
import { sensitiveHit, SENSITIVE_REJECT_MESSAGES } from './sensitiveFilter'

export type MemoryKind = 'fact' | 'preference' | 'procedure'
export type MemorySourceType = 'user_said' | 'manual' | 'inferred'
export type MemoryStatus = 'active' | 'pending'

export type MemorySource = {
  type: MemorySourceType
  quote?: string
  atMs: number
}

export type MemoryItem = {
  id: string
  kind: MemoryKind
  content: string
  keywords: string[]
  source: MemorySource
  status: MemoryStatus
  pinned: boolean
  createdAt: number
  updatedAt: number
  lastUsedAt?: number
  useCount: number
  replaces?: string | null
}

export type MemoryPersistence = {
  load(): Promise<MemoryItem[] | null>
  save(items: MemoryItem[]): Promise<void>
}

export type MemoryErrorCode =
  | 'unavailable' | 'sensitive' | 'too_long' | 'empty' | 'memory_full'
  | 'not_found' | 'duplicate_content' | 'inference_disabled' | 'invalid_input'

export class MemoryError extends Error {
  readonly code: MemoryErrorCode
  constructor(code: MemoryErrorCode, message?: string) {
    super(message || code)
    this.name = 'MemoryError'
    this.code = code
  }
}

export type AddMemoryInput = {
  kind: MemoryKind
  content: string
  keywords?: string[]
  source: MemorySource
  /** 用户亲口说「记住…」或明确点了保存时为 true */
  userAsked: boolean
}

export type UpdateMemoryPatch = {
  content?: string
  keywords?: string[]
  kind?: MemoryKind
}

export type UndoToken = { token: string }

type UndoEntry =
  | { type: 'add'; after: MemoryItem; token: string }
  | { type: 'update'; before: MemoryItem; after: MemoryItem; token: string }
  | { type: 'forget'; before: MemoryItem; token: string }

const DEFAULT_LIMIT = 500
const CONTENT_MAX = 400
const UNDO_KEEP = 20

export class MemoryStore {
  private readonly persistence: MemoryPersistence
  private readonly clock: () => number
  private readonly idGen: () => string
  private readonly limit: number
  private readonly inferenceAllowed: () => boolean

  private items: MemoryItem[] = []
  private loaded = false
  private readyPromise: Promise<void> | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private tokenSeq = 0
  private readonly undos = new Map<string, UndoEntry>()
  private readonly listeners = new Set<() => void>()

  constructor(options: {
    persistence: MemoryPersistence
    clock?: () => number
    idGen?: () => string
    limit?: number
    inferenceAllowed?: () => boolean
  }) {
    this.persistence = options.persistence
    this.clock = options.clock || (() => Date.now())
    this.idGen = options.idGen || (() => `mem-${this.clock()}-${Math.random().toString(36).slice(2, 8)}`)
    this.limit = options.limit ?? DEFAULT_LIMIT
    this.inferenceAllowed = options.inferenceAllowed || (() => false)
  }

  get available(): boolean { return this.loaded }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit() {
    for (const listener of this.listeners) listener()
  }

  private ensureReady(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = this.loadFromDisk().then(() => undefined).catch(() => {
        this.loaded = false
      })
    }
    return this.readyPromise
  }

  private async loadFromDisk(): Promise<boolean> {
    try {
      const rows = await this.persistence.load()
      if (!Array.isArray(rows)) {
        this.loaded = false
        return false
      }
      this.items = rows.map(row => ({ ...row, status: row.status === 'pending' ? 'active' : row.status }))
      this.loaded = true
      return true
    } catch {
      this.loaded = false
      return false
    }
  }

  /** 之前没读成功时重试读盘；已成功过直接返回 true。 */
  async reloadIfNeeded(): Promise<boolean> {
    await this.ensureReady()
    if (this.loaded) return true
    return this.loadFromDisk()
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work)
    this.queue = next.then(() => undefined, () => undefined)
    return next
  }

  private cleanContent(raw: string): string {
    const text = raw.replace(/\s+/g, ' ').trim()
    if (!text) throw new MemoryError('empty', '记忆内容不能为空')
    if (text.length > CONTENT_MAX) throw new MemoryError('too_long', `单条记忆不能超过 ${CONTENT_MAX} 字`)
    return text
  }

  private cleanKeywords(raw: unknown): string[] {
    if (!Array.isArray(raw)) return []
    const out: string[] = []
    for (const item of raw) {
      if (typeof item !== 'string') continue
      const word = item.trim().slice(0, 20)
      if (word && !out.includes(word) && out.length < 8) out.push(word)
    }
    return out
  }

  private checkContent(content: string, keywords: string[], userAsked: boolean) {
    const hit = sensitiveHit(`${content} ${keywords.join(' ')}`)
    if (hit) throw new MemoryError('sensitive', SENSITIVE_REJECT_MESSAGES[hit])
    if (!userAsked && sensitiveHit(content)) {
      throw new MemoryError('sensitive', '自动提取的记忆命中敏感信息，已拒绝')
    }
  }

  private remember(entry: UndoEntry) {
    this.undos.set(entry.token, entry)
    while (this.undos.size > UNDO_KEEP) {
      const oldest = this.undos.keys().next().value
      if (oldest === undefined) break
      this.undos.delete(oldest)
    }
    return entry.token
  }

  async add(input: AddMemoryInput): Promise<{ item: MemoryItem; undoToken: string }> {
    return this.enqueue(async () => {
      if (!(await this.reloadIfNeeded())) throw new MemoryError('unavailable', '记忆文件暂时读取失败，为避免覆盖已拒绝写入')
      const content = this.cleanContent(input.content)
      const keywords = this.cleanKeywords(input.keywords)
      this.checkContent(content, keywords, input.userAsked)
      if (input.source.type === 'inferred' && !this.inferenceAllowed()) {
        throw new MemoryError('inference_disabled', '「自动归纳记忆」未开启，未写入含你未明说具体值的记忆')
      }
      if (this.items.length >= this.limit) throw new MemoryError('memory_full', `记忆已满（上限 ${this.limit} 条），请先清理旧记忆`)
      if (this.items.some(item => item.content === content && item.status === 'active')) {
        throw new MemoryError('duplicate_content', '这条内容已经在记忆里了，无需重复记录')
      }
      const now = this.clock()
      const item: MemoryItem = {
        id: this.idGen(),
        kind: input.kind,
        content,
        keywords,
        source: { ...input.source, quote: input.source.quote?.slice(0, 200) },
        status: 'active',
        pinned: false,
        createdAt: now,
        updatedAt: now,
        useCount: 0,
        replaces: null,
      }
      const undoToken = `undo-${++this.tokenSeq}`
      const next = [...this.items, item]
      this.items = next
      try { await this.persistence.save(next) } catch (error) {
        this.items = next.filter(row => row.id !== item.id)
        throw error
      }
      this.remember({ type: 'add', after: item, token: undoToken })
      this.emit()
      return { item, undoToken }
    })
  }

  async update(id: string, patch: UpdateMemoryPatch, userAsked = false): Promise<{ item: MemoryItem; undoToken: string }> {
    return this.enqueue(async () => {
      if (!(await this.reloadIfNeeded())) throw new MemoryError('unavailable', '记忆文件暂时读取失败，已拒绝修改')
      const matches = this.items.filter(item => item.id === id)
      if (matches.length !== 1) throw new MemoryError('not_found', '找不到这条记忆，可能已被删除')
      const before = matches[0]
      const content = patch.content !== undefined ? this.cleanContent(patch.content) : before.content
      const keywords = patch.keywords !== undefined ? this.cleanKeywords(patch.keywords) : before.keywords
      this.checkContent(content, keywords, userAsked)
      const now = this.clock()
      const item: MemoryItem = {
        ...before,
        kind: patch.kind || before.kind,
        content,
        keywords,
        updatedAt: now,
        status: 'active',
        replaces: content !== before.content && before.status === 'active' ? before.content : before.replaces ?? null,
      }
      const undoToken = `undo-${++this.tokenSeq}`
      const next = this.items.map(row => (row.id === id ? item : row))
      this.items = next
      await this.persistence.save(next)
      this.remember({ type: 'update', before, after: item, token: undoToken })
      this.emit()
      return { item, undoToken }
    })
  }

  async forget(id: string): Promise<{ undoToken: string }> {
    return this.enqueue(async () => {
      if (!(await this.reloadIfNeeded())) throw new MemoryError('unavailable', '记忆文件暂时读取失败，已拒绝删除')
      const before = this.items.find(item => item.id === id)
      if (!before) throw new MemoryError('not_found', '找不到这条记忆')
      const next = this.items.filter(item => item.id !== id)
      this.items = next
      await this.persistence.save(next)
      const token = `undo-${++this.tokenSeq}`
      this.remember({ type: 'forget', before, token })
      this.emit()
      return { undoToken: token }
    })
  }

  async clearAll(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.loaded) throw new MemoryError('unavailable', '记忆文件尚未成功读取，拒绝清空')
      this.items = []
      this.undos.clear()
      await this.persistence.save([])
      this.emit()
    })
  }

  /** 学 Mika：只有条目仍是本次变更后的样子才撤销，避免把后续编辑或删除一并回滚。 */
  undo(token: string): Promise<boolean> {
    return this.enqueue(async () => {
      const entry = this.undos.get(token)
      if (!entry) return false
      let next: MemoryItem[] | null = null
      if (entry.type === 'add') {
        const current = this.items.find(item => item.id === entry.after.id)
        if (!current || current.content !== entry.after.content || !sameKeywords(current.keywords, entry.after.keywords)) return false
        next = this.items.filter(item => item.id !== entry.after.id)
      } else if (entry.type === 'update') {
        const current = this.items.find(item => item.id === entry.after.id)
        if (!current || current.content !== entry.after.content || !sameKeywords(current.keywords, entry.after.keywords)) return false
        const restored: MemoryItem = {
          ...entry.before,
          useCount: current.useCount,
          lastUsedAt: current.lastUsedAt,
          pinned: current.pinned,
        }
        next = this.items.map(item => (item.id === restored.id ? restored : item))
      } else {
        if (this.items.some(item => item.id === entry.before.id)) return false
        next = [...this.items, entry.before]
      }
      await this.persistence.save(next)
      this.items = next
      this.undos.delete(token)
      this.emit()
      return true
    })
  }

  async setPinned(id: string, pinned: boolean): Promise<void> {
    return this.enqueue(async () => {
      const next = this.items.map(item => (item.id === id ? { ...item, pinned } : item))
      this.items = next
      if (this.loaded) await this.persistence.save(next)
      this.emit()
    })
  }

  list(): MemoryItem[] {
    return [...this.items].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      return b.updatedAt - a.updatedAt
    })
  }

  /**
   * 关键词 + 内容子串打分召回，命中项记录 lastUsedAt/useCount（供「本轮使用了哪条记忆」提示）。
   * 读取召回不触发落盘失败阻塞，只尽力持久化使用计数。
   */
  recall(query: string, limit = 6): MemoryItem[] {
    const terms = extractRecallTerms(query)
    const now = this.clock()
    const scored = this.items.map(item => {
      let score = item.pinned ? 2 : 0
      for (const term of terms) {
        if (item.content.toLowerCase().includes(term.toLowerCase())) score += 4
        if (item.keywords.some(kw => kw.toLowerCase().includes(term.toLowerCase()))) score += 3
      }
      if (terms.length === 0 && item.pinned) score += 1
      return { item, score }
    }).filter(entry => entry.score > 0)
      .sort((a, b) => (b.score - a.score) || (b.item.updatedAt - a.item.updatedAt))
      .slice(0, Math.max(0, limit))
    if (scored.length) {
      const ids = new Set(scored.map(entry => entry.item.id))
      this.items = this.items.map(item => ids.has(item.id) ? { ...item, useCount: item.useCount + 1, lastUsedAt: now } : item)
    }
    return scored.map(entry => this.items.find(item => item.id === entry.item.id) || entry.item)
  }
}

function sameKeywords(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

/** 中文没有空格分词，取 2-gram 与英文单词混合做轻量召回词表。 */
export function extractRecallTerms(query: string): string[] {
  const clean = query.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, ' ')
  const terms = new Set<string>()
  for (const chunk of clean.split(' ').filter(Boolean)) {
    if (/^[\u4e00-\u9fff]+$/.test(chunk)) {
      if (chunk.length <= 4) terms.add(chunk)
      for (let i = 0; i < chunk.length - 1; i += 1) {
        const pair = chunk.slice(i, i + 2)
        if (!STOP_BIGRAMS.has(pair)) terms.add(pair)
      }
    } else if (chunk.length >= 2) {
      terms.add(chunk)
    }
  }
  return [...terms].slice(0, 12)
}

const STOP_BIGRAMS = new Set(['的时', '我在', '你是', '帮我', '一下', '这个', '什么', '我们', '他们', '就是'])
