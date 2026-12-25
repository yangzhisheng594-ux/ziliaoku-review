/**
 * 上线前 HITL（Human-In-The-Loop）门禁。
 *
 * 机器能判的，机器判：静态审计命中数、构建产物存在、关键交互几何与状态断言。
 * 机器判不了的（观感、动效顺不顺、文案语气），列成清单交给人勾。
 *
 * 用法：
 *   node scripts/loop/hitl-release-check.mjs            # 跑完自动开报告页等人勾
 *   node scripts/loop/hitl-release-check.mjs --no-open  # 只出报告，不开浏览器
 *   node scripts/loop/hitl-release-check.mjs --watch    # 改完代码重跑，报告实时刷新
 *
 * 产出：
 *   output/hitl-release/report.html   人看的报告（自动项 + 待人工项）
 *   output/hitl-release/result.json   机器结论（✓/✗ + 证据）
 *   output/hitl-release/verdict.json  人工结论（放行/驳回），由报告页按钮写入
 */
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const ROOT = process.cwd()
const OUT = join(ROOT, 'output', 'hitl-release')
const SHOTS = join(OUT, 'shots')
const DIST = join(ROOT, 'dist', 'index.html')
const CHROME = process.env.CHROME_PATH
  || 'C:/Program Files/Google/Chrome/Application/chrome.exe'

const args = new Set(process.argv.slice(2))
const noOpen = args.has('--no-open')
const watch = args.has('--watch')

const checks = []
const add = (id, title, pass, detail, level = 'P1') => checks.push({ id, title, pass, detail, level })

/* ---------------- 1. 静态项 ---------------- */

function fileInfo(path) {
  if (!existsSync(path)) return null
  const stat = statSync(path)
  return { path, size: stat.size, mtime: stat.mtime.toISOString() }
}

const dist = fileInfo(DIST)
add('build-dist', '前端产物存在', Boolean(dist), dist ? `${dist.path} · ${(dist.size / 1024).toFixed(0)}KB · ${dist.mtime}` : 'dist/index.html 不存在，先跑 npm run build', 'P0')

const appVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
for (const name of ['ziliaoku.exe', `资料哭-${appVersion}-android-arm64.apk`, `资料哭-${appVersion}-windows-x64-setup.exe`]) {
  const info = fileInfo(join('D:/资料哭', name))
  add(`artifact-${name}`, `交付物 ${name}`, Boolean(info), info ? `${(info.size / 1048576).toFixed(1)}MB` : 'D:\\资料哭 下没有这个文件', name.endsWith('.apk') ? 'P0' : 'P1')
}

try {
  const tsc = execFileSync('npx', ['tsc', '-b'], { cwd: ROOT, encoding: 'utf8', shell: true })
  add('tsc', '类型检查 0 error', true, (tsc || '通过').slice(0, 400), 'P0')
} catch (error) {
  add('tsc', '类型检查 0 error', false, String(error.stdout || error.message).slice(0, 1200), 'P0')
}

try {
  const out = execFileSync('npx', ['vitest', 'run'], { cwd: ROOT, encoding: 'utf8', shell: true })
  const passLine = (out.match(/Tests\s+(\d+) passed/) || [])[1]
  const failLine = (out.match(/(\d+) failed/) || [])[1]
  add('tests', '单元测试全过', !failLine, `通过 ${passLine ?? '?'} 条${failLine ? `，失败 ${failLine} 条` : ''}`, 'P0')
} catch (error) {
  add('tests', '单元测试全过', false, String(error.stdout || error.message).slice(-1200), 'P0')
}

try {
  const out = execFileSync('node', ['scripts/loop/bug-scan.mjs'], { cwd: ROOT, encoding: 'utf8' })
  const total = (out.match(/命中 (\d+) 条/) || [])[1] ?? '?'
  // 只盯「会崩」的三类：存储裸调用、定时器泄漏、JSON 裸解析。其他规则是质量建议，不算门禁。
  const blocking = ['R1-storage-no-try', 'R2-timer-leak', 'R4-json-parse-no-try']
  const residues = []
  for (const id of blocking) {
    const line = out.split('\n').find(row => row.includes(id)) || ''
    const count = Number((line.match(/(\d+)\s*$/) || [])[1] || 0)
    if (count > 0) residues.push(`${id}=${count}`)
  }
  add('static-scan', '静态审计：崩溃类规则归零', residues.length === 0, residues.length ? residues.join(' / ') : `总命中 ${total} 条，崩溃类 0 条`, 'P0')
} catch (error) {
  add('static-scan', '静态审计可执行', false, String(error.message).slice(0, 600), 'P1')
}

/* ---------------- 2. 真浏览器交互项 ---------------- */

function serveDist(port) {
  const server = createServer((request, response) => {
    const url = decodeURIComponent((request.url || '/').split('?')[0])
    const target = url === '/' ? DIST : join(ROOT, 'dist', url)
    if (!existsSync(target)) { response.writeHead(404); response.end('not found'); return }
    const ext = target.split('.').pop()
    const type = ext === 'js' ? 'text/javascript' : ext === 'css' ? 'text/css' : ext === 'html' ? 'text/html' : 'application/octet-stream'
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` })
    response.end(readFileSync(target))
  })
  return new Promise(resolvePromise => server.listen(port, () => resolvePromise(server)))
}

const PORT = 4321
const CDP_PORT = 9431

async function runBrowser() {
  if (!existsSync(CHROME)) {
    add('browser', '浏览器可用', false, `找不到 Chrome：${CHROME}`, 'P1')
    return
  }
  const server = await serveDist(PORT)
  const { child } = launchChrome({ chromePath: CHROME, port: CDP_PORT, url: `http://127.0.0.1:${PORT}/`, width: 390, height: 844 })
  let cdp
  try {
    const page = await waitForPage(CDP_PORT)
    cdp = await connectCdp(page.webSocketDebuggerUrl)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.evaluate('document.documentElement.dataset.hitl = "1"')
    await new Promise(r => setTimeout(r, 2500))

    const title = await cdp.evaluate('document.title')
    add('boot', '首屏渲染', Boolean(title), `document.title = ${title}`, 'P0')
    await cdp.screenshot(join(SHOTS, '01-boot.png'))

    // 首页不应是空白：正文文字量能反映出来
    const textLength = await cdp.evaluate('document.body.innerText.replace(/\\s+/g,"").length')
    add('boot-content', '首屏有内容（非白屏）', Number(textLength) > 40, `正文字符数 ${textLength}`, 'P0')

    // 控制台错误：页面脚本抛错会被诊断模块记到 window 上
    const errors = await cdp.evaluate('JSON.stringify((window.__zlkDiagnostics && window.__zlkDiagnostics.errors) || [])')
    add('runtime-error', '启动无未捕获异常', errors === '[]' || errors === 'undefined', String(errors).slice(0, 600), 'P1')

    // 进做题页：和真机走同一条路（点导航 → 展开真题 → 摸一下试卷卡 → 点直接做题）
    const tap = async (x, y) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    const entered = await cdp.evaluate(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const dialogButton = [...document.querySelectorAll('button')].find(b => /知道了|我知道了|开始使用/.test(b.textContent || ''))
      if (dialogButton) dialogButton.click()
      await sleep(400)
      const nav = [...document.querySelectorAll('.nav-item')].find(b => (b.textContent || '').trim() === '资料库')
      if (nav) nav.click()
      await sleep(900)
      const branch = [...document.querySelectorAll('.library-collections-branch')].find(el => (el.textContent || '').includes('真题'))
      if (branch) branch.click()
      await sleep(900)
      return Boolean(branch)
    })()`)
    await tap(200, 300)
    await new Promise(r => setTimeout(r, 900))
    const started = await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find(b => /直接做题|开始复习/.test(b.textContent || ''))
      if (button) { button.click(); return true }
      return false
    })()`)
    add('quiz-enter', '能进入做题页', Boolean(entered) && Boolean(started), started ? '已进入 PaperPractice' : '入口没找到，选择器可能变了', 'P1')
    await new Promise(r => setTimeout(r, 900))
    await cdp.screenshot(join(SHOTS, '02-quiz.png'))

    if (started) {
      // 题号条几何：水平居中 + 不被底部遮挡 + 数字与杠垂直居中
      const geom = await cdp.evaluate(`(() => {
        const nav = document.querySelector('.paper-nav')
        const index = document.querySelector('.paper-nav-index')
        const num = document.querySelector('.paper-nav-num')
        if (!nav || !index || !num) return null
        const n = nav.getBoundingClientRect(), i = index.getBoundingClientRect(), b = num.getBoundingClientRect()
        const tabbar = document.querySelector('.mobile-tabbar')
        const tabbarVisible = tabbar ? getComputedStyle(tabbar).display !== 'none' : false
        return {
          navHeight: Math.round(n.height),
          navBottom: Math.round(window.innerHeight - n.bottom),
          indexCenterDelta: Math.round((i.left + i.width / 2) - (n.left + n.width / 2)),
          numCenterDelta: Math.round((b.top + b.height / 2) - (i.top + i.height / 2)),
          tabbarVisible,
          fontSize: getComputedStyle(num).fontSize,
        }
      })()`)
      add('quiz-nav-geom', '题号条几何合格', Boolean(geom)
        && Math.abs(geom.indexCenterDelta) <= 2
        && Math.abs(geom.numCenterDelta) <= 2
        && !geom.tabbarVisible, JSON.stringify(geom), 'P1')

      // 拖拽出邻题预览：用真实触摸事件，不靠合成 PointerEvent
      const box = await cdp.evaluate(`(() => {
        const swipe = document.querySelector('.paper-swipe')
        if (!swipe) return null
        const rect = swipe.getBoundingClientRect()
        return { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), height: Math.round(rect.height) }
      })()`)
      let ghostResult = 'no-swipe'
      if (box) {
        const y = box.top + Math.round(box.height / 2)
        const startX = box.right - 60
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y }] })
        let liveGhost = false
        for (let step = 1; step <= 8; step += 1) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: startX - step * 22, y }] })
          await new Promise(r => setTimeout(r, 16))
          if (!liveGhost) liveGhost = await cdp.evaluate(`Boolean(document.querySelector('.paper-practice-ghost'))`)
        }
        const transform = await cdp.evaluate(`document.querySelector('.paper-practice-ghost')?.style.transform || ''`)
        await cdp.screenshot(join(SHOTS, '03-quiz-drag.png'))
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await new Promise(r => setTimeout(r, 600))
        const after = await cdp.evaluate(`Boolean(document.querySelector('.paper-practice-ghost'))`)
        ghostResult = JSON.stringify({ liveGhost, transform, afterSettle: after })
      }
      add('quiz-ghost', '拖拽时邻题整卡跟进、松手后收起', ghostResult.includes('"liveGhost":true') && ghostResult.includes('"afterSettle":false'), ghostResult, 'P1')

      // 选项点击后必须出现解析（用真实触摸，验证 pointer capture 没挡掉 click）
      const optionBox = await cdp.evaluate(`(() => {
        const option = document.querySelector('.paper-option')
        if (!option) return null
        const rect = option.getBoundingClientRect()
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
      })()`)
      if (optionBox) await tap(optionBox.x, optionBox.y)
      await new Promise(r => setTimeout(r, 400))
      const answered = await cdp.evaluate(`Boolean(document.querySelector('.paper-practice-answer'))`)
      add('quiz-answer', '点选项能出解析', answered === true, String(answered), 'P0')

      // 留言抽屉：打开 → 返回收回复框 → 再返回收抽屉
      const sheet = await cdp.evaluate(`(async () => {
        const sleep = ms => new Promise(r => setTimeout(r, ms))
        const entry = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('留言'))
        if (!entry) return 'no-entry'
        entry.click(); await sleep(350)
        const opened = Boolean(document.querySelector('.paper-comment-sheet'))
        const replyBtn = [...document.querySelectorAll('.paper-comment-actions button')].find(b => (b.textContent || '').includes('回复'))
        if (replyBtn) { replyBtn.click(); await sleep(200) }
        const replyOpen = Boolean(document.querySelector('.paper-reply-box'))
        window.dispatchEvent(new Event('library-back', { cancelable: true }))
        await sleep(250)
        const afterFirstBack = { reply: Boolean(document.querySelector('.paper-reply-box')), sheet: Boolean(document.querySelector('.paper-comment-sheet')) }
        window.dispatchEvent(new Event('library-back', { cancelable: true }))
        await sleep(400)
        const afterSecondBack = Boolean(document.querySelector('.paper-comment-sheet'))
        return JSON.stringify({ opened, replyOpen, afterFirstBack, afterSecondBack })
      })()`)
      add('comment-layers', '留言抽屉返回分层正确',
        String(sheet).includes('"opened":true') && String(sheet).includes('"reply":false') && String(sheet).includes('"sheet":true') && String(sheet).includes('"afterSecondBack":false'),
        String(sheet), 'P1')
      await cdp.screenshot(join(SHOTS, '04-comments.png'))
    }

    // 课表：查日期浮层 + 返回键能关
    const timetable = await cdp.evaluate(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const back = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('返回'))
      if (back) { back.click(); await sleep(500) }
      const nav = [...document.querySelectorAll('.nav-item')].find(el => (el.textContent || '').includes('课表'))
      if (!nav) return 'no-nav'
      nav.click(); await sleep(700)
      const titleBtn = document.querySelector('.tt-week-title-btn') || document.querySelector('.tt-head-tools .icon-button')
      if (!titleBtn) return 'no-title'
      titleBtn.click(); await sleep(350)
      const opened = Boolean(document.querySelector('.tt-jump-sheet'))
      window.dispatchEvent(new Event('library-back', { cancelable: true }))
      await sleep(300)
      const closed = !document.querySelector('.tt-jump-sheet')
      return JSON.stringify({ opened, closed })
    })()`)
    add('timetable-sheet', '课表查日期浮层：能开、返回键能关', String(timetable).includes('"opened":true') && String(timetable).includes('"closed":true'), String(timetable), 'P1')
    await cdp.screenshot(join(SHOTS, '05-timetable.png'))

    // 小屏放大到 1.5 倍字号后，底栏文字不应溢出容器
    const overflow = await cdp.evaluate(`(() => {
      const bar = document.querySelector('.mobile-tabbar')
      if (!bar) return 'no-tabbar'
      const before = bar.scrollWidth <= bar.clientWidth + 1
      document.documentElement.style.setProperty('--fs-s', '1.5')
      const after = bar.scrollWidth <= bar.clientWidth + 1
      document.documentElement.style.setProperty('--fs-s', '')
      return JSON.stringify({ before, after })
    })()`)
    add('tabbar-overflow', '底栏字号放大 1.5 倍不溢出', String(overflow).includes('"after":true'), String(overflow), 'P2')
  } catch (error) {
    add('browser-run', '浏览器交互检查可执行', false, String(error.stack || error.message).slice(0, 1500), 'P0')
  } finally {
    try { cdp?.close() } catch { /* 已断 */ }
    try { child?.kill() } catch { /* 已退 */ }
    server.close()
  }
}

/* ---------------- 3. 人工项 ---------------- */

const manual = [
  { id: 'm1', title: '手机做题：左右滑翻页跟手、松手不抖、松手后不弹回', hint: '在真机上看第 3→4 题，手指拖动时第 4 题整卡从右侧跟进' },
  { id: 'm2', title: '手机做题：题号条不被底部手势条压住', hint: '全面屏机型，看 1/20 那一行完整可见' },
  { id: 'm3', title: '手机留言：点赞能亮、回复能发、自己发的能删', hint: '点两次赞应取消；删掉自己发的应立刻消失' },
  { id: 'm4', title: '手机留言：发完能立刻看到自己那条', hint: '列表应自动滚到最底' },
  { id: 'm5', title: '手机课表：选一个日期能跳到对应周并高亮那天', hint: '试 2026-12-23，应落到第 17 周、周三格子高亮' },
  { id: 'm6', title: '手机课表：查日期浮层按返回能关掉，不退出课表页', hint: '这是本次修的 P1' },
  { id: 'm7', title: '手机录音：启动失败时列表里不会多一条空录音', hint: '可先拒绝麦克风权限再录一次' },
  { id: 'm8', title: '桌面：窗口拉宽到 1600，做题页底栏两侧不露内容', hint: '题号条应铺满窗口宽度' },
  { id: 'm9', title: '桌面：整体字号看得清（不用凑近屏幕）', hint: '重点看首页卡片副标题、设置页说明' },
  { id: 'm10', title: '「我」→ 我的留言：自己回复别人的话也在列表里', hint: '回复别人的留言后回来应多一条带「回复」标记' },
]

/* ---------------- 4. 报告 ---------------- */

function render() {
  const autoPass = checks.filter(c => c.pass).length
  const blocking = checks.filter(c => !c.pass && c.level === 'P0')
  const color = blocking.length ? '#c0392b' : checks.some(c => !c.pass) ? '#b7791f' : '#1e7b4d'
  const row = c => `<tr class="${c.pass ? 'ok' : 'bad'}"><td>${c.pass ? '✅' : '❌'}</td><td>${c.level}</td><td>${c.title}</td><td><code>${String(c.detail).replace(/</g, '&lt;')}</code></td></tr>`
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>资料哭 上线门禁</title>
<style>
body{margin:0;padding:32px;font:14px/1.7 -apple-system,'Segoe UI','MiSans',sans-serif;background:#f7f7f8;color:#121212}
h1{margin:0 0 6px;font-size:22px}h2{margin:32px 0 10px;font-size:16px}
.summary{padding:16px 18px;border-radius:14px;background:#fff;border-left:5px solid ${color};margin:14px 0 6px}
.summary b{font-size:18px;color:${color}}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden}
td,th{padding:9px 12px;border-bottom:1px solid #ececec;text-align:left;vertical-align:top}
th{background:#f3f4f5;font-weight:600;font-size:12px;color:#5c5c5c}
tr.bad td:first-child{background:#fff0ee}tr.ok td:first-child{background:#f2fbf5}
code{font:12px/1.6 ui-monospace,Consolas,monospace;color:#444;word-break:break-all}
.manual{background:#fff;border-radius:12px;padding:8px 16px}
.manual label{display:flex;gap:10px;padding:9px 0;border-bottom:1px solid #f0f0f0;align-items:flex-start}
.manual small{display:block;color:#6d6d6d;font-size:12px}
.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.shots img{width:100%;border-radius:10px;border:1px solid #e4e4e5}
.buttons{position:sticky;bottom:0;background:#f7f7f8;padding:14px 0;display:flex;gap:10px}
button{font:inherit;padding:11px 18px;border-radius:11px;border:1px solid #dcdcdc;background:#fff;cursor:pointer}
button.pass{background:#1e7b4d;color:#fff;border-color:#1e7b4d}
button.block{background:#c0392b;color:#fff;border-color:#c0392b}
#verdict{margin-left:auto;align-self:center;color:#5c5c5c}
</style></head><body>
<h1>资料哭 · 上线门禁</h1>
<div>生成于 ${new Date().toLocaleString('zh-CN')} · 自动项 ${autoPass}/${checks.length} 通过</div>
<div class="summary"><b>${blocking.length ? `不可上线：${blocking.length} 个 P0 未通过` : '机器侧已放行'}</b>
<div>${blocking.length ? blocking.map(c => c.title).join(' / ') : '等人工勾完下面 10 条再点放行'}</div></div>
<h2>自动检查</h2>
<table><thead><tr><th></th><th>级别</th><th>项目</th><th>证据</th></tr></thead><tbody>
${checks.map(row).join('')}
</tbody></table>
<h2>人工检查（${manual.length} 条）</h2>
<div class="manual">${manual.map(m => `<label><input type="checkbox" data-manual="${m.id}"><span><b>${m.title}</b><small>${m.hint}</small></span></label>`).join('')}</div>
<h2>截图</h2>
<div class="shots">${['01-boot.png', '02-quiz.png', '03-quiz-drag.png', '04-comments.png', '05-timetable.png']
    .filter(name => existsSync(join(SHOTS, name)))
    .map(name => `<a href="shots/${name}" target="_blank"><img src="shots/${name}" alt="${name}"></a>`).join('')}</div>
<div class="buttons">
<button class="pass" onclick="decide('pass')">放行：可以出包</button>
<button class="block" onclick="decide('block')">驳回：还有问题</button>
<span id="verdict"></span>
</div>
<script>
function decide(kind){
  const manual = [...document.querySelectorAll('[data-manual]')].map(el => ({ id: el.dataset.manual, done: el.checked }))
  const payload = { verdict: kind, at: new Date().toISOString(), manual, auto: ${JSON.stringify(checks.map(c => ({ id: c.id, pass: c.pass, level: c.level })))} }
  fetch('/verdict', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    .then(r => r.json()).then(() => { document.getElementById('verdict').textContent = kind === 'pass' ? '已记录：放行' : '已记录：驳回' })
}
</script></body></html>`
}

async function main() {
  mkdirSync(SHOTS, { recursive: true })
  await runBrowser()

  writeFileSync(join(OUT, 'result.json'), JSON.stringify({ at: new Date().toISOString(), checks }, null, 2))
  writeFileSync(join(OUT, 'report.html'), render(), 'utf8')

  // 报告服务：页面上的「放行/驳回」POST 到这里写 verdict.json
  const server = createServer((request, response) => {
    if (request.method === 'POST' && request.url === '/verdict') {
      let body = ''
      request.on('data', chunk => { body += chunk })
      request.on('end', () => {
        try {
          writeFileSync(join(OUT, 'verdict.json'), body, 'utf8')
          response.writeHead(200, { 'Content-Type': 'application/json' })
          response.end('{"ok":true}')
        } catch {
          response.writeHead(500); response.end('{"ok":false}')
        }
      })
      return
    }
    const url = (request.url || '/').split('?')[0]
    const target = url === '/' ? join(OUT, 'report.html') : join(OUT, url.replace(/^\//, ''))
    if (!existsSync(target)) { response.writeHead(404); response.end('not found'); return }
    const ext = target.split('.').pop()
    const type = ext === 'html' ? 'text/html' : ext === 'json' ? 'application/json' : ext === 'png' ? 'image/png' : 'text/plain'
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` })
    response.end(readFileSync(target))
  })
  const port = 4322
  await new Promise(r => server.listen(port, r))

  const failed = checks.filter(c => !c.pass)
  console.log(`\n自动检查 ${checks.length - failed.length}/${checks.length} 通过`)
  for (const c of checks) console.log(`  ${c.pass ? '✓' : '✗'} [${c.level}] ${c.title}${c.pass ? '' : `\n      ${String(c.detail).slice(0, 300)}`}`)
  console.log(`\n报告：http://127.0.0.1:${port}/`)
  console.log(`需要人工确认 ${manual.length} 条，勾完点「放行」写 verdict.json`)

  if (noOpen) { server.close(); return }
  try {
    if (process.platform === 'win32') execFileSync('cmd', ['/c', 'start', '', `http://127.0.0.1:${port}/`])
    else execFileSync('open', [`http://127.0.0.1:${port}/`])
  } catch { /* 打不开就让用户手动点 */ }
  if (!watch) return
  console.log('watch 模式：改文件后重跑即可，报告服务不关')
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
