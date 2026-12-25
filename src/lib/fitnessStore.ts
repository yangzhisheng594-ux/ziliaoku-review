import { getAll, getMeta, put, remove, setMeta } from './localStore'
import { validateFitnessTable, type CustomFitnessTables } from './fitness'
import type { FitnessInput, FitnessItemResult, FitnessResult, FitnessSex, FitnessStandardId, FitnessTable } from './fitness'

const CUSTOM_KEY = 'fitness-custom-tables-v1'

export type FitnessRecord = {
  id: string
  createdAt: number
  sex: FitnessSex
  standardId: FitnessStandardId
  input: Omit<FitnessInput, 'sex' | 'standardId'>
  total: number
  grade: FitnessResult['grade']
  bonus: number
  items: FitnessItemResult[]
}

export async function loadFitnessRecords(): Promise<FitnessRecord[]> {
  const rows = await getAll<FitnessRecord>('fitness_records')
  return rows.filter(row => row && typeof row.id === 'string').sort((a, b) => b.createdAt - a.createdAt)
}

export async function saveFitnessRecord(record: FitnessRecord): Promise<void> {
  await put('fitness_records', record)
}

export async function deleteFitnessRecord(id: string): Promise<void> {
  await remove('fitness_records', id)
}

export async function loadCustomFitnessTables(): Promise<Partial<CustomFitnessTables>> {
  let raw: unknown
  try {
    raw = await getMeta<unknown>(CUSTOM_KEY, {})
  } catch {
    return {}
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const record = raw as Record<string, unknown>
  const out: Partial<CustomFitnessTables> = {}
  for (const sex of ['male', 'female'] as const) {
    if (record[sex] === undefined || record[sex] === null) continue
    try {
      out[sex] = validateFitnessTable(record[sex])
    } catch {
      // 单个性别的脏旧数据单独丢弃，不连带把另一个性别的有效自定义表清掉
    }
  }
  return out
}

export async function saveCustomFitnessTable(sex: FitnessSex, table: FitnessTable): Promise<Partial<CustomFitnessTables>> {
  const current = await loadCustomFitnessTables()
  const next = { ...current, [sex]: table }
  await setMeta(CUSTOM_KEY, next)
  return next
}

export async function resetCustomFitnessTable(sex: FitnessSex): Promise<Partial<CustomFitnessTables>> {
  const current = await loadCustomFitnessTables()
  const next = { ...current }
  delete next[sex]
  await setMeta(CUSTOM_KEY, next)
  return next
}