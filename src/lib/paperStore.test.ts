import { describe, expect, it } from 'vitest'
import { answerIndex, answerIndexes, isGradablePaperQuestion, paperQuestionReviewId } from './paperStore'
import type { PaperQuestion } from './paperBank'

const choice = (answer: string, options = ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁']): PaperQuestion =>
  ({ no: 1, type: 'choice', stem: '题干', options, answer, analysis: '' })
const judge = (answer: string): PaperQuestion =>
  ({ no: 1, type: 'judge', stem: '题干', options: [], answer, analysis: '' })

describe('导入试卷：答案下标', () => {
  it('没写答案的选择题不能被当成 A', () => {
    expect(answerIndex(choice(''))).toBe(-1)
    expect(answerIndex(choice('   '))).toBe(-1)
  })
  it('没写答案的判断题不能被当成「错」', () => {
    expect(answerIndex(judge(''))).toBe(-1)
    expect(answerIndex(judge('答案缺失'))).toBe(-1)
  })
  it('正常答案照常识别', () => {
    expect(answerIndex(choice('C'))).toBe(2)
    expect(answerIndex(choice('B. 乙'))).toBe(1)
    expect(answerIndex(judge('√'))).toBe(0)
    expect(answerIndex(judge('×'))).toBe(1)
    expect(answerIndex(judge('错误'))).toBe(1)
  })
  it('选项为空时不下结论', () => {
    expect(answerIndex(choice('A', []))).toBe(-1)
  })
})

describe('多选 / 不定项答案', () => {
  const multi = (answer: string): PaperQuestion =>
    ({ no: 2, type: 'multi', stem: '题干', options: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], answer, analysis: '' })
  it('AB / A,B / A、B 全部识别为两个下标', () => {
    expect(answerIndexes(multi('AB'))).toEqual([0, 1])
    expect(answerIndexes(multi('A,B'))).toEqual([0, 1])
    expect(answerIndexes(multi('答案：B、D'))).toEqual([1, 3])
    expect(answerIndexes(multi('选A、C'))).toEqual([0, 2])
  })
  it('answerIndex 保留兼容返回首个下标', () => {
    expect(answerIndex(multi('BC'))).toBe(1)
    expect(answerIndex(multi(''))).toBe(-1)
  })
})


describe('练习题写错题本的 id 与题库同步 id 一致', () => {
  it('按大题序号生成，不按裸题号撞车', () => {
    const question: PaperQuestion = { no: 1, type: 'multi', stem: '题', options: ['A. 甲', 'B. 乙'], answer: 'AB', analysis: '' }
    const sections = [
      { title: '一、单选', type: 'choice' as const, label: '单选', points: 0, questions: [] },
      { title: '二、多选', type: 'multi' as const, label: '多选', points: 0, questions: [question] },
    ]
    expect(paperQuestionReviewId('p1', sections, question)).toBe('p1:1:1')
  })
})



describe('没标准答案的客观题不能算用户答错', () => {
  it('有答案才能判分，没答案/空选项只能背题', () => {
    expect(isGradablePaperQuestion(choice('A'))).toBe(true)
    expect(isGradablePaperQuestion(choice(''))).toBe(false)
    expect(isGradablePaperQuestion(judge('对'))).toBe(true)
    expect(isGradablePaperQuestion(judge(''))).toBe(false)
    expect(isGradablePaperQuestion({ no: 3, type: 'essay', stem: '论述', options: [], answer: '略', analysis: '' })).toBe(false)
  })
})
