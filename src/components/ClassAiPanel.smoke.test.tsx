import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import { ClassAiDialog } from './ClassAiPanel'
import type { Recording } from '../lib/localStore'

const RECORD: Recording = {
  id: 'rec-smoke',
  title: '水产动物生理学 第3节',
  createdAt: 1766000000000,
  durationMs: 5400000,
  marks: [],
  transcript: '老师：今天讲鱼鳃的结构和逆流交换。',
}

const noop = () => {}

describe('AI 课堂整理弹窗渲染', () => {
  it('首次打开能渲染配置项和生成按钮', () => {
    const markup = renderToString(<ClassAiDialog record={RECORD} transcript={RECORD.transcript} onClose={noop} onSaved={noop} />)
    for (const text of ['AI 课堂整理', '模型接口', '接口地址', '模型名', 'API Key（本机模型可留空）', '生成课堂整理', '保存配置']) {
      expect(markup).toContain(text)
    }
    expect(markup).toContain('role="dialog"')
  })

  it('已有整理结果时直接展示摘要、考点和复习卡', () => {
    const saved: Recording = {
      ...RECORD,
      classAi: {
        noteId: 'class-ai-rec-smoke',
        updatedAt: 1766000000000,
        result: {
          summary: '本节讲鱼鳃结构和逆流交换原理。',
          examPoints: ['鳃的基本结构', '逆流交换'],
          cards: [{ question: '鱼鳃由哪三部分组成？', answer: '鳃弓、鳃耙和鳃丝。' }],
        },
      },
    }
    const markup = renderToString(<ClassAiDialog record={saved} transcript={RECORD.transcript} onClose={noop} onSaved={noop} />)
    for (const text of ['本节讲鱼鳃结构和逆流交换原理。', '鳃的基本结构', '鱼鳃由哪三部分组成？', '重新生成', '复习卡']) {
      expect(markup).toContain(text)
    }
  })

  it('文稿为空时禁用生成按钮', () => {
    const markup = renderToString(<ClassAiDialog record={RECORD} transcript="" onClose={noop} onSaved={noop} />)
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>.*生成课堂整理/s)
  })
})