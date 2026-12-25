import { beforeEach, describe, expect, it } from 'vitest'
import {
  addNote, addReply, myCommentEntries, myNotes, notesFor, readSeedExtra, removeNote, removeReply,
  seedLike, seedRemoveReply, seedReply, toggleLike,
} from './paperComments'

// 测试跑在 node 环境，没有 localStorage：给数据层塞一个内存版
const store = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return store.size },
    clear() { store.clear() },
    getItem(key: string) { return store.has(key) ? store.get(key)! : null },
    key(index: number) { return [...store.keys()][index] ?? null },
    removeItem(key: string) { store.delete(key) },
    setItem(key: string, value: string) { store.set(key, String(value)) },
  },
})

const base = { docId: 'doc-a', docTitle: '水域生态学 A卷', questionKey: 'choice:1', questionNo: 1 }

beforeEach(() => {
  localStorage.clear()
})

describe('留言：发、读、删', () => {
  it('发布后能按题读到，空内容不落库', () => {
    addNote({ ...base, text: '  这题考过  ', at: 1000 })
    addNote({ ...base, text: '   ', at: 2000 })
    const list = notesFor('doc-a', 'choice:1')
    expect(list).toHaveLength(1)
    expect(list[0].text).toBe('这题考过')
    expect(list[0].mine).toBe(true)
    expect(list[0].likes).toBe(0)
    expect(list[0].replies).toEqual([])
  })

  it('不同题互不串楼', () => {
    addNote({ ...base, text: '第一题', at: 1000 })
    addNote({ ...base, questionKey: 'judge:2', questionNo: 2, text: '第二题', at: 2000 })
    expect(notesFor('doc-a', 'choice:1').map(note => note.text)).toEqual(['第一题'])
    expect(notesFor('doc-a', 'judge:2').map(note => note.text)).toEqual(['第二题'])
  })

  it('删除只对自己发的生效', () => {
    const note = addNote({ ...base, text: '我发的', at: 1000 })!
    expect(removeNote(note.id)).toBe(true)
    expect(notesFor('doc-a', 'choice:1')).toHaveLength(0)
    expect(removeNote('seed:doc-a:choice:1:0')).toBe(false)
  })

  it('删一条不影响同题其他留言', () => {
    const first = addNote({ ...base, text: '一', at: 1000 })!
    addNote({ ...base, text: '二', at: 2000 })
    removeNote(first.id)
    expect(notesFor('doc-a', 'choice:1').map(note => note.text)).toEqual(['二'])
  })
})

describe('点赞', () => {
  it('点一次加一，再点一次取消，写回本地', () => {
    const note = addNote({ ...base, text: '有用', at: 1000 })!
    expect(toggleLike(note.id)?.likes).toBe(1)
    expect(notesFor('doc-a', 'choice:1')[0].liked).toBe(true)
    expect(toggleLike(note.id)?.likes).toBe(0)
    expect(notesFor('doc-a', 'choice:1')[0].liked).toBe(false)
  })

  it('不存在的楼不报错', () => {
    expect(toggleLike('nope')).toBeNull()
  })

  it('示例留言的赞也是独立计数', () => {
    const key = 'seed:doc-a:choice:1:0'
    expect(seedLike(key)).toEqual({ likes: 1, liked: true })
    expect(seedLike(key)).toEqual({ likes: 0, liked: false })
    expect(readSeedExtra()[key].likes).toBe(0)
  })
})

describe('回复', () => {
  it('能回复自己的留言，也能删自己的回复', () => {
    const note = addNote({ ...base, text: '楼主', at: 1000 })!
    addReply(note.id, '补充一句', 2000)
    const after = notesFor('doc-a', 'choice:1')[0]
    expect(after.replies).toHaveLength(1)
    expect(after.replies[0].mine).toBe(true)
    expect(removeReply(note.id, after.replies[0].id)).toBe(true)
    expect(notesFor('doc-a', 'choice:1')[0].replies).toHaveLength(0)
  })

  it('空回复不落库，不存在的人删不掉', () => {
    const note = addNote({ ...base, text: '楼主', at: 1000 })!
    expect(addReply(note.id, '   ', 2000)).toBeNull()
    expect(removeReply(note.id, 99999)).toBe(false)
  })

  it('回复示例留言也能留下记录', () => {
    const key = 'seed:doc-a:choice:1:1'
    const replies = seedReply(key, '我也这么觉得', 3000)
    expect(replies).toHaveLength(1)
    expect(readSeedExtra()[key].replies[0].text).toBe('我也这么觉得')
    // 回复 id 不再是 at 本身（同一毫秒发两条会撞车），按真实 id 删
    expect(seedRemoveReply(key, replies[0].id)).toHaveLength(0)
  })
})

describe('我的留言本', () => {
  it('只收自己的，新的排前面，带卷子名和题号', () => {
    addNote({ ...base, text: '早的', at: 1000 })
    addNote({ ...base, questionKey: 'judge:5', questionNo: 5, text: '晚的', at: 5000 })
    const mine = myNotes()
    expect(mine.map(note => note.text)).toEqual(['晚的', '早的'])
    expect(mine[0].docTitle).toBe('水域生态学 A卷')
    expect(mine[0].questionNo).toBe(5)
  })

  it('我在别人楼下回的也算我的留言', () => {
    // 别人的楼（mine=false）只能直接种进去，addNote 发出来的一律算自己的
    localStorage.setItem('zlk.paper-notes-v2', JSON.stringify([{
      id: 'other-1', docId: 'doc-a', docTitle: '水域生态学 A卷', questionKey: 'choice:1', questionNo: 1,
      text: '别人说的', at: 1000, mine: false, likes: 0, liked: false, replies: [],
    }]))
    addReply('other-1', '我回一句', 2000)
    const entries = myCommentEntries()
    expect(entries.map(entry => entry.text)).toEqual(['我回一句'])
    expect(entries[0].replyId).toBeDefined()
    expect(entries[0].noteId).toBe('other-1')
  })

  it('删掉之后留言本里也没了', () => {
    const note = addNote({ ...base, text: '临时', at: 1000 })!
    removeNote(note.id)
    expect(myNotes()).toHaveLength(0)
  })
})

describe('老版本数据迁移', () => {
  it('v1 的留言会搬到 v2，且不会丢', () => {
    localStorage.setItem('zlk.paper-notes-v1', JSON.stringify({
      'doc-b:choice:3': [{ id: 'abc', text: '老留言', at: 777 }],
    }))
    const list = notesFor('doc-b', 'choice:3')
    expect(list).toHaveLength(1)
    expect(list[0].text).toBe('老留言')
    expect(list[0].mine).toBe(true)
    expect(localStorage.getItem('zlk.paper-notes-v2')).toBeTruthy()
    expect(localStorage.getItem('zlk.paper-notes-v1')).toBeNull()
  })

  it('存储被写坏时返回空数组而不是抛错', () => {
    localStorage.setItem('zlk.paper-notes-v2', '{坏数据')
    expect(() => notesFor('doc-a', 'choice:1')).not.toThrow()
    expect(myNotes()).toEqual([])
  })
})
