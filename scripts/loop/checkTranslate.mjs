/**
 * 设置页翻译开关的视觉检查：390×844，进「我」→「设置」→ 打开翻译。
 * 用法：node scripts\loop\checkTranslate.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const outDir = join(root, 'output/translate-ui')
mkdirSync(outDir, { recursive: true })
const WEB_PORT = 4203
const CDP_PORT = 9343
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
  const clickText = async text => evaluate(`(() => {
    const nodes = [...document.querySelectorAll('button, a, [role="tab"]')]
    const hit = nodes.find(x => (x.textContent || '').trim() === ${JSON.stringify(text)} && x.offsetParent !== null)
    hit?.click()
    return Boolean(hit)
  })()`)

  await evaluate(`(() => { const m = document.querySelector('.update-modal'); if (m) (m.querySelector('.button-primary') || m.querySelector('.icon-button'))?.click(); return true })()`)
  await sleep(300)
  console.log('ME:', await clickText('我'))
  await sleep(700)
  console.log('SET:', await evaluate(`(() => { const b=document.querySelector('.me-gear'); b?.click(); return Boolean(b) })()`))
  await sleep(700)
  await shot('01-settings')
  await evaluate(`(() => { const s=[...document.querySelectorAll('.settings-switch')].find(x=>x.getAttribute('aria-label')==='悬浮字幕自动翻译'); s?.click(); return Boolean(s) })()`)
  await sleep(500)
  await shot('02-translate-on')
  await evaluate(`(() => { const i=document.querySelector('.settings-input'); if(i){i.focus(); const set=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; set.call(i,'https://ark.cn-beijing.volces.com/api/v3'); i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('blur',{bubbles:true}))} return true })()`)
  await sleep(300)
  await evaluate(`(() => { document.querySelector('.settings-page')?.scrollTo(0, 1200); return true })()`)
  await sleep(400)
  await shot('03-filled')
  console.log('TEXT:', JSON.stringify((await evaluate(`document.querySelector('.settings-page')?.innerText.slice(0,800)`)) || ''))
} finally {
  try { chrome?.kill() } catch { /* 忽略 */ }
  preview.kill()
}
