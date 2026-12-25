/**
 * 校园流水记账（1.6.0，D10）。
 *
 * 纯本机：记每天吃饭、交通、买资料的开销，按月统计，不关联任何支付账号。
 * 金额按「分」累加，避免 0.1 + 0.2 浮点误差。
 */
import { readJson, removeKey, writeJson } from './safeStorage'

export type LedgerKind = 'expense' | 'income'
export type LedgerEntry = {
  id: string
  kind: LedgerKind
  amount: number
  category: string
  note: string
  /** YYYY-MM-DD */
  date: string
  createdAt: number
}

export const LEDGER_CATEGORIES = ['餐饮', '交通', '购物', '学习', '娱乐', '生活', '其他'] as const
export const LEDGER_KEY = 'ziliaoku-ledger-v1'
export const LEDGER_MAX = 1000
const AMOUNT_MAX = 1_000_000
const NOTE_MAX = 60

function pad(value: number): string { return String(value).padStart(2, '0') }

export function todayYmd(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function isValidYmd(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!match) return false
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

function cents(amount: number): number { return Math.round(amount * 100) }
function fromCents(value: number): number { return Math.round(value) / 100 }

export function sanitizeLedger(raw: unknown): LedgerEntry[] {
  if (!Array.isArray(raw)) return []
  const out: LedgerEntry[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id || seen.has(record.id)) continue
    if (record.kind !== 'expense' && record.kind !== 'income') continue
    if (typeof record.amount !== 'number' || !Number.isFinite(record.amount) || record.amount <= 0 || record.amount > AMOUNT_MAX) continue
    if (typeof record.date !== 'string' || !isValidYmd(record.date)) continue
    if (typeof record.createdAt !== 'number' || !Number.isFinite(record.createdAt)) continue
    seen.add(record.id)
    const category = typeof record.category === 'string' && (LEDGER_CATEGORIES as readonly string[]).includes(record.category) ? record.category : '其他'
    out.push({
      id: record.id.slice(0, 64),
      kind: record.kind,
      amount: fromCents(cents(record.amount)),
      category,
      note: typeof record.note === 'string' ? record.note.trim().slice(0, NOTE_MAX) : '',
      date: record.date,
      createdAt: record.createdAt,
    })
    if (out.length >= LEDGER_MAX) break
  }
  return out
}

export function loadLedger(): LedgerEntry[] {
  return sanitizeLedger(readJson<unknown>(LEDGER_KEY, []))
}

export function saveLedger(items: LedgerEntry[]): boolean {
  const clean = sanitizeLedger(items)
  if (!clean.length) { removeKey(LEDGER_KEY); return true }
  return writeJson(LEDGER_KEY, clean)
}

export type AddLedgerResult = { ok: true; entry: LedgerEntry; items: LedgerEntry[] } | { ok: false; error: string }

export function addLedgerEntry(
  items: LedgerEntry[],
  input: { kind: string; amount: string | number; category?: string; note?: string; date?: string },
  now = new Date(),
): AddLedgerResult {
  if (input.kind !== 'expense' && input.kind !== 'income') return { ok: false, error: '类型只能是支出或收入' }
  const rawAmount = String(input.amount ?? '').trim()
  if (!rawAmount) return { ok: false, error: '金额不能为空' }
  if (!/^\d+(?:\.\d+)?$/.test(rawAmount)) return { ok: false, error: '金额只能是正数（最多两位小数）' }
  const amount = Number(rawAmount)
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: '金额要大于 0' }
  if (amount > AMOUNT_MAX) return { ok: false, error: '金额太大（上限 100 万）' }
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return { ok: false, error: '金额最多两位小数' }
  const date = (input.date || '').trim() || todayYmd(now)
  if (!isValidYmd(date)) return { ok: false, error: '日期格式应为 YYYY-MM-DD' }
  if (items.length >= LEDGER_MAX) return { ok: false, error: `记账已满（最多 ${LEDGER_MAX} 条），先删一些旧记录` }
  const categoryRaw = (input.category || '').trim()
  const category = (LEDGER_CATEGORIES as readonly string[]).includes(categoryRaw) ? categoryRaw : '其他'
  const entry: LedgerEntry = {
    id: `ld-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    kind: input.kind,
    amount: fromCents(cents(amount)),
    category,
    note: (input.note || '').trim().slice(0, NOTE_MAX),
    date,
    createdAt: now.getTime(),
  }
  return { ok: true, entry, items: [entry, ...items] }
}

export function removeLedgerEntry(items: LedgerEntry[], id: string): LedgerEntry[] {
  return items.filter(item => item.id !== id)
}

export function sortLedger(items: LedgerEntry[]): LedgerEntry[] {
  return [...items].sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1))
}

export type LedgerSummary = {
  todayExpense: number
  monthExpense: number
  monthIncome: number
  monthBalance: number
}

export function ledgerSummary(items: LedgerEntry[], now = new Date()): LedgerSummary {
  const today = todayYmd(now)
  const month = today.slice(0, 7)
  let todayExpense = 0, monthExpense = 0, monthIncome = 0
  for (const item of items) {
    const value = cents(item.amount)
    if (item.date === today && item.kind === 'expense') todayExpense += value
    if (item.date.startsWith(month)) {
      if (item.kind === 'expense') monthExpense += value
      else monthIncome += value
    }
  }
  return {
    todayExpense: fromCents(todayExpense),
    monthExpense: fromCents(monthExpense),
    monthIncome: fromCents(monthIncome),
    monthBalance: fromCents(monthIncome - monthExpense),
  }
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** 导出 CSV（带 BOM 方便 Excel 直接打开中文）。 */
export function ledgerToCsv(items: LedgerEntry[]): string {
  const lines = ['日期,类型,分类,金额,备注']
  for (const item of sortLedger(items)) {
    lines.push([
      item.date,
      item.kind === 'expense' ? '支出' : '收入',
      csvCell(item.category),
      item.amount.toFixed(2),
      csvCell(item.note),
    ].join(','))
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`
}