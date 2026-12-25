import { describe, expect, it } from 'vitest'
import {
  LEDGER_MAX, addLedgerEntry, ledgerSummary, ledgerToCsv, removeLedgerEntry, sanitizeLedger, sortLedger,
  type LedgerEntry,
} from './ledger'

const NOW = new Date(2026, 11, 21, 10, 0, 0)

describe('校园流水记账（D10）', () => {
  it('新增支出/收入：金额校验、默认今天、分类兜底', () => {
    expect(addLedgerEntry([], { kind: 'expense', amount: '' }, NOW)).toEqual({ ok: false, error: '金额不能为空' })
    expect(addLedgerEntry([], { kind: 'expense', amount: '-3' }, NOW).ok).toBe(false)
    expect(addLedgerEntry([], { kind: 'expense', amount: '0' }, NOW).ok).toBe(false)
    expect(addLedgerEntry([], { kind: 'expense', amount: '12.345' }, NOW)).toEqual({ ok: false, error: expect.stringContaining('两位小数') })
    expect(addLedgerEntry([], { kind: 'expense', amount: '1000001' }, NOW).ok).toBe(false)
    expect(addLedgerEntry([], { kind: '奇怪', amount: '10' }, NOW).ok).toBe(false)
    expect(addLedgerEntry([], { kind: 'expense', amount: '12.5', date: '2026-02-30' }, NOW).ok).toBe(false)

    const first = addLedgerEntry([], { kind: 'expense', amount: '12.50', category: '餐饮', note: '午饭' }, NOW)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.entry).toMatchObject({ kind: 'expense', amount: 12.5, category: '餐饮', note: '午饭', date: '2026-12-21' })
    const custom = addLedgerEntry(first.items, { kind: 'income', amount: 200, category: '不存在的分类', date: '2026-11-30' }, NOW)
    expect(custom.ok).toBe(true)
    if (custom.ok) expect(custom.entry).toMatchObject({ kind: 'income', amount: 200, category: '其他', date: '2026-11-30' })
  })

  it('汇总按分累加：今日支出、本月支出/收入/结余，跨月不算进本月', () => {
    let items: LedgerEntry[] = []
    const push = (input: Parameters<typeof addLedgerEntry>[1], now = NOW) => {
      const res = addLedgerEntry(items, input, now)
      if (res.ok) items = res.items
    }
    push({ kind: 'expense', amount: '0.1', date: '2026-12-21' })
    push({ kind: 'expense', amount: '0.2', date: '2026-12-21' })
    push({ kind: 'expense', amount: '30', date: '2026-12-02' })
    push({ kind: 'income', amount: '500', date: '2026-12-05' })
    push({ kind: 'expense', amount: '99', date: '2026-11-30' })
    expect(ledgerSummary(items, NOW)).toEqual({ todayExpense: 0.3, monthExpense: 30.3, monthIncome: 500, monthBalance: 469.7 })
  })

  it('排序、删除与 CSV 导出转义', () => {
    const a = addLedgerEntry([], { kind: 'expense', amount: '9', date: '2026-12-01', note: '早餐' }, new Date(2026, 11, 1, 8))
    if (!a.ok) return
    const b = addLedgerEntry(a.items, { kind: 'expense', amount: '15', date: '2026-12-21', note: '书,笔记本' }, NOW)
    if (!b.ok) return
    expect(sortLedger(b.items).map(item => item.note)).toEqual(['书,笔记本', '早餐'])
    const csv = ledgerToCsv(b.items)
    expect(csv.startsWith('\uFEFF日期,类型,分类,金额,备注\r\n')).toBe(true)
    expect(csv).toContain('2026-12-21,支出,其他,15.00,"书,笔记本"')
    expect(removeLedgerEntry(b.items, b.entry.id).map(item => item.note)).toEqual(['早餐'])
  })

  it('上限与脏数据清洗', () => {
    const busy: LedgerEntry[] = Array.from({ length: LEDGER_MAX }, (_, i) => ({
      id: `l${i}`, kind: 'expense', amount: 1, category: '餐饮', note: '', date: '2026-12-01', createdAt: i,
    }))
    expect(addLedgerEntry(busy, { kind: 'expense', amount: '1' }, NOW)).toEqual({ ok: false, error: expect.stringContaining('已满') })
    const clean = sanitizeLedger([
      null,
      { id: '1', kind: 'expense', amount: 3.5, category: '餐饮', note: '面', date: '2026-12-21', createdAt: 1 },
      { id: '1', kind: 'expense', amount: 1, category: '餐饮', date: '2026-12-21', createdAt: 2 },
      { id: '2', kind: 'expense', amount: -1, category: '餐饮', date: '2026-12-21', createdAt: 3 },
      { id: '3', kind: 'income', amount: 10, category: '怪', date: '2026-13-01', createdAt: 4 },
    ])
    expect(clean).toHaveLength(1)
  })
})