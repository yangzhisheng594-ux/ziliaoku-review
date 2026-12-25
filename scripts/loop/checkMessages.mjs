// 2026-12-14 整理：同一件事的多版脚本合并为一个入口，逻辑原样保留。
// 用法：node scripts/loop/checkMessages.mjs <mode>
//   mode: base / v1061（默认 all，按顺序全跑）
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const requestedMode = (process.argv[2] || 'all').toLowerCase()
const MODES = {
  base: runMessagesBase,
  v1061: runMessagesV1061
}

if (requestedMode === 'all') {
  for (const [name, fn] of Object.entries(MODES)) {
    console.log('--- ' + name + ' ---')
    await fn()
  }
} else if (MODES[requestedMode]) {
  await MODES[requestedMode]()
} else {
  console.error('未知模式：' + requestedMode + '，可选：base / v1061')
  process.exit(1)
}

async function runMessagesBase() {
/**
 * 「我」页 + 通知/私信：截图并量顶栏、头像、列表位置。
 */

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const WEB_PORT = 4209
const CDP_PORT = 9349
const outDir = join(root, 'output', 'messages')
mkdirSync(outDir, { recursive: true })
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
  const shot = async name => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
  }
  await evaluate("document.querySelectorAll('.update-notes,.update-modal,.update-toast,.modal-backdrop').forEach(e=>e.remove()); 1")
  await evaluate("document.querySelector('.mobile-tabbar button:last-child')?.click(); 1")
  await sleep(900)
  await shot('01-me')
  console.log('ME:', await evaluate(`(() => {
    const r = el => el ? (() => { const b = el.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) } })() : null
    return JSON.stringify({ topbar: r(document.querySelector('.me-topbar')), identity: r(document.querySelector('.me-identity')), avatar: r(document.querySelector('.me-identity img')), name: document.querySelector('.me-identity-name')?.textContent, badge: document.querySelector('.me-badge')?.textContent, privacy: Boolean([...document.querySelectorAll('.me-list b')].find(x => x.textContent.includes('隐私'))), mailDot: document.querySelector('.me-mail-dot')?.textContent })
  })()`))

  await evaluate("document.querySelector('.me-mail')?.click(); 1")
  await sleep(700)
  await shot('02-notices')
  console.log('NOTICES:', await evaluate(`(() => {
    const r = el => el ? (() => { const b = el.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) } })() : null
    return JSON.stringify({ head: r(document.querySelector('.msg-head')), tabs: [...document.querySelectorAll('.msg-switch button')].map(x => x.textContent.trim() + '@' + Math.round(x.getBoundingClientRect().top)), rows: document.querySelectorAll('.msg-row').length, first: r(document.querySelector('.msg-row')), unread: document.querySelectorAll('.msg-row.unread').length })
  })()`))

  await evaluate("document.querySelector('.msg-row')?.click(); 1")
  await sleep(500)
  await shot('03-notice-detail')
  console.log('DETAIL:', await evaluate("JSON.stringify({ title: document.querySelector('.notice-detail h1')?.textContent, body: document.querySelector('.notice-body')?.textContent.slice(0,40), share: document.querySelector('.notice-actions .button')?.textContent })"))

  await evaluate("document.querySelector('.msg-back')?.click(); 1")
  await sleep(400)
  await evaluate("document.querySelector('[aria-label=\"写通知\"]')?.click(); 1")
  await sleep(400)
  await shot('03b-compose')
  await evaluate(`(() => {
    const set = (el, value) => { const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })) }
    const inputs = document.querySelectorAll('.msg-compose input, .msg-compose textarea')
    set(inputs[0], '本周课程调整'); set(inputs[1], '周三下午的课调到周五同一时间，地点不变。')
    return inputs.length
  })()`)
  await sleep(200)
  console.log('COMPOSE:', await evaluate("JSON.stringify({ title: document.querySelector('.msg-compose input')?.value, body: document.querySelector('.msg-compose textarea')?.value, publish: !document.querySelector('.msg-publish')?.disabled })"))
  await evaluate("document.querySelector('.msg-publish')?.click(); 1")
  await sleep(500)
  await shot('03c-published')
  console.log('PUBLISHED:', await evaluate("JSON.stringify({ title: document.querySelector('.notice-detail h1')?.textContent, toast: document.querySelector('.msg-toast')?.textContent })"))
  await evaluate("document.querySelector('.msg-back')?.click(); 1")
  await sleep(400)
  await evaluate("document.querySelectorAll('.msg-switch button')[1]?.click(); 1")
  await sleep(400)
  await shot('04-dm')
  console.log('DM:', await evaluate("JSON.stringify({ rows: document.querySelectorAll('.msg-row').length, name: document.querySelector('.msg-main b')?.textContent, last: document.querySelector('.msg-main small')?.textContent })"))

  await evaluate("document.querySelector('.msg-row')?.click(); 1")
  await sleep(500)
  await shot('05-chat')
  console.log('CHAT:', await evaluate("JSON.stringify({ title: document.querySelector('.msg-head h1')?.textContent, bubbles: document.querySelectorAll('.chat-bubble').length, composer: Boolean(document.querySelector('.chat-send input')) })"))
  await evaluate(`(() => { const input = document.querySelector('.chat-send input'); if (!input) return false; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, '收到，晚上发通知'); input.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
  await sleep(200)
  await evaluate("document.querySelector('.chat-send button')?.click(); 1")
  await sleep(500)
  await shot('06-chat-sent')
  console.log('SENT:', await evaluate("JSON.stringify({ bubbles: document.querySelectorAll('.chat-bubble').length, mine: document.querySelectorAll('.chat-line.mine').length })"))
} finally {
  try { chrome?.kill() } catch { /* ignore */ }
  try { preview.kill() } catch { /* ignore */ }
}
}

async function runMessagesV1061() {
/**
 * 1.0.61 通知/私信/翻译占位/使用说明验收截图。
 */

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const outDir = join(root, 'output', 'messages-1061')
mkdirSync(outDir, { recursive: true })
const WEB_PORT = 4211
const CDP_PORT = 9351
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
  await sleep(3200)
  const evaluate = async expression => (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
  const shot = async name => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
  }
  await evaluate("document.querySelectorAll('.update-notes,.update-modal,.update-toast,.modal-backdrop').forEach(e=>e.remove()); 1")
  await evaluate("document.querySelector('.mobile-tabbar button:last-child')?.click(); 1")
  await sleep(700)
  await evaluate("document.querySelector('.me-mail')?.click(); 1")
  await sleep(700)
  await shot('01-notice-list')
  console.log('LIST:', await evaluate("JSON.stringify({ title: document.querySelector('.msg-main b')?.textContent, preview: document.querySelector('.msg-main small')?.textContent?.slice(0,20), tabs: [...document.querySelectorAll('.msg-switch button')].map(x=>x.textContent.trim()) })"))
  await evaluate("document.querySelector('.msg-row')?.click(); 1")
  await sleep(500)
  await shot('02-notice-detail')
  console.log('DETAIL:', await evaluate("JSON.stringify({ title: document.querySelector('.notice-detail h1')?.textContent, meta: document.querySelector('.notice-meta')?.textContent, body: document.querySelector('.notice-body')?.textContent, share: document.querySelector('.notice-actions button')?.textContent })"))
  await evaluate("document.querySelector('.msg-back')?.click(); 1")
  await sleep(400)
  await evaluate("document.querySelectorAll('.msg-switch button')[1]?.click(); 1")
  await sleep(500)
  await shot('03-dm-coming')
  console.log('DM:', await evaluate("JSON.stringify({ heading: document.querySelector('.msg-coming h2')?.textContent, rows: [...document.querySelectorAll('.msg-coming-row p')].map(x=>x.textContent), input: Boolean(document.querySelector('.chat-send input')) })"))
  await evaluate("document.querySelector('.msg-back')?.click(); 1")
  await sleep(400)
  await evaluate("document.querySelector('.me-gear:not(.me-mail)')?.click(); 1")
  await sleep(600)
  await shot('04-settings')
  const clicked = await evaluate(`(() => { const row = [...document.querySelectorAll('.settings-row')].find(x => x.textContent.includes('悬浮字幕自动翻译')); const sw = row?.querySelector('.settings-switch'); sw?.click(); return Boolean(sw) })()`)
  await sleep(300)
  await shot('05-translate-toast')
  console.log('TRANS:', JSON.stringify({ clicked, toast: await evaluate("document.querySelector('.msg-toast')?.textContent"), checked: await evaluate("document.querySelector('.settings-row .settings-switch')?.getAttribute('aria-checked')") }))
  await evaluate("document.querySelector('[aria-label=\"返回\"]')?.click(); 1")
  await sleep(600)
} finally {
  try { chrome?.kill() } catch { /* ignore */ }
  try { preview.kill() } catch { /* ignore */ }
}
}


