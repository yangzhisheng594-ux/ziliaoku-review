// 2026-12-14 整理：同一件事的多版脚本合并为一个入口，逻辑原样保留。
// 用法：node scripts/loop/check-covers.mjs <mode>
//   mode: base / pref / polish（默认 all，按顺序全跑）
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const requestedMode = (process.argv[2] || 'all').toLowerCase()
const MODES = {
  base: runCoversBase,
  pref: runCoversPref,
  polish: runCoversPolish
}

if (requestedMode === 'all') {
  for (const [name, fn] of Object.entries(MODES)) {
    console.log('--- ' + name + ' ---')
    await fn()
  }
} else if (MODES[requestedMode]) {
  await MODES[requestedMode]()
} else {
  console.error('未知模式：' + requestedMode + '，可选：base / pref / polish')
  process.exit(1)
}

async function runCoversBase() {

const ROOT = process.cwd()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const outDir = join(ROOT, 'output', 'covers')
const fixtures = 'C:/Users/yzs/AppData/Local/Temp/cover-fixtures'
const names = ['华农简介.docx', '第一章 生态学.pptx', '本周课表.xlsx', '课堂笔记.txt', '生态学讲义.pdf', '课程资料.zip', '旧版课件.doc']
const files = Object.fromEntries(names.map(name => [name, readFileSync(join(fixtures, name)).toString('base64')]))
const payload = JSON.stringify(files)

async function waitHttp(url, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { try { const r = await fetch(url); if (r.ok) return true } catch {} await sleep(500) }
  throw new Error('preview not ready')
}

async function main() {
  mkdirSync(outDir, { recursive: true })
  const port = 4212, chromePort = 9361
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, shell: true, stdio: 'ignore' })
  let chrome = null, cdp = null
  try {
    await waitHttp(`http://127.0.0.1:${port}/`)
    const launched = launchChrome({ chromePath: process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', port: chromePort, url: `http://127.0.0.1:${port}/`, width: 420, height: 880 })
    chrome = launched.child
    const page = await waitForPage(chromePort, { timeout: 20000 })
    cdp = await connectCdp(page.webSocketDebuggerUrl)
    await cdp.send('Runtime.enable'); await cdp.send('Page.enable')
    await sleep(1200)
    await cdp.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open('ziliaoku-library', 1); request.onupgradeneeded = () => { const db = request.result; ['documents', 'shelves', 'notes'].forEach(name => { if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' }) }) }; request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
      const payload = ${payload}
      const names = Object.keys(payload)
      const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0))
      await new Promise((resolve, reject) => {
        const tx = db.transaction('documents', 'readwrite')
        const store = tx.objectStore('documents')
        store.clear()
        names.forEach((name, index) => {
          const extension = name.split('.').pop().toLowerCase()
          store.put({ id: 'cover-demo-' + index, name, extension, size: decode(payload[name]).length, hash: 'cover-demo-' + index, importedAt: Date.now() - index * 1000, lastReadAt: null, progress: 0, shelfIds: [], course: '', deletedAt: null, starredAt: null, pinnedAt: null, blob: new Blob([decode(payload[name])], { type: 'application/octet-stream' }), cover: null })
        })
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error)
      })
      return true
    })()`)
    await cdp.send('Page.reload')
    await sleep(1500)
    const clickText = text => cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(text)} || x.getAttribute('aria-label') === ${JSON.stringify(text)}); if (b) b.click(); return Boolean(b) })()`)
    await clickText('知道了').catch(() => false)
    await sleep(8000)
    const result = await cdp.evaluate(`({ covers: [...document.querySelectorAll('.document-cover')].map(x => ({ real: x.classList.contains('has-real-cover'), img: x.querySelector('img')?.src?.slice(0, 30) || '', title: x.querySelector('.cover-title')?.textContent || '' })), errors: window.__errs || [] })`)
    console.log(JSON.stringify(result, null, 2))
    await cdp.screenshot(join(outDir, '01-home.png'))
    await cdp.evaluate(`window.scrollTo(0, document.body.scrollHeight)`)
    await sleep(800)
    await cdp.screenshot(join(outDir, '02-bottom.png'))
  } finally {
    try { cdp?.close() } catch {}
    try { chrome?.kill() } catch {}
    try { preview.kill() } catch {}
  }
}
main().catch(error => { console.error(error); process.exit(1) })
}

async function runCoversPref() {
/** 封面预加载开关：设置页切换 → 资料库真实封面立即收起 / 恢复。 */

const ROOT = process.cwd()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const outDir = join(ROOT, 'output', 'cover-pref')
mkdirSync(outDir, { recursive: true })
const fixtures = 'C:/Users/yzs/AppData/Local/Temp/cover-fixtures'
const names = ['生态学讲义.pdf', '第一章 生态学.pptx', '课堂笔记.txt']
const files = Object.fromEntries(names.map(name => [name, readFileSync(join(fixtures, name)).toString('base64')]))
const payload = JSON.stringify(files)

async function waitHttp(url, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { try { const r = await fetch(url); if (r.ok) return true } catch {} await sleep(500) }
  throw new Error('preview not ready')
}

async function main() {
  const port = 4222, chromePort = 9371
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, shell: true, stdio: 'ignore' })
  let chrome = null, cdp = null
  try {
    await waitHttp(`http://127.0.0.1:${port}/`)
    const launched = launchChrome({ chromePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', port: chromePort, url: `http://127.0.0.1:${port}/`, width: 420, height: 880 })
    chrome = launched.child
    const page = await waitForPage(chromePort, { timeout: 20000 })
    cdp = await connectCdp(page.webSocketDebuggerUrl)
    await cdp.send('Runtime.enable'); await cdp.send('Page.enable')
    await sleep(1000)
    await cdp.evaluate(`(async () => {
      localStorage.removeItem('ziliaoku-cover-preload-v1')
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open('ziliaoku-library', 1); request.onupgradeneeded = () => { const db = request.result; ['documents', 'shelves', 'notes'].forEach(name => { if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' }) }) }; request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
      const payload = ${payload}
      const names = Object.keys(payload)
      const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0))
      await new Promise((resolve, reject) => { const tx = db.transaction('documents', 'readwrite'); const s = tx.objectStore('documents'); s.clear(); names.forEach((name, i) => s.put({ id: 'pref-demo-' + i, name, extension: name.split('.').pop().toLowerCase(), size: decode(payload[name]).length, hash: 'p' + i, importedAt: Date.now() - i * 1000, lastReadAt: null, progress: 0, shelfIds: [], course: '生态学', deletedAt: null, starredAt: null, pinnedAt: null, blob: new Blob([decode(payload[name])], { type: 'application/octet-stream' }), cover: null })); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error) })
      return true
    })()`)
    await cdp.send('Page.reload')
    await sleep(1800)
    const clickText = async text => cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(text)} || x.getAttribute('aria-label') === ${JSON.stringify(text)}); if (b) b.click(); return Boolean(b) })()`)
    await clickText('知道了').catch(() => false)
    await sleep(600)
    await clickText('资料库')
    await sleep(7000)
    const on = await cdp.evaluate(`({ real: document.querySelectorAll('.document-cover.has-real-cover').length, designed: document.querySelectorAll('.document-cover:not(.has-real-cover)').length, font: getComputedStyle(document.querySelector('.library-collections-copy strong')).fontFamily, size: getComputedStyle(document.querySelector('.library-collections-copy strong')).fontSize, weight: getComputedStyle(document.querySelector('.library-collections-copy strong')).fontWeight, branchFont: getComputedStyle(document.querySelector('.library-collections-branch-art b')).fontFamily, fontReady: document.fonts.check('600 28px MiSans', '真'), master: document.querySelector('.library-collections-copy')?.innerText })`)
    console.log('ON:', JSON.stringify(on))
    await cdp.screenshot(join(outDir, '01-before.png'))

    await clickText('我')
    await sleep(500)
    await cdp.evaluate(`document.querySelector('[aria-label="设置"]')?.click()`)
    await sleep(600)
    await cdp.screenshot(join(outDir, '02-settings.png'))
    const setting = await cdp.evaluate(`({ title: document.querySelector('.settings-page')?.innerText.slice(0, 220), hasCover: document.body.innerText.includes('预加载封面'), switchOn: document.querySelector('[aria-label="预加载封面"]')?.getAttribute('aria-checked') })`)
    console.log('SETTING:', JSON.stringify(setting))
    await cdp.evaluate(`document.querySelector('[aria-label="预加载封面"]')?.click()`)
    await sleep(900)
    const off = await cdp.evaluate(`({ stored: localStorage.getItem('ziliaoku-cover-preload-v1'), switchOn: document.querySelector('[aria-label="预加载封面"]')?.getAttribute('aria-checked') })`)
    console.log('OFF_TOGGLE:', JSON.stringify(off))
    await cdp.evaluate(`window.dispatchEvent(new CustomEvent('zlk-goto', { detail: 'documents' }))`)
    await sleep(900)
    const afterOff = await cdp.evaluate(`({ real: document.querySelectorAll('.document-cover.has-real-cover').length, designed: document.querySelectorAll('.document-cover:not(.has-real-cover)').length, html: document.querySelector('.document-cover:not(.has-real-cover)')?.innerHTML.slice(0, 260), title: (() => { const el=document.querySelector('.document-cover:not(.has-real-cover) .cover-title'); if(!el) return null; const r=el.getBoundingClientRect(); const s=getComputedStyle(el); return {text:el.textContent,color:s.color,display:s.display,fontSize:s.fontSize,paddingTop:s.paddingTop,rect:{x:r.x,y:r.y,w:r.width,h:r.height}} })() })`)
    console.log('AFTER_OFF:', JSON.stringify(afterOff))
    await cdp.screenshot(join(outDir, '03-covered-off.png'))
    await cdp.evaluate(`window.dispatchEvent(new CustomEvent('zlk-goto', { detail: 'home' }))`)
    await sleep(400)
    await clickText('我')
    await sleep(400)
    await cdp.evaluate(`document.querySelector('[aria-label="设置"]')?.click()`)
    await sleep(400)
    await cdp.evaluate(`document.querySelector('[aria-label="预加载封面"]')?.click()`)
    await sleep(800)
    await cdp.evaluate(`window.dispatchEvent(new CustomEvent('zlk-goto', { detail: 'documents' }))`)
    await sleep(1200)
    const backOn = await cdp.evaluate(`({ real: document.querySelectorAll('.document-cover.has-real-cover').length, designed: document.querySelectorAll('.document-cover:not(.has-real-cover)').length, errors: window.__errs || [] })`)
    console.log('BACK_ON:', JSON.stringify(backOn))
    await cdp.screenshot(join(outDir, '04-back-on.png'))
    await cdp.evaluate(`window.dispatchEvent(new CustomEvent('zlk-goto', { detail: 'home' }))`)
    await sleep(900)
    await cdp.screenshot(join(outDir, '05-home.png'))
    await clickText('我')
    await sleep(800)
    await cdp.screenshot(join(outDir, '06-me.png'))
    await cdp.evaluate(`window.dispatchEvent(new CustomEvent('zlk-goto', { detail: 'quiz' }))`)
    await sleep(900)
    const quizOn = await cdp.evaluate(`({ img: document.querySelectorAll('.paper-doc-art > img').length, fallback: document.querySelectorAll('.paper-doc-art-fallback').length })`)
    console.log('QUIZ_ON:', JSON.stringify(quizOn))
    await cdp.screenshot(join(outDir, '07-quiz-on.png'))
    await cdp.evaluate(`window.dispatchEvent(new CustomEvent('zlk-goto', { detail: 'home' }))`)
    await sleep(300)
    await clickText('我')
    await sleep(300)
    await cdp.evaluate(`document.querySelector('[aria-label="设置"]')?.click()`)
    await sleep(300)
    await cdp.evaluate(`document.querySelector('[aria-label="预加载封面"]')?.click()`)
    await sleep(600)
    await cdp.evaluate(`window.dispatchEvent(new CustomEvent('zlk-goto', { detail: 'quiz' }))`)
    await sleep(900)
    const quizOff = await cdp.evaluate(`({ img: document.querySelectorAll('.paper-doc-art > img').length, fallback: document.querySelectorAll('.paper-doc-art-fallback').length })`)
    console.log('QUIZ_OFF:', JSON.stringify(quizOff))
    await cdp.screenshot(join(outDir, '08-quiz-off.png'))
    await cdp.evaluate(`localStorage.removeItem('ziliaoku-cover-preload-v1')`)
  } finally {
    if (cdp) cdp.close()
    if (chrome) chrome.kill()
    preview.kill()
  }
}

main().catch(error => { console.error(error); process.exit(1) })
}

async function runCoversPolish() {
/** 设计封面视觉检查：长文件名下书名与水印不能重叠。 */

const ROOT = process.cwd()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const outDir = join(ROOT, 'output', 'cover-polish')
mkdirSync(outDir, { recursive: true })

const names = [
  'kb', '华农简介green.pptx', 'Screenshot_2026-12-11-05-57-38.png',
  '水产学院学生工作办公室关于助管招募的通知.docx',
  '华农水域生态学结课试卷答案2026 Fall.pdf',
  '华农水域生态学A卷2026 - 2027-01.docx',
  'zlk-smoke.png', 'Screenshot_2026-12-09-00-41-22.png', '杨雯雯-简历.docx'
]

async function waitHttp(url, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { try { const r = await fetch(url); if (r.ok) return true } catch {} await sleep(500) }
  throw new Error('preview not ready')
}

async function main() {
  const port = 4223, chromePort = 9373
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, shell: true, stdio: 'ignore' })
  let chrome = null, cdp = null
  try {
    await waitHttp(`http://127.0.0.1:${port}/`)
    chrome = launchChrome({ chromePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', port: chromePort, url: `http://127.0.0.1:${port}/`, width: 420, height: 880 }).child
    const page = await waitForPage(chromePort, { timeout: 20000 })
    cdp = await connectCdp(page.webSocketDebuggerUrl)
    await cdp.send('Runtime.enable'); await cdp.send('Page.enable')
    await sleep(900)
    await cdp.evaluate(`(async () => {
      localStorage.setItem('ziliaoku-cover-preload-v1', 'off')
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open('ziliaoku-library', 1); request.onupgradeneeded = () => { const db = request.result; ['documents', 'shelves', 'notes'].forEach(name => { if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' }) }) }; request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
      const names = ${JSON.stringify(names)}
      await new Promise((resolve, reject) => { const tx = db.transaction('documents', 'readwrite'); const s = tx.objectStore('documents'); s.clear(); names.forEach((name, i) => s.put({ id: 'polish-' + i, name, extension: name.split('.').pop().toLowerCase(), size: 1024 + i, hash: 'polish-' + i, importedAt: Date.now() - i * 1000, lastReadAt: null, progress: i === 3 ? 42 : 0, shelfIds: [], course: i < 3 ? '' : '动物生理学实验', deletedAt: null, starredAt: null, pinnedAt: null, blob: new Blob(['x'], { type: 'application/octet-stream' }), cover: null })); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error) })
      return true
    })()`)
    await cdp.send('Page.reload')
    await sleep(1800)
    await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '知道了'); if (b) b.click(); return true })()`)
    await sleep(500)
    await cdp.screenshot(join(outDir, '01-home.png'))
    const geometry = await cdp.evaluate(`([...document.querySelectorAll('.document-cover:not(.has-real-cover)')].slice(0, 9).map(c => { const t = c.querySelector('.cover-title')?.getBoundingClientRect(); const w = c.querySelector('.designed-cover-mark')?.getBoundingClientRect(); return { title: c.querySelector('.cover-title')?.textContent, titleRect: t && {x:t.x,y:t.y,w:t.width,h:t.height,b:t.bottom}, markRect: w && {x:w.x,y:w.y,w:w.width,h:w.height,t:w.top}, overlap: Boolean(t && w && !(t.bottom <= w.top || w.bottom <= t.top)) } }))`)
    console.log('GEOMETRY:', JSON.stringify(geometry, null, 2))
    await cdp.evaluate(`window.dispatchEvent(new CustomEvent('zlk-goto', { detail: 'documents' }))`)
    await sleep(1200)
    await cdp.screenshot(join(outDir, '02-documents.png'))
    console.log('SHOT:', outDir)
  } finally {
    if (cdp) cdp.close?.()
    if (chrome) chrome.kill()
    preview.kill()
  }
}

main().catch(error => { console.error(error); process.exit(1) })
}


