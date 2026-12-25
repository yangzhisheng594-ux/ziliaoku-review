/**
 * 课表横滑反馈检查：塞三门课，模拟手指左滑，看拖动中提示层和切周结果。
 * 用法：node scripts\loop\checkTimetableSwipe.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const outDir = join(root, 'output/timetable-swipe')
mkdirSync(outDir, { recursive: true })
const WEB_PORT = 4205
const CDP_PORT = 9345
const sleep = ms => new Promise(r => setTimeout(r, ms))

const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(WEB_PORT)], { cwd: root, shell: true, windowsHide: true })
let chrome
try {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    try { const res = await fetch(`http://127.0.0.1:${WEB_PORT}/`); if (res.ok) break } catch { /* 起服务中 */ }
    await sleep(600)
  }
  chrome = launchChrome({ chromePath: config.env.CHROME, port: CDP_PORT, url: `http://127.0.0.1:${WEB_PORT}/?platform=android`, width: 390, height: 844 })
  const pageInfo = await waitForPage(CDP_PORT)
  const cdp = await connectCdp(pageInfo.webSocketDebuggerUrl)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Page.bringToFront')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/?platform=android` })
  await sleep(3500)

  const evaluate = async expression => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) return `EX:${exceptionDetails.text}`
    return result.value
  }
  const shot = async name => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
  }

  await evaluate(`(() => {
    const blocks = [
      { id: 'a1', name: '水产养殖学', teacher: '张老师', weekday: 1, startSlot: 1, endSlot: 2, room: 'A101', weeks: '1-16周' },
      { id: 'a2', name: '水域生态学', teacher: '李老师', weekday: 3, startSlot: 3, endSlot: 4, room: 'B203', weeks: '1-16周' },
      { id: 'a3', name: '英语', teacher: '王老师', weekday: 5, startSlot: 5, endSlot: 6, room: 'C305', weeks: '1-16周' }
    ]
    localStorage.setItem('ziliaoku-timetable-blocks', JSON.stringify(blocks))
    localStorage.setItem('ziliaoku-timetable-term', JSON.stringify({ startDate: '2026-09-07', totalWeeks: 18 }))
    return true
  })()`)
  await cdp.send('Page.reload')
  await sleep(3500)

  const clickText = async text => evaluate(`(() => {
    const nodes = [...document.querySelectorAll('button, a, [role="tab"]')]
    const hit = nodes.find(x => (x.textContent || '').trim() === ${JSON.stringify(text)} && x.offsetParent !== null)
    hit?.click(); return Boolean(hit)
  })()`)
  await evaluate("document.querySelectorAll('.update-notes,.update-modal,.update-toast,.modal-backdrop').forEach(e=>e.remove()); 1")
  console.log('TAB:', await clickText('课表'))
  await sleep(1200)
  await evaluate("window.__ts=0; window.__tm=0; document.addEventListener('touchstart',()=>window.__ts++); document.addEventListener('touchmove',()=>window.__tm++); 1")
  console.log('WEEK:', await evaluate("document.querySelector('.tt-week-title')?.innerText || ''"))
  console.log('NODES:', await evaluate("document.querySelectorAll('.tt-week').length"))
  console.log('RECT:', await evaluate("JSON.stringify(document.querySelector('.tt-week')?.getBoundingClientRect())"))
  console.log('AT:', await evaluate("document.elementFromPoint(320,520)?.className"))
  await shot('01-before')

  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }],
  })

  await touch('touchStart', 320, 520)
  for (const x of [300, 275, 250, 220, 190, 165]) {
    await touch('touchMove', x, 520)
    await sleep(35)
  }
  await sleep(120)
  console.log('TOUCHES:', await evaluate("window.__ts + '/' + window.__tm"))
  console.log('GHOST:', await evaluate("document.querySelectorAll('.tt-week-ghost').length"))
  console.log('HINT_RECT:', await evaluate("JSON.stringify(document.querySelector('.tt-swipe-hint')?.getBoundingClientRect())"))
  console.log('HINT:', await evaluate("document.querySelector('.tt-swipe-hint')?.innerText || 'NO_HINT'"))
  console.log('TF:', await evaluate("document.querySelector('.tt-week')?.style.transform || ''"))
  await shot('02-dragging')

  await touch('touchEnd', 165, 520)
  await sleep(800)
  console.log('WEEK_AFTER:', await evaluate("document.querySelector('.tt-week-title')?.innerText || ''"))
  await shot('03-after')
} finally {
  try { chrome?.kill() } catch { /* 忽略 */ }
  preview.kill()
}
