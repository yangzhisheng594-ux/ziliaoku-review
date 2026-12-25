import { describe, expect, it } from 'vitest'
import {
  bmiOf, bmiScore, BUILTIN_STANDARDS, defaultCustomTable, evaluateFitness, fitnessGrade,
  formatFitnessTime, parseFitnessTime, scoreMetric, validateFitnessTable,
  type FitnessMetric, type FitnessSex, type FitnessStandardId,
} from './fitness'

const tableOf = (standard: FitnessStandardId, sex: FitnessSex) => {
  if (standard === 'custom') return defaultCustomTable(sex)
  return BUILTIN_STANDARDS[standard].tables[sex]
}

describe('R04 体测：标准表单项评分（20+ 组边界样例）', () => {
  const cases: [string, FitnessStandardId, FitnessSex, Exclude<FitnessMetric, 'bmi'>, number, number][] = [
    ['男大一大二 肺活量 100 线', 'gb2014_lower', 'male', 'vital', 5040, 100],
    ['男大一大二 肺活量差 1ml 掉到 95', 'gb2014_lower', 'male', 'vital', 5039, 95],
    ['男大一大二 肺活量 60 线', 'gb2014_lower', 'male', 'vital', 3100, 60],
    ['男大一大二 肺活量低于 10 分线', 'gb2014_lower', 'male', 'vital', 2299, 0],
    ['男大一大二 50 米 100 线', 'gb2014_lower', 'male', 'sprint', 6.7, 100],
    ['男大一大二 50 米 9.11 秒落到 50 分档', 'gb2014_lower', 'male', 'sprint', 9.11, 50],
    ['男大一大二 坐位体前屈 10 分线', 'gb2014_lower', 'male', 'sitReach', -1.3, 10],
    ['男大一大二 坐位体前屈低于 10 分线', 'gb2014_lower', 'male', 'sitReach', -1.4, 0],
    ['男大一大二 立定跳远 60 线', 'gb2014_lower', 'male', 'jump', 208, 60],
    ['男大一大二 引体 100 线', 'gb2014_lower', 'male', 'strength', 19, 100],
    ['男大一大二 引体 60 线', 'gb2014_lower', 'male', 'strength', 10, 60],
    ['男大一大二 1000 米 100 线', 'gb2014_lower', 'male', 'endurance', 197, 100],
    ['男大一大二 1000 米 60 线', 'gb2014_lower', 'male', 'endurance', 272, 60],
    ['男大一大二 1000 米超过 6:12 得 0', 'gb2014_lower', 'male', 'endurance', 373, 0],
    ['女大一大二 肺活量 100 线', 'gb2014_lower', 'female', 'vital', 3400, 100],
    ['女大一大二 50 米 10.31 秒 50 分档', 'gb2014_lower', 'female', 'sprint', 10.31, 50],
    ['女大一大二 坐位体前屈 60 线', 'gb2014_lower', 'female', 'sitReach', 6.0, 60],
    ['女大一大二 立定跳远 60 线', 'gb2014_lower', 'female', 'jump', 151, 60],
    ['女大一大二 仰卧起坐 100 线', 'gb2014_lower', 'female', 'strength', 56, 100],
    ['女大一大二 800 米 100 线', 'gb2014_lower', 'female', 'endurance', 198, 100],
    ['女大一大二 800 米 60 线', 'gb2014_lower', 'female', 'endurance', 274, 60],
    ['男大三大四 肺活量 100 线', 'gb2014_upper', 'male', 'vital', 5140, 100],
    ['男大三大四 50 米 100 线', 'gb2014_upper', 'male', 'sprint', 6.6, 100],
    ['男大三大四 引体 100 线', 'gb2014_upper', 'male', 'strength', 20, 100],
    ['男大三大四 1000 米 100 线', 'gb2014_upper', 'male', 'endurance', 195, 100],
    ['女大三大四 仰卧起坐 100 线', 'gb2014_upper', 'female', 'strength', 57, 100],
    ['女大三大四 800 米 100 线', 'gb2014_upper', 'female', 'endurance', 196, 100],
    ['女大三大四 肺活量 60 线', 'gb2014_upper', 'female', 'vital', 2050, 60],
  ]

  it.each(cases)('%s', (_name, standard, sex, metric, value, expected) => {
    expect(scoreMetric(tableOf(standard, sex), metric, sex, value)).toBe(expected)
  })

  it('各套表都覆盖 7 项评分、每项至少 15 档', () => {
    for (const standard of ['gb2014_lower', 'gb2014_upper'] as const) {
      for (const sex of ['male', 'female'] as const) {
        const table = BUILTIN_STANDARDS[standard].tables[sex]
        expect(table.rows.length).toBe(20)
        expect(table.strength.length).toBeGreaterThanOrEqual(15)
        for (const metric of ['vital', 'sprint', 'sitReach', 'jump', 'endurance'] as const) {
          expect(table.rows.every(row => typeof row[metric] === 'number' || typeof row[metric] === 'string')).toBe(true)
        }
      }
    }
  })
})

describe('R04 体测：BMI、时间格式与总分', () => {
  it('BMI 计算与男女分档（临界值 23.95 不会掉进肥胖）', () => {
    expect(bmiOf(175, 70)).toBe(22.86)
    expect(bmiScore(22, 'male')).toEqual({ score: 100, label: '正常' })
    expect(bmiScore(17.8, 'male')).toEqual({ score: 80, label: '低体重' })
    expect(bmiScore(24.0, 'male')).toEqual({ score: 80, label: '超重' })
    expect(bmiScore(23.95, 'male').score).toBe(100)
    expect(bmiScore(28.0, 'male')).toEqual({ score: 60, label: '肥胖' })
    expect(bmiScore(17.1, 'female')).toEqual({ score: 80, label: '低体重' })
    expect(bmiScore(17.2, 'female')).toEqual({ score: 100, label: '正常' })
    expect(bmiScore(27.95, 'female')).toEqual({ score: 80, label: '超重' })
  })

  it('耐力跑时间支持 3\'42" 与 3:42 两种写法，非法时间返回 null', () => {
    expect(parseFitnessTime("3'42\"")).toBe(222)
    expect(parseFitnessTime('3:42')).toBe(222)
    expect(parseFitnessTime('3:42.5')).toBe(222.5)
    expect(parseFitnessTime('3:75')).toBeNull()
    expect(parseFitnessTime('abc')).toBeNull()
    expect(formatFitnessTime(222)).toBe('3:42')
    expect(formatFitnessTime(197.5)).toBe('3:17.5')
  })

  it('男大一大二全满分 = 100 优秀，无加分', () => {
    const result = evaluateFitness({
      sex: 'male', standardId: 'gb2014_lower', heightCm: 175, weightKg: 70,
      vitalCapacity: 5040, sprint50: 6.7, sitReach: 24.9, standingJump: 273, strength: 19, enduranceSec: 197,
    })
    expect(result.total).toBe(100)
    expect(result.grade).toBe('优秀')
    expect(result.items.every(item => item.score === 100)).toBe(true)
    expect(result.bonus).toBe(0)
  })

  it('女大一大二全 60 分线 = 60 及格', () => {
    const result = evaluateFitness({
      sex: 'female', standardId: 'gb2014_lower', heightCm: 175, weightKg: 86,
      vitalCapacity: 2000, sprint50: 10.3, sitReach: 6, standingJump: 151, strength: 26, enduranceSec: 274,
    })
    expect(result.items.filter(item => item.score !== 60).map(item => item.metric)).toEqual([])
    expect(result.total).toBe(60)
    expect(result.grade).toBe('及格')
  })

  it('加分项：引体超过 100 线最多 +10，耐力快 13 秒 +3', () => {
    const result = evaluateFitness({
      sex: 'male', standardId: 'gb2014_lower', heightCm: 175, weightKg: 70,
      vitalCapacity: 5040, sprint50: 6.7, sitReach: 24.9, standingJump: 273, strength: 29, enduranceSec: 184,
    })
    expect(result.standardScore).toBe(100)
    expect(result.bonus).toBe(13)
    expect(result.total).toBe(113)
    expect(result.grade).toBe('优秀')
  })

  it('自定义标准表可覆盖阈值；20 次仰卧起坐按女表给 30 分', () => {
    const custom = { ...defaultCustomTable('female'), rows: defaultCustomTable('female').rows.map(row => row.score === 60 ? { ...row, vital: 500 } : row) }
    const result = evaluateFitness({
      sex: 'female', standardId: 'custom', heightCm: 160, weightKg: 50,
      vitalCapacity: 500, sprint50: 10.3, sitReach: 6, standingJump: 151, strength: 20, enduranceSec: 274,
    }, { female: custom })
    expect(result.items.find(item => item.metric === 'vital')?.score).toBe(60)
    expect(result.items.find(item => item.metric === 'strength')?.score).toBe(30)
  })

  it('等级边界：89.9 良好、90 优秀、59.9 不及格', () => {
    expect(fitnessGrade(90)).toBe('优秀')
    expect(fitnessGrade(89.9)).toBe('良好')
    expect(fitnessGrade(60)).toBe('及格')
    expect(fitnessGrade(59.9)).toBe('不及格')
  })

  it('自定义表校验拒绝坏数据', () => {
    expect(() => validateFitnessTable(null)).toThrow()
    expect(() => validateFitnessTable({ rows: [], strength: [] })).toThrow()
    expect(() => validateFitnessTable({
      rows: [{ score: 100, vital: 1000, endurance: 'bad' }], strength: [{ score: 100, count: 1 }],
    })).toThrow(/endurance/)
    expect(() => validateFitnessTable({
      rows: [{ score: 100, vital: '', sprint: 7, sitReach: 1, jump: 200, endurance: "3'20\"" }],
      strength: [{ score: 100, count: 10 }],
    })).toThrow(/vital/)
    const parsed = validateFitnessTable({
      rows: [{ score: 100, vital: 1000, sprint: 7, sitReach: 1, jump: 200, endurance: "3'20\"" }],
      strength: [{ score: 100, count: 10 }],
    })
    expect(parsed.rows[0].vital).toBe(1000)
  })
})