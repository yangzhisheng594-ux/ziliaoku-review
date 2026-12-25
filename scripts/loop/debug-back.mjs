// 2026-12-14 整理：同一件事的多版脚本合并为一个入口，逻辑原样保留。
// 用法：node scripts/loop/debug-back.mjs <mode>
//   mode: entry / api / key（默认 all，按顺序全跑）
import { connectCdp } from './cdp.mjs'
import { spawnSync } from 'node:child_process'

const requestedMode = (process.argv[2] || 'all').toLowerCase()
const MODES = {
  entry: runBackEntry,
  api: runBackApi,
  key: runBackKey
}

if (requestedMode === 'all') {
  for (const [name, fn] of Object.entries(MODES)) {
    console.log('--- ' + name + ' ---')
    await fn()
  }
} else if (MODES[requestedMode]) {
  await MODES[requestedMode]()
} else {
  console.error('未知模式：' + requestedMode + '，可选：entry / api / key')
  process.exit(1)
}

async function runBackEntry() {

const list = await (await fetch('http://127.0.0.1:9223/json/list')).json()
const page = list.find(item => item.description?.includes('"visible":true')) || list[0]
const cdp = await connectCdp(page.webSocketDebuggerUrl)
const ev = async expression => { try { return await cdp.evaluate(expression) } catch (error) { return `ERR ${error.message}` } }

const state = () => ev(`(() => {
  const root = document.querySelector('#root > *') || document.body.firstElementChild
  return JSON.stringify({
    root: root?.className,
    recorder: Boolean(document.querySelector('.recorder-page')),
    tabbar: Boolean(document.querySelector('.mobile-tabbar')),
    activeTab: [...document.querySelectorAll('.mobile-tabbar button')].find(b => b.className.includes('active'))?.innerText.trim(),
    updateModal: Boolean(document.querySelector('.update-modal')),
    libraryBack: typeof window.libraryBack,
  })
})()`)

console.log('初始', await state())
console.log('点录音前 libraryBack', await ev('window.libraryBack?.()'))
await new Promise(r => setTimeout(r, 800))
console.log('调一次后', await state())
cdp.close()
}

async function runBackApi() {

const list = await (await fetch('http://127.0.0.1:9223/json/list')).json()
const page = list.find(item => item.description?.includes('"visible":true')) || list[0]
const cdp = await connectCdp(page.webSocketDebuggerUrl)
const ev = async expression => { try { return await cdp.evaluate(expression) } catch (error) { return `ERR ${error.message}` } }
const state = () => ev(`(() => {
  const root = document.querySelector('#root > *') || document.body.firstElementChild
  const tab = [...document.querySelectorAll('.mobile-tabbar button')].find(b => b.className.includes('active'))
  return JSON.stringify({ root: root?.className, recorder: Boolean(document.querySelector('.recorder-page')), activeTab: tab?.innerText.trim() })
})()`)

await ev(`[...document.querySelectorAll('.mobile-tabbar button')].find(b => b.innerText.includes('录音')).click()`)
await new Promise(r => setTimeout(r, 600))
console.log('进录音后', await state())
console.log('libraryBack 返回值：', await ev('window.libraryBack?.()'))
await new Promise(r => setTimeout(r, 800))
console.log('返回一次后', await state())
cdp.close()
}

async function runBackKey() {

const ADB = 'D:\\Androidsdk\\platform-tools\\adb.exe'
const list = await (await fetch('http://127.0.0.1:9223/json/list')).json()
const page = list.find(item => item.description?.includes('"visible":true')) || list[0]
const cdp = await connectCdp(page.webSocketDebuggerUrl)
const ev = async expression => { try { return await cdp.evaluate(expression) } catch (error) { return `ERR ${error.message}` } }
const state = () => ev(`(() => {
  const root = document.querySelector('#root > *') || document.body.firstElementChild
  const tab = [...document.querySelectorAll('.mobile-tabbar button')].find(b => b.className.includes('active'))
  return JSON.stringify({ root: root?.className, recorder: Boolean(document.querySelector('.recorder-page')), activeTab: tab?.innerText.trim(), update: Boolean(document.querySelector('.update-modal')), backdrop: document.querySelectorAll('.modal-backdrop').length })
})()`)

const mode = process.argv[2] || 'test'
await ev(`[...document.querySelectorAll('.mobile-tabbar button')].find(b => b.innerText.includes('录音')).click()`)
await new Promise(r => setTimeout(r, 600))
console.log('进录音后', await state())
const res = spawnSync(ADB, ['shell', 'input', 'keyevent', '4'], { encoding: 'utf8' })
console.log('按下返回键后 0.4s', await (new Promise(r => setTimeout(r, 400)), state()))
await new Promise(r => setTimeout(r, 1200))
console.log('1.6s 后', await state())
cdp.close()
}


