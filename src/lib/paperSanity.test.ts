import { describe, expect, it } from 'vitest'
import type { PaperQuestion } from './paperBank'
import { looksLikeLegacyParse } from './paperSanity'

const q = (stem: string, type: PaperQuestion['type'] = 'essay'): PaperQuestion => ({
  no: 1, type, stem, options: [], answer: '', analysis: '',
})

describe('looksLikeLegacyParse 旧解析坏卷子识别', () => {
  it('整卷都是简答、题干里糊着选项和答案 → 判为旧数据', () => {
    const list = Array.from({ length: 6 }, (_, i) => q(`${i + 1}. 某题 A.甲 B.乙 C.丙 D.丁 【答案】A 【解析】略`))
    expect(looksLikeLegacyParse(list)).toBe(true)
  })

  it('正常简答题卷子不误伤', () => {
    const list = Array.from({ length: 8 }, (_, i) => q(`${i + 1}. 简述水产养殖水质管理要点。`))
    expect(looksLikeLegacyParse(list)).toBe(false)
  })

  it('已经有选择题的卷子不算坏数据', () => {
    const list = [
      q('1. 正常选择题', 'choice'),
      q('2. 某题 A.甲 B.乙 【答案】A'),
      q('3. 某题 A.甲 B.乙 【答案】B'),
      q('4. 某题 A.甲 B.乙 【答案】C'),
      q('5. 某题 A.甲 B.乙 【答案】D'),
      q('6. 某题 A.甲 B.乙 【答案】A'),
    ]
    expect(looksLikeLegacyParse(list)).toBe(false)
  })

  it('题量太少（零星几题）不下结论', () => {
    expect(looksLikeLegacyParse([q('A.甲 B.乙 【答案】A')])).toBe(false)
  })
})