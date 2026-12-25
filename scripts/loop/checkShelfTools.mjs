/**
 * 书架/资料库/真题：搜索是否在顶端、列数胶囊是否可见可点。
 * 用法：node scripts\loop\checkShelfTools.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const outDir = join(root, 'output/shelf-tools')
mkdirSync(outDir, { recursive: true })
const WEB_PORT = 4206
const CDP_PORT = 9346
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
  const clickText = async text => evaluate(`(() => {
    const nodes = [...document.querySelectorAll('button, a, [role="tab"]')]
    const hit = nodes.find(x => (x.textContent || '').trim() === ${JSON.stringify(text)} && x.offsetParent !== null)
    hit?.click(); return Boolean(hit)
  })()`)
  const report = async label => {
    console.log(label, JSON.stringify(await evaluate(`(() => {
      const chip = document.querySelector('.grid-cols-chip, .paper-cols-chip')
      const search = document.querySelector('.mobile-home-search')
      const rect = search?.getBoundingClientRect()
      return {
        chip: chip?.textContent?.trim(),
        chipVisible: Boolean(chip && chip.offsetParent),
        searchPlaceholder: search?.querySelector('input')?.placeholder,
        searchTop: rect ? Math.round(rect.top) : null,
        cols: getComputedStyle(document.documentElement).getPropertyValue('--zlk-cols').trim(),
      }
    })()`)))
  }

  await evaluate("document.querySelectorAll('.update-notes,.update-modal,.update-toast,.modal-backdrop').forEach(e=>e.remove()); 1")

  await report('HOME:')
  await shot('01-home')
  console.log('CLICK_CHIP_HOME:', await evaluate("(() => { document.querySelector('.grid-cols-chip')?.click(); return 1 })()"))
  await sleep(400)
  await report('HOME_AFTER_CLICK:')

  console.log('GOTO_DOCS:', await clickText('资料库'))
  await sleep(900)
  await report('DOCS:')
  await shot('02-documents')

  await clickText('真题')
  await sleep(900)
  await report('QUIZ:')
  await shot('03-quiz')

  console.log('CLICK_CHIP_QUIZ:', await evaluate("(() => { document.querySelector('.paper-cols-chip')?.click(); return 1 })()"))
  await sleep(400)
  console.log('QUIZ_CHIP_AFTER:', await evaluate("document.querySelector('.paper-cols-chip')?.textContent?.trim()"))
  await shot('04-quiz-after')
} finally {
  try { chrome?.kill() } catch { /* ignore */ }
  try { preview.kill() } catch { /* ignore */ }
}
