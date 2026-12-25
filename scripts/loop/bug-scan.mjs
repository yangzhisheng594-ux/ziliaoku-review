/**
 * 上线前静态审计扫描器。
 *
 * 只做「有确切代码证据」的检查：每条命中都带 文件:行号 + 命中片段，
 * 不做模糊推断。结果写 output/bug-scan/BUG-SCAN.md，供人工逐条判定真伪。
 *
 * 用法：node scripts/loop/bug-scan.mjs
 */
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, extname } from 'node:path'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')
const OUT = join(ROOT, 'output', 'bug-scan')

const walk = dir => {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (['.ts', '.tsx', '.css'].includes(extname(full))) out.push(full)
  }
  return out
}

const files = walk(SRC)
  .map(file => ({ file, rel: relative(SRC, file).replace(/\\/g, '/'), lines: readFileSync(file, 'utf8').split(/\r?\n/) }))
  // 测试文件里的 localStorage 是内存桩，不算生产缺陷
  .filter(entry => !/\.test\.(ts|tsx)$/.test(entry.rel))

/** 注释行里的示例代码不算命中 */
const isComment = text => /^\s*(\/\/|\*|\/\*)/.test(text)
const hits = []
const push = (rule, rel, line, text, note) => hits.push({ rule, rel, line, text: text.trim().slice(0, 150), note })

const rules = [
  {
    id: 'R1-storage-no-try',
    desc: 'localStorage 读写没有 try：隐私模式 / 存储满会直接抛错，整页白屏',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.ts') && !rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        if (!/localStorage\.(getItem|setItem|removeItem)/.test(text)) return
        // 同行有 try，或上面 6 行内刚开了 try 块，都算已兜住
        const around = lines.slice(Math.max(0, i - 6), i + 1).join('\n')
        if (/try\s*\{/.test(around) || /\btry\b/.test(text)) return
        push('R1-storage-no-try', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R2-timer-leak',
    desc: 'useEffect 里起了定时器，但没有清理：切页后仍会 setState（内存泄漏 + 报错）',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        // 只认真实调用，别把 `ReturnType<typeof setTimeout>` 这种类型写法算进来
        if (!/(setTimeout|setInterval)\s*\(/.test(text)) return
        // 短延时（≤1s）多为一次性的滚动/动效，跑完就结束，不算泄漏
        const near = lines.slice(i, i + 6).join('\n')
        const delay = near.match(/(?:setTimeout|setInterval)\([\s\S]*?,\s*(\d{1,6})\s*\)/)
        if (delay && Number(delay[1]) <= 1000) return
        const before = lines.slice(Math.max(0, i - 30), i).join('\n')
        if (!/useEffect\(/.test(before)) return
        const block = lines.slice(i, i + 70).join('\n')
        if (/clearTimeout|clearInterval|return \(\) =>/.test(block)) return
        push('R2-timer-leak', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R3-listener-leak',
    desc: 'addEventListener 没有配套 removeEventListener：重复进入会叠加监听',
    test: ({ rel, lines, file }) => {
      const all = lines.join('\n')
      lines.forEach((text, i) => {
        const m = text.match(/addEventListener\(\s*['"]([\w-]+)['"]/)
        if (!m) return
        if (all.includes(`removeEventListener('${m[1]}'`) || all.includes(`removeEventListener("${m[1]}"`)) return
        push('R3-listener-leak', rel, i + 1, text, `事件 ${m[1]}`)
      })
    },
  },
  {
    id: 'R4-json-parse-no-try',
    desc: 'JSON.parse 没有 try：存坏一个字节整页崩',
    test: ({ rel, lines }) => {
      lines.forEach((text, i) => {
        if (!/JSON\.parse\(/.test(text)) return
        const window = lines.slice(Math.max(0, i - 4), i + 2).join('\n')
        if (/try\s*\{/.test(window)) return
        push('R4-json-parse-no-try', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R5-button-no-type',
    desc: '<button> 没写 type：放进 form 会变成 submit，点一下就提交/刷新',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        if (!/<button/.test(text)) return
        const block = lines.slice(i, i + 3).join(' ')
        if (/type=/.test(block)) return
        push('R5-button-no-type', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R6-index-key',
    desc: 'key 用数组下标：列表增删后 React 会复用错节点，输入框/动画串位',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        if (/key=\{(index|i|idx|order|key)\}/.test(text)) push('R6-index-key', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R7-async-onclick',
    desc: 'onClick 里直接 async：抛错没人接，界面静默失败',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        if (/on(Click|Change|Submit)=\{async/.test(text)) push('R7-async-onclick', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R8-fixed-100vh',
    desc: '100vh 在安卓软键盘弹出时会缩水/跳动，输入框被顶飞',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.css')) return
      lines.forEach((text, i) => {
        if (/100vh/.test(text)) push('R8-fixed-100vh', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R9-empty-catch',
    desc: '空 catch：错误被吃掉，出问题查不到原因',
    test: ({ rel, lines }) => {
      lines.forEach((text, i) => {
        if (/catch\s*(\([^)]*\))?\s*\{\s*\}/.test(text)) push('R9-empty-catch', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R10-any-type',
    desc: ': any 绕过类型检查，运行时炸',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.ts') && !rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        if (/:\s*any\b/.test(text) && !/eslint|oxlint/.test(text)) push('R10-any-type', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R11-console-log',
    desc: '生产包里的 console.log：泄露内部数据、拖慢渲染',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.ts') && !rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        if (/console\.(log|debug|warn)\(/.test(text) && !/test\./.test(rel)) push('R11-console-log', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R12-img-no-alt',
    desc: '<img> 没有 alt：读屏软件念不出来，图片挂了也不知道是啥',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        if (isComment(text)) return
        if (!/<img/.test(text)) return
        const block = lines.slice(i, i + 3).join(' ')
        if (/alt=/.test(block)) return
        push('R12-img-no-alt', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R13-blank-no-rel',
    desc: 'target="_blank" 缺 rel=noopener：新页面能反向控制本页',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        if (isComment(text)) return
        if (!/target="_blank"/.test(text)) return
        const block = lines.slice(i, i + 3).join(' ')
        if (/rel="(noopener|noreferrer)/.test(block)) return
        push('R13-blank-no-rel', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R14-arr-first',
    desc: '取数组第 0 项没有长度判断：空数据时 undefined 直接崩',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.ts') && !rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        if (!/\.(match|exec|split)\([^)]*\)\[0\]/.test(text)) return
        // 三元表达式里先判了存在性（cond ? arr[0] : 兜底），不算裸取
        if (/\?[^:]*\.(match|exec|split)\(/.test(text)) return
        push('R14-arr-first', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R15-dangerous-html',
    desc: 'dangerouslySetInnerHTML：XSS 面，必须确认内容已净化',
    test: ({ rel, lines }) => {
      // 文件里已经引了 DOMPurify 并统一过净化，属已知合规用法
      if (lines.some(text => /from 'dompurify'/.test(text))) return
      lines.forEach((text, i) => {
        if (/dangerouslySetInnerHTML/.test(text)) push('R15-dangerous-html', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R16-todo',
    desc: '遗留 TODO/FIXME/HACK：上线前必须清点',
    test: ({ rel, lines }) => {
      lines.forEach((text, i) => {
        if (/TODO|FIXME|HACK|XXX/.test(text)) push('R16-todo', rel, i + 1, text)
      })
    },
  },
  {
    id: 'R17-input-no-max',
    desc: '文本输入没有 maxLength：粘贴超长内容会撑爆布局/存储',
    test: ({ rel, lines }) => {
      if (!rel.endsWith('.tsx')) return
      lines.forEach((text, i) => {
        if (!/<input/.test(text) || !/type="(text|search)"|(?<!type=)<input/.test(text)) return
        const block = lines.slice(i, i + 3).join(' ')
        if (/maxLength|maxlength/.test(block)) return
        push('R17-input-no-max', rel, i + 1, text)
      })
    },
  },
]

for (const rule of rules) for (const f of files) rule.test(f)

const byRule = new Map()
for (const hit of hits) {
  if (!byRule.has(hit.rule)) byRule.set(hit.rule, [])
  byRule.get(hit.rule).push(hit)
}
const ruleDesc = new Map(rules.map(r => [r.id, r.desc]))

mkdirSync(OUT, { recursive: true })
const lines = []
lines.push('# 资料哭 上线前静态审计清单', '')
lines.push(`生成时间：${new Date().toISOString()}`, '')
lines.push(`命中总数：**${hits.length}**`, '')
lines.push('| 规则 | 说明 | 命中 |', '| --- | --- | --- |')
for (const [id, list] of [...byRule.entries()].sort((a, b) => b[1].length - a[1].length)) {
  lines.push(`| ${id} | ${ruleDesc.get(id)} | ${list.length} |`)
}
lines.push('')
for (const [id, list] of [...byRule.entries()].sort((a, b) => b[1].length - a[1].length)) {
  lines.push(`## ${id}（${list.length}）`, '', ruleDesc.get(id), '', '| # | 位置 | 片段 |', '| --- | --- | --- |')
  list.forEach((h, i) => lines.push(`| ${i + 1} | ${h.rel}:${h.line} | \`${h.text.replace(/\|/g, '\\|')}\` |`))
  lines.push('')
}
writeFileSync(join(OUT, 'BUG-SCAN.md'), lines.join('\n'), 'utf8')
console.log(`命中 ${hits.length} 条，报告：output/bug-scan/BUG-SCAN.md`)
for (const [id, list] of [...byRule.entries()].sort((a, b) => b[1].length - a[1].length)) console.log(`  ${id}: ${list.length}`)
