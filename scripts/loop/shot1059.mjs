/**
 * 1.0.59 视觉自查：390×844 手机视口，截书架、真题（3/5 列）、返回栈。
 * 用法：node E:\zlk-build\shot1059.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const outDir = join(root, 'output/shot1059')
mkdirSync(outDir, { recursive: true })
const WEB_PORT = 4199
const CDP_PORT = 9339

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function main() {
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(WEB_PORT)], { cwd: root, shell: true, windowsHide: true })
  let chrome
  try {
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      try { const res = await fetch(`http://127.0.0.1:${WEB_PORT}/`); if (res.ok) break } catch { /* 等 vite 起 */ }
      await sleep(600)
    }
    chrome = launchChrome({ chromePath: config.env.CHROME, port: CDP_PORT, url: `http://127.0.0.1:${WEB_PORT}/?platform=android`, width: 390, height: 844 })
    const pageInfo = await waitForPage(CDP_PORT)
    const cdp = await connectCdp(pageInfo.webSocketDebuggerUrl)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__errs=[];window.addEventListener('error',e=>window.__errs.push(String(e.message)));window.addEventListener('unhandledrejection',e=>window.__errs.push(String(e.reason&&e.reason.message||e.reason)));` })
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/?platform=android` })
    await sleep(4000)

    const evaluate = async expression => {
      const { result } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      return result.value
    }
    const shot = async name => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
    }

    await evaluate(`(() => { const m = document.querySelector('.update-modal'); if (m) (m.querySelector('.button-primary') || m.querySelector('.icon-button'))?.click(); return true })()`)
    await sleep(800)
    await shot('01-home-3col')
    console.log('HOME:', await evaluate(`document.body.innerText.replace(/\\s+/g,' ').slice(0,140)`))

    await evaluate(`(() => { const b = [...document.querySelectorAll('.shelf-tabs button')].find(x => x.textContent.trim() === '真题'); b?.click(); return Boolean(b) })()`)
    await sleep(1500)
    await shot('02-quiz-3col')
    console.log('QUIZ:', await evaluate(`document.body.innerText.replace(/\\s+/g,' ').slice(0,140)`))

    await evaluate(`(() => { const b = document.querySelector('.paper-cols-chip'); if (!b) return 'nochip'; b.click(); b.click(); return b.textContent })()`)
    await sleep(900)
    await shot('03-quiz-5col')
    console.log('CHIP:', await evaluate(`document.querySelector('.paper-cols-chip')?.textContent`))

    await evaluate(`(() => { const c = document.querySelector('.paper-doc-cover'); c?.click(); return Boolean(c) })()`)
    await sleep(900)
    await shot('04-doc-detail')

    await evaluate(`(() => { const b = [...document.querySelectorAll('button, a')].find(x => (x.textContent||'').includes('直接做题')); b?.click(); return Boolean(b) })()`)
    await sleep(1200)
    await shot('05-practice')
    console.log('PRACTICE:', await evaluate(`document.body.innerText.replace(/\\s+/g,' ').slice(0,120)`))

    for (let i = 0; i < 2; i += 1) {
      await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.textContent||'').trim() === '下一题'); b?.click(); return Boolean(b) })()`)
      await sleep(600)
    }
    console.log('AFTER NEXT:', await evaluate(`document.body.innerText.replace(/\\s+/g,' ').slice(0,60)`))
    await evaluate(`window.libraryBack && window.libraryBack()`)
    await sleep(700)
    console.log('AFTER BACK:', await evaluate(`document.body.innerText.replace(/\\s+/g,' ').slice(0,60)`))
    await shot('06-after-back')

    console.log('ERRORS:', JSON.stringify(await evaluate(`(window.__errs || []).slice(0,5)`)))
  } finally {
    try { chrome?.child?.kill?.() } catch { /* 忽略 */ }
    preview.kill()
  }
}

main().catch(error => { console.error(error); process.exit(1) })

