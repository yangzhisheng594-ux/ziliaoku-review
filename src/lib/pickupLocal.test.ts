import { describe, expect, it } from 'vitest'
import {
  PARCEL_MAX, addLocalParcel, parcelStations, removeLocalParcel, sanitizeLocalParcels,
  sortLocalParcels, toggleLocalParcelPicked, type LocalParcel,
} from './pickupLocal'

describe('取件包裹簿（C4/C7）', () => {
  it('添加包裹：校验公司、取件码必填与长度，同公司同码待取去重', () => {
    expect(addLocalParcel([], { carrier: '不存在', code: '3-2-1024' })).toEqual({ ok: false, error: '先选快递公司' })
    expect(addLocalParcel([], { carrier: '菜鸟', code: '   ' })).toEqual({ ok: false, error: '取件码不能为空' })
    expect(addLocalParcel([], { carrier: '菜鸟', code: 'x'.repeat(31) }).ok).toBe(false)
    const first = addLocalParcel([], { carrier: '菜鸟', code: ' 3-2-1024 ', station: ' 菜鸟驿站(东门) ', note: ' 两件 ' }, 1000)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.parcel).toMatchObject({ carrier: '菜鸟', code: '3-2-1024', station: '菜鸟驿站(东门)', note: '两件', picked: false, createdAt: 1000 })
    const dup = addLocalParcel(first.items, { carrier: '菜鸟', code: '3-2-1024' }, 2000)
    expect(dup).toEqual({ ok: false, error: expect.stringContaining('已经在待取') })
    // 不同公司同码允许；已取后同码可再记
    expect(addLocalParcel(first.items, { carrier: '中通', code: '3-2-1024' }, 2000).ok).toBe(true)
    const picked = toggleLocalParcelPicked(first.items, first.parcel.id, 3000)
    expect(addLocalParcel(picked, { carrier: '菜鸟', code: '3-2-1024' }, 4000).ok).toBe(true)
  })

  it('上限 100 条，满后拒绝新增', () => {
    const busy: LocalParcel[] = Array.from({ length: PARCEL_MAX }, (_, i) => ({
      id: `p${i}`, carrier: '菜鸟', code: `c${i}`, station: '', note: '', picked: false, createdAt: i,
    }))
    expect(addLocalParcel(busy, { carrier: '菜鸟', code: 'new' })).toEqual({ ok: false, error: expect.stringContaining('已满') })
  })

  it('标记已取/撤销、删除、排序：待取在前且新在前，已取在后', () => {
    const a = addLocalParcel([], { carrier: '菜鸟', code: 'A1' }, 100)
    const b = addLocalParcel(a.ok ? a.items : [], { carrier: '京东', code: 'B2' }, 200)
    expect(b.ok).toBe(true)
    if (!b.ok) return
    expect(sortLocalParcels(b.items).map(p => p.code)).toEqual(['B2', 'A1'])
    const picked = toggleLocalParcelPicked(b.items, b.parcel.id, 300)
    const done = picked.find(p => p.id === b.parcel.id)
    expect(done).toMatchObject({ picked: true, pickedAt: 300 })
    expect(sortLocalParcels(picked).map(p => p.code)).toEqual(['A1', 'B2'])
    const undone = toggleLocalParcelPicked(picked, b.parcel.id, 400).find(p => p.id === b.parcel.id)
    expect(undone?.picked).toBe(false)
    expect(undone?.pickedAt).toBeUndefined()
    expect(removeLocalParcel(picked, b.parcel.id).map(p => p.code)).toEqual(['A1'])
  })

  it('脏数据清洗 + 驿站地址本去重', () => {
    const clean = sanitizeLocalParcels([
      null,
      { id: '1', carrier: '顺丰', code: 'S-1', station: '东门', createdAt: 10, picked: false },
      { id: '1', carrier: '顺丰', code: 'S-dup', createdAt: 11 },
      { id: '2', carrier: '奇怪公司', code: 'X', station: '东门', createdAt: 12, picked: true },
      { id: '3', carrier: '中通', code: '', createdAt: 13 },
    ])
    expect(clean).toHaveLength(2)
    expect(clean[1]).toMatchObject({ carrier: '其他', picked: true })
    expect(parcelStations(clean)).toEqual(['东门'])
  })
})