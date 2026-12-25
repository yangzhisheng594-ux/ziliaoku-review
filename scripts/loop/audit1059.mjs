/**
 * 1.0.59 全页面视觉巡检：390×844 手机视口，逐个页面截图，顺便抓 JS 报错。
 * 用法：node scripts\loop\audit1059.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const outDir = join(root, 'output/audit1059')
mkdirSync(outDir, { recursive: true })
const WEB_PORT = 4201
const CDP_PORT = 9341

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
    await sleep(4500)

    const evaluate = async expression => {
      const { result } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      return result.value
    }
    const shot = async name => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
    }
    const clickText = async text => evaluate(`(() => {
      const nodes = [...document.querySelectorAll('button, a, [role="tab"]')]
      const hit = nodes.find(x => (x.textContent || '').trim() === ${JSON.stringify(text)} && x.offsetParent !== null)
      hit?.click()
      return Boolean(hit)
    })()`)

    // 顶部弹窗先关掉
    await evaluate(`(() => { const m = document.querySelector('.update-modal'); if (m) (m.querySelector('.button-primary') || m.querySelector('.icon-button'))?.click(); return true })()`)
    await sleep(400)

    await shot('01-书架')

    await evaluate(`(() => { const b = [...document.querySelectorAll('.shelf-tabs button')].find(x => x.textContent.trim() === '资料库'); b?.click(); return Boolean(b) })()`)
    await sleep(700)
    await shot('02-资料库')

    await evaluate(`(() => { const b = [...document.querySelectorAll('.shelf-tabs button')].find(x => x.textContent.trim() === '真题'); b?.click(); return Boolean(b) })()`)
    await sleep(700)
    await shot('03-真题')

    await clickText('课表')
    await sleep(900)
    await shot('04-课表')
    console.log('TT_TEXT:', JSON.stringify(await evaluate(`(document.querySelector('.page-content')?.innerText || '').slice(0, 300)`)))

    await clickText('录音')
    await sleep(900)
    await shot('05-录音')

    await clickText('我')
    await sleep(700)
    await shot('06-我')

    await clickText('设置')
    await sleep(700)
    await shot('07-设置')

    // 回到书架
    await clickText('书架')
    await sleep(600)

    const errs = await evaluate('window.__errs')
    console.log('ERRORS:', JSON.stringify(errs))
    const probe = await evaluate(`(() => {
      const pick = sel => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { w: Math.round(r.width), h: Math.round(r.height), border: cs.borderTopWidth, bg: cs.backgroundColor, radius: cs.borderTopLeftRadius, font: cs.fontSize } }
      return { tabs: pick('.shelf-tabs'), tabBtn: pick('.shelf-tabs button'), search: pick('.mobile-home-search'), sort: pick('.book-sort-row') }
    })()`)
    console.log('PROBE:', JSON.stringify(probe))
  } finally {
    try { chrome?.kill() } catch { /* ignore */ }
    try { preview.kill() } catch { /* ignore */ }
  }
}

main().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1) })
