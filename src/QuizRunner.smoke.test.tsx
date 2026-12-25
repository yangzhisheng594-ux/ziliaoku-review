import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import { QuizRunner, type QuizPaper } from './QuizRunner'

const paper: QuizPaper = {
  setId: 'set-1',
  title: '水产养殖学 2024 期末',
  questions: [
    { id: 'q1', course: '水产', stem: '第一题题干', options: ['甲', '乙'], answer: 0, analysis: '第一题解析' },
    { id: 'q2', course: '水产', stem: '第二题题干', options: ['丙', '丁'], answer: 1, analysis: '第二题解析' },
  ] as QuizPaper['questions'],
}

const base = {
  paper,
  reviewing: false,
  answers: [[], []],
  elapsedMs: 1000,
  scoreCorrect: 0,
  isStarred: () => false,
  onStar: () => {},
  comments: [],
  onComment: () => {},
  onPick: () => {},
  onSubmit: () => {},
  onRetry: () => {},
  onBack: () => {},
  hint: '',
}

/**
 * 刷题器冒烟：单题视图、左右滑按钮、题号条、评论区结构都在。
 * 这里红掉就说明刷题页会白屏或交互丢件。
 */
describe('刷题器', () => {
  it('一次只渲染一道题，带进度和题号', () => {
    const markup = renderToString(<QuizRunner {...base} />).replace(/<!-- -->/g, '')
    expect(markup).toContain('第一题题干')
    expect(markup).not.toContain('第二题题干')
    expect(markup).toContain('1/2')
    expect(markup).toContain('quiz-dots')
  })

  it('左右翻题按钮与滑动容器都在', () => {
    const markup = renderToString(<QuizRunner {...base} />)
    expect(markup).toContain('上一题')
    expect(markup).toContain('下一题')
    expect(markup).toContain('quiz-swipe')
  })

  it('评论区走抽屉入口，没有技巧朗读那套', () => {
    const markup = renderToString(<QuizRunner {...base} reviewing answers={[[0], [1]]} scoreCorrect={2} />)
    expect(markup).toContain('quiz-comment-entry')
    expect(markup).toContain('评论')
    for (const banned of ['技巧朗读', '朗读本体', '查看完整技巧', '考友互动']) {
      expect(markup).not.toContain(banned)
    }
  })

  it('答题中不显示解析，避免剧透', () => {
    const markup = renderToString(<QuizRunner {...base} />)
    expect(markup).not.toContain('第一题解析')
    expect(markup).not.toContain('这题我也踩过')
  })
})

