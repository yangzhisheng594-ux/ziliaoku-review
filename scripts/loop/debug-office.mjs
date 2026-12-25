import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const ROOT = process.cwd()
const sleep = ms => new Promise(r => setTimeout(r, ms))
const outDir = join(ROOT, 'output', 'loop', 'office-debug')
mkdirSync(outDir, { recursive: true })

const previewPort = 4200
const chromePort = 9340
const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const sample = 'D:\\MovedFromC\\Documents_ChatGPT\\资料哭\\tests\\zoom-test.pptx'

const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(previewPort), '--strictPort'], { cwd: ROOT, shell: true, stdio: 'ignore' })
const deadline = Date.now() + 20000
while (Date.now() < deadline) {
  try { await fetch(`http://127.0.0.1:${previewPort}/`); break } catch { await sleep(300) }
}
const launched = launchChrome({ chromePath, port: chromePort, url: `http://127.0.0.1:${previewPort}/`, width: 420, height: 880 })
const page = await waitForPage(chromePort)
const cdp = await connectCdp(page.webSocketDebuggerUrl)
await cdp.send('Runtime.enable'); await cdp.send('Page.enable')
const errors = []
cdp.on('Runtime.consoleAPICalled', params => { if (params.type === 'error') errors.push((params.args || []).map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300)) })
cdp.on('Runtime.exceptionThrown', params => errors.push(String(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text).slice(0, 300)))
const ev = expr => cdp.evaluate(expr)

await sleep(1500)
await ev(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === '知道了')?.click()`)
await sleep(500)
const pptx = readFileSync(sample)
const injected = await ev(`(() => {
  const input = document.querySelector('input[type=file]')
  if (!input) return 'NO_INPUT'
  const binary = atob(${JSON.stringify(pptx.toString('base64'))})
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  const transfer = new DataTransfer()
  transfer.items.add(new File([bytes], '化学实验汇报.pptx', { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }))
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  return 'OK ' + bytes.length
})()`)
console.log('注入', injected)
await sleep(2500)
await ev(`document.querySelector('.import-confirm-modal .button-primary')?.click()`)
await sleep(5000)
const tiles = await ev(`[...document.querySelectorAll('.document-tile b')].map(b => b.getAttribute('title') || b.innerText)`)
console.log('书架', JSON.stringify(tiles))
const opened = await ev(`(() => { const tile = [...document.querySelectorAll('.document-tile')].find(item => /化学实验汇报/.test(item.innerText)); if (!tile) return 'NO_TILE'; tile.click(); return 'CLICKED' })()`)
console.log('点开', opened)
await sleep(7000)
const snap = await ev(`JSON.stringify({
  reader: Boolean(document.querySelector('.reader-shell')),
  office: Boolean(document.querySelector('.office-reader')),
  text: (document.querySelector('.reader-content')?.innerText || '').slice(0, 200),
  hostHtml: (document.querySelector('.office-host')?.innerHTML || '').slice(0, 1200),
  classes: [...new Set([...(document.querySelector('.office-host')?.querySelectorAll('*') || [])].map(e => (typeof e.className === 'string' ? e.className : '')).filter(Boolean))].slice(0, 80),
})`)
console.log('页面', snap)
const toolbar = await ev(`(() => [...document.querySelectorAll('.office-host button, .office-reader button')].map(b => ({ text: b.innerText.trim().slice(0, 12), aria: b.getAttribute('aria-label'), title: b.getAttribute('title'), cls: b.className, display: getComputedStyle(b).display })).slice(0, 40))()`)
console.log('按钮', JSON.stringify(toolbar, null, 1))
const scrolls = await ev(`(() => [...document.querySelectorAll('.office-host *')].map(e => ({ cls: typeof e.className === 'string' ? e.className : '', sh: e.scrollHeight, ch: e.clientHeight, sw: e.scrollWidth, cw: e.clientWidth, oy: getComputedStyle(e).overflowY, ox: getComputedStyle(e).overflowX })).filter(x => x.sh > x.ch + 2 || x.sw > x.cw + 2).slice(0, 25))()`)
console.log('滚动容器', JSON.stringify(scrolls, null, 1))
const zoomState = await ev(`(() => {
  const v = document.querySelector('.reader-zoom-viewport')
  const s = document.querySelector('.reader-zoom-surface')
  const z = document.querySelector('.reader-zoom-sizer')
  const f = document.querySelector('.reader-zoom-float')
  const page = document.querySelector('.ofv-pptx-viewer > div[data-slide-index], .ofv-slide, .ofv-ppt-binary-slide')
  return JSON.stringify({
    has: Boolean(v && s), float: f ? getComputedStyle(f).display : 'none',
    view: v ? [v.clientWidth, v.clientHeight, v.scrollWidth, v.scrollHeight] : null,
    surface: s ? [Math.round(s.getBoundingClientRect().width), Math.round(s.getBoundingClientRect().height), s.scrollHeight] : null,
    sizer: z ? [z.style.width, z.style.height] : null,
    page: page ? [page.className, Math.round(page.getBoundingClientRect().width), Math.round(page.getBoundingClientRect().height)] : null,
    label: document.querySelector('.reader-zoom-value')?.innerText || '',
  })
})()`)
console.log('缩放层', zoomState)
const before = JSON.parse(await ev(`(() => {
  const v = document.querySelector('.reader-zoom-viewport'); const r = v.getBoundingClientRect()
  const page = document.querySelector('.ofv-pptx-viewer > div[data-slide-index], .ofv-slide, .ofv-ppt-binary-slide')
  const pr = page.getBoundingClientRect()
  return JSON.stringify({ x: v.scrollLeft, y: v.scrollTop, cx: r.width / 2, cy: r.height / 2, px: (r.left + r.width / 2 - pr.left) / pr.width, py: (r.top + r.height / 2 - pr.top) / pr.height })
})()`))
await ev(`document.querySelector('.reader-zoom-float button[aria-label="放大"]')?.click()`)
await sleep(500)
await ev(`document.querySelector('.reader-zoom-float button[aria-label="放大"]')?.click()`)
await sleep(700)
const after = JSON.parse(await ev(`(() => {
  const v = document.querySelector('.reader-zoom-viewport'); const r = v.getBoundingClientRect()
  const page = document.querySelector('.ofv-pptx-viewer > div[data-slide-index], .ofv-slide, .ofv-ppt-binary-slide')
  const pr = page.getBoundingClientRect()
  return JSON.stringify({ x: v.scrollLeft, y: v.scrollTop, label: document.querySelector('.reader-zoom-value')?.innerText || '', dx: pr.left + ${JSON.stringify(before.px)} * pr.width - (r.left + r.width / 2), dy: pr.top + ${JSON.stringify(before.py)} * pr.height - (r.top + r.height / 2) })
})()`))
console.log('按钮缩放锚点', JSON.stringify({ before, after }))
await cdp.screenshot(join(outDir, '02-ppt-zoom.png'))
await ev(`document.querySelector('.reader-zoom-value')?.click()`)
await sleep(500)
// 双指中点不在屏幕中心
const pinchBefore = JSON.parse(await ev(`(() => {
  const v = document.querySelector('.reader-zoom-viewport'); const r = v.getBoundingClientRect()
  const page = document.querySelector('.ofv-pptx-viewer > div[data-slide-index], .ofv-slide, .ofv-ppt-binary-slide')
  const pr = page.getBoundingClientRect()
  return JSON.stringify({ px: (110 - pr.left) / pr.width, py: (300 - pr.top) / pr.height, viewTop: r.top, pageTop: pr.top, pageH: pr.height })
})()`))
const cdpTouch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
await cdpTouch('touchStart', [{ x: 80, y: 300, id: 1, radiusX: 6, radiusY: 6, force: 1 }, { x: 140, y: 300, id: 2, radiusX: 6, radiusY: 6, force: 1 }])
for (let i = 1; i <= 8; i += 1) {
  await cdpTouch('touchMove', [{ x: 80 - 40 * i / 8, y: 300, id: 1, radiusX: 6, radiusY: 6, force: 1 }, { x: 140 + 40 * i / 8, y: 300, id: 2, radiusX: 6, radiusY: 6, force: 1 }])
  await sleep(20)
}
await cdpTouch('touchEnd', [])
await sleep(500)
const pinchAfter = JSON.parse(await ev(`(() => {
  const v = document.querySelector('.reader-zoom-viewport'); const r = v.getBoundingClientRect()
  const page = document.querySelector('.ofv-pptx-viewer > div[data-slide-index], .ofv-slide, .ofv-ppt-binary-slide')
  const pr = page.getBoundingClientRect()
  return JSON.stringify({ label: document.querySelector('.reader-zoom-value')?.innerText || '', scrollTop: v.scrollTop, scrollLeft: v.scrollLeft, surfaceTransform: getComputedStyle(document.querySelector('.reader-zoom-surface')).transform, pageTop: pr.top, pageLeft: pr.left, pageH: pr.height, dx: pr.left + ${JSON.stringify(pinchBefore.px)} * pr.width - 110, dy: pr.top + ${JSON.stringify(pinchBefore.py)} * pr.height - 300 })
})()`))
console.log('双指缩放锚点', JSON.stringify({ pinchBefore, pinchAfter }))
await cdp.screenshot(join(outDir, '03-ppt-pinch.png'))
console.log('控制台错误', JSON.stringify(errors.slice(0, 8), null, 1))
cdp.close()
launched.child.kill()
preview.kill()
