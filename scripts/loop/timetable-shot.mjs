// 截图：导入真实课表 ics 后的周课表（只用于出图核对，不进产品）
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const ROOT = process.cwd()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const outDir = join(ROOT, 'output', 'timetable')
mkdirSync(outDir, { recursive: true })
const materialPath = join(outDir, 'add-course-material.txt')
writeFileSync(materialPath, '资料哭手动添课导入测试\n', 'utf8')

const port = 4206
const chromePort = 9354
const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, shell: true, stdio: 'ignore' })
let chrome = null
let cdp = null
try {
  for (let i = 0; i < 40; i += 1) { try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break } catch {} await sleep(500) }
  const launched = launchChrome({ chromePath: process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', port: chromePort, url: `http://127.0.0.1:${port}/`, width: 420, height: 900 })
  chrome = launched.child
  const page = await waitForPage(chromePort, { timeout: 20000 })
  cdp = await connectCdp(page.webSocketDebuggerUrl)
  await cdp.send('Runtime.enable'); await cdp.send('DOM.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await sleep(1200)
  await cdp.evaluate(`(() => {
    localStorage.removeItem('ziliaoku-timetable-blocks')
    localStorage.setItem('ziliaoku-timetable-term', JSON.stringify({ startDate: '2026-08-31', totalWeeks: 18 }))
    return true
  })()`)
  await cdp.send('Page.reload')
  await sleep(1600)
  await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('.mobile-tabbar button')].find(x => x.innerText.includes('课表')); b?.click(); return Boolean(b) })()`)
  await sleep(700)
  const root = await cdp.send('DOM.getDocument')
  const node = await cdp.send('DOM.querySelector', { nodeId: root.root.nodeId, selector: 'input[accept*="ics"]' })
  await cdp.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: ['D:\\资料哭\\课表-2026秋.ics'] })
  await sleep(1800)
  await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '知道了'); b?.click(); return Boolean(b) })()`)
  await sleep(400)
  console.log('blocks', await cdp.evaluate(`document.querySelectorAll('.tt-block').length`), await cdp.evaluate(`document.querySelector('.tt-week-title b')?.innerText`))
  // 课表必须一屏铺满：页面不能有纵向滚动，最后一节的底边要在 tabbar 上方。
  const fit = await cdp.evaluate(`(() => {
    const page = document.querySelector('.page-content')
    const last = document.querySelector('.tt-time-cell:last-child')?.getBoundingClientRect()
    const tab = document.querySelector('.mobile-tabbar')?.getBoundingClientRect()
    const board = document.querySelector('.tt-board')?.getBoundingClientRect()
    return {
      pageClient: page?.clientHeight ?? 0,
      pageScroll: page?.scrollHeight ?? 0,
      lastBottom: last ? Math.round(last.bottom) : -1,
      tabTop: tab ? Math.round(tab.top) : -1,
      boardHeight: board ? Math.round(board.height) : 0,
    }
  })()`)
  console.log('fit', fit)
  if (fit.pageScroll > fit.pageClient + 1) throw new Error(`课表页仍能纵向滚动：${fit.pageScroll} > ${fit.pageClient}`)
  if (fit.lastBottom > fit.tabTop) throw new Error(`最后一节被 tabbar 盖住：${fit.lastBottom} > ${fit.tabTop}`)
  if (fit.boardHeight < 400) throw new Error(`课表网格没撑开：只有 ${fit.boardHeight}px`)

  // 平时课表上不能预先铺满加号；第一次点空白格只出现一个灰色加号，不进表单。
  const defaultAdds = await cdp.evaluate(`document.querySelectorAll('.tt-add-slot').length`)
  if (defaultAdds !== 0) throw new Error(`课表默认就显示了 ${defaultAdds} 个加号，应该只在点过之后出现`)
  const defaultBackWeek = await cdp.evaluate(`document.querySelectorAll('.tt-back-week').length`)
  if (defaultBackWeek !== 0) throw new Error('本周课表不该出现「切回本周」')
  await cdp.screenshot(join(outDir, 'timetable-real.png'))

  const clickBlank = async () => {
    await cdp.evaluate(`(() => {
      const lane = document.querySelectorAll('.tt-lane')[0]
      const rect = lane.getBoundingClientRect()
      lane.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 24 }))
      return true
    })()`)
    await sleep(400)
  }

  await clickBlank()
  const previewState = await cdp.evaluate(`({
    slots: document.querySelectorAll('.tt-add-slot').length,
    form: Boolean(document.querySelector('.tt-form')),
    addPage: Boolean(document.querySelector('.addp')),
  })`)
  console.log('preview', previewState)
  if (previewState.slots !== 1 || previewState.form || previewState.addPage) throw new Error(`第一次点空白格只该出一个加号：${JSON.stringify(previewState)}`)
  await cdp.screenshot(join(outDir, 'timetable-add.png'))

  // 再点这个灰色加号，才进《狮山有你》那种整页「手动添课」。
  await cdp.evaluate(`(() => { document.querySelector('.tt-add-slot')?.click(); return true })()`)
  await sleep(500)
  const addPageState = await cdp.evaluate(`(() => {
    const page = document.querySelector('.addp')
    const buttons = [...document.querySelectorAll('.addp-foot button')].map(item => item.textContent.trim())
    return {
      page: Boolean(page),
      title: document.querySelector('.addp-head b')?.textContent.trim() || '',
      back: document.querySelector('.addp-back')?.textContent.trim() || '',
      week: document.querySelector('.addp-link b')?.textContent.trim() || '',
      segment: (document.querySelector('.addp-seg-value')?.textContent || '').replace(/\\s+/g, ''),
      rows: document.querySelectorAll('.addp-row').length,
      material: document.querySelector('.addp-material')?.textContent || '',
      buttons,
      blocks: document.querySelectorAll('.tt-block').length,
    }
  })()`)
  console.log('add page', addPageState)
  if (!addPageState.page || addPageState.title !== '手动添课') throw new Error(`没进整页手动添课：${JSON.stringify(addPageState)}`)
  if (!addPageState.week.includes('15周')) throw new Error(`周数没按当前第 15 周预填：${addPageState.week}`)
  if (!addPageState.segment.includes('周一') || !addPageState.segment.includes('1到2节')) throw new Error(`节数没预填周一 1-2 节：${addPageState.segment}`)
  if (!addPageState.material.includes('导入资料')) throw new Error('整页没有「导入资料」入口')
  if (addPageState.buttons[0] !== '添加其它时间段' || addPageState.buttons[1] !== '保存') throw new Error(`底部按钮不对：${JSON.stringify(addPageState.buttons)}`)
  await cdp.screenshot(join(outDir, 'timetable-add-page.png'))

  // 二级页的色调必须跟主应用同一套：白顶栏 + 单一强调蓝，不能把《狮山有你》的绿色搬进来。
  const palette = await cdp.evaluate(`(() => {
    const read = selector => {
      const el = document.querySelector(selector)
      if (!el) return null
      const style = getComputedStyle(el)
      return { bg: style.backgroundColor, image: style.backgroundImage }
    }
    return {
      head: read('.addp-head'),
      save: read('.addp-save'),
      other: read('.addp-other'),
    }
  })()`)
  console.log('palette', palette)
  if (!palette.head || palette.head.image !== 'none' || palette.head.bg !== 'rgb(255, 255, 255)') throw new Error(`添课页顶栏没回到白底：${JSON.stringify(palette.head)}`)
  if (!palette.save || palette.save.bg !== 'rgb(46, 123, 233)') throw new Error(`保存按钮没回到主题蓝：${JSON.stringify(palette.save)}`)
  if (!palette.other || palette.other.bg !== 'rgb(234, 242, 253)') throw new Error(`添加时间段按钮没回到浅蓝：${JSON.stringify(palette.other)}`)

  // 「添加其它时间段」：第二个时间段要能选周五 5-6 节，并且叠在同一门课里。
  const addOtherSegment = async () => {
    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('.addp-foot button')].find(item => item.textContent.trim() === '添加其它时间段')
      button?.click()
      return Boolean(button)
    })()`)
    await sleep(350)
    const sheet = await cdp.evaluate(`({
      title: document.querySelector('.addp-sheet header b')?.textContent.trim() || '',
      selects: document.querySelectorAll('.addp-picker select').length,
    })`)
    if (sheet.title !== '选择节数' || sheet.selects !== 3) throw new Error(`添加其它时间段没打开节数选择：${JSON.stringify(sheet)}`)
    await cdp.evaluate(`(() => {
      const selects = [...document.querySelectorAll('.addp-picker select')]
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
      const set = (select, value) => { setter.call(select, value); select.dispatchEvent(new Event('change', { bubbles: true })) }
      set(selects[0], '5')
      set(selects[1], '5')
      set(selects[2], '6')
      return selects.map(item => item.value)
    })()`)
    await sleep(220)
    await cdp.evaluate(`(() => { document.querySelector('.addp-confirm')?.click(); return true })()`)
    await sleep(350)
  }

  await addOtherSegment()
  const multiState = await cdp.evaluate(`({
    segments: document.querySelectorAll('.addp-seg').length,
    texts: [...document.querySelectorAll('.addp-seg-value')].map(item => (item.textContent || '').replace(/\\s+/g, '')),
  })`)
  console.log('multi', multiState)
  if (multiState.segments !== 2 || !multiState.texts[1]?.includes('周五，5到6节')) throw new Error(`第二个时间段没加上：${JSON.stringify(multiState)}`)
  await cdp.screenshot(join(outDir, 'timetable-add-page-multi.png'))

  // 返回不落库：课表方块数量不变。
  await cdp.evaluate(`(() => { document.querySelector('.addp-back')?.click(); return true })()`)
  await sleep(350)
  const backState = await cdp.evaluate(`({ addPage: Boolean(document.querySelector('.addp')), slots: document.querySelectorAll('.tt-add-slot').length, blocks: document.querySelectorAll('.tt-block').length })`)
  console.log('back', backState)
  if (backState.addPage || backState.slots !== 0 || backState.blocks !== addPageState.blocks) throw new Error(`返回后状态不对：${JSON.stringify(backState)}`)

  // 重新进整页，再加第二个时间段、选一个资料；保存后应弹「导入这 1 个文件？」并落到这门课的资料夹。
  await clickBlank()
  await cdp.evaluate(`(() => { document.querySelector('.tt-add-slot')?.click(); return true })()`)
  await sleep(400)
  await addOtherSegment()
  const docForFile = await cdp.send('DOM.getDocument')
  const fileNode = await cdp.send('DOM.querySelector', { nodeId: docForFile.root.nodeId, selector: '.addp-file-input' })
  await cdp.send('DOM.setFileInputFiles', { nodeId: fileNode.nodeId, files: [materialPath] })
  await sleep(600)
  const picked = await cdp.evaluate(`({
    files: document.querySelectorAll('.addp-file').length,
    label: document.querySelector('.addp-material b')?.textContent.trim() || '',
  })`)
  console.log('picked', picked)
  if (picked.files !== 1 || !picked.label.includes('已选 1 个')) throw new Error(`导入资料没选上：${JSON.stringify(picked)}`)
  await cdp.screenshot(join(outDir, 'timetable-add-page-material.png'))

  await cdp.evaluate(`(() => {
    const input = document.querySelector('.addp-name input')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, '测试添课')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return input.value
  })()`)
  await sleep(250)
  const saveDisabled = await cdp.evaluate(`document.querySelector('.addp-save')?.disabled`)
  if (saveDisabled) throw new Error('保存按钮不该因为课程名没填就变灰')
  await cdp.evaluate(`(() => { document.querySelector('.addp-save')?.click(); return true })()`)
  await sleep(800)
  const saved = await cdp.evaluate(`(() => {
    const modal = document.querySelector('.import-confirm-modal')
    return {
      addPage: Boolean(document.querySelector('.addp')),
      blocks: document.querySelectorAll('.tt-block').length,
      confirm: modal?.querySelector('h2')?.textContent.trim() || '',
    }
  })()`)
  console.log('saved', saved)
  if (saved.addPage || saved.blocks !== addPageState.blocks + 2) throw new Error(`保存后没加进两个时间段：${JSON.stringify(saved)}`)
  if (saved.confirm !== '导入这 1 个文件？') throw new Error(`保存后没弹导入确认：${JSON.stringify(saved)}`)
  await cdp.evaluate(`(() => {
    const button = [...document.querySelectorAll('.import-confirm-modal button')].find(item => item.textContent.trim() === '确认导入')
    button?.click()
    return Boolean(button)
  })()`)
  await sleep(1600)
  const materialState = await cdp.evaluate(`(() => {
    const shelf = JSON.parse(localStorage.getItem('ziliaoku-course-materials') || '{}')
    return {
      keys: Object.keys(shelf),
      count: (shelf['测试添课'] || []).length,
      toast: document.querySelector('.toast')?.textContent || '',
    }
  })()`)
  console.log('material', materialState)
  if (materialState.count < 1) throw new Error(`导入的资料没挂到「测试添课」资料夹：${JSON.stringify(materialState)}`)
  // 出图前清掉导入 toast，免得挡住右下角的「切回本周」。
  await cdp.evaluate(`document.querySelector('.toast')?.remove()`)

  // 取消按钮/旧内联表单已经彻底不存在；后续门禁继续验证横滑切周。
  const legacyForm = await cdp.evaluate(`Boolean(document.querySelector('.tt-form') || document.querySelector('.tt-cancel'))`)
  if (legacyForm) throw new Error('旧的内嵌添课表单还留在页面上')

  // 左右滑切周：用真实的 TouchEvent 走一遍，左边滑 = 下一周。
  const swiped = await cdp.evaluate(`(() => {
    const target = document.querySelector('.tt-week')
    if (!target || typeof Touch !== 'function') return false
    const make = x => new Touch({ identifier: 1, target, clientX: x, clientY: 400 })
    const a = make(320), b = make(120)
    target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [a], targetTouches: [a], changedTouches: [a] }))
    target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [b] }))
    return true
  })()`)
  if (!swiped) throw new Error('当前浏览器不支持 TouchEvent，无法验证横滑切周')
  await sleep(500)
  const weekAfterSwipe = await cdp.evaluate(`document.querySelector('.tt-week-title b')?.innerText || ''`)
  console.log('swipe', weekAfterSwipe)
  if (weekAfterSwipe !== '第 16 周') throw new Error(`左滑没有切到下一周：${weekAfterSwipe}`)
  const backWeek = await cdp.evaluate(`(() => {
    const button = document.querySelector('.tt-back-week')
    if (!button) return null
    const rect = button.getBoundingClientRect()
    const tab = document.querySelector('.mobile-tabbar')?.getBoundingClientRect()
    return {
      text: button.textContent.trim(),
      top: Math.round(rect.top),
      right: Math.round(rect.right),
      bottom: Math.round(rect.bottom),
      tabTop: tab ? Math.round(tab.top) : 0,
    }
  })()`)
  console.log('back week', backWeek)
  if (!backWeek || backWeek.text !== '切回本周') throw new Error(`非本周没出现「切回本周」：${JSON.stringify(backWeek)}`)
  if (backWeek.tabTop && backWeek.bottom > backWeek.tabTop) throw new Error(`「切回本周」被 tabbar 盖住：${JSON.stringify(backWeek)}`)
  await cdp.screenshot(join(outDir, 'timetable-swipe.png'))

  await cdp.evaluate(`document.querySelector('.tt-back-week')?.click()`)
  await sleep(350)
  const backToCurrent = await cdp.evaluate(`({
    week: document.querySelector('.tt-week-title b')?.innerText || '',
    button: Boolean(document.querySelector('.tt-back-week')),
  })`)
  console.log('back to current', backToCurrent)
  if (backToCurrent.week !== '第 15 周' || backToCurrent.button) throw new Error(`「切回本周」没回到第 15 周：${JSON.stringify(backToCurrent)}`)
} finally {
  try { cdp?.close?.() } catch {}
  try { chrome?.kill?.() } catch {}
  preview.kill()
}
