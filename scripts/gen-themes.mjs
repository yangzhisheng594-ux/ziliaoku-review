/**
 * 生成 src/themes.css：把 theme.css 里历史遗留的 --c-* 色值 token 按主题重映射，
 * 这样不用逐个改几十个旧组件 CSS，切主题时全 App 一起变色。
 * 用法：node scripts/gen-themes.mjs
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, extname } from 'node:path'

const root = process.cwd()
const srcDir = join(root, 'src')
const themeCss = readFileSync(join(srcDir, 'theme.css'), 'utf8')

const definitions = new Map()
for (const match of themeCss.matchAll(/(--c-[a-z0-9_-]+)\s*:\s*([^;]+);/gi)) {
  definitions.set(match[1], match[2].trim())
}

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (['.css', '.tsx', '.ts'].includes(extname(name))) out.push(full)
  }
  return out
}

const used = new Set()
for (const file of walk(srcDir)) {
  if (file.endsWith('theme.css') || file.endsWith('themes.css')) continue
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/var\((--c-[a-z0-9_-]+)\)/gi)) used.add(match[1])
}
// theme.css 里自身也可能引用旧 token，逐层带上
let changed = true
while (changed) {
  changed = false
  for (const name of [...used]) {
    const value = definitions.get(name) ?? ''
    for (const match of value.matchAll(/var\((--c-[a-z0-9_-]+)\)/gi)) {
      if (!used.has(match[1])) { used.add(match[1]); changed = true }
    }
  }
}

function parseColor(value) {
  let m = value.match(/^#([0-9a-f]{3,8})$/i)
  if (m) {
    let hex = m[1]
    if (hex.length === 3) hex = hex.split('').map(c => c + c).join('')
    if (hex.length === 4) hex = hex.split('').map(c => c + c).join('')
    if (hex.length === 6) hex += 'ff'
    if (hex.length !== 8) return null
    return {
      r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16),
      a: parseInt(hex.slice(6, 8), 16) / 255,
    }
  }
  m = value.match(/^rgba?\(([^)]+)\)$/i)
  if (m) {
    const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number)
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
    }
  }
  return null
}

function rgbToHsl({ r, g, b }) {
  const rn = r / 255, gn = g / 255, bn = b / 255
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h
  if (max === rn) h = ((gn - bn) / d) % 6
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  h *= 60
  if (h < 0) h += 360
  return { h, s, l }
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const hsl = (h, s, l) => `hsl(${Math.round(h)} ${Math.round(clamp(s, 0, 1) * 100)}% ${Math.round(clamp(l, 0, 1) * 100)}%)`
const hsla = (h, s, l, a) => `hsla(${Math.round(h)}, ${Math.round(clamp(s, 0, 1) * 100)}%, ${Math.round(clamp(l, 0, 1) * 100)}%, ${Number(a.toFixed(3))})`
const rgba = (c, a) => `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${Number(a.toFixed(3))})`

function themeColor(theme, value) {
  const color = parseColor(value)
  if (!color) return null
  const { h, s, l } = rgbToHsl(color)
  const alpha = color.a

  if (theme === 'night') {
    if (alpha < 0.02) return 'rgba(255, 255, 255, 0)'
    if (alpha < 0.999) {
      if (alpha < 0.35) {
        // 低透明：原来偏黑的是阴影，保持黑色，不能再反成白色光晕；只有浅色遮罩才反白
        if (l < 0.5) return `rgba(0, 0, 0, ${Number(alpha.toFixed(3))})`
        return `rgba(255, 255, 255, ${Number((alpha * 1.1).toFixed(3))})`
      }
      if (l > 0.55) return `rgba(24, 26, 31, ${Number(clamp(alpha * 0.96, 0, 1).toFixed(3))})`
      return `rgba(0, 0, 0, ${Number(clamp(alpha, 0, 1).toFixed(3))})`
    }
    if (s < 0.16) {
      if (l > 0.78) return hsl(h, Math.min(s, 0.08), 0.10 + (l - 0.78) * 0.28)
      if (l > 0.30) return hsl(h, Math.min(s, 0.10), 0.68 + (l - 0.30) * 0.32)
      return hsl(h, Math.min(s, 0.10), 0.88 + (0.30 - l) * 0.12)
    }
    if (l > 0.78) return hsl(h, Math.min(s, 0.42), 0.15 + (l - 0.78) * 0.30)
    if (l > 0.62) return hsl(h, Math.min(s, 0.70), 0.44)
    if (l > 0.26) return hsl(h, Math.min(s, 0.85), 0.64)
    return hsl(h, Math.min(s, 0.85), 0.72)
  }

  if (theme === 'cream' || theme === 'eye') {
    const isCream = theme === 'cream'
    if (alpha < 0.02) return isCream ? 'rgba(42, 33, 24, 0)' : 'rgba(31, 45, 37, 0)'
    if (alpha < 0.999) {
      // 半透明层按明度/饱和度分语义：彩色保留色相并压进主题明度；浅色当纸面/背景，深色当阴影/前景
      if (s > 0.3) {
        const nextL = isCream ? clamp(l, 0.24, 0.62) : clamp(l, 0.20, 0.56)
        return hsla(h, s * 0.85, nextL, alpha)
      }
      if (l > 0.62) return isCream ? `rgba(253, 248, 238, ${Number(alpha.toFixed(3))})` : `rgba(216, 235, 213, ${Number(alpha.toFixed(3))})`
      if (l < 0.35) return isCream ? `rgba(42, 33, 24, ${Number(alpha.toFixed(3))})` : `rgba(31, 45, 37, ${Number(alpha.toFixed(3))})`
      return isCream ? `rgba(125, 110, 90, ${Number(alpha.toFixed(3))})` : `rgba(88, 109, 97, ${Number(alpha.toFixed(3))})`
    }
    if (isCream) {
      if (s < 0.18 && l > 0.94) return hsl(39, 0.48, clamp(0.965 - (1 - l) * 0.25, 0, 1))
      if (s < 0.28 && l > 0.78) return hsl(36, 0.38, clamp(0.89 + (l - 0.78) * 0.22, 0, 1))
      if (s < 0.18 && l < 0.35) return hsl(30, 0.16, l)
      if (s < 0.18) return hsl(34, 0.12, l)
      if (l > 0.90) return hsl(h, s * 0.85, l)
      // 饱和中深色不再原样漏出冷蓝/亮红：保留色相，贴合奶油白主题的明度与饱和度
      return hsl(h, s * 0.78, clamp(l, 0.22, 0.68))
    }
    if (s < 0.18 && l >= 0.95) return hsl(122, 0.26, 0.905)
    if (s < 0.18 && l >= 0.86) return hsl(122, 0.20, 0.80)
    if (s < 0.20 && l > 0.78) return hsl(122, 0.18, 0.72)
    if (s < 0.18 && l < 0.30) return hsl(140, 0.16, l)
    if (s < 0.18) return hsl(135, 0.10, l)
    if (l > 0.90) return hsl(h, s * 0.85, l)
    return hsl(h, s * 0.78, clamp(l, 0.20, 0.62))
  }
  return null
}

const core = {
  cream: `  --wr-accent: #1f5bb5;
  --wr-accent-press: #184a96;
  --wr-accent-weak: #e9eff8;
  --wr-on-accent: #fffaf0;
  --wr-text: #2a2118;
  --wr-text-2: #5f5344;
  --wr-text-3: #7d6e5a;
  --wr-line: #eee1cc;
  --wr-line-strong: #dccbb0;
  --wr-page: #fdf8ee;
  --wr-surface: #f5ecdb;
  --wr-paper: #fbf3e4;
  --wr-veil: rgba(42, 33, 24, .06);
  --wr-danger: #b4382f;`,
  night: `  --wr-accent: #74aaff;
  --wr-accent-press: #8ebcff;
  --wr-accent-weak: #1b293d;
  --wr-on-accent: #0a1220;
  --wr-text: #e7e8ec;
  --wr-text-2: #b9bcc5;
  --wr-text-3: #8d919c;
  --wr-line: #2a2d35;
  --wr-line-strong: #3c404b;
  --wr-page: #121317;
  --wr-surface: #1a1c22;
  --wr-paper: #17191e;
  --wr-veil: rgba(255, 255, 255, .07);
  --wr-danger: #ff7f7f;
  --epub-img-night-filter: brightness(.78) contrast(.96);`,
  eye: `  --wr-accent: #2b6e55;
  --wr-accent-press: #225a45;
  --wr-accent-weak: #cfe3d3;
  --wr-on-accent: #f2faf1;
  --wr-text: #1f2d25;
  --wr-text-2: #40564a;
  --wr-text-3: #586d61;
  --wr-line: #aac7b0;
  --wr-line-strong: #8eb398;
  --wr-page: #cfe5cd;
  --wr-surface: #c4dcc3;
  --wr-paper: #d8ebd5;
  --wr-veil: rgba(31, 45, 37, .06);
  --wr-danger: #a6342d;`,
}

let css = `/* 自动生成，不要手改；改 scripts/gen-themes.mjs 后重新运行。主题：奶油白 / 夜间 / 护眼 */\n`

for (const theme of ['cream', 'night', 'eye']) {
  css += `:root[data-theme='${theme}'] {\n${core[theme]}\n  color-scheme: ${theme === 'night' ? 'dark' : 'light'};\n`
  for (const name of [...used].sort()) {
    const base = definitions.get(name)
    if (!base) continue
    const mapped = themeColor(theme, base)
    if (mapped) css += `  ${name}: ${mapped};\n`
  }
  css += `}\n\n`
}

css += `/* 阅读器：PDF 是 canvas，主题切换要单独处理；批注层保持原色，在深色页上仍是亮色可见 */
:root[data-theme='night'] .pdf-stage canvas,
:root[data-theme='night'] .pdf-thumb canvas {
  filter: invert(1) hue-rotate(180deg);
}

:root[data-theme='night'] .pdf-page-wrap,
:root[data-theme='night'] .pdf-scroll-page {
  background: var(--wr-surface);
}

:root[data-theme='cream'] .pdf-stage canvas,
:root[data-theme='eye'] .pdf-stage canvas {
  /* 奶油白/护眼只给纸面加一点色调，不伤正文对比度；夜间才整体反相 */
  filter: sepia(.06);
}

:root[data-theme='night'] body,
:root[data-theme='night'] .app-shell {
  background: var(--wr-page);
}

:root[data-theme='night'] img[data-cover],
:root[data-theme='night'] .cover-thumb img,
:root[data-theme='night'] .epub-body img {
  filter: var(--epub-img-night-filter, brightness(.78) contrast(.96));
}

/* EPUB 的书内 CSS 是书自带的，主题变量管不到它：
   只压正文基础色，保留代码/表格语义色；夜间给代码、表头、引用块补一套可读的深色语义配色 */
:root[data-theme] .epub-body {
  background-color: var(--wr-paper) !important;
  color: var(--wr-text) !important;
}
:root[data-theme='night'] .epub-body :is(p, li, h1, h2, h3, h4, h5, h6) {
  color: var(--wr-text) !important;
}
:root[data-theme='night'] .epub-body :is(pre, code) {
  background-color: rgba(255, 255, 255, .08) !important;
  color: #e6e8ef !important;
}
:root[data-theme='night'] .epub-body table {
  background-color: transparent !important;
}
:root[data-theme='night'] .epub-body :is(th, td) {
  border-color: rgba(255, 255, 255, .18) !important;
}
:root[data-theme='night'] .epub-body th {
  background-color: rgba(255, 255, 255, .08) !important;
  color: var(--wr-text) !important;
}
:root[data-theme='night'] .epub-body blockquote {
  background-color: rgba(255, 255, 255, .05) !important;
  border-left: 3px solid var(--wr-accent) !important;
  color: var(--wr-text-2) !important;
}
:root[data-theme] .epub-body a {
  color: var(--wr-accent) !important;
}
`

// T07 门禁：组件 CSS 里不许写死色值，颜色必须走 token，否则新主题没法自动重映射
const hardcoded = []
for (const file of walk(srcDir)) {
  if (!file.endsWith('.css') || file.endsWith('theme.css') || file.endsWith('themes.css')) continue
  const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const hits = text.match(/(#[0-9a-f]{3,8}\b|rgba?\(|hsla?\()/gi)
  if (hits) hardcoded.push(`${file.replace(root + '/', '')}: ${[...new Set(hits)].join(', ')}`)
}
if (hardcoded.length) {
  throw new Error(`组件 CSS 存在硬编码颜色，请改成 theme.css token 后重试：\n${hardcoded.join('\n')}`)
}

writeFileSync(join(srcDir, 'themes.css'), css)
console.log(`themes.css written: ${used.size} legacy tokens mapped`)