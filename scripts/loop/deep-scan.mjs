/**
 * 深度审计扫描器（第二轮，规则比 bug-scan 更宽）。
 * 只报「有确切代码证据」的命中，每条带 文件:行号 + 片段。
 * 命中不等于缺陷，需逐条判真伪；报告写 output/bug-scan/DEEP-SCAN.md。
 *
 * 用法：node scripts/loop/deep-scan.mjs
 */
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')
const OUT = join(ROOT, 'output', 'bug-scan')

const walk = dir => readdirSync(dir).flatMap(name => {
  const p = join(dir, name)
  if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : walk(p)
  return /\.(ts|tsx|css|html)$/.test(name) ? [p] : []
})

const files = walk(SRC)
  .filter(f => !/\.test\.(ts|tsx)$/.test(f))
  .map(f => ({ rel: relative(SRC, f).replace(/\\/g, '/'), text: readFileSync(f, 'utf8'), lines: readFileSync(f, 'utf8').split(/\r?\n/) }))
const indexHtml = (() => {
  try { return readFileSync(join(ROOT, 'index.html'), 'utf8') } catch { return '' }
})()

const isComment = t => /^\s*(\/\/|\*|\/\*)/.test(t)
const hits = []
const add = (rule, rel, line, snippet) => hits.push({ rule, rel, line, snippet: snippet.trim().slice(0, 160) })

/** 逐行规则：id / 说明 / 严重度 / 命中函数 */
const lineRules = [
  ['D01-number-parse-nan', 'parseInt/Number 结果直接用，NaN 会污染计算与 UI', 'P1',
    t => /(?:parseInt|parseFloat|Number)\([^)]*\)/.test(t) && !/isNaN|Number\.isFinite|\|\|\s*0|\?\?\s*0/.test(t) && /\b(?:value|target\.value|params|query|input)\b/.test(t)],
  ['D02-array-index-unguarded', '数组下标访问没有边界判断', 'P1',
    t => /\w+\[(?:index|idx|i|n|page|current)\s*[+-]\s*\d+\]/.test(t) && !/length|Math\.(min|max|clamp)/.test(t)],
  ['D03-division-no-zero', '除法没有防 0，除 0 得 Infinity/NaN', 'P1',
    t => /\/\s*(?:total|count|length|size|num\w*)\b/.test(t) && !/\|\|\s*1|Math\.max|\?\?\s*1/.test(t)],
  ['D04-object-keys-order', 'Object.keys 顺序当业务顺序用', 'P2',
    t => /Object\.keys\([^)]*\)\[0\]/.test(t)],
  ['D05-json-stringify-cycle', 'JSON.stringify 直接序列化可能带循环引用的对象', 'P2',
    t => /JSON\.stringify\((?:event|e|error|node|el|ref)\b/.test(t)],
  ['D06-date-parse-string', 'new Date(字符串) 在 Safari/旧 WebView 解析失败', 'P1',
    t => /new Date\((?:\w+\.)?(?:date|day|str|value|text|input)\b/.test(t) && !/ISO|replace/.test(t)],
  ['D07-timezone-hardcode', '硬编码时区偏移，跨时区/夏令时错', 'P2',
    t => /(?:8\s*\*\s*3600|28800|getTimezoneOffset\(\)\s*\+)/.test(t)],
  ['D08-ref-write-in-render', 'render 期间写 ref，StrictMode 下行为不确定', 'P0',
    t => /^\s*\w+Ref\.current\s*=|^\s*\w+\.current\s*=/.test(t)],
  ['D09-effect-missing-dep', 'useEffect 空依赖但闭包用了外部变量', 'P1',
    t => /\}, \[\]\)/.test(t)],
  ['D10-async-effect', 'useEffect 回调直接 async，清理函数失效', 'P1',
    t => /useEffect\(async/.test(t)],
  ['D11-promise-no-catch', '.then 没有 .catch，reject 变未处理拒绝', 'P1',
    t => /\.then\(/.test(t) && !/\.catch\(|\.finally\(/.test(t)],
  ['D12-await-in-loop', '循环里 await，串行放大耗时', 'P2',
    t => /for\s*\(|forEach\(/.test(t) && /await /.test(t)],
  ['D13-fetch-no-timeout', 'fetch 没有超时/AbortController，弱网永久挂起', 'P1',
    t => /\bfetch\(/.test(t) && !/signal|AbortController|timeout/.test(t)],
  ['D14-fetch-no-ok-check', 'fetch 没查 response.ok，404/500 当成功', 'P1',
    t => /await fetch\(/.test(t) && !/\.ok|status/.test(t)],
  ['D15-innerhtml-assign', 'innerHTML 赋值：XSS 面', 'P0',
    t => /\.innerHTML\s*=/.test(t)],
  ['D16-eval-like', 'eval / new Function：任意代码执行', 'P0',
    t => /\beval\(|new Function\(/.test(t)],
  ['D17-href-javascript', 'javascript: 链接：XSS 面', 'P0',
    t => /href\s*=\s*["'`]javascript:/.test(t)],
  ['D18-window-open-noopener', 'window.open 没带 noopener', 'P1',
    t => /window\.open\(/.test(t) && !/noopener/.test(t)],
  ['D19-postmessage-no-origin', 'postMessage 用 * 或不校验 origin', 'P1',
    t => /postMessage\(/.test(t) && (/'\*'/.test(t) || !/origin/.test(t))],
  ['D20-secret-literal', '疑似密钥/令牌硬编码', 'P0',
    t => /(?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*["'][A-Za-z0-9_\-]{16,}["']/i.test(t)],
  ['D21-http-insecure', '明文 http 请求：可被中间人篡改', 'P1',
    t => /["'`]http:\/\/(?!localhost|127\.0\.0\.1|tauri)/.test(t)],
  ['D22-regex-redos', '嵌套量词正则：ReDoS 风险', 'P1',
    t => /\/[^/\n]*\([^)]*[+*]\)[+*]/.test(t)],
  ['D23-user-input-regex', '用户输入直接进 RegExp，特殊字符会抛异常', 'P1',
    t => /new RegExp\((?:query|keyword|search|input|text|value)\b/.test(t) && !/escape/.test(t)],
  ['D24-locale-compare-missing', '中文排序用 < 比较，拼音序错乱', 'P2',
    t => /\.sort\(\(a, b\) => a\.\w+ [<>] b\.\w+/.test(t)],
  ['D25-fixed-px-font', '写死 px 字号，不跟随系统字号设置', 'P2',
    t => /font-size:\s*(?:[89]|10)px/.test(t)],
  ['D26-outline-none', '去掉焦点轮廓且没补替代样式：键盘用户看不见焦点', 'P2',
    t => /outline:\s*(?:none|0)\b/.test(t) && !/:focus-visible/.test(t)],
  ['D27-zindex-magic', 'z-index 魔数散落，层级冲突', 'P2',
    t => /z-index:\s*(?:999|1000|9999|10000|99999)/.test(t)],
  ['D28-transition-all', 'transition: all 会连布局属性一起动', 'P2',
    t => /transition:\s*all\b/.test(t)],
  ['D29-will-change-many', 'will-change 常驻，长期占显存', 'P2',
    t => /will-change:/.test(t)],
  ['D30-important', '!important 覆盖，样式不可预测', 'P2',
    t => /!important/.test(t)],
  ['D31-overflow-hidden-clip', 'overflow:hidden 可能裁掉焦点环/阴影', 'P2',
    t => /overflow:\s*hidden/.test(t) && /border-radius/.test(t)],
  ['D32-touch-target-small', '触控目标小于 44px：手指点不准', 'P1',
    t => /(?:width|height):\s*(?:2[0-9]|3[0-9])px/.test(t) && /button|icon|close|tab/.test(t)],
  ['D33-no-reduced-motion', '有动画但整文件没处理 prefers-reduced-motion', 'P2',
    t => /@keyframes/.test(t)],
  ['D34-color-contrast-gray', '浅灰文字对比度可能不足 4.5:1', 'P2',
    t => /color:\s*#(?:[a-f0-9]{2})?(?:c[0-9a-f]|d[0-9a-f]|e[0-9a-f])[0-9a-f]{2,4}\b/i.test(t)],
  ['D35-img-no-lazy', '图片没 loading=lazy，长列表首屏拖慢', 'P2',
    t => /<img/.test(t) && !/loading=/.test(t)],
  ['D36-list-no-virtual', '长列表直接 map 全量渲染', 'P2',
    t => /\.map\(/.test(t) && /(?:docs|items|list|rows|notes)\.map/.test(t)],
  ['D37-string-concat-key', 'key 用拼接字符串，可能重复', 'P2',
    t => /key=\{`/.test(t)],
  ['D38-math-random-id', 'Math.random 当唯一 id：可能碰撞', 'P1',
    t => /Math\.random\(\)/.test(t) && /id|key/.test(t)],
  ['D39-date-now-id', 'Date.now 当唯一 id：同毫秒碰撞', 'P1',
    t => /Date\.now\(\)/.test(t) && /\bid\b/.test(t)],
  ['D40-localstorage-quota', '写存储没处理配额超限', 'P1',
    t => /localStorage\.setItem/.test(t)],
  ['D41-indexeddb-no-error', 'IndexedDB 没接 onerror', 'P1',
    t => /indexedDB\.open/.test(t)],
  ['D42-blob-url-no-revoke', 'createObjectURL 没 revoke：内存泄漏', 'P1',
    t => /createObjectURL\(/.test(t)],
  ['D43-canvas-no-dpr', 'canvas 没按 devicePixelRatio 缩放：高分屏模糊', 'P2',
    t => /getContext\(['"]2d/.test(t)],
  ['D44-scroll-no-passive', '滚动/触摸监听没 passive，滚动掉帧', 'P2',
    t => /addEventListener\(['"](?:touchstart|touchmove|wheel|scroll)/.test(t) && !/passive/.test(t)],
  ['D45-resize-no-debounce', 'resize 监听没防抖，频繁重排', 'P2',
    t => /addEventListener\(['"]resize/.test(t)],
  ['D46-alert-confirm', '原生 alert/confirm：阻塞且样式不可控', 'P2',
    t => /\b(?:window\.)?(?:alert|confirm|prompt)\(/.test(t)],
  ['D47-console-in-prod', '生产日志泄露内部信息', 'P2',
    t => /console\.(?:log|debug|info)\(/.test(t)],
  ['D48-todo-fixme', 'TODO/FIXME 未完成项', 'P2',
    t => /TODO|FIXME|XXX:/.test(t)],
  ['D49-hardcoded-chinese-copy', '文案硬编码，无法国际化', 'P2',
    t => /placeholder=["'][^"']*[\u4e00-\u9fa5]/.test(t)],
  ['D50-aria-missing-interactive', '可点击 div/span 没有 role/tabIndex', 'P1',
    t => /<(?:div|span)[^>]*onClick=/.test(t) && !/role=|tabIndex/.test(t)],
  ['D51-input-no-label', '输入框没有 label/aria-label', 'P1',
    t => /<input/.test(t) && !/aria-label|aria-labelledby|id=/.test(t)],
  ['D52-button-no-aria', '纯图标按钮没有 aria-label', 'P1',
    t => /<button[^>]*>\s*<(?:svg|[A-Z]\w+)/.test(t) && !/aria-label/.test(t)],
  ['D53-form-no-submit', 'form 没有 onSubmit，回车不提交', 'P2',
    t => /<form/.test(t) && !/onSubmit/.test(t)],
  ['D54-autofocus-mobile', 'autoFocus 在移动端会强弹键盘', 'P2',
    t => /autoFocus/.test(t)],
  ['D55-maxlength-missing', '输入框没有 maxLength，超长文本撑破布局/存储', 'P2',
    t => /<(?:input|textarea)/.test(t) && !/maxLength/.test(t)],
  ['D56-number-input-no-min', '数字输入没有 min/max 约束', 'P2',
    t => /type=["']number["']/.test(t) && !/min=|max=/.test(t)],
  ['D57-danger-no-confirm', '删除操作没有二次确认', 'P1',
    t => /(?:remove|delete|clear)\w*\(/.test(t) && /onClick/.test(t) && !/confirm|Confirm/.test(t)],
  ['D58-error-swallowed', 'catch 里只注释不处理，故障静默', 'P2',
    t => /catch\s*(?:\([^)]*\))?\s*\{\s*\/\*/.test(t)],
  ['D59-non-null-assert', '非空断言 ! 绕过类型检查', 'P2',
    t => /\w+!\.\w+|\w+!\)/.test(t)],
  ['D60-as-any-cast', 'as 强转掩盖类型不符', 'P2',
    t => /as (?:unknown as|any\b)/.test(t)],
]

for (const { rel, lines } of files) {
  const isCss = rel.endsWith('.css')
  lines.forEach((text, i) => {
    if (isComment(text)) return
    for (const [id, , , test] of lineRules) {
      const cssOnly = /^D(?:2[5-9]|3[0-9]|3[0-4])/.test(id)
      if (isCss !== cssOnly) continue
      // ref 写入绝大多数在 effect / 事件回调里，属正常；只有「上文没有任何回调边界」才算 render 期写
      if (id === 'D08-ref-write-in-render') {
        const before = lines.slice(Math.max(0, i - 10), i).join('\n')
        if (/useEffect|useCallback|useMemo|=>|function |onClick|onPointer|\.then\(/.test(before)) continue
      }
      try { if (test(text)) add(id, rel, i + 1, text) } catch { /* 规则本身异常忽略 */ }
    }
  })
}

// 文件级规则
for (const { rel, text, lines } of files) {
  if (/\.css$/.test(rel)) {
    if (/@keyframes/.test(text) && !/prefers-reduced-motion/.test(text)) add('D33-no-reduced-motion', rel, 1, '整文件有动画但无 reduced-motion 分支')
    continue
  }
  if (/createObjectURL\(/.test(text) && !/revokeObjectURL/.test(text)) add('D42-blob-url-no-revoke', rel, 1, '有 createObjectURL 无 revokeObjectURL')
  if (/indexedDB\.open/.test(text) && !/onerror/.test(text)) add('D41-indexeddb-no-error', rel, 1, 'IndexedDB 无 onerror')
  if (/addEventListener\(['"]resize/.test(text) && !/debounce|setTimeout/.test(text)) add('D45-resize-no-debounce', rel, 1, 'resize 无防抖')
  if (/\.map\(/.test(text) && lines.length > 400 && !/slice\(0,|virtual|useMemo/.test(text)) add('D36-list-no-virtual', rel, 1, '大文件全量 map 渲染')
}

if (/maximum-scale=1\.0|user-scalable=no/.test(indexHtml)) add('D61-viewport-no-zoom', 'index.html', 6, '禁用缩放：低视力用户无法放大（WCAG 1.4.4）')

const descMap = new Map(lineRules.map(([id, desc, sev]) => [id, { desc, sev }]))
descMap.set('D61-viewport-no-zoom', { desc: '禁用页面缩放，违反无障碍要求', sev: 'P1' })

const grouped = new Map()
for (const h of hits) {
  if (!grouped.has(h.rule)) grouped.set(h.rule, [])
  grouped.get(h.rule).push(h)
}
const sorted = [...grouped.entries()].sort((a, b) => b[1].length - a[1].length)

mkdirSync(OUT, { recursive: true })
const md = [
  '# 深度审计原始命中（第二轮）',
  '',
  `命中总数：**${hits.length}**，规则数：${sorted.length}`,
  '',
  '> 命中 ≠ 缺陷。每条都需人工判真伪；风格建议与误报会在终审清单里剔除。',
  '',
  '| 规则 | 严重度 | 说明 | 命中 |',
  '| --- | --- | --- | --- |',
  ...sorted.map(([id, list]) => `| ${id} | ${descMap.get(id)?.sev ?? '-'} | ${descMap.get(id)?.desc ?? ''} | ${list.length} |`),
  '',
  ...sorted.flatMap(([id, list]) => [
    `## ${id}（${list.length}）`,
    '',
    descMap.get(id)?.desc ?? '',
    '',
    '| # | 位置 | 片段 |',
    '| --- | --- | --- |',
    ...list.slice(0, 60).map((h, i) => `| ${i + 1} | ${h.rel}:${h.line} | \`${h.snippet.replace(/\|/g, '\\|')}\` |`),
    list.length > 60 ? `\n（另有 ${list.length - 60} 条同类，见脚本输出）` : '',
    '',
  ]),
].join('\n')
writeFileSync(join(OUT, 'DEEP-SCAN.md'), md, 'utf8')

console.log(`深度扫描命中 ${hits.length} 条，规则 ${sorted.length} 类 → output/bug-scan/DEEP-SCAN.md`)
for (const [id, list] of sorted) console.log(`  ${id} [${descMap.get(id)?.sev}] ${list.length}`)
