/**
 * 列数切换专项：书架点「N 列」后，网格实际列数要跟着变；资料库也要有同一个按钮。
 * 用法：node scripts\loop\cols1059.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const outDir = join(root, 'output/cols1059')
mkdirSync(outDir, { recursive: true })
const WEB_PORT = 4203
const CDP_PORT = 9343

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
    const setCols = async () => evaluate(`(() => {
      const grids = [...document.querySelectorAll('.weread-book-grid, .document-grid, .paper-doc-tian-grid')]
      const g = grids.find(el => el.offsetParent !== null)
      return g ? getComputedStyle(g).gridTemplateColumns.split(' ').length : -1
    })()`)
    const clickChip = async () => evaluate(`(() => {
      const b = [...document.querySelectorAll('.grid-cols-chip, .paper-cols-chip')].find(x => x.offsetParent !== null)
      const text = b?.textContent?.trim()
      b?.click()
      return text || 'none'
    })()`)

    console.log('home cols initial:', await setCols(), 'chip:', await evaluate(`document.querySelector('.grid-cols-chip')?.textContent`))
    for (let i = 0; i < 4; i++) {
      await clickChip(); await sleep(400)
      const label = await evaluate(`document.querySelector('.grid-cols-chip')?.textContent`)
      console.log(`after click ${i + 1}: chip=${label} cols=${await setCols()}`)
      await shot(`home-cols-${i + 1}`)
    }

    // 去资料库，看有没有同一颗按钮
    await evaluate(`(() => { const b = [...document.querySelectorAll('.shelf-tabs button')].find(x => x.textContent.trim() === '资料库'); b?.click(); return Boolean(b) })()`)
    await sleep(700)
    console.log('documents chip:', await evaluate(`[...document.querySelectorAll('.reference-library-tools .grid-cols-chip')].map(x => x.textContent).join(',')`))
    for (let i = 0; i < 2; i++) {
      await clickChip(); await sleep(400)
      console.log(`documents after click ${i + 1}: chip=${await evaluate(`document.querySelector('.reference-library-tools .grid-cols-chip')?.textContent`)} cols=${await setCols()}`)
    }
    await shot('documents-cols')

    // 回书架，列数应该跨页保留
    await evaluate(`(() => { const b = [...document.querySelectorAll('.shelf-tabs button')].find(x => x.textContent.trim() === '书架'); b?.click(); return Boolean(b) })()`)
    await sleep(600)
    console.log('back home chip:', await evaluate(`document.querySelector('.grid-cols-chip')?.textContent`), 'cols:', await setCols())
    await shot('home-again')
  } finally {
    try { chrome?.kill() } catch { /* ignore */ }
    try { preview.kill() } catch { /* ignore */ }
  }
}

main().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1) })
