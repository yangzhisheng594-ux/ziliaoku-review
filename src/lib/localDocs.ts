/** 「手机里的文档」排序与筛选：主流资料优先，再按修改时间新的在前。 */
import { docFamily, extensionOf } from './filetypes'

export type LocalDocFile = { name: string; path: string; size: number; mtime: number; ext: string }
export type LocalDocTab = 'recent' | 'all' | 'pdf' | 'word' | 'ppt' | 'sheet' | 'image' | 'text' | 'other'

export const localDocExt = (file: Pick<LocalDocFile, 'name' | 'ext'>) =>
  (file.ext || extensionOf(file.name)).toLowerCase()

export function localDocFamily(ext: string): Exclude<LocalDocTab, 'recent' | 'all'> {
  return docFamily(ext)
}

/** B085：Windows 反斜杠与 POSIX 斜杠统一成 POSIX 形式，路径显示/去重/取文件名共用 */
export function normalizePath(path: string): string {
  return (path || '').replace(/\\/g, '/').replace(/\/+/g, '/').trim()
}

export function baseNameOfPath(path: string): string {
  const clean = normalizePath(path).replace(/\/$/, '')
  return clean.slice(clean.lastIndexOf('/') + 1) || ''
}

/** PDF → Word → PPT → 表格 → 文本 → 图片 → 其余；同档按 mtime 倒序。 */
export function sortLocalDocs(files: LocalDocFile[]) {
  const rank = (ext: string) => {
    const family = localDocFamily(ext)
    if (family === 'pdf') return 0
    if (family === 'word') return 1
    if (family === 'ppt') return 2
    if (family === 'sheet') return 3
    if (family === 'text') return 4
    if (family === 'image') return 5
    return 6
  }
  return [...files].sort((a, b) => rank(localDocExt(a)) - rank(localDocExt(b)) || b.mtime - a.mtime)
}

export function filterLocalDocs(files: LocalDocFile[], tab: LocalDocTab, query: string) {
  const needle = query.trim().toLowerCase()
  const matched = files.filter(file => {
    if (tab !== 'recent' && tab !== 'all' && localDocFamily(localDocExt(file)) !== tab) return false
    return needle ? file.name.toLowerCase().includes(needle) : true
  })
  // 最近：只按修改时间，不按格式优先级；否则用户刚改的 Word 会被旧 PDF 压到后面。
  if (tab === 'recent') return [...matched].sort((a, b) => b.mtime - a.mtime)
  return sortLocalDocs(matched)
}

export function countLocalDocs(files: LocalDocFile[]): Record<LocalDocTab, number> {
  const counts: Record<LocalDocTab, number> = {
    recent: files.length, all: files.length, pdf: 0, word: 0, ppt: 0, sheet: 0, image: 0, text: 0, other: 0,
  }
  files.forEach(file => { counts[localDocFamily(localDocExt(file))] += 1 })
  return counts
}
