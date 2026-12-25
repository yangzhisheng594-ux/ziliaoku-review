/**
 * 聊天回复用的轻量 Markdown 解析（不引第三方库，React 端和单测共用）。
 * 支持：**加粗**、`行内代码`、```代码块```、# 标题、[文字](http链接)。
 * 没配对的 ** 直接当噪音丢掉——用户不想在聊天气泡里看到裸星号。
 */
export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; href: string }

export type MarkdownBlock =
  | { type: 'code'; text: string }
  | { type: 'heading'; text: string }
  | { type: 'line'; tokens: InlineToken[] }

const LINK_RE = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/

export function tokenizeInline(line: string): InlineToken[] {
  const tokens: InlineToken[] = []
  let buf = ''
  let i = 0
  const flush = () => { if (buf) { tokens.push({ type: 'text', text: buf }); buf = '' } }
  while (i < line.length) {
    if (line[i] === '`') {
      const end = line.indexOf('`', i + 1)
      if (end > i) {
        flush()
        tokens.push({ type: 'code', text: line.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }
    if (line[i] === '*' && line[i + 1] === '*') {
      const end = line.indexOf('**', i + 2)
      if (end > i + 2) {
        flush()
        tokens.push({ type: 'bold', text: line.slice(i + 2, end) })
        i = end + 2
        continue
      }
      i += 2
      continue
    }
    if (line[i] === '[') {
      const m = LINK_RE.exec(line.slice(i))
      if (m) {
        flush()
        tokens.push({ type: 'link', text: m[1], href: m[2] })
        i += m[0].length
        continue
      }
    }
    buf += line[i]
    i += 1
  }
  flush()
  return tokens
}

export function parseMarkdownBlocks(text: string): MarkdownBlock[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: MarkdownBlock[] = []
  let code: string[] | null = null
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (code) { blocks.push({ type: 'code', text: code.join('\n') }); code = null } else code = []
      continue
    }
    if (code) { code.push(line); continue }
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line)
    if (heading) { blocks.push({ type: 'heading', text: heading[1] }); continue }
    blocks.push({ type: 'line', tokens: tokenizeInline(line) })
  }
  if (code) blocks.push({ type: 'code', text: code.join('\n') })
  return blocks
}