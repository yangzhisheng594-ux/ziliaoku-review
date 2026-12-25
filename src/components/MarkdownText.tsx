import { Fragment, type ReactNode } from 'react'
import { parseMarkdownBlocks, tokenizeInline, type InlineToken } from '../lib/markdownLite'
import './MarkdownText.css'

function renderTokens(tokens: InlineToken[]): ReactNode[] {
  return tokens.map((token, index) => {
    if (token.type === 'bold') return <strong key={index}>{token.text}</strong>
    if (token.type === 'code') return <code key={index}>{token.text}</code>
    if (token.type === 'link') return <a key={index} href={token.href} target="_blank" rel="noreferrer">{token.text}</a>
    return <Fragment key={index}>{token.text}</Fragment>
  })
}

/** 把模型回复里的 Markdown 转成安全的 React 节点：手机/电脑同一套渲染，不出现裸 **。 */
export function MarkdownText({ text }: { text: string }) {
  const blocks = parseMarkdownBlocks(text)
  const nodes: ReactNode[] = []
  blocks.forEach((block, index) => {
    if (index > 0 && block.type !== 'code' && blocks[index - 1].type !== 'code') nodes.push('\n')
    if (block.type === 'code') nodes.push(<pre key={index} className="md-pre"><code>{block.text}</code></pre>)
    else if (block.type === 'heading') nodes.push(<strong key={index} className="md-h">{renderTokens(tokenizeInline(block.text))}</strong>)
    else nodes.push(<Fragment key={index}>{renderTokens(block.tokens)}</Fragment>)
  })
  return <div className="md-text">{nodes}</div>
}