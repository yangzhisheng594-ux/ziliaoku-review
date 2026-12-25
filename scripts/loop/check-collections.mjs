/**
 * 资料库总目录 / 资料集：浏览器验收。
 * 用法：node scripts/loop/check-collections.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const ROOT = process.cwd()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const outDir = join(ROOT, 'output', 'collections')
mkdirSync(outDir, { recursive: true })
const fixtures = 'C:/Users/yzs/AppData/Local/Temp/cover-fixtures'
const names = ['生态学讲义.pdf', '第一章 生态学.pptx', '本周课表.xlsx', '课堂笔记.txt', '华农简介.docx', '课程资料.zip', '旧版课件.doc']
const files = Object.fromEntries(names.map(name => [name, readFileSync(join(fixtures, name)).toString('base64')]))
const payload = JSON.stringify(files)

async function waitHttp(url, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { try { const r = await fetch(url); if (r.ok) return true } catch {} await sleep(500) }
  throw new Error('preview not ready')
}

async function main() {
  const port = 4214, chromePort = 9363
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, shell: true, stdio: 'ignore' })
  let chrome = null, cdp = null
  try {
    await waitHttp(`http://127.0.0.1:${port}/`)
    const launched = launchChrome({ chromePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', port: chromePort, url: `http://127.0.0.1:${port}/`, width: 420, height: 880 })
    chrome = launched.child
    const page = await waitForPage(chromePort, { timeout: 20000 })
    cdp = await connectCdp(page.webSocketDebuggerUrl)
    await cdp.send('Runtime.enable'); await cdp.send('Page.enable')
    await sleep(1200)
    await cdp.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open('ziliaoku-library', 1); request.onupgradeneeded = () => { const db = request.result; ['documents', 'shelves', 'notes'].forEach(name => { if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' }) }) }; request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
      const shelves = [
        { id: 'shelf-eco', name: '生态学', createdAt: 1 },
        { id: 'shelf-water', name: '水产养殖', createdAt: 2 },
        { id: 'shelf-empty', name: '期末冲刺', createdAt: 3 },
      ]
      const payload = ${payload}
      const names = Object.keys(payload)
      const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0))
      await new Promise((resolve, reject) => { const tx = db.transaction('shelves', 'readwrite'); const s = tx.objectStore('shelves'); s.clear(); shelves.forEach(x => s.put(x)); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error) })
      await new Promise((resolve, reject) => { const tx = db.transaction('documents', 'readwrite'); const s = tx.objectStore('documents'); names.forEach((name, i) => s.put({ id: 'collection-demo-' + i, name, extension: name.split('.').pop().toLowerCase(), size: decode(payload[name]).length, hash: 'h' + i, importedAt: Date.now() - i * 1000, lastReadAt: null, progress: 0, shelfIds: i < 2 ? ['shelf-eco'] : i < 3 ? ['shelf-water'] : [], course: i < 2 ? '生态学' : i < 3 ? '水产养殖' : '个人资料', deletedAt: null, starredAt: null, pinnedAt: null, blob: new Blob([decode(payload[name])], { type: 'application/octet-stream' }), cover: null })); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error) })
      return true
    })()`)
    await cdp.send('Page.reload')
    await sleep(1800)
    const clickText = async text => cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(text)} || x.getAttribute('aria-label') === ${JSON.stringify(text)}); if (b) b.click(); return Boolean(b) })()`)
    await clickText('知道了').catch(() => false)
    await sleep(900)
    console.log('DOCS_TAB:', await clickText('资料库'))
    await sleep(8000)
    const all = await cdp.evaluate(`({ master: document.querySelector('.library-collections-master')?.innerText, branches: [...document.querySelectorAll('.library-collections-branch')].map(x => x.innerText), docs: [...document.querySelectorAll('.document-tile')].length, covers: [...document.querySelectorAll('.document-cover')].map(x => ({ real: x.classList.contains('has-real-cover'), img: Boolean(x.querySelector('img')), title: x.querySelector('.cover-title')?.textContent || '' })), errors: window.__errs || [] })`)
    console.log('ALL:', JSON.stringify(all))
    await cdp.screenshot(join(outDir, '01-all.png'))

    console.log('OPEN_ECO:', await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('.library-collections-branch')].find(x => x.textContent.includes('生态学')); b?.click(); return Boolean(b) })()`))
    await sleep(900)
    const inside = await cdp.evaluate(`({ master: document.querySelector('.library-collections-master')?.innerText, inside: document.querySelector('.library-collections-inside')?.innerText, docs: [...document.querySelectorAll('.document-tile')].map(x => x.innerText) })`)
    console.log('INSIDE:', JSON.stringify(inside))
    await cdp.screenshot(join(outDir, '02-inside.png'))

    console.log('OPEN_PICKER:', await clickText('添加资料'))
    await sleep(700)
    const picker = await cdp.evaluate(`({ title: document.querySelector('.library-collection-picker-head')?.innerText, count: [...document.querySelectorAll('.library-collection-pick')].length, picks: [...document.querySelectorAll('.library-collection-pick')].map(x => x.innerText) })`)
    console.log('PICKER:', JSON.stringify(picker))
    await cdp.screenshot(join(outDir, '03-picker.png'))

    const first = await cdp.evaluate(`(() => { const b = document.querySelector('.library-collection-pick'); b?.click(); return Boolean(b) })()`)
    await sleep(250)
    const add = await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('.library-collection-picker-foot button')].find(x => x.textContent.includes('加入')); b?.click(); return b?.textContent })()`)
    console.log('PICK_FIRST:', first, 'ADD:', add)
    await sleep(1500)
    const after = await cdp.evaluate(`({ master: document.querySelector('.library-collections-master')?.innerText, inside: document.querySelector('.library-collections-inside')?.innerText, docs: [...document.querySelectorAll('.document-tile')].length })`)
    console.log('AFTER:', JSON.stringify(after))
    await cdp.screenshot(join(outDir, '04-after-add.png'))

    console.log('BACK:', await clickText('全部资料'))
    await sleep(700)
    await clickText('新建').catch(() => false)
    await sleep(500)
    const modal = await cdp.evaluate(`({ heading: document.querySelector('.modal h2')?.textContent, placeholder: document.querySelector('.modal input')?.getAttribute('placeholder') })`)
    console.log('MODAL:', JSON.stringify(modal))
    await cdp.screenshot(join(outDir, '05-new-collection.png'))
    const created = await cdp.evaluate(`(() => {
      const input = document.querySelector('.modal input')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, '测试资料集')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      const button = [...document.querySelectorAll('.modal button')].find(x => x.textContent.includes('创建资料集'))
      button?.click()
      return Boolean(button)
    })()`)
    await sleep(1200)
    const branchesAfter = await cdp.evaluate(`[...document.querySelectorAll('.library-collections-branch')].map(x => x.innerText)`)
    console.log('CREATE:', created, JSON.stringify(branchesAfter))
    await cdp.screenshot(join(outDir, '06-created.png'))
  } finally {
    try { cdp?.close() } catch {}
    try { chrome?.kill() } catch {}
    try { preview.kill() } catch {}
  }
}
main().catch(error => { console.error(error); process.exit(1) })
