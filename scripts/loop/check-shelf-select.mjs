/** 书架多选：长按 -> 多选必须留在书架，不能跳到资料库；全选/删除只在当前页生效。 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const ROOT = process.cwd()
const outDir = join(ROOT, 'output', 'shelf-select')
mkdirSync(outDir, { recursive: true })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function main() {
  const port = 4226
  const chromePort = 9376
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
    cdp.on('Page.javascriptDialogOpening', () => { void cdp.send('Page.handleJavaScriptDialog', { accept: true }) })
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
    await sleep(900)
    await cdp.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open('ziliaoku-library', 1); request.onupgradeneeded = () => { const db = request.result; ['documents', 'shelves', 'notes'].forEach(name => { if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' }) }) }; request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
      const names = ['书架多选一.pdf', '书架多选二.pdf', '书架多选三.pdf']
      await new Promise((resolve, reject) => { const tx = db.transaction('documents', 'readwrite'); const store = tx.objectStore('documents'); store.clear(); names.forEach((name, i) => store.put({ id: 'shelf-select-' + i, name, extension: 'pdf', size: 1024 + i, hash: 'shelf-select-' + i, importedAt: Date.now() - i * 1000, lastReadAt: null, progress: 0, shelfIds: [], course: '', deletedAt: null, starredAt: null, pinnedAt: null, blob: new Blob(['x'], { type: 'application/pdf' }), cover: null })); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error) })
      return true
    })()`)
    await cdp.send('Page.reload')
    await sleep(2200)
    await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '知道了'); if (b) b.click(); return true })()`)
    await sleep(500)

    const tile = await cdp.evaluate(`(() => { const b = document.querySelector('.document-tile-wrap .tile-more'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
    if (!tile) throw new Error('书架没有资料卡片菜单按钮')
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tile.x, y: tile.y, id: 1, radiusX: 10, radiusY: 10, force: 1 }] })
    await sleep(80)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    const menu = await cdp.evaluate(`Boolean(document.querySelector('.context-menu'))`)
    if (!menu) throw new Error('长按没有打开菜单')
    await sleep(350)
    const clicked = await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('.context-menu button')].find(x => x.textContent.includes('多选')); b?.click(); return Boolean(b) })()`)
    if (!clicked) throw new Error('菜单里没有多选')
    await sleep(500)
    const state = await cdp.evaluate(`(() => ({
      home: Boolean(document.querySelector('.weread-home')),
      documents: Boolean(document.querySelector('.documents-shelf')),
      bar: document.querySelector('.select-action-bar')?.textContent || '',
      check: document.querySelectorAll('.document-tile-wrap.is-selected').length
    }))()`)
    await cdp.screenshot(join(outDir, '01-shelf-selecting.png'))
    if (!state.home || state.documents || !state.bar.includes('已选 1 份')) throw new Error(`多选跑错页面：${JSON.stringify(state)}`)

    await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('.select-action-bar button')].find(x => x.textContent.trim() === '全选'); b?.click(); return Boolean(b) })()`)
    await sleep(300)
    const all = await cdp.evaluate(`document.querySelector('.select-action-bar')?.textContent || ''`)
    if (!all.includes('已选 3 份')) throw new Error(`全选数量不对：${all}`)
    await cdp.screenshot(join(outDir, '02-shelf-all.png'))

    await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('.select-action-bar button')].find(x => x.textContent.includes('删除')); b?.click(); return Boolean(b) })()`)
    await sleep(900)
    const after = await cdp.evaluate(`(() => ({ home: Boolean(document.querySelector('.weread-home')), documents: Boolean(document.querySelector('.documents-shelf')), empty: Boolean(document.querySelector('.weread-empty')), cards: document.querySelectorAll('.weread-book-grid .document-tile').length, bar: Boolean(document.querySelector('.select-action-bar')) }))()`)
    await cdp.screenshot(join(outDir, '03-shelf-deleted.png'))
    if (!after.home || after.documents || !after.empty || after.cards !== 0 || after.bar) throw new Error(`删除后状态不对：${JSON.stringify(after)}`)
    console.log('PASS 书架多选留在书架，全选/删除正常', JSON.stringify({ state, all, after }))
  } finally {
    cdp?.close?.()
    try { chrome?.kill() } catch { /* ignore */ }
    try { preview.kill() } catch { /* ignore */ }
  }
}

main().catch(error => { console.error(error); process.exit(1) })
