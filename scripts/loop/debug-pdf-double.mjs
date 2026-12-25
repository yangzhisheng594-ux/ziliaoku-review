// 2026-12-14 整理：同一件事的多版脚本合并为一个入口，逻辑原样保留。
// 用法：node scripts/loop/debug-pdf-double.mjs <mode>
//   mode: a / b（默认 all，按顺序全跑）
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const requestedMode = (process.argv[2] || 'all').toLowerCase()
const MODES = {
  a: runDoubleA,
  b: runDoubleB
}

if (requestedMode === 'all') {
  for (const [name, fn] of Object.entries(MODES)) {
    console.log('--- ' + name + ' ---')
    await fn()
  }
} else if (MODES[requestedMode]) {
  await MODES[requestedMode]()
} else {
  console.error('未知模式：' + requestedMode + '，可选：a / b')
  process.exit(1)
}

async function runDoubleA() {
/** 复现：双页放大后页面贴顶 / 被裁。量 stage 滚动、padding、页面框实际尺寸。 */

const ROOT = process.cwd()
const outDir = join(ROOT, 'output', 'pdf-double')
mkdirSync(outDir, { recursive: true })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function makePdf(pages = 4) {
  const objects = []
  const pageIds = []
  const add = body => { objects.push(body); return objects.length }
  const catalog = add('')
  const pagesId = add('')
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  for (let index = 1; index <= pages; index += 1) {
    const lines = Array.from({ length: 30 }, (_, i) => `BT /F1 12 Tf 60 ${800 - i * 25} Td (PAGE ${index} LINE ${i + 1} --- --- --- ---) Tj ET`).join('\n')
    const contentId = add(`<< /Length ${Buffer.byteLength(lines)} >>\nstream\n${lines}\nendstream`)
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`))
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pages} >>`
  let pdf = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((body, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${body}\nendobj\n` })
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  offsets.forEach(offset => { pdf += `${String(offset).padStart(10, '0')} 00000 n \n` })
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

const probe = `JSON.stringify((() => {
  const stage = document.querySelector('.pdf-stage')
  const spread = document.querySelector('.pdf-spread')
  const cs = stage ? getComputedStyle(stage) : null
  const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), sh: el.scrollHeight, oh: el.offsetHeight } }
  return {
    mode: document.querySelector('.pdf-reader')?.className || '',
    stage: stage ? { st: stage.scrollTop, sl: stage.scrollLeft, ch: stage.clientHeight, sh: stage.scrollHeight, cw: stage.clientWidth, sw: stage.scrollWidth, pt: cs.paddingTop, pb: cs.paddingBottom } : null,
    spread: box(spread),
    spreads: spread ? getComputedStyle(spread).alignItems : '',
    pages: [...document.querySelectorAll('.pdf-spread .pdf-page-wrap')].map(box),
    canvases: [...document.querySelectorAll('.pdf-spread canvas')].map(el => ({ box: box(el), attrW: el.width, attrH: el.height, cssW: el.style.width, cssH: el.style.height })),
    zoom: document.querySelector('.pdf-zoom-float-value')?.textContent?.trim() || ''
  }
})())`

const runProbe = async label => {
  const res = await cdp.send('Runtime.evaluate', { expression: probe, returnByValue: true, awaitPromise: true })
  console.log(label, JSON.stringify(res.exceptionDetails ? { error: res.exceptionDetails.exception?.description } : res.result.value))
}

async function main() {
  const port = 4236
  const chromePort = 9386
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, shell: true, stdio: 'ignore' })
  let chrome = null
  let cdp = null
  try {
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break } catch { /* 启动中 */ }
      await sleep(500)
    }
    chrome = launchChrome({ chromePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', port: chromePort, url: `http://127.0.0.1:${port}/?platform=android`, width: 390, height: 844 }).child
    const page = await waitForPage(chromePort, { timeout: 20000 })
    cdp = await connectCdp(page.webSocketDebuggerUrl)
    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await sleep(1200)
    await cdp.evaluate(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === '知道了')?.click()`)
    await sleep(600)
    const pdf = makePdf(4)
    await cdp.evaluate(`(() => {
      const input = document.querySelector('input[type=file]')
      const binary = atob(${JSON.stringify(pdf.toString('base64'))})
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
      const transfer = new DataTransfer()
      transfer.items.add(new File([bytes], '双页贴顶测试.pdf', { type: 'application/pdf' }))
      input.files = transfer.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    })()`)
    await sleep(2500)
    await cdp.evaluate(`document.querySelector('.import-confirm-modal .button-primary')?.click()`)
    await sleep(3000)
    await cdp.evaluate(`[...document.querySelectorAll('.document-tile')].find(item => /双页贴顶测试/.test(item.innerText))?.click()`)
    await sleep(4500)
    await cdp.evaluate(`[...document.querySelectorAll('.pdf-mode-switch button')].find(b => b.textContent.trim() === '双页')?.click()`)
    await sleep(1500)
    console.log('双页 100%', await cdp.evaluate(probe))
    await cdp.screenshot(join(outDir, 'double-100.png'))

    await cdp.evaluate(`document.querySelector('.pdf-zoom-float button[aria-label="放大"]')?.click()`)
    await sleep(300)
    await cdp.evaluate(`document.querySelector('.pdf-zoom-float button[aria-label="放大"]')?.click()`)
    await sleep(900)
    console.log('双页 120%', await cdp.evaluate(probe))
    await cdp.screenshot(join(outDir, 'double-120.png'))

    await cdp.evaluate(`document.querySelector('.pdf-zoom-float-value')?.click()`)
    await sleep(700)
    await cdp.evaluate(`document.querySelector('.pdf-page-nav .pdf-page-step:last-of-type')?.click()`)
    await sleep(1200)
    console.log('双页第2屏 100%', await cdp.evaluate(probe))
    await cdp.screenshot(join(outDir, 'double-spread.png'))

    await cdp.evaluate(`[...document.querySelectorAll('.pdf-mode-switch button')].find(b => b.textContent.trim() === '单页')?.click()`)
    await sleep(1200)
    console.log('单页 120%', await cdp.evaluate(probe))
    await cdp.screenshot(join(outDir, 'single-120.png'))
  } finally {
    cdp?.close?.()
    try { chrome?.kill() } catch { /* ignore */ }
    try { preview.kill() } catch { /* ignore */ }
  }
}

main().catch(error => { console.error(error); process.exit(1) })
}

async function runDoubleB() {

const ROOT = process.cwd()
const OUT = join(ROOT, 'output', 'hitl-view')
mkdirSync(OUT, { recursive: true })
const sleep = ms => new Promise(r => setTimeout(r, ms))

function makePdf(pages) {
  const objects = []
  const add = body => { objects.push(body); return objects.length }
  const catalog = add('')
  const pagesId = add('')
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const pageIds = []
  for (let index = 1; index <= pages; index += 1) {
    const lines = Array.from({ length: 34 }, (_, i) => `BT /F1 11 Tf 48 ${800 - i * 22} Td (PAGE ${index}  LINE ${i + 1}  --- 视图回归---) Tj ET`).join('\n')
    const contentId = add(`<< /Length ${Buffer.byteLength(lines)} >>\nstream\n${lines}\nendstream`)
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`))
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pages} >>`
  let pdf = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((body, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${body}\nendobj\n` })
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  offsets.forEach(o => { pdf += `${String(o).padStart(10, '0')} 00000 n \n` })
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4252', '--strictPort'], { cwd: ROOT, shell: true, stdio: 'ignore' })
const chrome = launchChrome({ chromePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', port: 9402, url: 'http://127.0.0.1:4252/?platform=android', width: 390, height: 844 })
let cdp
try {
  for (let i = 0; i < 60; i += 1) { try { if ((await fetch('http://127.0.0.1:4252/')).ok) break } catch { /* wait */ } await sleep(400) }
  const page = await waitForPage(9402, { timeout: 20000 })
  cdp = await connectCdp(page.webSocketDebuggerUrl)
  await cdp.send('Runtime.enable'); await cdp.send('Page.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 })
  await sleep(1200)
  await cdp.evaluate(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === '知道了')?.click()`)
  await sleep(600)
  const pdfPath = join(OUT, 'fixture-view.pdf')
  writeFileSync(pdfPath, makePdf(5))
  const buffer = makePdf(5)
  await cdp.evaluate(`(() => {
    const input = document.querySelector('input[type=file]')
    const binary = atob(${JSON.stringify(buffer.toString('base64'))})
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], 'debug-double.pdf', { type: 'application/pdf' }))
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await sleep(2500)
  await cdp.evaluate(`document.querySelector('.import-confirm-modal .button-primary')?.click()`)
  await sleep(3500)
  await cdp.evaluate(`window.__ZLK_PDF_TRACE = []`)
  await cdp.evaluate(`[...document.querySelectorAll('.document-tile')].find(i => i.innerText.includes('debug-double'))?.click()`)
  await sleep(4000)
  await cdp.evaluate(`[...document.querySelectorAll('.pdf-mode-switch button')].find(b => b.textContent.trim() === '双页')?.click()`)
  await sleep(1200)
  await cdp.evaluate(`document.querySelector('.pdf-zoom-float-value')?.click()`); await sleep(400)
  for (let i = 0; i < 10; i += 1) { await cdp.evaluate(`document.querySelector('.pdf-zoom-float button[aria-label="放大"]')?.click()`); await sleep(120) }
  await sleep(2500)

  const dump = async tag => {
    const info = await cdp.evaluate(`JSON.stringify((() => {
      const stage = document.querySelector('.pdf-stage')
      const canvases = [...document.querySelectorAll('canvas')].map(c => {
        const r = c.getBoundingClientRect()
        let ink = 0, total = 0
        try {
          const ctx = c.getContext('2d')
          const d = ctx.getImageData(0, 0, c.width, c.height).data
          for (let i = 0; i < d.length; i += 400) { total += 1; if (d[i] < 240 || d[i + 1] < 240 || d[i + 2] < 240) ink += 1 }
        } catch (error) { return { x: r.x, y: r.y, w: r.width, h: r.height, bitmap: [c.width, c.height], error: String(error) } }
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bitmap: [c.width, c.height], css: c.style.width, ink: +(ink / Math.max(1, total)).toFixed(3) }
      })
      return { sl: stage?.scrollLeft, st: stage?.scrollTop, sw: stage?.scrollWidth, sh: stage?.scrollHeight, cw: stage?.clientWidth, canvases,
        under: [[100, 400], [300, 400]].map(([x, y]) => { const el = document.elementFromPoint(x, y); return el ? el.tagName + '.' + el.className : 'none' }),
        bbox: (() => {
          const c = document.querySelector('canvas'); if (!c) return null
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
          let minX = c.width, maxX = -1, minY = c.height, maxY = -1
          for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) {
            const i = (y * c.width + x) * 4
            if (d[i] < 240 || d[i + 1] < 240 || d[i + 2] < 240) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y }
          }
          return { minX, maxX, minY, maxY, bitmap: [c.width, c.height] }
        })(),
        first: (() => {
          const wrap = document.querySelector('.pdf-page-wrap')
          const canvas = wrap?.querySelector('canvas')
          if (!wrap || !canvas) return null
          const cs = getComputedStyle(canvas); const ws = getComputedStyle(wrap)
          return { wrap: { x: Math.round(wrap.getBoundingClientRect().x), w: Math.round(wrap.getBoundingClientRect().width), overflow: ws.overflow, transform: ws.transform, position: ws.position }, canvas: { offsetLeft: canvas.offsetLeft, offsetTop: canvas.offsetTop, position: cs.position, transform: cs.transform, opacity: cs.opacity, clipPath: cs.clipPath, left: cs.left, top: cs.top, display: cs.display, visibility: cs.visibility } }
        })() }
    })())`)
    console.log(tag, info)
    await cdp.screenshot(join(OUT, `debug-${tag}.png`))
  }
  await dump('sl190')
  await cdp.evaluate(`document.querySelector('.pdf-stage').scrollLeft = 0`); await sleep(600)
  await dump('sl0')
  await cdp.evaluate(`document.querySelector('.pdf-stage').scrollLeft = 300`); await sleep(600)
  await dump('sl300')
  console.log('trace', await cdp.evaluate(`JSON.stringify(window.__ZLK_PDF_TRACE || [])`))
} finally {
  try { await cdp?.send('Browser.close') } catch { /* ignore */ }
  chrome.child.kill()
  preview.kill()
}
}


