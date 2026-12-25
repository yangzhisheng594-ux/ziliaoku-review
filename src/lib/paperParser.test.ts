import { describe, expect, it } from 'vitest'
import { expandInline, parsePaperText } from './paperParser'

/**
 * 回归：PDF 文本层常把「题干＋A/B/C/D＋【答案】＋【解析】」压成一行。
 * 以前这种卷子会被判成一整卷「简答题 46 题」、选项和答案全糊在题干里，做题页根本没法用。
 */

const SINGLE_LINE_PAPER = `华中农业大学《水域生态学》结课试卷（A卷参考答案）
一、单项选择题（每题 2 分，共 20 分）
1．1942年发表《生态学的营养动态观点》，标志着生态系统生态学开始的学者是（ ） A. Charles Elton B. Eugene Odum C. R. A. Lindeman D. A. G. Tansley 【答案】B【解析】Eugene Odum 1942 年提出营养动态观点。
2．下列湖泊中属于构造湖的是（ ） A. 贝加尔湖 B. 长白山天池 C. 牛轭湖 D. 西湖 【答案】A【解析】贝加尔湖为地壳断裂形成的地堑湖。
二、判断题（每题 1 分，共 10 分）
3．淡水白鲳是典型的鳃呼吸鱼类。（ ） 【答案】对【解析】泥鳅、黄鳝才有辅助呼吸器官。
`

describe('expandInline', () => {
  it('把挤在一行的选项、答案、解析摊成独立行', () => {
    const lines = expandInline('2．下列湖泊是（ ） A. 甲 B. 乙 【答案】A【解析】因为甲。')
    expect(lines.some(line => line.startsWith('A. '))).toBe(true)
    expect(lines.some(line => line.startsWith('B. '))).toBe(true)
    expect(lines.some(line => line.startsWith('答案：'))).toBe(true)
    expect(lines.some(line => line.startsWith('解析：'))).toBe(true)
  })

  it('不把小数和英文缩写切开', () => {
    expect(expandInline('测得 3.14 米，误差 0.01。')).toHaveLength(1)
  })
})

describe('parsePaperText（整行压扁的 PDF）', () => {
  const paper = parsePaperText(SINGLE_LINE_PAPER, '水域生态学 A卷')

  it('识别出两个大题，而不是一整卷简答题', () => {
    expect(paper.sections).toHaveLength(2)
    expect(paper.sections[0].title).toContain('选择')
    expect(paper.sections[1].title).toContain('判断')
  })

  it('单选题拆出四个选项，答案和解析离开题干', () => {
    const question = paper.sections[0].questions[0]
    expect(question.options).toHaveLength(4)
    expect(question.options[0]).toBe('A. Charles Elton')
    expect(question.answer).toBe('B')
    expect(question.analysis).toContain('Odum')
    expect(question.type).toBe('choice')
    expect(question.stem).not.toContain('A. Charles Elton')
    expect(question.stem).not.toContain('【答案】')
  })

  it('判断题按答案归属，不被算成简答', () => {
    const question = paper.sections[1].questions[0]
    expect(question.type).toBe('judge')
    expect(question.answer).toBe('对')
    expect(question.options).toHaveLength(0)
  })
})