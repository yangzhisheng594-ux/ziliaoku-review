/** 只验一件事：做题时按返回，是退到上一题，不是弹回书架首页。 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const WEB_PORT = 4198
const CDP_PORT = 9338
const sleep = ms => new Promise(r => setTimeout(r, ms))

const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(WEB_PORT)], { cwd: root, shell: true, windowsHide: true })
let chrome
try {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    try { const r = await fetch(`http://127.0.0.1:${WEB_PORT}/`); if (r.ok) break } catch { /* 等 */ }
    await sleep(500)
  }
  chrome = launchChrome({ chromePath: config.env.CHROME, port: CDP_PORT, url: `http://127.0.0.1:${WEB_PORT}/?platform=android`, width: 390, height: 844 })
  const pageInfo = await waitForPage(CDP_PORT)
  const cdp = await connectCdp(pageInfo.webSocketDebuggerUrl)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/?platform=android` })
  await sleep(4000)

  const run = async expression => {
    const { result } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    return result.value
  }
  const progress = () => run(`(document.querySelector('.paper-practice')?.innerText || '').replace(/\\s+/g,' ').match(/\\d+ \\/ \\d+/)?.[0] || 'none'`)

  await run(`(() => { const m = document.querySelector('.update-modal'); if (m) (m.querySelector('.button-primary') || m.querySelector('.icon-button'))?.click(); return true })()`)
  await sleep(600)
  await run(`(() => { const b = [...document.querySelectorAll('.shelf-seg button')].find(x => x.textContent.trim() === '真题'); b?.click(); return Boolean(b) })()`)
  await sleep(1200)
  await run(`(() => { document.querySelector('.paper-doc-cover')?.click(); return true })()`)
  await sleep(800)
  await run(`(() => { const b = [...document.querySelectorAll('button, a')].find(x => (x.textContent||'').includes('直接做题')); b?.click(); return Boolean(b) })()`)
  await sleep(1200)
  console.log('start:', await progress())

  for (let i = 0; i < 2; i += 1) {
    await run(`(() => { const o = document.querySelector('.paper-option'); o?.click(); return Boolean(o) })()`)
    await sleep(400)
    await run(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.textContent||'').trim() === '下一题'); b?.click(); return Boolean(b) })()`)
    await sleep(500)
  }
  console.log('after 2 next:', await progress())
  await run(`window.libraryBack && window.libraryBack()`)
  await sleep(600)
  console.log('after back 1:', await progress())
  await run(`window.libraryBack && window.libraryBack()`)
  await sleep(600)
  console.log('after back 2:', await progress())
  await run(`window.libraryBack && window.libraryBack()`)
  await sleep(600)
  console.log('after back 3 (should be doc):', (await run(`document.body.innerText.replace(/\\s+/g,' ').slice(0,60)`)))
} finally {
  try { chrome?.child?.kill?.() } catch { /* 忽略 */ }
  preview.kill()
}
