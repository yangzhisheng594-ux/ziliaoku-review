/**
 * 题目留言的数据层：点赞、回复、删自己的、汇总我的留言。
 * 全部落在本机 localStorage，等后面接云端时只换这一层的读写。
 */

import { readText } from './safeStorage'

export type PaperReply = { id: number; text: string; at: number; mine: boolean }

export type PaperNote = {
  /** 种子留言用 seed: 前缀，自己发的是普通时间戳串 */
  id: string
  docId: string
  docTitle: string
  questionKey: string
  questionNo: number
  text: string
  at: number
  mine: boolean
  likes: number
  liked: boolean
  replies: PaperReply[]
}

const NOTE_KEY = 'zlk.paper-notes-v2'
const LEGACY_KEY = 'zlk.paper-notes-v1'

function safeParse(text: string | null): unknown {
  if (!text) return null
  try { return JSON.parse(text) } catch { return null }
}

function asNote(raw: unknown): PaperNote | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  // v1 存的是数字 id（Date.now()），以前这里只认 string，导致迁移时整批旧留言被判非法丢掉。
  const rawId = item.id
  const id = typeof rawId === 'string' ? rawId : typeof rawId === 'number' ? String(rawId) : ''
  if (!id || typeof item.docId !== 'string') return null
  if (typeof item.text !== 'string') return null
  const replies = Array.isArray(item.replies) ? item.replies : []
  return {
    id,
    docId: item.docId,
    docTitle: typeof item.docTitle === 'string' ? item.docTitle : '',
    questionKey: typeof item.questionKey === 'string' ? item.questionKey : '',
    questionNo: typeof item.questionNo === 'number' ? item.questionNo : 0,
    text: item.text,
    at: typeof item.at === 'number' ? item.at : 0,
    mine: item.mine !== false,
    likes: typeof item.likes === 'number' ? item.likes : 0,
    liked: item.liked === true,
    replies: replies
      .filter((reply): reply is Record<string, unknown> => Boolean(reply) && typeof reply === 'object')
      .map(reply => ({
        id: typeof reply.id === 'number' ? reply.id : Number(reply.id) || 0,
        text: typeof reply.text === 'string' ? reply.text : '',
        at: typeof reply.at === 'number' ? reply.at : 0,
        mine: reply.mine === true,
      }))
      .filter(reply => reply.text !== ''),
  }
}

/** 老版本（v1）是 { "docId:qKey": [{id,text,at}] }，读的时候顺手搬过来 */
function migrate(): PaperNote[] {
  const legacy = safeParse(readText(LEGACY_KEY))
  if (!legacy || typeof legacy !== 'object') return []
  const out: PaperNote[] = []
  for (const [key, value] of Object.entries(legacy as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue
    // v1 的 key 是 `${docId}:${questionKey}`，而 questionKey 自己就带冒号（choice:1），
    // 只能按第一个冒号切，不能用 split 全拆
    const cut = key.indexOf(':')
    const docId = cut > 0 ? key.slice(0, cut) : key
    const questionKey = cut > 0 ? key.slice(cut + 1) : ''
    value.forEach((item, order) => {
      const note = asNote({ ...item, docId, questionKey, mine: true })
      if (note) out.push({ ...note, id: `${note.id}-m${order}` })
    })
  }
  try {
    localStorage.setItem(NOTE_KEY, JSON.stringify(out))
    localStorage.removeItem(LEGACY_KEY)
  } catch { /* 存不下就下次再迁 */ }
  return out
}

export function readAll(): PaperNote[] {
  const raw = safeParse(readText(NOTE_KEY))
  if (Array.isArray(raw)) {
    return raw.map(asNote).filter((note): note is PaperNote => note !== null)
  }
  return migrate()
}

function writeAll(notes: PaperNote[]): boolean {
  try {
    localStorage.setItem(NOTE_KEY, JSON.stringify(notes))
    return true
  } catch {
    return false
  }
}

/** 同一题下的留言，早的在上 */
export function notesFor(docId: string, questionKey: string): PaperNote[] {
  return readAll()
    .filter(note => note.docId === docId && note.questionKey === questionKey)
    .sort((a, b) => a.at - b.at)
}

export type NewNote = { docId: string; docTitle: string; questionKey: string; questionNo: number; text: string; at: number }

export function addNote(input: NewNote): PaperNote | null {
  const text = input.text.trim()
  if (!text) return null
  const note: PaperNote = {
    id: `${input.at.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    docId: input.docId,
    docTitle: input.docTitle,
    questionKey: input.questionKey,
    questionNo: input.questionNo,
    text,
    at: input.at,
    mine: true,
    likes: 0,
    liked: false,
    replies: [],
  }
  // 写失败（配额满/隐私模式）时返回 null，界面要提示，不能假装发成功
  if (!writeAll([...readAll(), note])) return null
  return note
}

/** 只管自己的：别人的楼（示例留言）不在这里删 */
export function removeNote(id: string): boolean {
  const all = readAll()
  const target = all.find(note => note.id === id)
  if (!target || !target.mine) return false
  return writeAll(all.filter(note => note.id !== id))
}

/** 点一下赞上，再点一下取消 */
export function toggleLike(id: string): PaperNote | null {
  const all = readAll()
  const target = all.find(note => note.id === id)
  if (!target) return null
  target.liked = !target.liked
  target.likes = Math.max(0, target.likes + (target.liked ? 1 : -1))
  writeAll(all)
  return target
}

export function addReply(id: string, text: string, at: number): PaperNote | null {
  const body = text.trim()
  if (!body) return null
  const all = readAll()
  const target = all.find(note => note.id === id)
  if (!target) return null
  // 不能再拿 at 当回复 id：同一毫秒连发两条，React key 撞车、删一条会删两条。
  const replyId = at + Math.random()
  target.replies = [...target.replies, { id: replyId, text: body, at, mine: true }]
  return writeAll(all) ? target : null
}

export function removeReply(id: string, replyId: number): boolean {
  const all = readAll()
  const target = all.find(note => note.id === id)
  if (!target) return false
  const reply = target.replies.find(item => item.id === replyId)
  if (!reply || !reply.mine) return false
  target.replies = target.replies.filter(item => item.id !== replyId)
  return writeAll(all)
}

/** 「我」页用：自己留过的全部留言，新的在上 */
export function myNotes(): PaperNote[] {
  return readAll().filter(note => note.mine).sort((a, b) => b.at - a.at)
}

/**
 * 「我的留言」列表用的条目：自己发的主楼 + 自己在别人楼下发的回复，都算。
 * 回复要能定位回原楼，所以带 noteId；replyId 有值表示这条是回复。
 */
export type MyCommentEntry = {
  key: string
  docId: string
  docTitle: string
  questionNo: number
  text: string
  at: number
  likes: number
  replyCount: number
  noteId: string
  replyId?: number
}

export function myCommentEntries(): MyCommentEntry[] {
  const out: MyCommentEntry[] = []
  for (const note of readAll()) {
    if (note.mine) {
      out.push({
        key: note.id,
        docId: note.docId,
        docTitle: note.docTitle,
        questionNo: note.questionNo,
        text: note.text,
        at: note.at,
        likes: note.likes,
        replyCount: note.replies.length,
        noteId: note.id,
      })
    }
    if (note.mine) continue
    // 别人的楼里我回过的，逐条列出来，否则「自己所有留过言」会漏掉一半
    for (const reply of note.replies) {
      if (!reply.mine) continue
      out.push({
        key: `${note.id}:${reply.id}`,
        docId: note.docId,
        docTitle: note.docTitle,
        questionNo: note.questionNo,
        text: reply.text,
        at: reply.at,
        likes: 0,
        replyCount: 0,
        noteId: note.id,
        replyId: reply.id,
      })
    }
  }
  return out.sort((a, b) => b.at - a.at)
}

/** 删一条「我的留言」：主楼走 removeNote，回复走 removeReply */
export function removeMyComment(entry: Pick<MyCommentEntry, 'noteId' | 'replyId'>): boolean {
  return entry.replyId === undefined ? removeNote(entry.noteId) : removeReply(entry.noteId, entry.replyId)
}

/* ---------- 示例留言的点赞/回复：内容写死，互动也留个痕 ---------- */

export function readSeedExtra(): Record<string, { likes: number; liked: boolean; replies: PaperReply[] }> {
  const raw = safeParse(readText('zlk.paper-seed-extra-v1'))
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, { likes: number; liked: boolean; replies: PaperReply[] }> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue
    const item = value as Record<string, unknown>
    const replies = Array.isArray(item.replies) ? item.replies : []
    out[key] = {
      likes: typeof item.likes === 'number' ? item.likes : 0,
      liked: item.liked === true,
      replies: replies
        .filter((reply): reply is Record<string, unknown> => Boolean(reply) && typeof reply === 'object')
        .map(reply => ({
          id: typeof reply.id === 'number' ? reply.id : Number(reply.id) || 0,
          text: typeof reply.text === 'string' ? reply.text : '',
          at: typeof reply.at === 'number' ? reply.at : 0,
          mine: reply.mine === true,
        }))
        .filter(reply => reply.text !== ''),
    }
  }
  return out
}

function writeSeedExtra(map: Record<string, { likes: number; liked: boolean; replies: PaperReply[] }>) {
  try { localStorage.setItem('zlk.paper-seed-extra-v1', JSON.stringify(map)) } catch { /* 忽略 */ }
}

export function seedLike(key: string): { likes: number; liked: boolean } {
  const map = readSeedExtra()
  const current = map[key] ?? { likes: 0, liked: false, replies: [] }
  const liked = !current.liked
  map[key] = { ...current, liked, likes: Math.max(0, current.likes + (liked ? 1 : -1)) }
  writeSeedExtra(map)
  return { likes: map[key].likes, liked: map[key].liked }
}

export function seedReply(key: string, text: string, at: number): PaperReply[] {
  const body = text.trim()
  const map = readSeedExtra()
  const current = map[key] ?? { likes: 0, liked: false, replies: [] }
  if (body) current.replies = [...current.replies, { id: at + Math.random(), text: body, at, mine: true }]
  map[key] = current
  writeSeedExtra(map)
  return current.replies
}

export function seedRemoveReply(key: string, replyId: number): PaperReply[] {
  const map = readSeedExtra()
  const current = map[key] ?? { likes: 0, liked: false, replies: [] }
  current.replies = current.replies.filter(reply => !(reply.id === replyId && reply.mine))
  map[key] = current
  writeSeedExtra(map)
  return current.replies
}
