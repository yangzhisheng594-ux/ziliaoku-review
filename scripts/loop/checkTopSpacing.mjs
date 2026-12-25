/**
 * 三页顶部间距测量：搜索框、tabs、首块内容的矩形，找视觉不一致。
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const root = resolve(import.meta.dirname, '../..')
const config = JSON.parse(readFileSync(join(root, 'scripts/loop/config.json'), 'utf8'))
const WEB_PORT = 4208
const CDP_PORT = 9348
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
  const clickText = async text => evaluate(`(() => { const n=[...document.querySelectorAll('button,[role=tab]')].find(x=>x.textContent.trim()===${JSON.stringify(text)}&&x.offsetParent); n?.click(); return Boolean(n) })()`)
  await evaluate("document.querySelectorAll('.update-notes,.update-modal,.update-toast,.modal-backdrop').forEach(e=>e.remove()); 1")
  const report = async label => console.log(label, await evaluate(`(() => {
    const r = el => el ? (() => { const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) } })() : null
    const search = document.querySelector('.mobile-home-search')
    const tabs = document.querySelector('.shelf-tabs, .quiz-tabs-row')
    const first = document.querySelector('.book-sort-row, .reference-library-tools, .paper-doc-tian-scroll, .quiz-tabs-row + *')
    const cs = search ? getComputedStyle(search) : null
    const ib = search?.querySelector('input'); const ibb = ib?.getBoundingClientRect(); const ics = ib ? getComputedStyle(ib) : null; const sb = search?.getBoundingClientRect()
    const tabsCs = tabs ? getComputedStyle(tabs) : null
    return JSON.stringify({ search: r(search), left: sb ? Math.round(sb.left) : null, width: sb ? Math.round(sb.width) : null, inputFont: ics?.fontSize, inputH: ibb ? Math.round(ibb.height) : null, searchMarginBottom: cs?.marginBottom, tabs: r(tabs), tabsMarginBottom: tabsCs?.marginBottom, first: r(first) })
  })()`))
  await report('HOME:')
  await clickText('资料库'); await sleep(700); await report('DOCS:')
  await clickText('真题'); await sleep(700); await report('QUIZ:');
  console.log('ROW:', await evaluate(`(() => { const row=document.querySelector('.quiz-tabs-row'); const slot=document.querySelector('.quiz-tools-slot'); const rb=row.getBoundingClientRect(); const sb=slot.getBoundingClientRect(); const rc=getComputedStyle(row); const sc=getComputedStyle(slot); return JSON.stringify({row:[Math.round(rb.top),Math.round(rb.bottom),rc.display,rc.alignItems,rc.gap],slot:[Math.round(sb.top),Math.round(sb.bottom),sc.display,sc.marginTop]}) })()`))
  console.log('TOOLS:', await evaluate(`(() => { const el=document.querySelector('.paper-home-tools'); if(!el) return 'none'; const b=el.getBoundingClientRect(); const cs=getComputedStyle(el); return JSON.stringify({top:Math.round(b.top),h:Math.round(b.height),parent:el.parentElement.className,pos:cs.position}) })()`))
  console.log('PAPER_HOME:', await evaluate(`(() => { const el=document.querySelector('.paper-home'); const b=el.getBoundingClientRect(); const cs=getComputedStyle(el); return JSON.stringify({top:Math.round(b.top),pt:cs.paddingTop,mt:cs.marginTop,display:cs.display,justify:cs.justifyContent}) })()`))
  console.log('CHILDREN:', await evaluate(`(() => [...document.querySelector('.paper-home').children].map(el => { const b=el.getBoundingClientRect(); return el.className+':'+Math.round(b.top)+'/'+Math.round(b.height)+'/'+getComputedStyle(el).marginTop }).join(' | '))()`))
} finally {
  try { chrome?.kill() } catch { /* ignore */ }
  try { preview.kill() } catch { /* ignore */ }
}
