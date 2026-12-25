import { describe, expect, it } from 'vitest'
import { parsePaperText } from './paperParser'
import { forAll, intBetween, pick, stringOf, type Rng } from './propertyTestUtils'

/**
 * 试卷解析的属性测试。
 *
 * 不是在验某一份 PDF，而是在验「无论 PDF 抽出什么鬼东西，解析器都不能违反这几条」：
 * 不抛、不产出空题干、题数不超过原文题号数、选项字母不跳号、题型只能在六种里。
 * 这些正是「导入 46 题全判简答」「选项答案糊在题干」那类返工的上游。
 */

const TYPES = ['choice', 'multi', 'judge', 'blank', 'term', 'short', 'essay']
const STEM_CHARS = '水产养殖学名词解释选择题判断题填空简答论述一页共第页卷试2025（）().、；：,;【】《》×√对错正确错误ABCabc123 　'
const SECTION_TITLES = [
  '一、单项选择题（每题 2 分，共 20 分）',
  '二、判断题',
  '三、填空题',
  '四、简答题',
]
const OPTION_TEXT = ['草鱼', '鲤鱼', '鳙鱼', '鲢鱼', '青鱼', '鲫鱼', '对', '错', '以上都不对']

type Generated = { raw: string; questionCount: number }

function generatePaper(rng: Rng): Generated {
  const lines: string[] = []
  if (rng() < 0.8) lines.push(pick(rng, ['2025-2026 学年水产养殖学期末试卷', '水生生物学 期中练习', '']))
  if (rng() < 0.5) lines.push('姓名：________ 学号：________')
  const sectionCount = intBetween(rng, 0, 3)
  let questionNo = 1
  let questionCount = 0
  for (let section = 0; section < sectionCount; section += 1) {
    lines.push(SECTION_TITLES[section] ?? '五、综合题')
    const perSection = intBetween(rng, 1, 4)
    for (let index = 0; index < perSection; index += 1) {
      const stem = stringOf(rng, STEM_CHARS, 1, 40).trim() || '题干'
      lines.push(`${questionNo}、${stem}`)
      questionNo += 1
      questionCount += 1
      const optionCount = intBetween(rng, 0, 5)
      if (optionCount) {
        const options = Array.from({ length: optionCount }, (_, i) => `${String.fromCharCode(65 + i)}. ${pick(rng, OPTION_TEXT)}`)
        if (rng() < 0.3) lines.push(options.join('  '))
        else lines.push(...options)
      }
      if (rng() < 0.5) lines.push(`【答案】${pick(rng, ['A', 'B', 'C', '对', '错', '正确'])}`)
      if (rng() < 0.3) lines.push(`解析：${stringOf(rng, STEM_CHARS, 0, 20)}`)
    }
    if (rng() < 0.4) lines.push(`第 ${section + 1} 页 共 3 页`)
  }
  const separator = rng() < 0.3 ? '\r\n' : '\n'
  let raw = lines.join(separator)
  if (rng() < 0.2) raw = raw.replace(/ /g, '\u3000')
  return { raw, questionCount }
}

function allQuestions(parsed: ReturnType<typeof parsePaperText>) {
  return parsed.sections.flatMap(section => section.questions)
}

describe('试卷解析：属性不变量', () => {
  it('随机生成的正常卷子：不抛、题干不空、题数不超原文、选项字母不跳号', () => {
    forAll(20261215, 300, generatePaper, ({ raw, questionCount }) => {
      const parsed = parsePaperText(raw, '导入试卷')
      expect(parsed.title.trim().length).toBeGreaterThan(0)
      expect(parsed.title.length).toBeLessThanOrEqual(40)
      const questions = allQuestions(parsed)
      if (questionCount > 0) expect(questions.length).toBeLessThanOrEqual(questionCount)
      for (const question of questions) {
        expect(question.stem.trim().length).toBeGreaterThan(0)
        expect(TYPES).toContain(question.type)
        expect(Number.isInteger(question.no)).toBe(true)
        expect(question.no).toBeGreaterThan(0)
        if (question.options.length >= 2) {
          question.options.forEach((option, index) => {
            expect(option.startsWith(`${String.fromCharCode(65 + index)}.`)).toBe(true)
            expect(option.replace(/^[A-H]\.\s*/, '').trim().length).toBeGreaterThan(0)
          })
        }
      }
      for (const section of parsed.sections) {
        expect(section.questions.length).toBeGreaterThan(0)
        expect(section.label.trim().length).toBeGreaterThan(0)
        expect(TYPES).toContain(section.type)
      }
    })
  })

  it('任意脏文本都不抛，且不产出空题干', () => {
    const dirtyAlphabet = '0123456789一二三四五六七八九十ABCabc、。．，,;；:：()（）【】[]答案解析页共第 \n\r\u3000\t×√对错'
    forAll(9917, 400, rng => stringOf(rng, dirtyAlphabet, 0, 400), raw => {
      const parsed = parsePaperText(raw, '导入试卷')
      expect(parsed.title.trim().length).toBeGreaterThan(0)
      for (const question of allQuestions(parsed)) {
        expect(question.stem.trim().length).toBeGreaterThan(0)
        expect(TYPES).toContain(question.type)
        expect(Array.isArray(question.options)).toBe(true)
      }
    })
  })

  it('空文本 / 纯空白 / 只有页眉页脚：要么空卷，要么一道兜底题，绝不伪造多道', () => {
    for (const raw of ['', '   ', '\n\n\n', '\u3000\u3000', '第 1 页 共 3 页', '姓名：____', '2025—2026 学年第一学期']) {
      const parsed = parsePaperText(raw, '导入试卷')
      expect(allQuestions(parsed).length).toBeLessThanOrEqual(1)
    }
  })

  it('答案是对/错时，题型必须是判断（不能让判断题躺在简答题里）', () => {
    forAll(4321, 120, rng => {
      const answer = pick(rng, ['对', '错', '正确', '错误', '√', '×'])
      return `判断题练习\n\n1、草鱼是淡水鱼\n【答案】${answer}`
    }, raw => {
      const parsed = parsePaperText(raw, '导入试卷')
      const [question] = allQuestions(parsed)
      expect(question?.type).toBe('judge')
    })
  })

  it('选项齐全时题型必须是选择，不能落进简答', () => {
    forAll(777, 80, rng => {
      const count = intBetween(rng, 2, 5)
      const options = Array.from({ length: count }, (_, i) => `${String.fromCharCode(65 + i)}. ${pick(rng, OPTION_TEXT)}`).join('\n')
      return { raw: `选择题\n1、下列属于淡水鱼的是（ ）\n${options}`, count }
    }, ({ raw, count }) => {
      const parsed = parsePaperText(raw, '导入试卷')
      const [question] = allQuestions(parsed)
      expect(question?.type).toBe('choice')
      expect(question?.options.length).toBe(count)
    })
  })

  it('整卷数字/字母/空格全部全角化后，题数一道不少', () => {
    forAll(20261216, 150, generatePaper, ({ raw, questionCount }) => {
      const noisy = raw.replace(/[0-9A-Za-z]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0xFEE0)).replace(/ /g, '\u3000')
      const parsed = parsePaperText(noisy, '导入试卷')
      if (questionCount > 0) expect(allQuestions(parsed).length).toBe(questionCount)
    })
  })

  it('版面行带前后空白 / 选项行内多项时，题数不丢、选项字母不跳号', () => {
    forAll(5150, 120, generatePaper, ({ raw, questionCount }) => {
      const padded = raw.split('\n').map(lineText => `  ${lineText}  `).join('\n')
      const parsed = parsePaperText(padded, '导入试卷')
      if (questionCount > 0) expect(allQuestions(parsed).length).toBe(questionCount)
      for (const question of allQuestions(parsed)) {
        question.options.forEach((option, index) => {
          expect(option.startsWith(`${String.fromCharCode(65 + index)}.`)).toBe(true)
        })
      }
    })
  })
})
