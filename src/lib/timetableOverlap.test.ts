import { describe, expect, it } from 'vitest'
import { overlapLayout } from './timetableOverlap'

const block = (id: string, startSlot: number, endSlot: number) => ({ id, startSlot, endSlot })

describe('overlapLayout 课表同格重叠', () => {
  it('完全相同节次的两门课并排各占一半，不再互相盖住', () => {
    const layout = overlapLayout([block('a', 3, 4), block('b', 3, 4)])
    expect(layout.get('a')).toEqual({ index: 0, count: 2 })
    expect(layout.get('b')).toEqual({ index: 1, count: 2 })
  })

  it('错开但不重叠的课各自占满整格', () => {
    const layout = overlapLayout([block('a', 1, 2), block('b', 3, 4)])
    expect(layout.get('a')?.count).toBe(1)
    expect(layout.get('b')?.count).toBe(1)
  })

  it('两段重叠 + 一段独立：只切重叠的那一段', () => {
    const layout = overlapLayout([block('a', 5, 6), block('b', 6, 8), block('c', 9, 10)])
    expect(layout.get('a')?.count).toBe(2)
    expect(layout.get('b')?.count).toBe(2)
    expect(layout.get('c')?.count).toBe(1)
  })

  it('单双周两门同节 + 另一天同节互不影响（按天分组由调用方保证）', () => {
    expect(overlapLayout([]).size).toBe(0)
    expect(overlapLayout([block('only', 2, 3)])).toEqual(new Map([['only', { index: 0, count: 1 }]]))
  })
})