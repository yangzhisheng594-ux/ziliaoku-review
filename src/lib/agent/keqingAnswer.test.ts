import { describe, expect, it } from 'vitest'
import { buildKeqingAnswerMessages } from './keqingAnswer'

describe('课醒 AI 参考解答提示词（答案生成进 3.0）', () => {
  it('包含课堂原话、摘要、课程与禁止编造硬性要求约束', () => {
    const msgs = buildKeqingAnswerMessages({
      kind: 'assignment', summary: '下周五交鱼类学实验报告', quote: '那个实验报告下周五之前交上来啊，没交的扣分',
      course: '鱼类学', dueDate: '2026-12-25',
    })
    expect(msgs).toHaveLength(2)
    expect(msgs[0].content).toContain('不要编造')
    expect(msgs[1].content).toContain('下周五交鱼类学实验报告')
    expect(msgs[1].content).toContain('鱼类学')
    expect(msgs[1].content).toContain('课堂原话片段：那个实验报告下周五之前交上来啊')
  })

  it('没有 course 和 dueDate 时不输出空标签行', () => {
    const msgs = buildKeqingAnswerMessages({ kind: 'keypoint', summary: '老师讲烂了鳃病重点', quote: '烂鳃病必考' })
    expect(msgs[1].content).not.toContain('课程：')
    expect(msgs[1].content).not.toContain('解析出的时间：')
    expect(msgs[1].content).toContain('烂鳃病必考')
  })
})
