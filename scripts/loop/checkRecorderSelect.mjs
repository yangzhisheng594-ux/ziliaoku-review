/**
 * 录音页本轮三项验收：红色删除块填满、左滑回弹、长按多选。
 * 用真触摸事件走一遍，截图落在 output/recorder-select。
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const outDir = join(root, 'output/recorder-select')
mkdirSync(outDir, { recursive: true })
const WEB_PORT = 4217
const CDP_PORT = 9357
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
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await sleep(3000)
  const evaluate = async expression => (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value

  // 灌 3 条录音，标题长短不一，方便看左滑和选中态
  await evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('ziliaoku-learning', 2); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
    await new Promise((res, rej) => {
      const tx = db.transaction('recordings', 'readwrite')
      const s = tx.objectStore('recordings')
      const now = Date.now()
      ;[
        ['rec-1', '高等数学 第3章 极限与连续', now - 3600000, 125000],
        ['rec-2', '水域生态学 课堂录音', now - 86400000, 3050000],
        ['rec-3', '英语四级 听力练习', now - 172800000, 480000],
      ].forEach(([id, title, createdAt, durationMs]) => s.put({ id, title, createdAt, durationMs, marks: [], transcript: '测试文稿', lines: [] }))
      tx.oncomplete = res; tx.onerror = () => rej(tx.error)
    })
    db.close()
    return 1
  })()`)

  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/?platform=android` })
  await sleep(3000)
  await evaluate("document.querySelectorAll('.update-notes,.update-modal,.update-toast,.modal-backdrop').forEach(e=>e.remove()); 1")
  await evaluate("(() => { const n=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='录音'); n?.click(); return Boolean(n) })()")
  await sleep(1200)

  const rect = await evaluate(`(() => { const e = document.querySelector('.recorder-swipe'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })()`)
  console.log('REC_RECT:', JSON.stringify(rect))
  if (rect) {
    const cx = Math.round(rect.x + rect.w * 0.55)
    const cy = Math.round(rect.y + rect.h / 2)
    // 左滑：先慢慢拖，再松手
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] })
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - i * 12, y: cy, id: 1 }] })
      await sleep(18)
    }
    await sleep(120)
    let shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(outDir, '01-swipe-open.png'), Buffer.from(shot.data, 'base64'))
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await sleep(450)
    // 长按进多选
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] })
    await sleep(700)
    shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(outDir, '02-select-mode.png'), Buffer.from(shot.data, 'base64'))
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await sleep(300)
    const state = await evaluate(`(() => ({ selecting: Boolean(document.querySelector('.recorder-list.is-selecting')), header: document.querySelector('.recorder-subhead')?.textContent, check: Boolean(document.querySelector('.recorder-select-check.is-on')) }))()`)
    console.log('SELECT_STATE:', JSON.stringify(state))
    // 再点第二条，看多选计数
    if (state?.selecting) {
      const second = await evaluate(`(() => { const e = document.querySelectorAll('.recorder-swipe')[1]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      if (second) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(second.x), y: Math.round(second.y), id: 1 }] })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await sleep(300)
        shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
        writeFileSync(join(outDir, '03-select-two.png'), Buffer.from(shot.data, 'base64'))
        console.log('HEADER:', await evaluate("document.querySelector('.recorder-subhead')?.textContent"))
      }
    }
  }
} finally {
  try { chrome?.kill() } catch { /* ignore */ }
  try { preview.kill() } catch { /* ignore */ }
}
