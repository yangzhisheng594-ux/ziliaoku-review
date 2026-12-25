import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import { parseMarkdownBlocks, tokenizeInline } from '../lib/markdownLite'
import { MarkdownText } from './MarkdownText'

describe('聊天 Markdown 适配', () => {
  it('**加粗** 解析成 bold token，星号不残留', () => {
    expect(tokenizeInline('资料库里搜「智育」——**0 条命中**')).toEqual([
      { type: 'text', text: '资料库里搜「智育」——' },
      { type: 'bold', text: '0 条命中' },
    ])
  })

  it('没配对的 ** 当噪音丢掉', () => {
    const tokens = tokenizeInline('前面 ** 后面没有配对')
    expect(tokens.map(t => t.text).join('')).toBe('前面  后面没有配对')
    expect(tokens.some(t => t.type === 'bold')).toBe(false)
  })

  it('行内代码和链接解析，脚本链接不当链接', () => {
    expect(tokenizeInline('用 `**` 表示加粗')).toEqual([
      { type: 'text', text: '用 ' },
      { type: 'code', text: '**' },
      { type: 'text', text: ' 表示加粗' },
    ])
    expect(tokenizeInline('看 [文档](https://example.com/a)')[1]).toEqual({ type: 'link', text: '文档', href: 'https://example.com/a' })
    expect(tokenizeInline('[坏](javascript:alert(1))')).toEqual([{ type: 'text', text: '[坏](javascript:alert(1))' }])
  })

  it('代码块和标题按块解析', () => {
    const blocks = parseMarkdownBlocks('### 标题\n正文\n```\nconst a = 1\n```')
    expect(blocks[0]).toEqual({ type: 'heading', text: '标题' })
    expect(blocks[1].type).toBe('line')
    expect(blocks[2]).toEqual({ type: 'code', text: 'const a = 1' })
  })

  it('渲染成 React 节点：加粗是 strong，文本没有 **', () => {
    const html = renderToString(<MarkdownText text={'- 搜「成绩智库」——**0 条命中**\n1. **Markdown 加粗**——`**成绩智库**`'} />)
    expect(html).toContain('<strong>0 条命中</strong>')
    expect(html).toContain('<strong>Markdown 加粗</strong>')
    expect(html).toContain('<code>**成绩智库**</code>')
    expect(html).toContain('- 搜「成绩智库」——')
    expect(html).not.toContain('**0 条命中**')
    expect(html).not.toContain('**Markdown 加粗**')
  })

  it('纯文本消息原样显示', () => {
    const html = renderToString(<MarkdownText text={'你好\n今天有什么课？'} />)
    expect(html).toContain('你好')
    expect(html).toContain('今天有什么课？')
  })
})