import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocumentRecord, NoteRecord, ShelfRecord } from './storage'

const state = vi.hoisted(() => ({
  documents: [] as DocumentRecord[],
  shelves: [] as ShelfRecord[],
  notes: [] as NoteRecord[],
  learning: new Map<string, unknown[]>(),
  meta: new Map<string, string>(),
  failPutId: '',
}))

vi.mock('./storage', () => ({
  getDocuments: async () => state.documents.map(row => ({ ...row })),
  getShelves: async () => state.shelves.map(row => ({ ...row })),
  getNotes: async () => state.notes.map(row => ({ ...row })),
  loadDocumentBlob: async (doc: DocumentRecord) => doc.blob,
  putDocument: async (doc: DocumentRecord) => {
    if (doc.id === state.failPutId) throw new Error('disk full')
    const at = state.documents.findIndex(row => row.id === doc.id)
    if (at >= 0) state.documents[at] = { ...doc }
    else state.documents.push({ ...doc })
  },
  putShelf: async (shelf: ShelfRecord) => {
    const at = state.shelves.findIndex(row => row.id === shelf.id)
    if (at >= 0) state.shelves[at] = { ...shelf }
    else state.shelves.push({ ...shelf })
  },
  putNote: async (note: NoteRecord) => {
    const at = state.notes.findIndex(row => row.id === note.id)
    if (at >= 0) state.notes[at] = { ...note }
    else state.notes.push({ ...note })
  },
  deleteDocument: async (doc: DocumentRecord) => { state.documents = state.documents.filter(row => row.id !== doc.id) },
  deleteShelf: async (id: string) => { state.shelves = state.shelves.filter(row => row.id !== id) },
  deleteNote: async (id: string) => { state.notes = state.notes.filter(row => row.id !== id) },
}))

vi.mock('./localStore', () => ({
  getAll: async (store: string) => store === 'meta'
    ? [...state.meta.entries()].map(([id, value]) => ({ id, value }))
    : [...(state.learning.get(store) ?? [])],
  get: async (store: string, id: string) => store === 'meta' && state.meta.has(id) ? { id, value: state.meta.get(id) } : undefined,
  clear: async (store: string) => {
    if (store === 'meta') state.meta.clear()
    else state.learning.set(store, [])
  },
  put: async (store: string, row: unknown) => {
    if (store === 'meta') {
      const { id, value } = row as { id: string; value: string }
      state.meta.set(id, value)
      return
    }
    state.learning.set(store, [...(state.learning.get(store) ?? []), row])
  },
  remove: async (store: string, id: string) => {
    if (store === 'meta') state.meta.delete(id)
    else state.learning.set(store, (state.learning.get(store) ?? []).filter(row => (row as { id?: string }).id !== id))
  },
}))

vi.mock('./filetypes', () => ({
  resolveMime: (name: string) => name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
}))

import { applyZlkpack, createZlkpack, validateZlkpack } from './zlkpack'

function doc(id: string, text: string): DocumentRecord {
  return {
    id, name: `${id}.pdf`, extension: 'pdf', size: text.length, hash: `hash-${id}`, importedAt: 1,
    lastReadAt: null, progress: 12, shelfIds: ['s1'], course: '水产', deletedAt: null,
    starredAt: null, pinnedAt: null, blob: new Blob([text], { type: 'application/pdf' }), cover: new Blob(['cover'], { type: 'image/jpeg' }),
  }
}

beforeEach(() => {
  state.documents = [doc('d1', 'old-pdf-bytes')]
  state.shelves = [{ id: 's1', name: '水产资料', createdAt: 10 }]
  state.notes = [{ id: 'n1', title: '旧笔记', content: '旧内容', updatedAt: 11, documentId: 'd1', anchor: { kind: 'pdf', page: 4, fileHash: 'hash-d1' } }]
  state.learning = new Map<string, unknown[]>([
    ['recordings', [{ id: 'r1', title: '录音1', createdAt: 1, durationMs: 1000, blob: new Blob(['audio'], { type: 'audio/webm' }) }]],
    ['recording-audio', [{ id: 'r1', blob: new Blob(['audio-2'], { type: 'audio/webm' }) }]],
    ['questions', [{ id: 'q1', setId: 'set-1', stem: '题干', options: ['A', 'B'], answer: 0 }]],
  ])
  state.meta = new Map<string, string>([
    ['calendar-countdown-target', JSON.stringify({ title: '期末', date: '2027-01-10' })],
    ['fitness-custom-tables-v1', JSON.stringify({ male: { rows: [], strength: [] } })],
    ['search-index-v1', '{"entries":[]}'],
  ])
  state.failPutId = ''
})

describe('.zlkpack 导出→清空→导入一致性（R03）', () => {
  it('完整往返后资料、封面、页锚笔记、学习记录和二进制都一致', async () => {
    const { blob } = await createZlkpack('1.1.26')
    const contents = await validateZlkpack(blob)
    // 模拟导入前把本地数据清空
    state.documents = []
    state.shelves = []
    state.notes = []
    state.learning = new Map()
    state.meta.set('calendar-countdown-target', JSON.stringify({ title: '旧目标', date: '2020-01-01' }))
    state.meta.set('fitness-custom-tables-v1', '{}')
    await applyZlkpack(contents)

    expect(state.documents).toHaveLength(1)
    expect(await state.documents[0].blob.text()).toBe('old-pdf-bytes')
    expect(await state.documents[0].cover?.text()).toBe('cover')
    expect(state.documents[0].blob.type).toBe('application/pdf')
    expect(state.notes[0].anchor).toMatchObject({ kind: 'pdf', page: 4, fileHash: 'hash-d1' })
    expect(state.shelves[0].name).toBe('水产资料')
    const recordings = state.learning.get('recordings') as { blob: Blob }[]
    expect(await recordings[0].blob.text()).toBe('audio')
    const audio = state.learning.get('recording-audio') as { blob: Blob }[]
    expect(await audio[0].blob.text()).toBe('audio-2')
    expect((state.learning.get('questions') as { stem: string }[])[0].stem).toBe('题干')
    expect(JSON.parse(state.meta.get('calendar-countdown-target') || 'null')).toMatchObject({ title: '期末', date: '2027-01-10' })
    expect(JSON.parse(state.meta.get('fitness-custom-tables-v1') || 'null')).toMatchObject({ male: { rows: [] } })
    // 白名单外的本机 meta（如搜索索引）不能被备份覆盖或清掉
    expect(state.meta.get('search-index-v1')).toBe('{"entries":[]}')
  })

  it('写入中途失败时回滚到恢复前的数据', async () => {
    const { blob } = await createZlkpack('1.1.26')
    const contents = await validateZlkpack(blob)
    state.documents = [doc('d-old', 'keep-me')]
    state.notes = [{ id: 'n-old', title: '原笔记', content: '保留', updatedAt: 1, documentId: 'd-old' }]
    state.failPutId = 'd1'
    await expect(applyZlkpack(contents)).rejects.toThrow(/已回滚到恢复前的数据/)
    state.failPutId = ''
    expect(state.documents.map(row => row.id)).toEqual(['d-old'])
    expect(await state.documents[0].blob.text()).toBe('keep-me')
    expect(state.notes.map(row => row.id)).toEqual(['n-old'])
  })

  it('1.6.0：课表/考试/待办/绩点/学习/取件/包裹/记账/多倒数日都进备份并能往返恢复', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    })
    try {
      const localData: Record<string, string> = {
        'ziliaoku-timetable-blocks': JSON.stringify([{ id: 'c1', name: '高数', weekday: 1, startSlot: 1, endSlot: 2, weeks: '1-16', room: 'A101', teacher: '张' }]),
        'ziliaoku-timetable-term': JSON.stringify({ startDate: '2026-09-07', totalWeeks: 18 }),
        'ziliaoku-exams-v1': JSON.stringify([{ id: 'e1', name: '高数期末', date: '2027-01-10' }]),
        'ziliaoku-todos-v1': JSON.stringify([{ id: 't1', title: '交实验报告', done: false, createdAt: 1 }]),
        'ziliaoku-grades-v1': JSON.stringify([{ id: 'g1', name: '高数', credits: 4, score: 90, required: true, createdAt: 1 }]),
        'ziliaoku-study-sessions-v1': JSON.stringify([{ id: 's1', subject: '高数', seconds: 1800, date: '2026-12-21', createdAt: 1 }]),
        'ziliaoku-pickup-links-v1': JSON.stringify({ cainiao: ['cainiao://client.main'] }),
        'ziliaoku-parcels-v1': JSON.stringify([{ id: 'p1', carrier: '菜鸟', code: '3-2-1024', station: '东门', note: '', picked: false, createdAt: 1 }]),
        'ziliaoku-ledger-v1': JSON.stringify([{ id: 'l1', kind: 'expense', amount: 12.5, category: '餐饮', note: '午饭', date: '2026-12-21', createdAt: 1 }]),
        'ziliaoku-empty-rooms-v1': JSON.stringify([{ id: 'rm1', building: '一教', room: '101', capacity: 60, note: '', createdAt: 1 }]),
        'ziliaoku-kaoyan-v1': JSON.stringify({ targetDate: '2027-12-18', schools: [] }),
        'ziliaoku-map-favorites-v1': JSON.stringify(['library']),
      }
      for (const [key, value] of Object.entries(localData)) store.set(key, value)
      state.meta.set('calendar-countdowns', JSON.stringify([{ id: 'cd1', title: '期末', date: '2027-01-10' }]))

      const { blob } = await createZlkpack('1.7.0')
      const contents = await validateZlkpack(blob)
      expect(contents.local).toEqual(localData)
      expect(contents.meta.find(row => row.id === 'calendar-countdowns')?.value).toContain('期末')

      store.clear()
      store.set('ziliaoku-todos-v1', JSON.stringify([{ id: 'old', title: '恢复前的旧待办' }]))
      store.set('ziliaoku-ledger-v1', '[]')
      state.meta.delete('calendar-countdowns')
      await applyZlkpack(contents)

      for (const [key, value] of Object.entries(localData)) expect(store.get(key)).toBe(value)
      expect(JSON.parse(state.meta.get('calendar-countdowns') || '[]')).toEqual([{ id: 'cd1', title: '期末', date: '2027-01-10' }])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})