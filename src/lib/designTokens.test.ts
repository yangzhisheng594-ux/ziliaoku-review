import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 视觉系统门禁（B093–B095）：
 * 组件 CSS 里不许再出现硬编码色值 / 原始 z-index / px 字号；
 * 统一引用 src/theme.css 的 token，新增样式先加 token 再加引用。
 */
function cssFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...cssFiles(full))
    else if (name.endsWith('.css')) out.push(full)
  }
  return out
}

const SRC = join(process.cwd(), 'src')
const TOKENS = readFileSync(join(SRC, 'theme.css'), 'utf8')

describe('视觉系统 token 门禁', () => {
  const files = cssFiles(SRC).filter(file => !file.endsWith('theme.css') && !file.endsWith('themes.css'))

  it('组件 CSS 不写死 hex / rgb / hsl 色值', () => {
    const bad: string[] = []
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      const hits = text.match(/(#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\()/g)
      if (hits) bad.push(`${file}: ${[...new Set(hits)].join(', ')}`)
    }
    expect(bad).toEqual([])
  })

  it('z-index 一律走 var(--z-*)', () => {
    const bad: string[] = []
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      if (/z-index\s*:\s*-?\d+/.test(text)) bad.push(file)
    }
    expect(bad).toEqual([])
  })

  it('font-size 不写固定 px，走 --wr-fs-*（rem）', () => {
    const bad: string[] = []
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      if (/font-size\s*:\s*[\d.]+px/.test(text)) bad.push(file)
    }
    expect(bad).toEqual([])
  })

  it('组件引用的色值/字号/层级 token 都在 theme.css 里定义', () => {
    const missing: string[] = []
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/var\((--(?:c|z|wr-fs)-[a-z0-9_-]+)\)/gi)) {
        if (!TOKENS.includes(`${match[1]}:`)) missing.push(`${file}: ${match[1]}`)
      }
    }
    expect(missing).toEqual([])
  })
})