/**
 * 体测计算（R04）。
 * 内置《国家学生体质健康标准（2014 年修订）》大学一二年级、大学三四年级两套表，
 * 外加一份可保存自定义表的第三套标准；评分表全部是数据，计算逻辑不写死阈值。
 */

export type FitnessSex = 'male' | 'female'
export type FitnessStandardId = 'gb2014_lower' | 'gb2014_upper' | 'custom'
export type FitnessMetric = 'bmi' | 'vital' | 'sprint' | 'sitReach' | 'jump' | 'strength' | 'endurance'

export type FitnessWeights = Record<FitnessMetric, number>
export type FitnessRow = { score: number; vital?: number; sprint?: number; sitReach?: number; jump?: number; endurance?: string }
export type FitnessStrengthRow = { score: number; count: number }
export type FitnessTable = { rows: FitnessRow[]; strength: FitnessStrengthRow[] }
export type FitnessStandard = {
  id: FitnessStandardId
  name: string
  weights: FitnessWeights
  tables: Record<FitnessSex, FitnessTable>
}

export const STANDARD_WEIGHTS: FitnessWeights = {
  bmi: 15, vital: 15, sprint: 20, sitReach: 10, jump: 10, strength: 10, endurance: 20,
}

export const METRIC_LABELS: Record<FitnessMetric, string> = {
  bmi: '体重指数 BMI', vital: '肺活量', sprint: '50 米跑', sitReach: '坐位体前屈',
  jump: '立定跳远', strength: '引体向上 / 仰卧起坐', endurance: '1000 米 / 800 米',
}

export const STANDARD_OPTIONS: { id: FitnessStandardId; name: string }[] = [
  { id: 'gb2014_lower', name: '国家标准 · 大一 / 大二' },
  { id: 'gb2014_upper', name: '国家标准 · 大三 / 大四' },
  { id: 'custom', name: '自定义标准表' },
]

// 《国家学生体质健康标准（2014 年修订）》表 1-2（大一、大二）
const MALE_LOWER_ROWS: FitnessRow[] = [
  { score: 100, vital: 5040, sprint: 6.7, sitReach: 24.9, jump: 273, endurance: "3'17\"" },
  { score: 95, vital: 4920, sprint: 6.8, sitReach: 23.1, jump: 268, endurance: "3'22\"" },
  { score: 90, vital: 4800, sprint: 6.9, sitReach: 21.3, jump: 263, endurance: "3'27\"" },
  { score: 85, vital: 4550, sprint: 7.0, sitReach: 19.5, jump: 256, endurance: "3'34\"" },
  { score: 80, vital: 4300, sprint: 7.1, sitReach: 17.7, jump: 248, endurance: "3'42\"" },
  { score: 78, vital: 4180, sprint: 7.3, sitReach: 16.3, jump: 244, endurance: "3'47\"" },
  { score: 76, vital: 4060, sprint: 7.5, sitReach: 14.9, jump: 240, endurance: "3'52\"" },
  { score: 74, vital: 3940, sprint: 7.7, sitReach: 13.5, jump: 236, endurance: "3'57\"" },
  { score: 72, vital: 3820, sprint: 7.9, sitReach: 12.1, jump: 232, endurance: "4'02\"" },
  { score: 70, vital: 3700, sprint: 8.1, sitReach: 10.7, jump: 228, endurance: "4'07\"" },
  { score: 68, vital: 3580, sprint: 8.3, sitReach: 9.3, jump: 224, endurance: "4'12\"" },
  { score: 66, vital: 3460, sprint: 8.5, sitReach: 7.9, jump: 220, endurance: "4'17\"" },
  { score: 64, vital: 3340, sprint: 8.7, sitReach: 6.5, jump: 216, endurance: "4'22\"" },
  { score: 62, vital: 3220, sprint: 8.9, sitReach: 5.1, jump: 212, endurance: "4'27\"" },
  { score: 60, vital: 3100, sprint: 9.1, sitReach: 3.7, jump: 208, endurance: "4'32\"" },
  { score: 50, vital: 2940, sprint: 9.3, sitReach: 2.7, jump: 203, endurance: "4'52\"" },
  { score: 40, vital: 2780, sprint: 9.5, sitReach: 1.7, jump: 198, endurance: "5'12\"" },
  { score: 30, vital: 2620, sprint: 9.7, sitReach: 0.7, jump: 193, endurance: "5'32\"" },
  { score: 20, vital: 2460, sprint: 9.9, sitReach: -0.3, jump: 188, endurance: "5'52\"" },
  { score: 10, vital: 2300, sprint: 10.1, sitReach: -1.3, jump: 183, endurance: "6'12\"" },
]
const MALE_LOWER_STRENGTH: FitnessStrengthRow[] = [
  { score: 100, count: 19 }, { score: 95, count: 18 }, { score: 90, count: 17 }, { score: 85, count: 16 },
  { score: 80, count: 15 }, { score: 76, count: 14 }, { score: 72, count: 13 }, { score: 68, count: 12 },
  { score: 64, count: 11 }, { score: 60, count: 10 }, { score: 50, count: 9 }, { score: 40, count: 8 },
  { score: 30, count: 7 }, { score: 20, count: 6 }, { score: 10, count: 5 },
]

const FEMALE_LOWER_ROWS: FitnessRow[] = [
  { score: 100, vital: 3400, sprint: 7.5, sitReach: 25.8, jump: 207, endurance: "3'18\"" },
  { score: 95, vital: 3350, sprint: 7.6, sitReach: 24.0, jump: 201, endurance: "3'24\"" },
  { score: 90, vital: 3300, sprint: 7.7, sitReach: 22.2, jump: 195, endurance: "3'30\"" },
  { score: 85, vital: 3150, sprint: 8.0, sitReach: 20.6, jump: 188, endurance: "3'37\"" },
  { score: 80, vital: 3000, sprint: 8.3, sitReach: 19.0, jump: 181, endurance: "3'44\"" },
  { score: 78, vital: 2900, sprint: 8.5, sitReach: 17.7, jump: 178, endurance: "3'49\"" },
  { score: 76, vital: 2800, sprint: 8.7, sitReach: 16.4, jump: 175, endurance: "3'54\"" },
  { score: 74, vital: 2700, sprint: 8.9, sitReach: 15.1, jump: 172, endurance: "3'59\"" },
  { score: 72, vital: 2600, sprint: 9.1, sitReach: 13.8, jump: 169, endurance: "4'04\"" },
  { score: 70, vital: 2500, sprint: 9.3, sitReach: 12.5, jump: 166, endurance: "4'09\"" },
  { score: 68, vital: 2400, sprint: 9.5, sitReach: 11.2, jump: 163, endurance: "4'14\"" },
  { score: 66, vital: 2300, sprint: 9.7, sitReach: 9.9, jump: 160, endurance: "4'19\"" },
  { score: 64, vital: 2200, sprint: 9.9, sitReach: 8.6, jump: 157, endurance: "4'24\"" },
  { score: 62, vital: 2100, sprint: 10.1, sitReach: 7.3, jump: 154, endurance: "4'29\"" },
  { score: 60, vital: 2000, sprint: 10.3, sitReach: 6.0, jump: 151, endurance: "4'34\"" },
  { score: 50, vital: 1960, sprint: 10.5, sitReach: 5.2, jump: 146, endurance: "4'44\"" },
  { score: 40, vital: 1920, sprint: 10.7, sitReach: 4.4, jump: 141, endurance: "4'54\"" },
  { score: 30, vital: 1880, sprint: 10.9, sitReach: 3.6, jump: 136, endurance: "5'04\"" },
  { score: 20, vital: 1840, sprint: 11.1, sitReach: 2.8, jump: 131, endurance: "5'14\"" },
  { score: 10, vital: 1800, sprint: 11.3, sitReach: 2.0, jump: 126, endurance: "5'24\"" },
]
const FEMALE_LOWER_STRENGTH: FitnessStrengthRow[] = [
  { score: 100, count: 56 }, { score: 95, count: 54 }, { score: 90, count: 52 }, { score: 85, count: 49 },
  { score: 80, count: 46 }, { score: 78, count: 44 }, { score: 76, count: 42 }, { score: 74, count: 40 },
  { score: 72, count: 38 }, { score: 70, count: 36 }, { score: 68, count: 34 }, { score: 66, count: 32 },
  { score: 64, count: 30 }, { score: 62, count: 28 }, { score: 60, count: 26 }, { score: 50, count: 24 },
  { score: 40, count: 22 }, { score: 30, count: 20 }, { score: 20, count: 18 }, { score: 10, count: 16 },
]

// 表 1-3（大三、大四）
const MALE_UPPER_ROWS: FitnessRow[] = [
  { score: 100, vital: 5140, sprint: 6.6, sitReach: 25.1, jump: 275, endurance: "3'15\"" },
  { score: 95, vital: 5020, sprint: 6.7, sitReach: 23.3, jump: 270, endurance: "3'20\"" },
  { score: 90, vital: 4900, sprint: 6.8, sitReach: 21.5, jump: 265, endurance: "3'25\"" },
  { score: 85, vital: 4650, sprint: 6.9, sitReach: 19.9, jump: 258, endurance: "3'32\"" },
  { score: 80, vital: 4400, sprint: 7.0, sitReach: 18.2, jump: 250, endurance: "3'40\"" },
  { score: 78, vital: 4280, sprint: 7.2, sitReach: 16.8, jump: 246, endurance: "3'45\"" },
  { score: 76, vital: 4160, sprint: 7.4, sitReach: 15.4, jump: 242, endurance: "3'50\"" },
  { score: 74, vital: 4040, sprint: 7.6, sitReach: 14.0, jump: 238, endurance: "3'55\"" },
  { score: 72, vital: 3920, sprint: 7.8, sitReach: 12.6, jump: 234, endurance: "4'00\"" },
  { score: 70, vital: 3800, sprint: 8.0, sitReach: 11.2, jump: 230, endurance: "4'05\"" },
  { score: 68, vital: 3680, sprint: 8.2, sitReach: 9.8, jump: 226, endurance: "4'10\"" },
  { score: 66, vital: 3560, sprint: 8.4, sitReach: 8.4, jump: 222, endurance: "4'15\"" },
  { score: 64, vital: 3440, sprint: 8.6, sitReach: 7.0, jump: 218, endurance: "4'20\"" },
  { score: 62, vital: 3320, sprint: 8.8, sitReach: 5.6, jump: 214, endurance: "4'25\"" },
  { score: 60, vital: 3200, sprint: 9.0, sitReach: 4.2, jump: 210, endurance: "4'30\"" },
  { score: 50, vital: 3030, sprint: 9.2, sitReach: 3.2, jump: 205, endurance: "4'50\"" },
  { score: 40, vital: 2860, sprint: 9.4, sitReach: 2.2, jump: 200, endurance: "5'10\"" },
  { score: 30, vital: 2690, sprint: 9.6, sitReach: 1.2, jump: 195, endurance: "5'30\"" },
  { score: 20, vital: 2520, sprint: 9.8, sitReach: 0.2, jump: 190, endurance: "5'50\"" },
  { score: 10, vital: 2350, sprint: 10.0, sitReach: -0.8, jump: 185, endurance: "6'10\"" },
]
const MALE_UPPER_STRENGTH: FitnessStrengthRow[] = [
  { score: 100, count: 20 }, { score: 95, count: 19 }, { score: 90, count: 18 }, { score: 85, count: 17 },
  { score: 80, count: 16 }, { score: 76, count: 15 }, { score: 72, count: 14 }, { score: 68, count: 13 },
  { score: 64, count: 12 }, { score: 60, count: 11 }, { score: 50, count: 10 }, { score: 40, count: 9 },
  { score: 30, count: 8 }, { score: 20, count: 7 }, { score: 10, count: 6 },
]

const FEMALE_UPPER_ROWS: FitnessRow[] = [
  { score: 100, vital: 3450, sprint: 7.4, sitReach: 26.3, jump: 208, endurance: "3'16\"" },
  { score: 95, vital: 3400, sprint: 7.5, sitReach: 24.4, jump: 202, endurance: "3'22\"" },
  { score: 90, vital: 3350, sprint: 7.6, sitReach: 22.4, jump: 196, endurance: "3'28\"" },
  { score: 85, vital: 3200, sprint: 7.9, sitReach: 21.0, jump: 189, endurance: "3'35\"" },
  { score: 80, vital: 3050, sprint: 8.2, sitReach: 19.5, jump: 182, endurance: "3'42\"" },
  { score: 78, vital: 2950, sprint: 8.4, sitReach: 18.2, jump: 179, endurance: "3'47\"" },
  { score: 76, vital: 2850, sprint: 8.6, sitReach: 16.9, jump: 176, endurance: "3'52\"" },
  { score: 74, vital: 2750, sprint: 8.8, sitReach: 15.6, jump: 173, endurance: "3'57\"" },
  { score: 72, vital: 2650, sprint: 9.0, sitReach: 14.3, jump: 170, endurance: "4'02\"" },
  { score: 70, vital: 2550, sprint: 9.2, sitReach: 13.0, jump: 167, endurance: "4'07\"" },
  { score: 68, vital: 2450, sprint: 9.4, sitReach: 11.7, jump: 164, endurance: "4'12\"" },
  { score: 66, vital: 2350, sprint: 9.6, sitReach: 10.4, jump: 161, endurance: "4'17\"" },
  { score: 64, vital: 2250, sprint: 9.8, sitReach: 9.1, jump: 158, endurance: "4'22\"" },
  { score: 62, vital: 2150, sprint: 10.0, sitReach: 7.8, jump: 155, endurance: "4'27\"" },
  { score: 60, vital: 2050, sprint: 10.2, sitReach: 6.5, jump: 152, endurance: "4'32\"" },
  { score: 50, vital: 2010, sprint: 10.4, sitReach: 5.7, jump: 147, endurance: "4'42\"" },
  { score: 40, vital: 1970, sprint: 10.6, sitReach: 4.9, jump: 142, endurance: "4'52\"" },
  { score: 30, vital: 1930, sprint: 10.8, sitReach: 4.1, jump: 137, endurance: "5'02\"" },
  { score: 20, vital: 1890, sprint: 11.0, sitReach: 3.3, jump: 132, endurance: "5'12\"" },
  { score: 10, vital: 1850, sprint: 11.2, sitReach: 2.5, jump: 127, endurance: "5'22\"" },
]
const FEMALE_UPPER_STRENGTH: FitnessStrengthRow[] = [
  { score: 100, count: 57 }, { score: 95, count: 55 }, { score: 90, count: 53 }, { score: 85, count: 50 },
  { score: 80, count: 47 }, { score: 78, count: 45 }, { score: 76, count: 43 }, { score: 74, count: 41 },
  { score: 72, count: 39 }, { score: 70, count: 37 }, { score: 68, count: 35 }, { score: 66, count: 33 },
  { score: 64, count: 31 }, { score: 62, count: 29 }, { score: 60, count: 27 }, { score: 50, count: 25 },
  { score: 40, count: 23 }, { score: 30, count: 21 }, { score: 20, count: 19 }, { score: 10, count: 17 },
]

export const BUILTIN_STANDARDS: Record<'gb2014_lower' | 'gb2014_upper', FitnessStandard> = {
  gb2014_lower: {
    id: 'gb2014_lower',
    name: '国家标准 · 大一 / 大二',
    weights: STANDARD_WEIGHTS,
    tables: {
      male: { rows: MALE_LOWER_ROWS, strength: MALE_LOWER_STRENGTH },
      female: { rows: FEMALE_LOWER_ROWS, strength: FEMALE_LOWER_STRENGTH },
    },
  },
  gb2014_upper: {
    id: 'gb2014_upper',
    name: '国家标准 · 大三 / 大四',
    weights: STANDARD_WEIGHTS,
    tables: {
      male: { rows: MALE_UPPER_ROWS, strength: MALE_UPPER_STRENGTH },
      female: { rows: FEMALE_UPPER_ROWS, strength: FEMALE_UPPER_STRENGTH },
    },
  },
}

export type CustomFitnessTables = Record<FitnessSex, FitnessTable>

export function defaultCustomTable(sex: FitnessSex): FitnessTable {
  const source = BUILTIN_STANDARDS.gb2014_lower.tables[sex]
  return { rows: source.rows.map(row => ({ ...row })), strength: source.strength.map(row => ({ ...row })) }
}

export function parseFitnessTime(value: string): number | null {
  const raw = value.trim()
  if (!raw) return null
  const clock = raw.match(/^(\d{1,3}):(\d{1,2})(?:\.(\d{1,2}))?$/)
  if (clock) {
    const minutes = Number(clock[1])
    const seconds = Number(clock[2])
    if (seconds >= 60) return null
    return minutes * 60 + seconds + Number(`0.${clock[3] ?? '0'}`)
  }
  const minuteSecond = raw.match(/^(\d{1,3})'(\d{1,2})(?:"|”)?$/)
  if (minuteSecond) {
    const minutes = Number(minuteSecond[1])
    const seconds = Number(minuteSecond[2])
    if (seconds >= 60) return null
    return minutes * 60 + seconds
  }
  const numeric = Number(raw)
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null
}

export function formatFitnessTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--'
  const total = Math.round(seconds * 100) / 100
  const minutes = Math.floor(total / 60)
  const rest = Math.round((total - minutes * 60) * 100) / 100
  const whole = Math.floor(rest + 1e-9)
  const fraction = Math.round((rest - whole) * 100)
  const secText = String(whole).padStart(2, '0') + (fraction ? `.${String(fraction).padStart(2, '0').replace(/0+$/, '')}` : '')
  return `${minutes}:${secText}`
}

export function bmiOf(heightCm: number, weightKg: number): number | null {
  if (!Number.isFinite(heightCm) || !Number.isFinite(weightKg) || heightCm <= 0 || weightKg <= 0) return null
  return Number((weightKg / ((heightCm / 100) ** 2)).toFixed(2))
}

export function bmiScore(bmi: number, sex: FitnessSex): { score: number; label: string } {
  if (sex === 'male') {
    if (bmi >= 17.9 && bmi < 24.0) return { score: 100, label: '正常' }
    if (bmi >= 24.0 && bmi < 28.0) return { score: 80, label: '超重' }
    if (bmi < 17.9) return { score: 80, label: '低体重' }
    return { score: 60, label: '肥胖' }
  }
  if (bmi >= 17.2 && bmi < 24.0) return { score: 100, label: '正常' }
  if (bmi >= 24.0 && bmi < 28.0) return { score: 80, label: '超重' }
  if (bmi < 17.2) return { score: 80, label: '低体重' }
  return { score: 60, label: '肥胖' }
}

function metricScoreHigh(value: number, entries: { score: number; limit: number }[]): number {
  for (const entry of [...entries].sort((a, b) => b.limit - a.limit)) if (value >= entry.limit) return entry.score
  return 0
}

function metricScoreLow(value: number, entries: { score: number; limit: number }[]): number {
  for (const entry of [...entries].sort((a, b) => a.limit - b.limit)) if (value <= entry.limit) return entry.score
  return 0
}

export function scoreMetric(table: FitnessTable, metric: Exclude<FitnessMetric, 'bmi'>, _sex: FitnessSex, value: number): number {
  if (!Number.isFinite(value)) return 0
  if (metric === 'strength') {
    return metricScoreHigh(value, table.strength.map(entry => ({ score: entry.score, limit: entry.count })))
  }
  if (metric === 'endurance') {
    const entries = table.rows
      .map(row => ({ score: row.score, limit: row.endurance ? parseFitnessTime(row.endurance) : null }))
      .filter((entry): entry is { score: number; limit: number } => entry.limit !== null)
      .sort((a, b) => a.limit - b.limit)
    return metricScoreLow(value, entries)
  }
  const field = metric
  const entries = table.rows
    .map(row => ({ score: row.score, limit: row[field] }))
    .filter((entry): entry is { score: number; limit: number } => typeof entry.limit === 'number')
  if (metric === 'sprint') {
    // 短跑用秒，秒数越小越好
    return metricScoreLow(value, [...entries].sort((a, b) => a.limit - b.limit))
  }
  return metricScoreHigh(value, entries)
}

function strengthBonus(count: number, sex: FitnessSex, grade: 'lower' | 'upper'): number {
  const table = grade === 'lower'
    ? (sex === 'male' ? MALE_LOWER_STRENGTH : FEMALE_LOWER_STRENGTH)
    : (sex === 'male' ? MALE_UPPER_STRENGTH : FEMALE_UPPER_STRENGTH)
  const top = table[0].count
  if (count <= top) return 0
  if (sex === 'male') return Math.min(10, Math.floor(count - top))
  // 仰卧起坐加分表（表 1-4）：女生大一大二多 2 次起加分，大三大四同表
  const extra = Math.floor(count - top)
  if (extra >= 13) return 10
  if (extra >= 12) return 9
  if (extra >= 11) return 8
  if (extra >= 10) return 7
  if (extra >= 9) return 6
  if (extra >= 8) return 5
  if (extra >= 7) return 4
  if (extra >= 6) return 3
  if (extra >= 4) return 2
  if (extra >= 2) return 1
  return 0
}

function enduranceBonus(seconds: number, sex: FitnessSex, grade: 'lower' | 'upper'): number {
  const table = grade === 'lower'
    ? (sex === 'male' ? MALE_LOWER_ROWS : FEMALE_LOWER_ROWS)
    : (sex === 'male' ? MALE_UPPER_ROWS : FEMALE_UPPER_ROWS)
  const base = parseFitnessTime(table[0].endurance ?? '') ?? 0
  const faster = base - seconds
  const steps = sex === 'male' ? [4, 8, 12, 16, 20, 23, 26, 29, 32, 35] : [5, 10, 15, 20, 25, 30, 35, 40, 45, 50]
  let bonus = 0
  for (let index = 0; index < steps.length; index += 1) if (faster >= steps[index]) bonus = index + 1
  return Math.min(10, bonus)
}

export type FitnessInput = {
  sex: FitnessSex
  standardId: FitnessStandardId
  heightCm: number
  weightKg: number
  vitalCapacity: number
  sprint50: number
  sitReach: number
  standingJump: number
  strength: number
  enduranceSec: number
}

export type FitnessItemResult = { metric: FitnessMetric; label: string; value: string; score: number; weight: number; weighted: number }
export type FitnessResult = {
  bmi: number
  bmiLabel: string
  items: FitnessItemResult[]
  standardScore: number
  bonus: number
  total: number
  grade: '优秀' | '良好' | '及格' | '不及格'
}

export function fitnessGrade(total: number): FitnessResult['grade'] {
  if (total >= 90) return '优秀'
  if (total >= 80) return '良好'
  if (total >= 60) return '及格'
  return '不及格'
}

export function evaluateFitness(input: FitnessInput, custom?: Partial<CustomFitnessTables>): FitnessResult {
  const weights = STANDARD_WEIGHTS
  const bmi = bmiOf(input.heightCm, input.weightKg)
  if (bmi === null) throw new Error('身高或体重无效')
  const standard = input.standardId === 'custom' ? null : BUILTIN_STANDARDS[input.standardId]
  const grade = input.standardId === 'gb2014_upper' ? 'upper' : 'lower'
  const table = input.standardId === 'custom'
    ? (custom?.[input.sex] ?? defaultCustomTable(input.sex))
    : standard!.tables[input.sex]
  const bmiResult = bmiScore(bmi, input.sex)
  const values: { metric: Exclude<FitnessMetric, 'bmi'>; value: number; text: string }[] = [
    { metric: 'vital', value: input.vitalCapacity, text: `${Math.round(input.vitalCapacity)} ml` },
    { metric: 'sprint', value: input.sprint50, text: `${input.sprint50.toFixed(1)} s` },
    { metric: 'sitReach', value: input.sitReach, text: `${input.sitReach.toFixed(1)} cm` },
    { metric: 'jump', value: input.standingJump, text: `${Math.round(input.standingJump)} cm` },
    { metric: 'strength', value: input.strength, text: `${Math.round(input.strength)} 次` },
    { metric: 'endurance', value: input.enduranceSec, text: formatFitnessTime(input.enduranceSec) },
  ]
  const items: FitnessItemResult[] = [{
    metric: 'bmi', label: METRIC_LABELS.bmi, value: `${bmi.toFixed(1)} · ${bmiResult.label}`,
    score: bmiResult.score, weight: weights.bmi, weighted: bmiResult.score * weights.bmi / 100,
  }]
  for (const item of values) {
    const score = scoreMetric(table, item.metric, input.sex, item.value)
    items.push({ metric: item.metric, label: METRIC_LABELS[item.metric], value: item.text, score, weight: weights[item.metric], weighted: score * weights[item.metric] / 100 })
  }
  const standardScore = Number(items.reduce((sum, item) => sum + item.weighted, 0).toFixed(1))
  // 官方加分表只适用于国标；自定义标准表阈值与官方不同，再叠加官方加分会导致总分与自定义表不匹配。
  const bonus = input.standardId === 'custom' ? 0 : strengthBonus(input.strength, input.sex, grade) + enduranceBonus(input.enduranceSec, input.sex, grade)
  const total = Number(Math.min(120, standardScore + bonus).toFixed(1))
  return { bmi, bmiLabel: bmiResult.label, items, standardScore, bonus, total, grade: fitnessGrade(total) }
}

/** 校验自定义标准表：每项至少一档有效阈值、非负（坐位体前屈可为负）、分数不重复，避免坏表算出全 0 分。 */
export function validateFitnessTable(raw: unknown): FitnessTable {
  if (!raw || typeof raw !== 'object') throw new Error('评分表不是对象')
  const value = raw as Partial<FitnessTable>
  if (!Array.isArray(value.rows) || !value.rows.length) throw new Error('评分表缺少 rows')
  if (!Array.isArray(value.strength) || !value.strength.length) throw new Error('评分表缺少 strength')
  const rowScores = new Set<number>()
  const covered = { vital: false, sprint: false, sitReach: false, jump: false, endurance: false }
  const rows = value.rows.map((row, index) => {
    if (!row || typeof row !== 'object') throw new Error(`第 ${index + 1} 行评分项无效`)
    const score = Number(row.score)
    if (!Number.isFinite(score) || score < 0 || score > 100) throw new Error(`第 ${index + 1} 行 score 应在 0–100`)
    if (rowScores.has(score)) throw new Error(`第 ${index + 1} 行 score 与其它行重复`)
    rowScores.add(score)
    const next: FitnessRow = { score }
    for (const key of ['vital', 'sprint', 'sitReach', 'jump'] as const) {
      const rawValue: unknown = row[key]
      if (rawValue === undefined || rawValue === null) continue
      if (rawValue === '' || typeof rawValue === 'boolean') throw new Error(`第 ${index + 1} 行 ${key} 不是数字`)
      const parsed = Number(rawValue)
      if (!Number.isFinite(parsed)) throw new Error(`第 ${index + 1} 行 ${key} 不是数字`)
      if (key !== 'sitReach' && parsed < 0) throw new Error(`第 ${index + 1} 行 ${key} 不能为负数`)
      next[key] = parsed
      covered[key] = true
    }
    if (row.endurance !== undefined && row.endurance !== null) {
      if (typeof row.endurance !== 'string' || parseFitnessTime(row.endurance) === null) throw new Error(`第 ${index + 1} 行 endurance 时间格式无效（示例 3'20"）`)
      next.endurance = row.endurance
      covered.endurance = true
    }
    return next
  })
  for (const metric of Object.keys(covered) as (keyof typeof covered)[]) {
    if (!covered[metric]) throw new Error(`评分表缺少 ${metric} 的有效阈值`)
  }
  const strengthScores = new Set<number>()
  const strength = value.strength.map((row, index) => {
    const score = Number(row?.score)
    const count = Number(row?.count)
    if (!Number.isFinite(score) || score < 0 || score > 100) throw new Error(`strength 第 ${index + 1} 行 score 无效`)
    if (strengthScores.has(score)) throw new Error(`strength 第 ${index + 1} 行 score 重复`)
    strengthScores.add(score)
    if (!Number.isFinite(count) || count < 0) throw new Error(`strength 第 ${index + 1} 行 count 无效`)
    return { score, count }
  })
  const normalizedRows = rows.sort((a, b) => b.score - a.score)
  const normalizedStrength = strength.sort((a, b) => b.score - a.score)
  return { rows: normalizedRows, strength: normalizedStrength }
}