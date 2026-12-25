#!/usr/bin/env node
/**
 * 导出「像素地图画稿包」到 pack-src/campus-pixel.webp（1.8.2）。
 *
 * 画稿要真实 Canvas 2D 才能画：起 vite dev 打开 tools/pixel-export.html，在无头 Chrome 里跑 buildPixelSource()，
 * 取 toDataURL('image/webp') 落盘。主包不 import lib/pixelArtSource.ts，画稿包传到 zlk-assets/map-packs/ 按需下载。
 * 用法：node scripts/geo/export-pixel-pack.mjs [outPath=pack-src/campus-pixel.webp] [quality=0.94]
 */
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from '../loop/cdp.mjs'

const ROOT = join(import.meta.dirname, '..', '..')
const outPath = join(ROOT, process.argv[2] || 'pack-src/campus-pixel.webp')
const quality = Number(process.argv[3] || 0.94)
const PORT = 4297
const CDP_PORT = 9367
const CHROME = JSON.parse(readFileSync(join(ROOT, 'scripts', 'loop', 'config.json'), 'utf8')).env.CHROME
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if ((await fetch(url)).ok) return true } catch { /* 还没起 */ }
    await sleep(300)
  }
  throw new Error(`vite dev ${url} 没起来`)
}

const vite = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: ROOT, shell: true, stdio: 'ignore', windowsHide: true })
let chrome
try {
  await waitHttp(`http://127.0.0.1:${PORT}/`, 30000)
  chrome = launchChrome({ chromePath: CHROME, port: CDP_PORT, url: 'about:blank', extraArgs: ['--enable-unsafe-swiftshader'] })
  const pageInfo = await waitForPage(CDP_PORT)
  const cdp = await connectCdp(pageInfo.webSocketDebuggerUrl)
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/tools/pixel-export.html` })
    const deadline = Date.now() + 180000
    let state = ''
    while (Date.now() < deadline) {
      await sleep(500)
      state = await cdp.evaluate(`(() => window.__pixelError ? 'error:' + window.__pixelError : (window.__pixelReady ? 'ready ' + window.__pixelCanvas.width + 'x' + window.__pixelCanvas.height + ' ' + window.__pixelMs + 'ms' : 'pending'))()`).catch(() => 'pending')
      if (state.startsWith('ready') || state.startsWith('error')) break
    }
    if (!state.startsWith('ready')) throw new Error(`画稿没画出来：${state}`)
    console.log(state)
    const dataUrl = await cdp.evaluate(`window.__pixelCanvas.toDataURL('image/webp', ${quality})`)
    const mime = String(dataUrl).slice(5, String(dataUrl).indexOf(';'))
    if (mime !== 'image/webp') throw new Error(`浏览器没给 webp，给的是 ${mime}`)
    const bytes = Buffer.from(String(dataUrl).slice(String(dataUrl).indexOf(',') + 1), 'base64')
    mkdirSync(join(outPath, '..'), { recursive: true })
    writeFileSync(outPath, bytes)
    console.log(JSON.stringify({ outPath, mime, bytes: bytes.length }))
  } finally { cdp.close() }
} finally {
  try { chrome?.child?.kill() } catch { /* 已退出 */ }
  try { spawn('taskkill', ['/pid', String(vite.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, shell: true }) } catch { /* 已退出 */ }
}