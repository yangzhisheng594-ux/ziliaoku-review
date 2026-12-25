/**
 * 录音页顶部提示位置检查：注入一条「已复制 N 字」看是否落在屏幕上方。
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const outDir = join(root, 'output/recorder-toast')
mkdirSync(outDir, { recursive: true })
const WEB_PORT = 4207
const CDP_PORT = 9347
const sleep = ms => new Promise(r => setTimeout(r, ms))
const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(WEB_PORT)], { cwd: root, shell: true, windowsHide: true })
let chrome
try {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    try { const res = await fetch(`http://127.0.0.1:${WEB_PORT}/`); if (res.ok) break } catch { /* wait */ }
    await sleep(600)
  }
  chrome = launchChrome({ chromePath: config.env.CHROME, port: CDP_PORT, url: `http://127.0.0.1:${WEB_PORT}/?platform=android`, width: 390, height: 844 })
  const pageInfo = await waitForPage(CDP_PORT)
  const cdp = await connectCdp(pageInfo.webSocketDebuggerUrl)
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Page.bringToFront')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 })
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/?platform=android` })
  await sleep(3500)
  const evaluate = async expression => (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
  await evaluate("document.querySelectorAll('.update-notes,.update-modal,.update-toast,.modal-backdrop').forEach(e=>e.remove()); 1")
  await evaluate("(() => { const n=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='录音'); n?.click(); return Boolean(n) })()")
  await sleep(900)
  const rect = await evaluate(`(() => {
    const d = document.createElement('div'); d.className = 'recorder-toast'; d.textContent = '已复制 298 字'; document.body.appendChild(d)
    const r = d.getBoundingClientRect(); return JSON.stringify({ top: Math.round(r.top), bottom: Math.round(r.bottom) })
  })()`)
  console.log('TOAST_RECT:', rect)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(outDir, 'toast-top.png'), Buffer.from(data, 'base64'))
} finally {
  try { chrome?.kill() } catch { /* ignore */ }
  try { preview.kill() } catch { /* ignore */ }
}
