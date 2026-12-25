/**
 * 动画体检：找出「居中靠 transform、动画又覆盖 transform」的跳变，
 * 以及对布局属性做过渡（必掉帧）的规则。
 *
 * 用法：node E:/zlk-build/audit-anim.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(process.cwd(), 'src')
const walk = dir => readdirSync(dir).flatMap(name => {
  const p = join(dir, name)
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.css') ? [p] : []
})

/** 粗粒度切规则块：够用，不追求覆盖所有 CSS 语法 */
function blocks(css) {
  const out = []
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '')
  let i = 0
  while (i < clean.length) {
    const open = clean.indexOf('{', i)
    if (open < 0) break
    const selector = clean.slice(i, open).trim().replace(/^@media[^{]*\{/, '').trim()
    let depth = 1
    let j = open + 1
    while (j < clean.length && depth > 0) {
      if (clean[j] === '{') depth += 1
      else if (clean[j] === '}') depth -= 1
      j += 1
    }
    out.push({ selector, body: clean.slice(open + 1, j - 1).trim() })
    i = j
  }
  return out
}

const files = walk(ROOT)
const keyframes = new Map() // name -> body
for (const file of files) {
  for (const b of blocks(readFileSync(file, 'utf8'))) {
    const m = b.selector.match(/@keyframes\s+([\w-]+)/)
    if (m) keyframes.set(m[1], b.body)
  }
}

const jump = []
const layout = []
const noWillChange = []

for (const file of files) {
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  for (const b of blocks(readFileSync(file, 'utf8'))) {
    if (b.selector.startsWith('@keyframes')) continue
    const body = b.body
    const centered = /translateX\(\s*-50%\s*\)|translate\(-50%/.test(body)
    const anim = body.match(/animation:\s*([\w-]+)/)
    if (anim && keyframes.has(anim[1])) {
      const kf = keyframes.get(anim[1])
      const kfCentered = /-50%/.test(kf)
      // 居中靠 transform，keyframes 里又写 transform 却没带 -50% → 动画期间会跑到右边，结束弹回中间
      if (centered && !kfCentered && /transform/.test(kf)) {
        jump.push({ rel, selector: b.selector.split('\n')[0].slice(0, 70), anim: anim[1] })
      }
      if (/animation:/.test(body) && /translate/.test(kf) && !/will-change/.test(body) && !/transform/.test(body)) {
        // 动画改了 transform，但元素静态没有 transform，也没有 will-change：首帧可能跳
        noWillChange.push({ rel, selector: b.selector.split('\n')[0].slice(0, 70), anim: anim[1] })
      }
    }
    const t = body.match(/transition:\s*([^;]+);/)
    if (t) {
      const v = t[1]
      if (/\ball\b/.test(v)) layout.push({ rel, selector: b.selector.split('\n')[0].slice(0, 70), why: 'transition: all' })
      else if (/(^|[\s,])(left|right|top|bottom|width|height|margin|padding)\b/.test(v) && !/transform|opacity/.test(v)) {
        layout.push({ rel, selector: b.selector.split('\n')[0].slice(0, 70), why: '过渡布局属性：' + v.trim().slice(0, 60) })
      }
    }
  }
}

const show = (title, list) => {
  console.log(`\n## ${title}（${list.length}）`)
  for (const item of list) console.log(`- ${item.rel} · ${item.selector}${item.anim ? ' · ' + item.anim : ''}${item.why ? ' · ' + item.why : ''}`)
}
show('居中元素被动画覆盖 transform（会从右侧跳到中间）', jump)
show('对布局属性做过渡（必掉帧）', layout)
show('动画改 transform 但没 will-change/静态 transform', noWillChange)
