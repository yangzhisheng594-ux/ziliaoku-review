import { describe, expect, it } from 'vitest'
import {
  buildSearchIndex, emptySearchIndex, notesToEntries, removeOwner, searchIndex,
  sectionsToEntries, setOwnerEntries, tokenize,
} from './searchIndex'

const doc = { id: 'doc-1', name: '水产养殖学.pdf', course: '水产养殖', hash: 'h1' }

describe('全局搜索索引（R01）', () => {
  it('中文单字、双字和完整词都能命中，英文大小写不敏感', () => {
    const entries = sectionsToEntries(doc, [
      { content: '鱼类学重点：鲤科鱼类的鳃与鳔', locator: { kind: 'pdf', page: 12 } },
      { content: 'Water quality and Dissolved Oxygen', locator: { kind: 'pdf', page: 18 } },
    ])
    const index = buildSearchIndex(entries)
    expect(searchIndex(index, '鱼').length).toBeGreaterThan(0)
    expect(searchIndex(index, '鱼类').length).toBeGreaterThan(0)
    expect(searchIndex(index, '鳃').length).toBeGreaterThan(0)
    expect(searchIndex(index, 'dissolved oxygen')[0]?.locator).toEqual({ kind: 'pdf', page: 18 })
    expect(searchIndex(index, '氧气')).toHaveLength(0)
  })

  it('同一份资料不同页的查询词也能合并命中，结果带准确页码', () => {
    const entries = sectionsToEntries(doc, [
      { content: '第一章 鱼类呼吸系统', locator: { kind: 'pdf', page: 3 } },
      { content: '考试重点：鳃丝结构', locator: { kind: 'pdf', page: 27 } },
    ])
    const index = buildSearchIndex(entries)
    const hits = searchIndex(index, '鱼类 考试')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.some(hit => hit.locator.kind === 'pdf' && hit.locator.page === 27)).toBe(true)
  })

  it('增量更新只替换指定资料，旧页码结果不会残留', () => {
    const index = emptySearchIndex()
    setOwnerEntries(index, 'doc:doc-1', sectionsToEntries(doc, [{ content: '旧版内容 黄河鲤鱼', locator: { kind: 'pdf', page: 5 } }]))
    setOwnerEntries(index, 'doc:doc-2', sectionsToEntries({ id: 'doc-2', name: '生态学.pdf', hash: 'h2' }, [{ content: '黄河鲤鱼 ' + 'x'.repeat(100), locator: { kind: 'pdf', page: 2 } }]))
    expect(searchIndex(index, '黄河鲤鱼')).toHaveLength(2)
    setOwnerEntries(index, 'doc:doc-1', sectionsToEntries(doc, [{ content: '新版内容 长江鲟', locator: { kind: 'pdf', page: 9 } }]))
    expect(searchIndex(index, '黄河鲤鱼').some(hit => hit.entry.docId === 'doc-1')).toBe(false)
    expect(searchIndex(index, '长江鲟')[0]?.locator).toEqual({ kind: 'pdf', page: 9 })
    removeOwner(index, 'doc:doc-2')
    expect(searchIndex(index, '黄河鲤鱼')).toHaveLength(0)
  })

  it('笔记单独进索引并直接返回 note locator', () => {
    const index = buildSearchIndex(notesToEntries([{ id: 'n1', title: '鳃丝笔记', content: '鳃丝是气体交换场所', updatedAt: 10, documentId: 'doc-1' }]))
    const hit = searchIndex(index, '气体交换')[0]
    expect(hit?.locator).toEqual({ kind: 'note', noteId: 'n1' })
    expect(hit?.entry.source).toBe('note')
  })

  it('无空格长中文串走子串兜底；空查询返回空', () => {
    const index = buildSearchIndex(sectionsToEntries(doc, [{ content: '水产动物病害防治学重点整理', locator: { kind: 'pdf', page: 1 } }]))
    expect(searchIndex(index, '病害防治学重点').length).toBeGreaterThan(0)
    expect(searchIndex(index, '   ')).toEqual([])
  })

  it('1000 份资料的索引与查询满足性能门槛', () => {
    const entries = Array.from({ length: 1000 }, (_, index) => sectionsToEntries(
      { id: `d${index}`, name: `资料${index}.pdf`, course: index % 2 ? '鱼类学' : '生态学', hash: `h${index}` },
      [{ content: `第${index}份资料 鱼类 鳃 呼吸 水质 考试重点 ${'内容'.repeat(12)}`, locator: { kind: 'pdf', page: (index % 40) + 1 } }],
    )).flat()
    const started = performance.now()
    const index = buildSearchIndex(entries)
    const built = performance.now() - started
    const queryStarted = performance.now()
    const hits = searchIndex(index, '鱼类 考试', 20)
    const queried = performance.now() - queryStarted
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0]?.matchStart).toBeGreaterThanOrEqual(0)
    expect(built).toBeLessThan(3000)
    expect(queried).toBeLessThan(300)
    expect(tokenize('A a').length).toBe(1)
  })
})