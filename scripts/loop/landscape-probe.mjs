/**
 * 横屏实测：手机转横屏后 CSS 视口约 792×360，落进哪套断点、哪些地方破版。
 * 只取证，不改产品代码。
 *
 * 用法：node scripts/loop/landscape-probe.mjs
 */
import { createServer } from 'node:http'
import { existsSync, readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const ROOT = process.cwd()
const DIST = join(ROOT, 'dist', 'index.html')
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const OUT = 'E:/zlk-build/landscape'
const PORT = 4325
const CDP_PORT = 9435

mkdirSync(OUT, { recursive: true })

const server = await new Promise(resolvePromise => {
  const s = createServer((request, response) => {
    const url = decodeURIComponent((request.url || '/').split('?')[0])
    const target = url === '/' ? DIST : join(ROOT, 'dist', url)
    if (!existsSync(target)) { response.writeHead(404); response.end('nf'); return }
    const ext = target.split('.').pop()
    const type = ext === 'js' ? 'text/javascript' : ext === 'css' ? 'text/css' : ext === 'html' ? 'text/html' : 'application/octet-stream'
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` })
    response.end(readFileSync(target))
  })
  s.listen(PORT, () => resolvePromise(s))
})

const { child } = launchChrome({ chromePath: CHROME, port: CDP_PORT, url: `http://127.0.0.1:${PORT}/`, width: 792, height: 360 })
const page = await waitForPage(CDP_PORT)
const cdp = await connectCdp(page.webSocketDebuggerUrl)
await cdp.send('Page.enable')
await cdp.send('Runtime.enable')
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 792, height: 360, deviceScaleFactor: 2, mobile: true })
await new Promise(r => setTimeout(r, 2600))

// 先验更新弹窗：矮视口下必须能滚、不被裁
const modalState = await cdp.evaluate(`(() => {
  const m = document.querySelector('.modal')
  if (!m) return '无弹窗'
  const r = m.getBoundingClientRect()
  const s = getComputedStyle(m)
  return {
    顶: Math.round(r.top), 底: Math.round(r.bottom), 视口高: innerHeight,
    超出屏幕: r.bottom > innerHeight + 1 || r.top < -1,
    overflowY: s.overflowY,
    可滚: m.scrollHeight > m.clientHeight ? (s.overflowY === 'auto' || s.overflowY === 'scroll') : '内容未超高',
  }
})()`)
console.log('【更新弹窗 横屏】', JSON.stringify(modalState))
await cdp.screenshot(join(OUT, '00-modal.png'))

// 关掉更新弹窗，否则后面每一屏都被它盖住
await cdp.evaluate(`(() => {
  const btn = [...document.querySelectorAll('.update-modal button, .modal button')].find(el => /知道了|关闭/.test(el.textContent) || el.getAttribute('aria-label') === '关闭')
  if (btn) btn.click()
})()`)
await new Promise(r => setTimeout(r, 600))

const report = []
const probe = async (label, file) => {
  const info = await cdp.evaluate(`(() => {
    const de = document.documentElement
    const overflowX = de.scrollWidth > de.clientWidth + 1
    const sidebar = document.querySelector('.sidebar')
    const tabbar = document.querySelector('.mobile-tabbar')
    const cs = el => el ? getComputedStyle(el) : null
    // 找出所有超出视口底边的固定层
    const stuck = [...document.querySelectorAll('body *')].filter(el => {
      const s = getComputedStyle(el)
      if (s.position !== 'fixed' && s.position !== 'sticky') return false
      const r = el.getBoundingClientRect()
      return r.height > 0 && (r.bottom > innerHeight + 2 || r.top < -2)
    }).slice(0, 8).map(el => el.className.toString().slice(0, 40) + ' h=' + Math.round(el.getBoundingClientRect().height))
    // 弹层能不能滚：内容比容器高，但容器 overflow 是 visible/hidden 就是死路
    const clipped = [...document.querySelectorAll('.modal, .paper-comment-panel, .cd-sheet, .tt-range-sheet, .quiz-sheet')]
      .filter(el => el.scrollHeight > el.clientHeight + 2 && !/auto|scroll/.test(getComputedStyle(el).overflowY))
      .map(el => el.className.toString().slice(0, 40) + ' 内容' + el.scrollHeight + '/容器' + el.clientHeight)
    return {
      viewport: innerWidth + 'x' + innerHeight,
      横向溢出: overflowX,
      侧栏显示: sidebar ? cs(sidebar).display : '无',
      底栏显示: tabbar ? cs(tabbar).display : '无',
      越界固定层: stuck,
      弹层滚不动: clipped,
      可见文字块: document.querySelectorAll('h1,h2,button').length,
    }
  })()`)
  await cdp.screenshot(join(OUT, file))
  report.push({ label, ...info })
  console.log(`\n【${label}】`, JSON.stringify(info, null, 1))
}

await probe('书架 横屏', '01-shelf.png')

const go = async (name) => {
  await cdp.evaluate(`(() => {
    const btn = [...document.querySelectorAll('.nav-item, .sidebar button, .mobile-tabbar button')]
      .find(el => el.textContent.trim() === ${JSON.stringify(name)})
    if (btn) btn.click()
    return Boolean(btn)
  })()`)
  await new Promise(r => setTimeout(r, 900))
}

await go('课表'); await probe('课表 横屏', '02-timetable.png')
await go('资料库'); await probe('资料库 横屏', '03-library.png')
await go('我'); await probe('我 横屏', '04-profile.png')

console.log('\n截图目录：' + OUT)
cdp.close(); child.kill(); server.close()
