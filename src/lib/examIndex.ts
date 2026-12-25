// 真题索引：内测阶段壳里不放试卷文件，只放"网盘链接索引"。
// 内置一份打包进壳（src/data/index.builtin.json），启动拉远端覆盖本地缓存，拉不到就用内置/缓存。
// 字段定义见 docs/资料哭-1.0.100-最终方案.md 第 6.1 节，字段名不许改。

import builtinRaw from '../data/index.builtin.json?raw'
import { useEffect, useState } from 'react'

export interface ExamIndexItem {
  id: string
  school: string
  course: string
  year: string
  type: '期末' | '期中' | '考研' | '四六级' | '其他'
  platform: '百度网盘' | '夸克' | '其他'
  uploader: string
  url: string
  code?: string
  note?: string
}

export type ExamIndexSource = 'builtin' | 'cache' | 'remote'

const CACHE_KEY = 'ziliaoku-exam-index-v2'
const CACHE_TIME_KEY = 'ziliaoku-exam-index-time-v2'
const MAX_ITEMS = 5000

// GitHub API 直连优先，gh-proxy 镜像兜底，最后裸 raw。ghfast.top 2026-12-19 实测已不可解析，移除。
const REMOTE_URLS = [
  'https://api.github.com/repos/yangzhisheng594-ux/zlk-assets/contents/index.json?ref=main',
  'https://gh-proxy.com/https://raw.githubusercontent.com/yangzhisheng594-ux/zlk-assets/main/index.json',
  'https://raw.githubusercontent.com/yangzhisheng594-ux/zlk-assets/main/index.json',
]

function parseBuiltin(): ExamIndexItem[] {
  try {
    const value = JSON.parse(builtinRaw)
    if (Array.isArray(value)) return normalize(value)
    if (Array.isArray(value?.items)) return normalize(value.items)
  } catch {
    // 内置索引坏了也不能让真题页白屏
  }
  return []
}

function isItem(value: unknown): value is ExamIndexItem {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string'
    && typeof item.course === 'string'
    && typeof item.url === 'string'
    && item.url.length > 0
}

function normalize(list: unknown[]): ExamIndexItem[] {
  const seen = new Set<string>()
  const out: ExamIndexItem[] = []
  for (const raw of list) {
    if (!isItem(raw)) continue
    const key = raw.id || raw.url
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      id: raw.id,
      school: String(raw.school ?? ''),
      course: raw.course,
      year: String(raw.year ?? '未知'),
      type: (raw.type ?? '其他') as ExamIndexItem['type'],
      platform: (raw.platform ?? '其他') as ExamIndexItem['platform'],
      uploader: String(raw.uploader ?? ''),
      url: raw.url,
      code: raw.code ? String(raw.code) : undefined,
      note: raw.note ? String(raw.note) : undefined,
    })
    if (out.length >= MAX_ITEMS) break
  }
  return out
}

function readCache(): ExamIndexItem[] | null {
  try {
    const text = localStorage.getItem(CACHE_KEY)
    if (!text) return null
    const value = JSON.parse(text)
    if (!Array.isArray(value)) return null
    return normalize(value)
  } catch {
    return null
  }
}

function writeCache(items: ExamIndexItem[]) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(items))
    localStorage.setItem(CACHE_TIME_KEY, String(Date.now()))
  } catch {
    // 存储满了不致命，下次重新拉
  }
}

let current: { items: ExamIndexItem[]; source: ExamIndexSource } = { items: [], source: 'builtin' }
const listeners = new Set<(items: ExamIndexItem[], source: ExamIndexSource) => void>()

function emit() {
  for (const fn of listeners) {
    try { fn(current.items, current.source) } catch { /* 单个订阅者出错不影响其它 */ }
  }
}

// 启动时先给内置/缓存，页面立刻能渲染，不等网络。
const cached = readCache()
if (cached && cached.length) current = { items: cached, source: 'cache' }
else current = { items: parseBuiltin(), source: 'builtin' }

export function getExamIndex() {
  return current
}

export function subscribeExamIndex(fn: (items: ExamIndexItem[], source: ExamIndexSource) => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function examIndexAgeMs(): number {
  // 隐私模式 / 存储被禁时 getItem 会直接抛，不能让「题库多旧了」这种辅助信息把整页带崩
  const time = (() => {
    try { return Number(localStorage.getItem(CACHE_TIME_KEY) ?? 0) } catch { return 0 }
  })()
  return time ? Date.now() - time : Number.POSITIVE_INFINITY
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<ExamIndexItem[] | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github.raw+json' },
    })
    if (!response.ok) return null
    const value = await response.json()
    const list = Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : null
    if (!list) return null
    return normalize(list)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

let refreshing: Promise<boolean> | null = null

/** 拉远端索引。成功就用远端覆盖；全挂保持现状并返回 false。 */
export async function refreshExamIndex(options?: { timeoutMs?: number; urls?: string[] }): Promise<boolean> {
  if (refreshing) return refreshing
  const timeoutMs = options?.timeoutMs ?? 4000
  const urls = options?.urls ?? REMOTE_URLS
  refreshing = (async () => {
    for (const url of urls) {
      const items = await fetchWithTimeout(url, timeoutMs)
      if (!items || !items.length) continue
      current = { items, source: 'remote' }
      writeCache(items)
      emit()
      return true
    }
    return false
  })()
  try {
    return await refreshing
  } finally {
    refreshing = null
  }
}

/** 启动调度：缓存过期（默认 12 小时）才拉，避免每次开 App 都发请求。 */
export function scheduleExamIndexRefresh(ttlMs = 12 * 60 * 60 * 1000) {
  if (examIndexAgeMs() < ttlMs) return
  void refreshExamIndex()
}

export function useExamIndex() {
  const [snapshot, setSnapshot] = useState(current)
  useEffect(() => subscribeExamIndex((items, source) => setSnapshot({ items, source })), [])
  return snapshot
}
