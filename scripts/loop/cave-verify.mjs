#!/usr/bin/env node
/**
 * Cave Verify：1.7.0 本轮验收循环检测。
 *
 * 验收条件（来自用户本轮要求 + cave-verify skill「最小充分证明集」）：
 * 1) contract   本轮功能真的接进代码：1.4.0 取件码/倒数日/课表 JSON/校园服务、1.5.0 学习工具、
 *               1.6.0 课表导出 ICS/表格导入、取件包裹簿与大字码、记账、目标绩点、备份覆盖、
 *               1.7.0 校园生活五件套（空教室/洗衣/浴室/座位/考研）+ 校园地图 2D/3D/像素 + 备份扩展；
 *               版本多处一致（1.7.0）、CHANGELOG/releaseNotes 有当前版本、新增样式只用品牌 token、APK 不是旧包；
 * 2) typecheck / lint / unit / web：静态与单测、前端产物；
 * 3) cave-ui    真浏览器 390/360 宽：旧功能回归 + 校园生活五页签真实新增（教室/洗衣/洗浴计时/座位签到/考研院校与倒数日）
 *               + 校园地图三视图切换/搜索/分类/收藏/收藏筛选 + 无横向溢出、无渐变/投影、品牌色一致；
 * 4) spec / visual / apk：复用既有规格/品牌/包内容门禁；
 * 5) device     真机安装 + 冷启 + 版本自检（仅当本轮前面全部 pass 才执行，fail 一律不装）。
 *
 * 循环语义：最多 --attempts 次（默认 3）；每轮按顺序跑，遇到第一道 fail 立即停（所以 device 永远不会在红门下执行）；
 * 同一道门禁连续两次给出同样失败 → 判定无进展提前停，不空转。
 * 结果写 output/cave-verify/report.json 与 report.md；退出码 0 才算验收通过并完成安装。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, relative } from 'node:path'
import { gates, makeRunner, killTree } from './gates.mjs'
import { launchChrome, waitForPage, connectCdp } from './cdp.mjs'

const ROOT = join(import.meta.dirname, '..', '..')
const OUTPUT = join(ROOT, 'output', 'cave-verify')
const DELIVERY_DIR = 'D:\\资料哭'
const CONFIG = JSON.parse(readFileSync(join(ROOT, 'scripts', 'loop', 'config.json'), 'utf8'))
const EXPECTED_VERSION = '1.8.2'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const readText = rel => readFileSync(join(ROOT, rel), 'utf8')

function parseArgs(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const value = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true
    flags[key] = value
  }
  return flags
}

function newestApk() {
  if (!existsSync(DELIVERY_DIR)) return null
  const found = readdirSync(DELIVERY_DIR)
    .filter(name => /^资料哭-.*-android-arm64\.apk$/.test(name))
    .map(name => join(DELIVERY_DIR, name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return found[0] ?? null
}

function newestMtime(paths) {
  let newest = 0
  const walk = target => {
    if (!existsSync(target)) return
    const stat = statSync(target)
    if (stat.isDirectory()) {
      for (const name of readdirSync(target)) {
        if (['node_modules', 'dist', 'target', '.git'].includes(name)) continue
        walk(join(target, name))
      }
    } else if (stat.mtimeMs > newest) newest = stat.mtimeMs
  }
  for (const rel of paths) walk(join(ROOT, rel))
  for (const rel of ['src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/MainActivity.kt', 'src-tauri/gen/android/app/src/main/AndroidManifest.xml']) {
    const stat = existsSync(join(ROOT, rel)) ? statSync(join(ROOT, rel)) : null
    if (stat && stat.mtimeMs > newest) newest = stat.mtimeMs
  }
  return newest
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** 与 designTokens 同口径：新样式不许硬编码色值/字号、不许渐变和投影。 */
function rawStyleProblems(css) {
  const clean = stripCssComments(css)
  const problems = []
  if (/#[0-9a-fA-F]{3,8}\b/.test(clean)) problems.push('硬编码 hex 色值')
  if (/\brgba?\(/.test(clean)) problems.push('硬编码 rgb/rgba')
  if (/\bhsla?\(/.test(clean)) problems.push('硬编码 hsl/hsla')
  if (/gradient\(/.test(clean)) problems.push('使用了渐变')
  if (/box-shadow\s*:(?!\s*none)/.test(clean)) problems.push('使用了投影')
  if (/font-size\s*:\s*[\d.]+px/.test(clean)) problems.push('字号写死 px')
  return problems
}

/** 1) 本轮验收契约：代码、版本、样式、产物新鲜度 */
async function contractGate(ctx) {
  const checks = []
  const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail })
  const pkg = JSON.parse(readText('package.json'))
  const tauri = JSON.parse(readText('src-tauri/tauri.conf.json'))
  const cargoVersion = (readText('src-tauri/Cargo.toml').match(/^version = "([^"]+)"/m) || [])[1]
  const gradle = readText('src-tauri/gen/android/app/build.gradle.kts')
  const lockVersion = (readText('src-tauri/Cargo.lock').match(/name = "ziliaoku"\r?\nversion = "([^"]+)"/) || [])[1]
  const notes = readText('src/data/releaseNotes.ts')
  const changelog = readText('CHANGELOG.md')
  const app = readText('src/App.tsx')

  add(`版本号为 ${EXPECTED_VERSION}`, pkg.version === EXPECTED_VERSION, `package.json=${pkg.version}`)
  add('四处版本一致（package/tauri.conf/Cargo.toml/build.gradle）',
    tauri.version === pkg.version && cargoVersion === pkg.version && lockVersion === pkg.version
    && gradle.includes(`"tauri.android.versionName", "${pkg.version}"`) && gradle.includes(`getProperty("tauri.android.versionName", "${pkg.version}")`),
    `tauri=${tauri.version} cargo=${cargoVersion} lock=${lockVersion}`)
  add('CHANGELOG 与 releaseNotes 含当前版本', changelog.includes(`## ${pkg.version} `) && notes.includes(`'${pkg.version}':`))

  add('取件码页已挂路由/侧栏/返回白名单',
    app.includes("import { PickupPage } from './PickupPage'")
    && app.includes("page === 'pickup'") && app.includes("{ id: 'pickup'")
    && app.includes("'pickup'") && app.includes('取件码'))
  const pickup = readText('src/lib/pickup.ts')
  const pickupKeys = ['cainiao', 'taobao', 'pdd', 'express', 'pdd_pending', 'douyin', 'jd']
  add('7 个取件入口（3 身份码 + 4 待取快递）', pickupKeys.every(key => pickup.includes(`key: '${key}'`)), pickupKeys.join(','))
  const mainActivity = readText('src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/MainActivity.kt')
  const manifest = readText('src-tauri/gen/android/app/src/main/AndroidManifest.xml')
  add('ZlkPickup 原生桥已注册且只放宽包可见性',
    mainActivity.includes('inner class PickupBridge') && mainActivity.includes('addJavascriptInterface(PickupBridge(), "ZlkPickup")')
    && manifest.includes('<package android:name="com.cainiao.wireless" />')
    && manifest.includes('<package android:name="com.ss.android.ugc.aweme.lite" />')
    && manifest.includes('android:scheme="cainiao"') && manifest.includes('android:scheme="openjd"')
    && manifest.includes('android:scheme="snssdk1128"') && manifest.includes('android:scheme="snssdk2329"'))
  add('取件码页样式只用品牌 token', rawStyleProblems(readText('src/PickupPage.css')).length === 0, rawStyleProblems(readText('src/PickupPage.css')).join('、'))

  const countdowns = readText('src/lib/countdowns.ts')
  const calendarStore = readText('src/lib/calendarStore.ts')
  const calendarPage = readText('src/CalendarPage.tsx')
  add('倒数日：纯逻辑 + 持久化 + 页面接入',
    countdowns.includes('sortCountdowns') && countdowns.includes('nextCountdownDate') && countdowns.includes('upsertCountdown')
    && calendarStore.includes('loadCountdowns') && calendarStore.includes('saveCountdowns')
    && calendarPage.includes('calendar-countdowns-card') && calendarPage.includes('data-countdown-id'))
  add('倒数日样式只用品牌 token', (() => {
    const css = readText('src/CalendarPage.css')
    const start = css.indexOf('/* 多倒数日')
    return start >= 0 && rawStyleProblems(css.slice(start)).length === 0
  })())

  const timetableJson = readText('src/lib/timetableJson.ts')
  const timetablePage = readText('src/TimetablePage.tsx')
  add('课表 JSON：schema v1 + 导入导出 + 文档 + 页面接入',
    timetableJson.includes("TIMETABLE_SCHEMA = 'ziliaoku.timetable'") && timetableJson.includes('TIMETABLE_SCHEMA_VERSION = 1')
    && existsSync(join(ROOT, 'docs', '课表JSON格式.md'))
    && timetablePage.includes('exportTimetableJson') && timetablePage.includes('parseTimetableJson')
    && timetablePage.includes('导出 JSON') && timetablePage.includes('导入 JSON'))
  add('课表 JSON 新增样式只用品牌 token', (() => {
    const css = readText('src/Timetable.css')
    const start = css.indexOf('.tt-json-box')
    const end = css.indexOf('.tt-import-guide > footer', start)
    if (start < 0 || end <= start) return false
    return rawStyleProblems(css.slice(start, end)).length === 0
  })())
  add('新增单测文件齐全',
    ['src/lib/pickup.test.ts', 'src/lib/countdowns.test.ts', 'src/lib/timetableJson.test.ts', 'src/lib/campus.test.ts', 'src/lib/tools.test.ts',
      'src/lib/timetableIcs.test.ts', 'src/lib/timetableTable.test.ts', 'src/lib/pickupLocal.test.ts', 'src/lib/ledger.test.ts'].every(rel => existsSync(join(ROOT, rel))))

  const campusPage = readText('src/CampusPage.tsx')
  const campusLib = readText('src/lib/campus.ts')
  add('校园服务页已挂路由/侧栏/返回白名单/标题',
    app.includes("import { CampusPage } from './CampusPage'")
    && app.includes("page === 'campus'") && app.includes("{ id: 'campus'") && app.includes("label: '校园服务'")
    && app.includes("'campus'") && app.includes("'校园服务'"))
  add('校园服务：网课 / 考试 / 馆藏 / 校园攻略齐全',
    ['chaoxing', 'zhihuishu', 'icourse163', 'yuketang', 'xuetangx'].every(key => campusLib.includes(`key: '${key}'`))
    && ['hzau-lib', 'hzau-bksy', 'cnki'].every(key => campusLib.includes(`key: '${key}'`))
    && ['freshman', 'course-change', 'exam-week', 'library', 'pickup'].every(id => campusLib.includes(`id: '${id}'`))
    && ['sanitizeExams', 'upsertExam', 'sortExams', 'examDaysLabel', 'examCountdownTitle', 'loadExams', 'saveExams'].every(name => campusLib.includes(`function ${name}`))
    && ['data-campus-tab', 'data-platform-key', 'data-library-key', 'data-guide-id'].every(attr => campusPage.includes(attr))
    && campusPage.includes('加入倒数日'))
  add('校园服务样式只用品牌 token', rawStyleProblems(readText('src/CampusPage.css')).length === 0,
    rawStyleProblems(readText('src/CampusPage.css')).join('、'))
  const profilePage = readText('src/ProfilePage.tsx')
  add('手机端「我」页有取件码/校园服务入口（侧栏在手机被隐藏，不能只挂侧栏）',
    profilePage.includes("onNavigate('pickup')") && profilePage.includes("onNavigate('campus')")
    && profilePage.includes('<b>取件码</b>') && profilePage.includes('<b>校园服务</b>'))

  const toolsPage = readText('src/ToolsPage.tsx')
  const toolsLib = readText('src/lib/tools.ts')
  add('学习工具页已挂路由/侧栏/返回白名单/标题',
    app.includes("import { ToolsPage } from './ToolsPage'")
    && app.includes("page === 'tools'") && app.includes("{ id: 'tools'") && app.includes("label: '学习工具'")
    && app.includes("'tools'") && app.includes("'学习工具'"))
  add('学习工具：待办 / 加权绩点 / 学习计时纯逻辑齐全',
    ['sanitizeTodos', 'addTodo', 'updateTodo', 'toggleTodo', 'removeTodo', 'sortTodos', 'todoDueLabel', 'loadTodos', 'saveTodos'].every(name => toolsLib.includes(`function ${name}`))
    && ['scoreToGpa', 'sanitizeCourses', 'upsertCourse', 'removeCourse', 'gpaSummary', 'loadCourses', 'saveCourses'].every(name => toolsLib.includes(`function ${name}`))
    && ['formatClock', 'sanitizeSessions', 'addStudySession', 'removeStudySession', 'studyStats', 'loadSessions', 'saveSessions'].every(name => toolsLib.includes(`function ${name}`))
    && ['data-tools-tab', 'data-tools-panel'].every(attr => toolsPage.includes(attr))
    && ['待办清单', '成绩与加权绩点', '学习计时', '4.0 制', '5.0 制'].every(text => toolsPage.includes(text)))
  add('学习工具样式只用品牌 token', rawStyleProblems(readText('src/ToolsPage.css')).length === 0,
    rawStyleProblems(readText('src/ToolsPage.css')).join('、'))
  add('手机端「我」页有学习工具入口（侧栏在手机被隐藏，不能只挂侧栏）',
    profilePage.includes("onNavigate('tools')") && profilePage.includes('<b>学习工具</b>')
    && profilePage.includes('待办 · 加权绩点 · 学习计时'))

  // ---- 1.6.0 离线工具包 ----
  const timetableIcs = readText('src/lib/timetableIcs.ts')
  const timetableTable = readText('src/lib/timetableTable.ts')
  add('课表导出 .ics（A10）：按周展开 + 提醒 + 页面按钮',
    timetableIcs.includes('timetableToIcs') && timetableIcs.includes('BEGIN:VEVENT') && timetableIcs.includes('TRIGGER:-PT')
    && timetablePage.includes("from './lib/timetableIcs'") && timetablePage.includes('exportIcs')
    && timetablePage.includes('data-tt-export-ics') && timetablePage.includes('导出 ICS'))
  add('课表表格导入（A5）：CSV/TSV/xlsx + 模板 + 页面入口',
    ['parseDelimited', 'parseXlsxRows', 'parseCourseTableRows', 'parseCourseTableFile', 'courseTableTemplateCsv'].every(name => timetableTable.includes(`export function ${name}`) || timetableTable.includes(`export async function ${name}`))
    && timetableTable.includes('sharedStrings.xml')
    && timetablePage.includes('parseCourseTableFile') && timetablePage.includes('data-tt-table-box')
    && timetablePage.includes('导入表格') && timetablePage.includes('下载模板') && timetablePage.includes('选择课表表格文件'))
  const pickupLocal = readText('src/lib/pickupLocal.ts')
  add('取件包裹簿（C4 精简大字码 / C7）：纯逻辑 + 页面 + 样式',
    ['PICKUP_CARRIERS', 'addLocalParcel', 'toggleLocalParcelPicked', 'removeLocalParcel', 'sortLocalParcels', 'parcelStations'].every(name => pickupLocal.includes(name))
    && pickupLocal.includes("PARCELS_KEY = 'ziliaoku-parcels-v1'")
    && readText('src/PickupPage.tsx').includes('data-pickup-local') && readText('src/PickupPage.tsx').includes('data-pickup-bigcode')
    && readText('src/PickupPage.tsx').includes('data-parcel-big') && readText('src/PickupPage.tsx').includes('pickup-bigcode-code')
    && rawStyleProblems(readText('src/PickupPage.css')).length === 0)
  const ledgerLib = readText('src/lib/ledger.ts')
  add('校园流水记账（D10）+ 目标绩点（A11 增强）+ 学习记录 CSV（B4 增强）',
    ['addLedgerEntry', 'ledgerSummary', 'ledgerToCsv', 'loadLedger', 'saveLedger'].every(name => ledgerLib.includes(`function ${name}`))
    && toolsLib.includes('function targetGpaPlan') && toolsLib.includes('function studySessionsToCsv')
    && toolsPage.includes("data-tools-tab") && toolsPage.includes('data-ledger-add') && toolsPage.includes('data-gpa-goal')
    && toolsPage.includes('校园流水记账') && toolsPage.includes('目标绩点') && toolsPage.includes('学习记录')
    && ['todos', 'gpa', 'study', 'ledger'].every(tab => toolsPage.includes(`{ id: '${tab}',`)))
  const zlk = readText('src/lib/zlkpack.ts')
  add('备份 F7：课表/考试/待办/绩点/学习/取件/包裹/记账/多倒数日纳入 .zlkpack',
    ['ziliaoku-timetable-blocks', 'ziliaoku-timetable-term', 'ziliaoku-exams-v1', 'ziliaoku-todos-v1', 'ziliaoku-grades-v1',
      'ziliaoku-study-sessions-v1', 'ziliaoku-pickup-links-v1', 'ziliaoku-parcels-v1', 'ziliaoku-ledger-v1'].every(key => zlk.includes(`'${key}'`))
    && zlk.includes("addJson('local.json'") && zlk.includes('calendar-countdowns') && zlk.includes('writeLocalBackup'))

  // ---- 1.7.0 校园生活 + 校园地图 ----
  const lifePage = readText('src/CampusLifePage.tsx')
  const emptyRoomsLib = readText('src/lib/emptyRooms.ts')
  const laundryLib = readText('src/lib/laundry.ts')
  const showerLib = readText('src/lib/shower.ts')
  const seatLib = readText('src/lib/seatBookings.ts')
  const kaoyanLib = readText('src/lib/kaoyan.ts')
  const mapLib = readText('src/lib/campusMap.ts')
  const mapPage = readText('src/CampusMapPage.tsx')
  const geoLib = readText('src/data/campusGeo.ts')
  const geoScript = readText('scripts/geo/build-campus-geo.mjs')
  add('校园生活页已挂路由/侧栏/返回白名单/标题 + 手机「我」页入口',
    app.includes("import { CampusLifePage } from './CampusLifePage'")
    && app.includes("page === 'life'") && app.includes("{ id: 'life'") && app.includes("label: '校园生活'")
    && app.includes("'life'") && app.includes("'校园生活'")
    && profilePage.includes("onNavigate('life')") && profilePage.includes('<b>校园生活</b>'))
  add('空教室（A13 离线版）：教室清单/手动占用/课表排除 + 页面 + 官方入口提示',
    ['normalizeRoomText', 'addRoom', 'addRoomBlock', 'freeRooms', 'loadRooms', 'saveRooms', 'loadRoomBlocks', 'saveRoomBlocks'].every(name => emptyRoomsLib.includes(`function ${name}`))
    && emptyRoomsLib.includes("ROOMS_KEY = 'ziliaoku-empty-rooms-v1'")
    && lifePage.includes('data-room-add') && lifePage.includes('data-free-room') && lifePage.includes('data-room-block-add')
    && lifePage.includes('教育教学在线') && lifePage.includes('空闲教室'))
  add('洗衣房 + 浴室（D4/D5 离线版）：纯逻辑 + 页面 + 品牌样式',
    ['addLaundryMachine', 'startLaundry', 'finishLaundry', 'laundryStatus', 'laundryMinutesLeft', 'setLaundryBroken', 'sortLaundry'].every(name => laundryLib.includes(`function ${name}`))
    && ['addShowerSpot', 'startShower', 'stopShower', 'showerTodayTotalSec', 'sortShowerSpots', 'setShowerStatus'].every(name => showerLib.includes(`function ${name}`))
    && ['data-laundry-add', 'data-laundry-start', 'data-laundry-finish', 'data-shower-add', 'data-shower-start', 'data-shower-stop', 'data-shower-active'].every(attr => lifePage.includes(attr))
    && rawStyleProblems(readText('src/CampusLifePage.css')).length === 0)
  add('座位预约 + 考研（D3/B6 离线版）：纯逻辑 + 页面 + 官方入口',
    ['addSeatBooking', 'setSeatStatus', 'sortSeatBookings', 'seatStatusLabel'].every(name => seatLib.includes(`function ${name}`))
    && ['addKaoyanSchool', 'removeKaoyanSchool', 'setKaoyanDate', 'kaoyanDaysLabel'].every(name => kaoyanLib.includes(`function ${name}`))
    && ['data-seat-add', 'data-seat-checkin', 'data-seat-done', 'data-kaoyan-date', 'data-kaoyan-countdown', 'data-kaoyan-add', 'data-kaoyan-countdown-add'].every(attr => lifePage.includes(attr))
    && lifePage.includes('https://lib.hzau.edu.cn/') && lifePage.includes('https://yz.chsi.com.cn/') && lifePage.includes('https://yjs.hzau.edu.cn/'))
  add('校园地图页已挂路由/侧栏/返回白名单/标题 + 手机「我」页入口',
    app.includes("import { CampusMapPage } from './CampusMapPage'")
    && app.includes("page === 'map'") && app.includes("{ id: 'map'") && app.includes("label: '校园地图'")
    && app.includes("'map'") && app.includes("'校园地图'")
    && profilePage.includes("onNavigate('map')") && profilePage.includes('<b>校园地图</b>'))
  add('校园地图（1.7.2）：OSM 真实几何 2D + 原生 WebGL 3D 建模 + 8 格像素 + 双指捏合/固定字号标注避让',
    ['CAMPUS_PLACES', 'CAMPUS_BUILDINGS', 'MAP_ATTRIBUTION', 'MAP_MODES', 'filterCampusPlaces', 'projectMapPoint', 'layoutMapLabels', 'pinchMapView', 'zoomMapView', 'declutterScreenPoints', 'sanitizeMapFavorites', 'toggleMapFavorite'].every(name => mapLib.includes(name))
    && mapLib.includes('campusGeo') && existsSync(join(ROOT, 'src/data/campusGeo.ts')) && existsSync(join(ROOT, 'scripts/geo/build-campus-geo.mjs'))
    && geoScript.includes('10811687') && geoScript.includes('OpenStreetMap')
    && geoLib.includes('CAMPUS_OUTLINE') && geoLib.includes('CAMPUS_BUILDINGS') && geoLib.includes('CAMPUS_PLACE_SHAPES')
    && geoLib.includes('CAMPUS_PIXEL_TERRAIN') && geoLib.includes('CAMPUS_PIXEL_BUILDINGS')
    && geoLib.includes('OpenStreetMap') && geoLib.includes('"id":"library"') && geoLib.includes('"name":"图书馆"')
    && geoLib.includes('"id":"taoyuan"') && geoLib.includes('"name":"桃园食堂"') && geoLib.includes('"id":"west-gate"')
    && mapLib.includes("'pixel'") && mapLib.includes("'3d'") && mapLib.includes('PIXEL_STEP = PIXEL_GRID') && geoLib.includes('PIXEL_GRID = 8')
    && ['data-map-mode', 'data-map-current-mode', 'data-map-viewbox', 'data-map-svg-mode', 'data-map-place', 'data-map-search', 'data-map-cat', 'data-map-favorite', 'data-map-fav-filter', 'data-map-zoom-in', 'data-map-zoom-out', 'data-map-zoom-reset', 'data-map-locate', 'data-map-geo-buildings', 'data-map-geo-roads'].every(attr => mapPage.includes(attr))
    && mapPage.includes('Campus3DView') && mapPage.includes('PixelMapCanvas') && mapPage.includes('MAP_ATTRIBUTION')
    && readText('src/Campus3DView.tsx').includes('data-map-3d-canvas') && readText('src/PixelMapCanvas.tsx').includes('data-map-pixel-canvas')
    && rawStyleProblems(readText('src/CampusMapPage.css')).length === 0,
    rawStyleProblems(readText('src/CampusMapPage.css')).join('、'))
  add('1.7.0 备份扩展：空教室/洗衣/浴室/座位/考研/地图收藏纳入 .zlkpack',
    ['ziliaoku-empty-rooms-v1', 'ziliaoku-room-blocks-v1', 'ziliaoku-laundry-v1', 'ziliaoku-shower-spots-v1', 'ziliaoku-shower-logs-v1',
      'ziliaoku-shower-active-v1', 'ziliaoku-seat-bookings-v1', 'ziliaoku-kaoyan-v1', 'ziliaoku-map-favorites-v1'].every(key => zlk.includes(`'${key}'`)))
  add('1.7.0 新增单测文件齐全',
    ['src/lib/campusLife.test.ts', 'src/lib/campusMap.test.ts'].every(rel => existsSync(join(ROOT, rel))))

  const apk = newestApk()
  const sourceMtime = newestMtime(['src', 'src-tauri/src', 'package.json', 'index.html', 'vite.config.ts', 'src-tauri/Cargo.toml', 'src-tauri/tauri.conf.json', 'src-tauri/gen/android/app/build.gradle.kts'])
  add(`交付目录有 ${EXPECTED_VERSION} 的 arm64 签名包`, Boolean(apk) && apk.split('\\').pop() === `资料哭-${pkg.version}-android-arm64.apk`, apk ? apk.split('\\').pop() : '无')
  add('APK 晚于最新源码（不是旧包）', Boolean(apk) && statSync(apk).mtimeMs >= sourceMtime,
    apk ? `APK ${new Date(statSync(apk).mtimeMs).toLocaleString('zh-CN')} / 源码 ${new Date(sourceMtime).toLocaleString('zh-CN')}` : '')

  const failed = checks.filter(check => !check.ok)
  return {
    status: failed.length ? 'fail' : 'pass',
    detail: failed.length ? failed.map(check => `${check.name}${check.detail ? `（${check.detail}）` : ''}`).join('；') : `${checks.length} 项契约全过`,
    metrics: { checks },
  }
}

// 2) 新页面真浏览器验收
const DISMISS_SCRIPT = `(() => {
  const modal = document.querySelector('.update-modal')
  if (modal) {
    const button = modal.querySelector('.button-primary') || modal.querySelector('.icon-button')
    if (button) button.click()
  }
  return Boolean(modal)
})()`

const PICKUP_PROBE = `(async () => {
  const opener = window.__zlkOpenPage
  if (!opener) return { error: '__zlkOpenPage 未挂载' }
  opener('pickup')
  await new Promise(resolve => setTimeout(resolve, 800))
  const page = document.querySelector('.pickup-page')
  const entries = page ? [...page.querySelectorAll('[data-pickup-key]')] : []
  const width = window.innerWidth
  const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  const bad = []
  for (const el of page ? [page, ...page.querySelectorAll('*')] : []) {
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(el)
    if (style.backgroundImage && style.backgroundImage.includes('gradient')) bad.push('gradient:' + String(el.className).slice(0, 40))
    if (style.boxShadow && style.boxShadow !== 'none') bad.push('shadow:' + String(el.className).slice(0, 40))
  }
  const small = entries.filter(el => el.getBoundingClientRect().height < 44).map(el => el.dataset.pickupKey)
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--wr-accent').trim()
  const offscreen = entries.filter(el => {
    const rect = el.getBoundingClientRect()
    return rect.left < -1 || rect.right > width + 1 || rect.right > scrollWidth + 1
  }).map(el => el.dataset.pickupKey)
  // 1.6.0 包裹簿：真实填表添加 → 打开大字码 → 关闭 → 标记已取
  const setValue = (el, value) => {
    const proto = HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const parcelCode = 'CV-' + Date.now().toString().slice(-5)
  const codeInput = page ? page.querySelector('input[aria-label="包裹取件码"]') : null
  const stationInput = page ? page.querySelector('input[aria-label="包裹驿站"]') : null
  let parcelAdded = false
  let bigCodeVisible = false
  let bigCodeText = ''
  let parcelPicked = false
  let parcelError = ''
  if (codeInput && stationInput) {
    setValue(codeInput, parcelCode)
    setValue(stationInput, '东门驿站')
    await new Promise(resolve => setTimeout(resolve, 200))
    const addButton = [...page.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('添加包裹'))
    if (addButton) addButton.click()
    await new Promise(resolve => setTimeout(resolve, 500))
    const items = [...page.querySelectorAll('.pickup-local-item')]
    const hit = items.find(el => (el.textContent || '').includes(parcelCode))
    parcelAdded = Boolean(hit)
    if (hit) {
      const bigButton = hit.querySelector('[data-parcel-big]')
      if (bigButton) bigButton.click()
      await new Promise(resolve => setTimeout(resolve, 350))
      const overlay = page.querySelector('[data-pickup-bigcode]')
      bigCodeVisible = Boolean(overlay)
      bigCodeText = overlay ? (overlay.querySelector('.pickup-bigcode-code')?.textContent || '').trim() : ''
      const closeButton = overlay ? overlay.querySelector('button[aria-label="关闭大字码"]') : null
      if (closeButton) closeButton.click()
      await new Promise(resolve => setTimeout(resolve, 250))
      const hit2 = [...page.querySelectorAll('.pickup-local-item')].find(el => (el.textContent || '').includes(parcelCode))
      const toggleButton = hit2 ? hit2.querySelector('[data-parcel-toggle]') : null
      if (toggleButton) {
        toggleButton.click()
        await new Promise(resolve => setTimeout(resolve, 350))
        const hit3 = [...page.querySelectorAll('.pickup-local-item')].find(el => (el.textContent || '').includes(parcelCode))
        parcelPicked = Boolean(hit3 && hit3.classList.contains('is-picked'))
      }
    }
    const notice = page ? page.querySelector('.pickup-notice.is-error') : null
    parcelError = notice ? (notice.textContent || '').trim() : ''
  }
  return {
    visible: Boolean(page),
    entryCount: entries.length,
    keys: entries.map(el => el.dataset.pickupKey),
    overflow: Math.round(scrollWidth - width),
    offscreen,
    small,
    bad: bad.slice(0, 6),
    accent,
    parcelCode,
    parcelAdded,
    bigCodeVisible,
    bigCodeText,
    parcelPicked,
    parcelError,
  }
})()`

const CALENDAR_PROBE = `(async () => {
  window.__zlkOpenPage('calendar')
  await new Promise(resolve => setTimeout(resolve, 1100))
  const card = document.querySelector('.calendar-countdowns-card')
  const setValue = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const nameInput = card ? card.querySelector('input[aria-label="倒数日名称"]') : null
  const dateInput = card ? card.querySelector('input[aria-label="倒数日日期"]') : null
  let added = false
  let daysText = ''
  let errorText = ''
  if (nameInput && dateInput) {
    setValue(nameInput, 'CaveVerify 验收')
    setValue(dateInput, '2099-01-01')
    await new Promise(resolve => setTimeout(resolve, 200))
    const addButton = [...card.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('添加'))
    if (addButton) addButton.click()
    await new Promise(resolve => setTimeout(resolve, 1200))
    const items = [...card.querySelectorAll('.calendar-countdown-item')]
    const hit = items.find(el => (el.textContent || '').includes('CaveVerify 验收'))
    added = Boolean(hit)
    daysText = hit ? (hit.querySelector('.calendar-countdown-item-days')?.textContent || '').replace(/\\s+/g, ' ').trim() : ''
    const notice = document.querySelector('.calendar-notice')
    errorText = notice && notice.classList.contains('is-error') ? (notice.textContent || '').trim() : ''
  }
  const width = window.innerWidth
  const overflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - width
  return { cardVisible: Boolean(card), added, daysText, errorText, overflow: Math.round(overflow) }
})()`

const TIMETABLE_PROBE = `(async () => {
  window.__zlkOpenPage('timetable')
  await new Promise(resolve => setTimeout(resolve, 1000))
  const tools = document.querySelector('.tt-head-tools')
  const openButton = tools ? tools.querySelector('button[aria-label="导入课表"]') : null
  if (openButton) openButton.click()
  await new Promise(resolve => setTimeout(resolve, 500))
  const sheet = document.querySelector('.tt-import-guide')
  const jsonBox = sheet ? sheet.querySelector('.tt-json-box') : null
  const buttons = jsonBox ? [...jsonBox.querySelectorAll('button')] : []
  const exportButton = buttons.find(btn => (btn.textContent || '').includes('导出 JSON'))
  const importButton = buttons.find(btn => (btn.textContent || '').includes('导入 JSON'))
  const fileInput = document.querySelector('input[aria-label="选择课表 JSON 文件"]')
  const exportIcsButton = sheet ? sheet.querySelector('[data-tt-export-ics]') : null
  const tableBox = sheet ? sheet.querySelector('[data-tt-table-box]') : null
  const tableButtons = tableBox ? [...tableBox.querySelectorAll('button')] : []
  const tableInput = document.querySelector('input[aria-label="选择课表表格文件"]')
  const closeButton = sheet ? sheet.querySelector('.tt-range-close') : null
  // 1.6.0 A5：用真实 File + change 事件走一遍 CSV 导入，确认落进 localStorage 课表
  let tableImported = false
  let tableError = ''
  if (tableInput) {
    const csv = '\\uFEFF课程名,星期,开始节,结束节,周次,教室,老师\\nCaveVerify表格课,周四,7,8,1-8,B201,测试老师\\n'
    const file = new File([csv], 'cave-verify.csv', { type: 'text/csv' })
    const dt = new DataTransfer()
    dt.items.add(file)
    tableInput.files = dt.files
    tableInput.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 900))
    try {
      const saved = JSON.parse(localStorage.getItem('ziliaoku-timetable-blocks') || '[]')
      tableImported = Array.isArray(saved) && saved.some(block => block.name === 'CaveVerify表格课' && block.weekday === 4 && block.startSlot === 7 && block.endSlot === 8)
    } catch (error) { tableError = String(error) }
    const failure = document.querySelector('.tt-import-failure')
    if (failure) tableError = (failure.textContent || '').trim().slice(0, 140)
  }
  const stillSheet = document.querySelector('.tt-import-guide')
  const closeAfter = stillSheet ? stillSheet.querySelector('.tt-range-close') : null
  if (closeAfter) closeAfter.click()
  const finalScroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  return {
    sheetVisible: Boolean(sheet),
    jsonBoxVisible: Boolean(jsonBox),
    hasExport: Boolean(exportButton),
    hasImport: Boolean(importButton),
    hasFileInput: Boolean(fileInput),
    accept: fileInput ? fileInput.getAttribute('accept') : '',
    hasExportIcs: Boolean(exportIcsButton),
    hasTableBox: Boolean(tableBox),
    hasTemplate: tableButtons.some(btn => (btn.textContent || '').includes('下载模板')),
    hasTableImport: tableButtons.some(btn => (btn.textContent || '').includes('导入表格')),
    tableAccept: tableInput ? tableInput.getAttribute('accept') : '',
    tableImported,
    tableError,
    overflow: Math.round(finalScroll - window.innerWidth),
  }
})()`

const CAMPUS_PROBE = `(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const opener = window.__zlkOpenPage
  if (!opener) return { error: '__zlkOpenPage 未挂载' }
  // 手机真实入口：底栏「我」→「取件码 / 校园服务」按钮（手机侧栏是隐藏的）
  const meTab = [...document.querySelectorAll('.mobile-tabbar button')].find(btn => (btn.textContent || '').trim() === '我')
  let mobileEntry = false
  let pickupEntry = false
  if (meTab) {
    meTab.click()
    await sleep(600)
    const buttons = [...document.querySelectorAll('button')]
    pickupEntry = buttons.some(btn => (btn.textContent || '').includes('取件码') && (btn.textContent || '').includes('身份码'))
    const campusEntry = buttons.find(btn => (btn.textContent || '').includes('校园服务') && (btn.textContent || '').includes('网课'))
    mobileEntry = Boolean(campusEntry)
    if (campusEntry) campusEntry.click()
    await sleep(700)
  }
  let page = document.querySelector('.campus-page')
  if (!page) {
    opener('campus')
    await sleep(900)
    page = document.querySelector('.campus-page')
  }
  const tabs = page ? [...page.querySelectorAll('[data-campus-tab]')] : []
  const tabKeys = tabs.map(el => el.dataset.campusTab)
  const small = tabs.filter(el => el.getBoundingClientRect().height < 44).map(el => el.dataset.campusTab)
  const bad = []
  for (const el of page ? [page, ...page.querySelectorAll('*')] : []) {
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(el)
    if (style.backgroundImage && style.backgroundImage.includes('gradient')) bad.push('gradient:' + String(el.className).slice(0, 40))
    if (style.boxShadow && style.boxShadow !== 'none') bad.push('shadow:' + String(el.className).slice(0, 40))
  }
  const width = window.innerWidth
  const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  const clickTab = async key => {
    const button = page ? page.querySelector('[data-campus-tab="' + key + '"]') : null
    if (button) button.click()
    await sleep(400)
  }
  const setValue = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await clickTab('online')
  const platforms = page ? [...page.querySelectorAll('[data-platform-key]')] : []
  await clickTab('exams')
  const examName = 'CaveVerify 考试 ' + Date.now().toString().slice(-4)
  const titleInput = page ? page.querySelector('input[aria-label="考试名称"]') : null
  const dateInput = page ? page.querySelector('input[aria-label="考试日期"]') : null
  const locationInput = page ? page.querySelector('input[aria-label="考试地点"]') : null
  const seatInput = page ? page.querySelector('input[aria-label="考场座位"]') : null
  let added = false
  let daysText = ''
  let countdownNotice = ''
  let formError = ''
  if (titleInput && dateInput) {
    setValue(titleInput, examName)
    setValue(dateInput, '2099-01-02')
    if (locationInput) setValue(locationInput, '一教 101')
    if (seatInput) setValue(seatInput, '12')
    await sleep(200)
    const addButton = [...page.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('添加考试'))
    if (addButton) addButton.click()
    await sleep(600)
    const items = [...page.querySelectorAll('.campus-exam-item')]
    const hit = items.find(el => (el.textContent || '').includes(examName))
    added = Boolean(hit)
    daysText = hit ? (hit.querySelector('.campus-exam-days')?.textContent || '').replace(/\\s+/g, ' ').trim() : ''
    const countdownButton = hit ? [...hit.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('加入倒数日')) : null
    if (countdownButton) {
      countdownButton.click()
      await sleep(600)
      countdownNotice = (page.querySelector('.campus-notice')?.textContent || '').trim()
    }
    const notice = page.querySelector('.campus-notice.is-error')
    formError = notice ? (notice.textContent || '').trim() : ''
  }
  await clickTab('library')
  const libraryLinks = page ? [...page.querySelectorAll('[data-library-key]')] : []
  await clickTab('guides')
  const guides = page ? [...page.querySelectorAll('[data-guide-id]')] : []
  const firstHead = guides[0] ? guides[0].querySelector('.campus-guide-head') : null
  if (firstHead) firstHead.click()
  await sleep(300)
  const guideBody = page ? page.querySelector('[data-guide-body]') : null
  const guideSteps = guideBody ? guideBody.querySelectorAll('li').length : 0
  const finalScroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--wr-accent').trim()
  return {
    visible: Boolean(page),
    mobileEntry,
    pickupEntry,
    tabKeys,
    small,
    overflow: Math.round(Math.max(scrollWidth, finalScroll) - width),
    onlineCount: platforms.length,
    onlineKeys: platforms.map(el => el.dataset.platformKey),
    added,
    daysText,
    countdownNotice,
    formError,
    libraryCount: libraryLinks.length,
    libraryKeys: libraryLinks.map(el => el.dataset.libraryKey),
    guideCount: guides.length,
    guideSteps,
    bad: bad.slice(0, 6),
    accent,
  }
})()`

const CAMPUS_OVERFLOW_PROBE = `(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  window.__zlkOpenPage && window.__zlkOpenPage('campus')
  await sleep(800)
  const page = document.querySelector('.campus-page')
  const tabs = page ? [...page.querySelectorAll('[data-campus-tab]')] : []
  const out = {}
  for (const button of tabs) {
    button.click()
    await sleep(350)
    out[button.dataset.campusTab] = Math.round(Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth)
  }
  return out
})()`

const TOOLS_PROBE = `(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const opener = window.__zlkOpenPage
  if (!opener) return { error: '__zlkOpenPage 未挂载' }
  // 手机真实入口：底栏「我」→「学习工具」
  const meTab = [...document.querySelectorAll('.mobile-tabbar button')].find(btn => (btn.textContent || '').trim() === '我')
  let mobileEntry = false
  if (meTab) {
    meTab.click()
    await sleep(600)
    const entry = [...document.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('学习工具') && (btn.textContent || '').includes('待办'))
    mobileEntry = Boolean(entry)
    if (entry) entry.click()
    await sleep(700)
  }
  let page = document.querySelector('.tools-page')
  if (!page) {
    opener('tools')
    await sleep(900)
    page = document.querySelector('.tools-page')
  }
  const tabs = page ? [...page.querySelectorAll('[data-tools-tab]')] : []
  const tabKeys = tabs.map(el => el.dataset.toolsTab)
  const small = tabs.filter(el => el.getBoundingClientRect().height < 44).map(el => el.dataset.toolsTab)
  const width = window.innerWidth
  const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  const bad = []
  for (const el of page ? [page, ...page.querySelectorAll('*')] : []) {
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(el)
    if (style.backgroundImage && style.backgroundImage.includes('gradient')) bad.push('gradient:' + String(el.className).slice(0, 40))
    if (style.boxShadow && style.boxShadow !== 'none') bad.push('shadow:' + String(el.className).slice(0, 40))
  }
  const setValue = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const clickTab = async key => {
    const button = page ? page.querySelector('[data-tools-tab="' + key + '"]') : null
    if (button) button.click()
    await sleep(400)
  }
  // 1) 待办真实新增 + 勾选完成
  await clickTab('todos')
  const todoInput = page ? page.querySelector('input[aria-label="待办内容"]') : null
  let todoAdded = false
  let todoDone = false
  let todoError = ''
  if (todoInput) {
    setValue(todoInput, 'CaveVerify 待办 ' + Date.now().toString().slice(-4))
    await sleep(200)
    const addButton = [...page.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('添加待办'))
    if (addButton) addButton.click()
    await sleep(500)
    const rows = page ? [...page.querySelectorAll('.tools-row')] : []
    const hit = rows.find(el => (el.textContent || '').includes('CaveVerify 待办'))
    todoAdded = Boolean(hit)
    const check = hit ? hit.querySelector('.tools-check') : null
    if (check) { check.click(); await sleep(400); todoDone = check.classList.contains('is-checked') || (hit.classList.contains('is-done')) }
    const err = page ? page.querySelector('.tools-notice.is-error') : null
    todoError = err ? (err.textContent || '').trim() : ''
  }
  // 2) 绩点真实新增 + 汇总变化
  await clickTab('gpa')
  const nameInput = page ? page.querySelector('input[aria-label="课程名称"]') : null
  const creditInput = page ? page.querySelector('input[aria-label="学分"]') : null
  const scoreInput = page ? page.querySelector('input[aria-label="成绩"]') : null
  let gradeAdded = false
  let gradeGpa = ''
  let gradeError = ''
  if (nameInput && creditInput && scoreInput) {
    setValue(nameInput, 'CaveVerify 高数')
    setValue(creditInput, '4')
    setValue(scoreInput, '90')
    await sleep(200)
    const addButton = [...page.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('添加成绩'))
    if (addButton) addButton.click()
    await sleep(500)
    const rows = page ? [...page.querySelectorAll('.tools-row')] : []
    gradeAdded = rows.some(el => (el.textContent || '').includes('CaveVerify 高数'))
    const stat = page ? page.querySelector('.tools-stat b') : null
    const stats = page ? [...page.querySelectorAll('.tools-stat b')].map(el => (el.textContent || '').trim()) : []
    gradeGpa = stats[1] || ''
    const err = page ? page.querySelector('.tools-notice.is-error') : null
    gradeError = err ? (err.textContent || '').trim() : ''
  }
  // 2b) 目标绩点：4 学分 90 分（4.00）基础上，目标 2.5、再修 30 学分 → 新增需 2.30
  const goalInput = page ? page.querySelector('input[aria-label="目标绩点"]') : null
  const goalCreditsInput = page ? page.querySelector('input[aria-label="计划新增学分"]') : null
  let goalText = ''
  if (goalInput && goalCreditsInput) {
    setValue(goalInput, '2.5')
    setValue(goalCreditsInput, '30')
    await sleep(350)
    const result = page ? page.querySelector('[data-gpa-goal-result]') : null
    goalText = result ? (result.textContent || '').replace(/\\s+/g, ' ').trim() : ''
  }
  // 3) 学习计时手动补录 + 今日/累计统计
  await clickTab('study')
  const manualSubject = page ? page.querySelector('input[aria-label="补录内容"]') : null
  const manualMinutes = page ? page.querySelector('input[aria-label="补录分钟"]') : null
  let studyAdded = false
  let studySummary = ''
  let studyError = ''
  if (manualSubject && manualMinutes) {
    setValue(manualSubject, 'CaveVerify 英语')
    setValue(manualMinutes, '30')
    await sleep(200)
    const addButton = [...page.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('补录一条'))
    if (addButton) addButton.click()
    await sleep(500)
    const rows = page ? [...page.querySelectorAll('.tools-row')] : []
    studyAdded = rows.some(el => (el.textContent || '').includes('CaveVerify 英语'))
    const titleSmall = page ? page.querySelector('.tools-section-title small') : null
    studySummary = titleSmall ? (titleSmall.textContent || '').replace(/\\s+/g, ' ').trim() : ''
    const err = page ? page.querySelector('.tools-notice.is-error') : null
    studyError = err ? (err.textContent || '').trim() : ''
  }
  // 4) 校园流水记账：真实记一笔 12.50 支出并核对今日支出
  await clickTab('ledger')
  const ledgerAmount = page ? page.querySelector('input[aria-label="记账金额"]') : null
  const ledgerNote = page ? page.querySelector('input[aria-label="记账备注"]') : null
  let ledgerAdded = false
  let ledgerToday = ''
  let ledgerError = ''
  if (ledgerAmount && ledgerNote) {
    setValue(ledgerAmount, '12.5')
    setValue(ledgerNote, 'CaveVerify 午饭')
    await sleep(200)
    const addButton = page ? page.querySelector('[data-ledger-add]') : null
    if (addButton) addButton.click()
    await sleep(500)
    const rows = page ? [...page.querySelectorAll('.tools-row')] : []
    ledgerAdded = rows.some(el => (el.textContent || '').includes('CaveVerify 午饭'))
    const firstStat = page ? page.querySelector('[data-tools-panel="ledger"] .tools-stat b') : null
    ledgerToday = firstStat ? (firstStat.textContent || '').trim() : ''
    const err = page ? page.querySelector('.tools-notice.is-error') : null
    ledgerError = err ? (err.textContent || '').trim() : ''
  }
  const finalScroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--wr-accent').trim()
  return {
    visible: Boolean(page),
    mobileEntry,
    tabKeys,
    small,
    overflow: Math.round(Math.max(scrollWidth, finalScroll) - width),
    todoAdded,
    todoDone,
    todoError,
    gradeAdded,
    gradeGpa,
    gradeError,
    goalText,
    studyAdded,
    studySummary,
    studyError,
    ledgerAdded,
    ledgerToday,
    ledgerError,
    bad: bad.slice(0, 6),
    accent,
  }
})()`

const TOOLS_OVERFLOW_PROBE = `(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  window.__zlkOpenPage && window.__zlkOpenPage('tools')
  await sleep(800)
  const page = document.querySelector('.tools-page')
  const tabs = page ? [...page.querySelectorAll('[data-tools-tab]')] : []
  const out = {}
  for (const button of tabs) {
    button.click()
    await sleep(350)
    out[button.dataset.toolsTab] = Math.round(Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth)
  }
  return out
})()`

const LIFE_PROBE = `(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const opener = window.__zlkOpenPage
  if (!opener) return { error: '__zlkOpenPage 未挂载' }
  // 手机真实入口：底栏「我」→「校园生活」
  const meTab = [...document.querySelectorAll('.mobile-tabbar button')].find(btn => (btn.textContent || '').trim() === '我')
  let mobileEntry = false
  if (meTab) {
    meTab.click()
    await sleep(600)
    const entry = [...document.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('校园生活') && (btn.textContent || '').includes('空教室'))
    mobileEntry = Boolean(entry)
    if (entry) { entry.click(); await sleep(750) }
  }
  let page = document.querySelector('.life-page')
  if (!page) {
    opener('life')
    await sleep(900)
    page = document.querySelector('.life-page')
  }
  const tabs = page ? [...page.querySelectorAll('[data-life-tab]')] : []
  const tabKeys = tabs.map(el => el.dataset.lifeTab)
  const small = tabs.filter(el => el.getBoundingClientRect().height < 44).map(el => el.dataset.lifeTab)
  const width = window.innerWidth
  const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  const bad = []
  for (const el of page ? [page, ...page.querySelectorAll('*')] : []) {
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(el)
    if (style.backgroundImage && style.backgroundImage.includes('gradient')) bad.push('gradient:' + String(el.className).slice(0, 40))
    if (style.boxShadow && style.boxShadow !== 'none') bad.push('shadow:' + String(el.className).slice(0, 40))
  }
  const setValue = (el, value) => {
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const errText = () => {
    const err = page ? page.querySelector('.life-notice.is-error') : null
    return err ? (err.textContent || '').trim() : ''
  }
  const clickTab = async key => {
    const button = page ? page.querySelector('[data-life-tab="' + key + '"]') : null
    if (button) button.click()
    await sleep(450)
  }
  // 1) 空教室：添加 一教 101，当前时段应出现在空闲结果里
  let roomsAdded = false
  let roomsError = ''
  const roomBuilding = page ? page.querySelector('input[aria-label="教学楼"]') : null
  const roomName = page ? page.querySelector('input[aria-label="教室"]') : null
  const roomCap = page ? page.querySelector('input[aria-label="座位数"]') : null
  if (roomBuilding && roomName && roomCap) {
    setValue(roomBuilding, '一教')
    setValue(roomName, '101')
    setValue(roomCap, '60')
    await sleep(200)
    const add = page.querySelector('[data-room-add]')
    if (add) add.click()
    await sleep(500)
    const freeCards = [...page.querySelectorAll('[data-free-room]')]
    roomsAdded = freeCards.some(el => (el.textContent || '').includes('一教 101') && (el.textContent || '').includes('60 座'))
    roomsError = errText()
  }
  // 2) 洗衣房：添加 荟园3栋 1号机 → 开始洗（使用中）→ 洗完了（空闲）
  await clickTab('laundry')
  let laundryAdded = false
  let laundryWashing = false
  let laundryFreed = false
  let laundryError = ''
  const laundryArea = page ? page.querySelector('input[aria-label="洗衣房位置"]') : null
  const laundryName = page ? page.querySelector('input[aria-label="机器编号"]') : null
  if (laundryArea && laundryName) {
    setValue(laundryArea, '荟园3栋')
    setValue(laundryName, '1号机')
    await sleep(200)
    const add = page.querySelector('[data-laundry-add]')
    if (add) add.click()
    await sleep(500)
    let card = page.querySelector('[data-laundry-id]')
    laundryAdded = Boolean(card && (card.textContent || '').includes('荟园3栋') && (card.textContent || '').includes('1号机'))
    if (card) {
      const start = card.querySelector('[data-laundry-start]')
      if (start) start.click()
      await sleep(500)
      card = page.querySelector('[data-laundry-id]')
      laundryWashing = Boolean(card && card.dataset.laundryStatus === 'washing' && (card.textContent || '').includes('使用中'))
      const finish = card ? card.querySelector('[data-laundry-finish]') : null
      if (finish) finish.click()
      await sleep(450)
      card = page.querySelector('[data-laundry-id]')
      laundryFreed = Boolean(card && card.dataset.laundryStatus === 'free')
    }
    laundryError = errText()
  }
  // 3) 浴室：添加淋浴位 → 开始洗浴计时 → 结束并写入记录
  await clickTab('shower')
  let showerAdded = false
  let showerActive = false
  let showerLogged = false
  let showerTimer = ''
  let showerError = ''
  const showerArea = page ? page.querySelector('input[aria-label="浴室楼栋"]') : null
  const showerName = page ? page.querySelector('input[aria-label="淋浴位编号"]') : null
  if (showerArea && showerName) {
    setValue(showerArea, '荟园3栋')
    setValue(showerName, '2楼5号')
    await sleep(200)
    const add = page.querySelector('[data-shower-add]')
    if (add) add.click()
    await sleep(500)
    showerAdded = [...page.querySelectorAll('[data-shower-spot]')].some(el => (el.textContent || '').includes('荟园3栋') && (el.textContent || '').includes('2楼5号'))
    const start = page ? page.querySelector('[data-shower-start]') : null
    if (start) start.click()
    await sleep(600)
    const active = page ? page.querySelector('[data-shower-active]') : null
    showerActive = Boolean(active)
    showerTimer = active ? (active.querySelector('[data-shower-timer]')?.textContent || '').replace(/\\s+/g, ' ').trim() : ''
    const stop = active ? active.querySelector('[data-shower-stop]') : null
    if (stop) stop.click()
    await sleep(550)
    showerLogged = !page.querySelector('[data-shower-active]') && Boolean(page.querySelector('[data-shower-log]'))
    showerError = errText()
  }
  // 4) 座位预约：记 四楼 A12 → 已签到
  await clickTab('seat')
  let seatAdded = false
  let seatChecked = false
  let seatError = ''
  const seatArea = page ? page.querySelector('input[aria-label="座位区域"]') : null
  const seatNo = page ? page.querySelector('input[aria-label="座位号"]') : null
  const seatDate = page ? page.querySelector('input[aria-label="预约日期"]') : null
  const seatStart = page ? page.querySelector('input[aria-label="预约开始时间"]') : null
  const seatEnd = page ? page.querySelector('input[aria-label="预约结束时间"]') : null
  if (seatArea && seatNo && seatDate && seatStart && seatEnd) {
    setValue(seatArea, '四楼自习区')
    setValue(seatNo, 'A12')
    setValue(seatDate, '2027-01-05')
    setValue(seatStart, '09:00')
    setValue(seatEnd, '12:00')
    await sleep(200)
    const add = page.querySelector('[data-seat-add]')
    if (add) add.click()
    await sleep(550)
    let card = [...page.querySelectorAll('[data-seat-booking]')].find(el => (el.textContent || '').includes('A12'))
    seatAdded = Boolean(card && (card.textContent || '').includes('2027-01-05') && (card.textContent || '').includes('09:00–12:00'))
    const checkin = card ? card.querySelector('[data-seat-checkin]') : null
    if (checkin) checkin.click()
    await sleep(450)
    card = [...page.querySelectorAll('[data-seat-booking]')].find(el => (el.textContent || '').includes('A12'))
    seatChecked = Boolean(card && (card.textContent || '').includes('已签到'))
    seatError = errText()
  }
  // 5) 考研：默认倒计时 + 添加意向院校 + 加入倒数日
  await clickTab('kaoyan')
  let kaoyanCountdown = ''
  let kaoyanSchoolAdded = false
  let kaoyanCountdownAdded = false
  let kaoyanNotice = ''
  let kaoyanError = ''
  const countdown = page ? page.querySelector('[data-kaoyan-countdown]') : null
  kaoyanCountdown = countdown ? (countdown.textContent || '').replace(/\\s+/g, ' ').trim() : ''
  const kySchool = page ? page.querySelector('input[aria-label="考研院校"]') : null
  const kyMajor = page ? page.querySelector('input[aria-label="考研专业"]') : null
  if (kySchool && kyMajor) {
    setValue(kySchool, '华中农业大学')
    setValue(kyMajor, '水产')
    await sleep(200)
    const add = page.querySelector('[data-kaoyan-add]')
    if (add) add.click()
    await sleep(500)
    kaoyanSchoolAdded = [...page.querySelectorAll('[data-kaoyan-school]')].some(el => (el.textContent || '').includes('华中农业大学') && (el.textContent || '').includes('水产'))
    const addCountdown = page ? page.querySelector('[data-kaoyan-countdown-add]') : null
    if (addCountdown) addCountdown.click()
    await sleep(700)
    const notice = page ? page.querySelector('.life-notice') : null
    kaoyanNotice = notice ? (notice.textContent || '').trim() : ''
    kaoyanCountdownAdded = kaoyanNotice.includes('已加入校历倒数日')
    kaoyanError = errText()
  }
  const finalScroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--wr-accent').trim()
  return {
    visible: Boolean(page),
    mobileEntry,
    tabKeys,
    small,
    overflow: Math.round(Math.max(scrollWidth, finalScroll) - width),
    roomsAdded,
    roomsError,
    laundryAdded,
    laundryWashing,
    laundryFreed,
    laundryError,
    showerAdded,
    showerActive,
    showerTimer,
    showerLogged,
    showerError,
    seatAdded,
    seatChecked,
    seatError,
    kaoyanCountdown,
    kaoyanSchoolAdded,
    kaoyanCountdownAdded,
    kaoyanNotice,
    kaoyanError,
    bad: bad.slice(0, 6),
    accent,
  }
})()`

const LIFE_OVERFLOW_PROBE = `(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  window.__zlkOpenPage && window.__zlkOpenPage('life')
  await sleep(800)
  const page = document.querySelector('.life-page')
  const tabs = page ? [...page.querySelectorAll('[data-life-tab]')] : []
  const out = {}
  for (const button of tabs) {
    button.click()
    await sleep(350)
    out[button.dataset.lifeTab] = Math.round(Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth)
  }
  return out
})()`

const MAP_PROBE = `(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const opener = window.__zlkOpenPage
  if (!opener) return { error: '__zlkOpenPage 未挂载' }
  // 手机真实入口：底栏「我」→「校园地图」
  const meTab = [...document.querySelectorAll('.mobile-tabbar button')].find(btn => (btn.textContent || '').trim() === '我')
  let mobileEntry = false
  if (meTab) {
    meTab.click()
    await sleep(600)
    const entry = [...document.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('校园地图') && (btn.textContent || '').includes('2D'))
    mobileEntry = Boolean(entry)
    if (entry) { entry.click(); await sleep(750) }
  }
  let page = document.querySelector('.cmap-page')
  if (!page) {
    opener('map')
    await sleep(900)
    page = document.querySelector('.cmap-page')
  }
  const width = window.innerWidth
  const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  const bad = []
  for (const el of page ? [page, ...page.querySelectorAll('*')] : []) {
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(el)
    if (style.backgroundImage && style.backgroundImage.includes('gradient')) bad.push('gradient:' + String(el.className).slice(0, 40))
    if (style.boxShadow && style.boxShadow !== 'none') bad.push('shadow:' + String(el.className).slice(0, 40))
  }
  const setValue = (el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const svgMode = () => page ? (page.querySelector('[data-map-current-mode]')?.dataset.mapCurrentMode || document.querySelector('.ct-root [data-map-current-mode]')?.dataset.mapCurrentMode || '') : ''
  const placeCount = () => page ? page.querySelectorAll('[data-map-place]').length : 0
  const viewBoxAttr = () => page ? (page.querySelector('[data-map-viewbox]')?.dataset.mapViewbox || '') : ''
  const stageEl = page ? page.querySelector('[data-map-stage]') : null
  const geoBuildings = Number(stageEl?.dataset.mapGeoBuildings || 0)
  const geoRoads = Number(stageEl?.dataset.mapGeoRoads || 0)
  const modes = page ? [...page.querySelectorAll('[data-map-mode]')].map(el => el.dataset.mapMode) : []
  const initialMode = svgMode()
  const totalPlaces2d = placeCount()
  const allRows2d = page ? page.querySelectorAll('[data-map-place-row]').length : 0
  // 分类筛选：食堂
  const canteenChip = page ? page.querySelector('[data-map-cat="食堂"]') : null
  if (canteenChip) canteenChip.click()
  await sleep(350)
  const canteenRows = page ? page.querySelectorAll('[data-map-place-row]').length : 0
  const canteenDetail = page ? (page.querySelector('[data-map-selected-name]')?.textContent || '').trim() : ''
  const allChip = page ? page.querySelector('[data-map-cat="全部"]') : null
  if (allChip) allChip.click()
  await sleep(300)
  // 搜索：图书馆
  const search = page ? page.querySelector('[data-map-search]') : null
  let searchRows = 0
  let searchDetail = ''
  if (search) {
    setValue(search, '图书馆')
    await sleep(400)
    searchRows = page.querySelectorAll('[data-map-place-row]').length
    searchDetail = (page.querySelector('[data-map-selected-name]')?.textContent || '').trim()
  }
  // 收藏 + 只看收藏
  let favPressed = false
  let favOnlyRows = 0
  const favButton = page ? page.querySelector('[data-map-favorite]') : null
  if (favButton) {
    favButton.click()
    await sleep(350)
    favPressed = page.querySelector('[data-map-favorite]')?.getAttribute('aria-pressed') === 'true'
    const favFilter = page.querySelector('[data-map-fav-filter]')
    if (favFilter) favFilter.click()
    await sleep(400)
    favOnlyRows = page.querySelectorAll('[data-map-place-row]').length
    const favFilter2 = page.querySelector('[data-map-fav-filter]')
    if (favFilter2) favFilter2.click()
    if (search) setValue(search, '')
    await sleep(400)
  }
  // 点地图上的标记
  let markerDetail = ''
  const marker = page ? page.querySelector('[data-map-place="west-gate"]') : null
  if (marker) {
    marker.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await sleep(400)
    markerDetail = (page.querySelector('[data-map-selected-name]')?.textContent || '').trim()
  }
  // 缩放 / 复位 / 定位
  const vbFull = viewBoxAttr()
  const zoomInBtn = page ? page.querySelector('[data-map-zoom-in]') : null
  if (zoomInBtn) { zoomInBtn.click(); await sleep(350) }
  const vbZoomed = viewBoxAttr()
  const resetBtn = page ? page.querySelector('[data-map-zoom-reset]') : null
  if (resetBtn) { resetBtn.click(); await sleep(350) }
  const vbReset = viewBoxAttr()
  const locateBtn = page ? page.querySelector('[data-map-locate]') : null
  if (locateBtn) { locateBtn.click(); await sleep(350) }
  const vbLocated = viewBoxAttr()
  if (resetBtn) { resetBtn.click(); await sleep(300) }
  const zoomWorks = Boolean(vbFull && vbZoomed !== vbFull && vbReset === vbFull)
  const locateWorks = Boolean(vbLocated && vbLocated !== vbFull)
  // 双指捏合（2D）：两根手指从 35%/65% 拉到 20%/80%，视图宽度应缩窄、zoom 变大
  let pinchWorks = false
  let pinchZoom = 0
  const canvas2d = page ? page.querySelector('.cmap-canvas') : null
  if (canvas2d) {
    const r = canvas2d.getBoundingClientRect()
    const fire = (type, id, x, y) => canvas2d.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: r.left + x, clientY: r.top + y, buttons: 1 }))
    const vbBefore = viewBoxAttr()
    fire('pointerdown', 11, r.width * 0.35, r.height * 0.5)
    fire('pointerdown', 12, r.width * 0.65, r.height * 0.5)
    fire('pointermove', 11, r.width * 0.2, r.height * 0.5)
    fire('pointermove', 12, r.width * 0.8, r.height * 0.5)
    await sleep(220)
    const vbAfter = viewBoxAttr()
    fire('pointerup', 11, r.width * 0.2, r.height * 0.5)
    fire('pointerup', 12, r.width * 0.8, r.height * 0.5)
    await sleep(180)
    pinchZoom = Number(stageEl?.dataset.mapZoom || 0)
    pinchWorks = Boolean(vbBefore && vbAfter && vbAfter !== vbBefore && pinchZoom > 1.2)
    if (resetBtn) { resetBtn.click(); await sleep(300) }
  }
  // 3D / 像素扩展包：默认不自带，第一次点开应该出现下载面板；门禁从本地包源（pack-src/）下，不碰外网
  const downloadPack = async (id, readySelector) => {
    const btn = page ? page.querySelector('[data-map-pack-download="' + id + '"]') : null
    if (!btn) return
    btn.click()
    for (let i = 0; i < 80; i += 1) {
      await sleep(200)
      if (page && page.querySelector(readySelector)) return
    }
  }
  // 3D 视图：原生 WebGL 建模（1.8.2 起回到地图页舞台里，不再是 .ct-root 整页大屏）
  const mode3dButton = page ? page.querySelector('[data-map-mode="3d"]') : null
  if (mode3dButton) mode3dButton.click()
  await sleep(900)
  const packTwinPrompt = Boolean(page && page.querySelector('[data-map-pack="twin"]'))
  await downloadPack('twin', '[data-map-3d-canvas]')
  await sleep(1200)
  const mode3d = svgMode()
  const count3d = page ? page.querySelectorAll('[data-map-place]').length : 0
  const canvas3d = document.querySelector('[data-map-3d-canvas]')
  const wrap3d = document.querySelector('.cmap-3d-wrap')
  const buildings3d = Number(canvas3d?.dataset.map3dBuildings || 0)
  const ready3d = canvas3d?.dataset.map3dReady === '1'
  const yawBefore = Number(canvas3d?.dataset.map3dYaw || 0)
  if (wrap3d) {
    const r = wrap3d.getBoundingClientRect()
    const fire3d = (type, id, x, y) => wrap3d.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: id === 21, clientX: r.left + x, clientY: r.top + y, buttons: 1 }))
    fire3d('pointerdown', 21, r.width * 0.5, r.height * 0.5)
    fire3d('pointermove', 21, r.width * 0.72, r.height * 0.56)
    fire3d('pointerup', 21, r.width * 0.72, r.height * 0.56)
    await sleep(450)
  }
  const yawAfter = Number(document.querySelector('[data-map-3d-canvas]')?.dataset.map3dYaw || 0)
  const labels3d = Number(document.querySelector('[data-map-3d-canvas]')?.dataset.map3dLabels || 0)
  const pins3d = page ? [...page.querySelectorAll('[data-map-3d-pin]')].filter(el => el.style.display !== 'none').length : 0
  const hud3d = (document.querySelector('.cmap-3d-hud')?.textContent || '').trim()
  const namesToggle3d = Boolean(page && page.querySelector('[data-map-names-toggle]'))
  // 像素视图（1.8.2 起底图是按需下载的画稿 pack，先进下载面板再出画布）
  const pixelButton = page ? page.querySelector('[data-map-mode="pixel"]') : null
  if (pixelButton) pixelButton.click()
  await sleep(700)
  const packPixelPrompt = Boolean(page && page.querySelector('[data-map-pack="pixel"]'))
  await downloadPack('pixel', '[data-map-pixel-canvas]')
  await sleep(700)
  const modePixel = svgMode()
  const countPixel = placeCount()
  const pixelCanvas = page ? page.querySelector('[data-map-pixel-canvas]') : null
  const pixelCols = Number(pixelCanvas?.dataset.mapPixelCols || 0)
  const pixelRows = Number(pixelCanvas?.dataset.mapPixelRows || 0)
  const caption = page ? (page.querySelector('[data-map-pixel-caption]')?.textContent || '').trim() : ''
  const finalScroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--wr-accent').trim()
  return {
    visible: Boolean(page),
    mobileEntry,
    modes,
    initialMode,
    totalPlaces2d,
    allRows2d,
    geoBuildings,
    geoRoads,
    canteenRows,
    canteenDetail,
    searchRows,
    searchDetail,
    favPressed,
    favOnlyRows,
    markerDetail,
    zoomWorks,
    locateWorks,
    pinchWorks,
    pinchZoom,
    mode3d,
    packTwinPrompt,
    count3d,
    buildings3d,
    ready3d,
    yawBefore,
    yawAfter,
    yawWorks: Math.abs(yawAfter - yawBefore) > 0.02,
    labels3d,
    pins3d,
    hud3d,
    namesToggle3d,
    modePixel,
    packPixelPrompt,
    countPixel,
    pixelCols,
    pixelRows,
    caption,
    overflow: Math.round(Math.max(scrollWidth, finalScroll) - width),
    bad: bad.slice(0, 6),
    accent,
  }
})()`

const MAP_OVERFLOW_PROBE = `(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  window.__zlkOpenPage && window.__zlkOpenPage('map')
  await sleep(850)
  const page = document.querySelector('.cmap-page')
  const modes = page ? [...page.querySelectorAll('[data-map-mode]')] : []
  const out = {}
  for (const button of modes) {
    button.click()
    await sleep(400)
    out[button.dataset.mapMode] = Math.round(Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth)
  }
  return out
})()`

const OVERFLOW_PROBE = `(() => {
  const width = window.innerWidth
  return Math.round(Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - width)
})()`

async function waitHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return true
    } catch { /* 还没起 */ }
    await sleep(300)
  }
  throw new Error(`预览服务 ${url} 未就绪`)
}

async function caveUiGate(ctx) {
  const { outDir } = ctx
  mkdirSync(outDir, { recursive: true })
  const previewPort = 4198
  const port = 9355
  // 1.8.2：3D / 像素数据包改为按需下载（不在 dist 里）→ 门禁起一个本地包源（pack-src/）顶替 zlk-assets，离线可跑
  const packPort = 4199
  const packDir = join(ROOT, 'pack-src')
  const packServer = createServer((req, res) => {
    const name = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '')
    const file = join(packDir, name)
    if (!/^[\w.-]+$/.test(name) || !existsSync(file)) { res.writeHead(404); res.end(); return }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Access-Control-Allow-Origin': '*', 'Content-Length': statSync(file).size })
    res.end(readFileSync(file))
  })
  packServer.listen(packPort, '127.0.0.1')
  const preview = ctx.spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(previewPort), '--strictPort'])
  const problems = []
  const artifacts = []
  const metrics = {}
  try {
    await waitHttp(`http://127.0.0.1:${previewPort}/`, 20000)
    const { child: chrome } = launchChrome({ chromePath: CONFIG.env.CHROME, port, url: `http://127.0.0.1:${previewPort}/`, extraArgs: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
    try {
      const page = await waitForPage(port)
      const cdp = await connectCdp(page.webSocketDebuggerUrl)
      try {
        await cdp.send('Page.enable')
        await cdp.send('Runtime.enable')
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true })
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
        // 门禁里把地图扩展包下载源指到本地 4199（生产代码默认走 gh-proxy / raw.githubusercontent）
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('zlk.mappack.base', 'http://127.0.0.1:${packPort}/') } catch (e) {}` })
        const load390 = cdp.once('Page.loadEventFired', 10000).catch(() => null)
        await cdp.send('Page.navigate', { url: `http://127.0.0.1:${previewPort}/` })
        await load390
        await sleep(2400)
        await cdp.evaluate(DISMISS_SCRIPT)
        await sleep(400)

        const pickup = await cdp.evaluate(PICKUP_PROBE)
        metrics.pickup390 = pickup
        const pickupShot = join(outDir, 'pickup-390.png')
        await cdp.screenshot(pickupShot)
        artifacts.push(relative(ROOT, pickupShot))
        if (pickup.error) problems.push(`取件码页：${pickup.error}`)
        else {
          if (!pickup.visible) problems.push('取件码页不可见')
          if (pickup.entryCount !== 7) problems.push(`取件码入口 ${pickup.entryCount} 个（应 7）`)
          if (pickup.overflow > 1) problems.push(`取件码页横向溢出 ${pickup.overflow}px`)
          if (pickup.offscreen?.length) problems.push(`取件码入口超出屏幕：${pickup.offscreen.join(',')}`)
          if (pickup.small?.length) problems.push(`取件码入口触控高 <44px：${pickup.small.join(',')}`)
          if (pickup.bad?.length) problems.push(`取件码页出现渐变/投影：${pickup.bad.join(' ')}`)
          if (pickup.accent !== '#2e7be9') problems.push(`品牌强调色异常：${pickup.accent || '空'}`)
          if (!pickup.parcelAdded) problems.push(`包裹簿添加未生效${pickup.parcelError ? `（${pickup.parcelError}）` : ''}`)
          else {
            if (!pickup.bigCodeVisible) problems.push('包裹大字码没打开')
            else if (pickup.bigCodeText !== pickup.parcelCode) problems.push(`大字码显示不对：「${pickup.bigCodeText}」应「${pickup.parcelCode}」`)
            if (!pickup.parcelPicked) problems.push('包裹标记已取未生效')
          }
        }

        const calendar = await cdp.evaluate(CALENDAR_PROBE)
        metrics.calendar390 = calendar
        const calendarShot = join(outDir, 'calendar-390.png')
        await cdp.screenshot(calendarShot)
        artifacts.push(relative(ROOT, calendarShot))
        if (!calendar.cardVisible) problems.push('校历倒数日区域不可见')
        if (!calendar.added) problems.push(`倒数日新增未生效${calendar.errorText ? `（${calendar.errorText}）` : ''}`)
        else if (!/\d+\s*天后/.test(calendar.daysText)) problems.push(`倒数日天数显示不对：「${calendar.daysText}」`)
        if (calendar.overflow > 1) problems.push(`校历页横向溢出 ${calendar.overflow}px`)

        const timetable = await cdp.evaluate(TIMETABLE_PROBE)
        metrics.timetable390 = timetable
        const timetableShot = join(outDir, 'timetable-json-390.png')
        await cdp.screenshot(timetableShot)
        artifacts.push(relative(ROOT, timetableShot))
        if (!timetable.sheetVisible) problems.push('课表导入弹层打不开')
        if (!timetable.jsonBoxVisible) problems.push('课表导入弹层没有 JSON 区域')
        if (!timetable.hasExport) problems.push('缺少「导出 JSON」按钮')
        if (!timetable.hasImport) problems.push('缺少「导入 JSON」按钮')
        if (!timetable.hasFileInput) problems.push('缺少课表 JSON 文件选择框')
        if (timetable.accept && !timetable.accept.includes('.json')) problems.push(`JSON 文件选择框 accept 不对：${timetable.accept}`)
        if (!timetable.hasExportIcs) problems.push('缺少「导出 ICS」按钮')
        if (!timetable.hasTableBox) problems.push('课表导入弹层没有表格/Excel 区域')
        if (!timetable.hasTemplate) problems.push('缺少「下载模板」按钮')
        if (!timetable.hasTableImport) problems.push('缺少「导入表格」按钮')
        if (timetable.tableAccept && (!timetable.tableAccept.includes('.xlsx') || !timetable.tableAccept.includes('.csv'))) problems.push(`表格文件选择框 accept 不对：${timetable.tableAccept}`)
        if (!timetable.tableImported) problems.push(`CSV 课表导入未生效${timetable.tableError ? `（${timetable.tableError}）` : ''}`)
        if (timetable.overflow > 1) problems.push(`课表页横向溢出 ${timetable.overflow}px`)

        const campus = await cdp.evaluate(CAMPUS_PROBE)
        metrics.campus390 = campus
        const campusShot = join(outDir, 'campus-390.png')
        await cdp.screenshot(campusShot)
        artifacts.push(relative(ROOT, campusShot))
        await cdp.evaluate(`(() => { document.querySelector('[data-campus-tab="exams"]')?.click(); return true })()`)
        await sleep(400)
        const campusExamShot = join(outDir, 'campus-exams-390.png')
        await cdp.screenshot(campusExamShot)
        artifacts.push(relative(ROOT, campusExamShot))
        if (campus.error) problems.push(`校园服务页：${campus.error}`)
        else {
          if (!campus.visible) problems.push('校园服务页不可见')
          if (!campus.mobileEntry) problems.push('手机底栏「我」页找不到校园服务入口')
          if (!campus.pickupEntry) problems.push('手机底栏「我」页找不到取件码入口')
          if ((campus.tabKeys || []).join(',') !== 'online,exams,library,guides') problems.push(`校园服务页签不对：${(campus.tabKeys || []).join(',')}`)
          if (campus.overflow > 1) problems.push(`校园服务页横向溢出 ${campus.overflow}px`)
          if (campus.small?.length) problems.push(`校园服务页签触控高 <44px：${campus.small.join(',')}`)
          if (campus.onlineCount < 5) problems.push(`网课入口 ${campus.onlineCount} 个（应 ≥5）`)
          if (!campus.added) problems.push(`考试新增未生效${campus.formError ? `（${campus.formError}）` : ''}`)
          else if (!/\d+\s*天后/.test(campus.daysText)) problems.push(`考试天数显示不对：「${campus.daysText}」`)
          if (campus.added && !campus.countdownNotice.includes('已加入校历倒数日')) problems.push(`加入倒数日失败：「${campus.countdownNotice || '无提示'}」`)
          if (campus.libraryCount < 3) problems.push(`馆藏入口 ${campus.libraryCount} 个（应 ≥3）`)
          if (campus.guideCount < 5) problems.push(`校园攻略 ${campus.guideCount} 篇（应 ≥5）`)
          if (campus.guideSteps < 2) problems.push(`攻略展开后步骤 ${campus.guideSteps} 条（应 ≥2）`)
          if (campus.bad?.length) problems.push(`校园服务页出现渐变/投影：${campus.bad.join(' ')}`)
          if (campus.accent !== '#2e7be9') problems.push(`品牌强调色异常：${campus.accent || '空'}`)
        }

        const tools = await cdp.evaluate(TOOLS_PROBE)
        metrics.tools390 = tools
        const toolsStudyShot = join(outDir, 'tools-study-390.png')
        await cdp.screenshot(toolsStudyShot)
        artifacts.push(relative(ROOT, toolsStudyShot))
        await cdp.evaluate(`(() => { document.querySelector('[data-tools-tab="todos"]')?.click(); return true })()`)
        await sleep(350)
        const toolsTodosShot = join(outDir, 'tools-todos-390.png')
        await cdp.screenshot(toolsTodosShot)
        artifacts.push(relative(ROOT, toolsTodosShot))
        await cdp.evaluate(`(() => { document.querySelector('[data-tools-tab="gpa"]')?.click(); return true })()`)
        await sleep(350)
        const toolsGpaShot = join(outDir, 'tools-gpa-390.png')
        await cdp.screenshot(toolsGpaShot)
        artifacts.push(relative(ROOT, toolsGpaShot))
        await cdp.evaluate(`(() => { document.querySelector('[data-tools-tab="ledger"]')?.click(); return true })()`)
        await sleep(350)
        const toolsLedgerShot = join(outDir, 'tools-ledger-390.png')
        await cdp.screenshot(toolsLedgerShot)
        artifacts.push(relative(ROOT, toolsLedgerShot))
        if (tools.error) problems.push(`学习工具页：${tools.error}`)
        else {
          if (!tools.visible) problems.push('学习工具页不可见')
          if (!tools.mobileEntry) problems.push('手机底栏「我」页找不到学习工具入口')
          if ((tools.tabKeys || []).join(',') !== 'todos,gpa,study,ledger') problems.push(`学习工具页签不对：${(tools.tabKeys || []).join(',')}`)
          if (tools.overflow > 1) problems.push(`学习工具页横向溢出 ${tools.overflow}px`)
          if (tools.small?.length) problems.push(`学习工具页签触控高 <44px：${tools.small.join(',')}`)
          if (!tools.todoAdded) problems.push(`待办新增未生效${tools.todoError ? `（${tools.todoError}）` : ''}`)
          else if (!tools.todoDone) problems.push('待办勾选完成未生效')
          if (!tools.gradeAdded) problems.push(`成绩新增未生效${tools.gradeError ? `（${tools.gradeError}）` : ''}`)
          else if (tools.gradeGpa !== '4.00') problems.push(`绩点计算结果不对：「${tools.gradeGpa}」（应 4.00）`)
          if (!tools.goalText) problems.push('目标绩点计算结果没显示')
          else if (!tools.goalText.includes('2.30')) problems.push(`目标绩点结果不对：「${tools.goalText}」（应含 2.30）`)
          if (!tools.studyAdded) problems.push(`学习补录未生效${tools.studyError ? `（${tools.studyError}）` : ''}`)
          else if (!/今日 \d+ 分钟/.test(tools.studySummary || '')) problems.push(`学习统计显示不对：「${tools.studySummary || '空'}」`)
          if (!tools.ledgerAdded) problems.push(`记账新增未生效${tools.ledgerError ? `（${tools.ledgerError}）` : ''}`)
          else if (tools.ledgerToday !== '¥12.50') problems.push(`今日支出显示不对：「${tools.ledgerToday}」（应 ¥12.50）`)
          if (tools.bad?.length) problems.push(`学习工具页出现渐变/投影：${tools.bad.join(' ')}`)
          if (tools.accent !== '#2e7be9') problems.push(`品牌强调色异常：${tools.accent || '空'}`)
        }

        // ---- 1.7.0 校园生活五件套 ----
        const life = await cdp.evaluate(LIFE_PROBE)
        metrics.life390 = life
        const lifeKaoyanShot = join(outDir, 'life-kaoyan-390.png')
        await cdp.screenshot(lifeKaoyanShot)
        artifacts.push(relative(ROOT, lifeKaoyanShot))
        await cdp.evaluate(`(() => { document.querySelector('[data-life-tab="rooms"]')?.click(); return true })()`)
        await sleep(400)
        const lifeRoomsShot = join(outDir, 'life-rooms-390.png')
        await cdp.screenshot(lifeRoomsShot)
        artifacts.push(relative(ROOT, lifeRoomsShot))
        await cdp.evaluate(`(() => { document.querySelector('[data-life-tab="laundry"]')?.click(); return true })()`)
        await sleep(400)
        const lifeLaundryShot = join(outDir, 'life-laundry-390.png')
        await cdp.screenshot(lifeLaundryShot)
        artifacts.push(relative(ROOT, lifeLaundryShot))
        if (life.error) problems.push(`校园生活页：${life.error}`)
        else {
          if (!life.visible) problems.push('校园生活页不可见')
          if (!life.mobileEntry) problems.push('手机底栏「我」页找不到校园生活入口')
          if ((life.tabKeys || []).join(',') !== 'rooms,laundry,shower,seat,kaoyan') problems.push(`校园生活页签不对：${(life.tabKeys || []).join(',')}`)
          if (life.overflow > 1) problems.push(`校园生活页横向溢出 ${life.overflow}px`)
          if (life.small?.length) problems.push(`校园生活页签触控高 <44px：${life.small.join(',')}`)
          if (!life.roomsAdded) problems.push(`空教室添加/筛选未生效${life.roomsError ? `（${life.roomsError}）` : ''}`)
          if (!life.laundryAdded) problems.push(`洗衣房添加未生效${life.laundryError ? `（${life.laundryError}）` : ''}`)
          else {
            if (!life.laundryWashing) problems.push('洗衣机开始洗未显示使用中')
            if (!life.laundryFreed) problems.push('洗衣机洗完了未回到空闲')
          }
          if (!life.showerAdded) problems.push(`浴室淋浴位添加未生效${life.showerError ? `（${life.showerError}）` : ''}`)
          else {
            if (!life.showerActive) problems.push('洗浴计时未开始')
            else if (!/已用 \d{2}:\d{2}/.test(life.showerTimer || '')) problems.push(`洗浴计时显示不对：「${life.showerTimer || '空'}」`)
            if (!life.showerLogged) problems.push('结束洗浴后未写入记录/未释放淋浴位')
          }
          if (!life.seatAdded) problems.push(`座位预约添加未生效${life.seatError ? `（${life.seatError}）` : ''}`)
          else if (!life.seatChecked) problems.push('座位预约标记签到未生效')
          if (!/还有 \d+ 天/.test(life.kaoyanCountdown || '')) problems.push(`考研倒计时显示不对：「${life.kaoyanCountdown || '空'}」`)
          if (!life.kaoyanSchoolAdded) problems.push(`考研意向院校添加未生效${life.kaoyanError ? `（${life.kaoyanError}）` : ''}`)
          if (!life.kaoyanCountdownAdded) problems.push(`考研加入倒数日失败：「${life.kaoyanNotice || '无提示'}」`)
          if (life.bad?.length) problems.push(`校园生活页出现渐变/投影：${life.bad.join(' ')}`)
          if (life.accent !== '#2e7be9') problems.push(`校园生活页品牌强调色异常：${life.accent || '空'}`)
        }

        // ---- 1.7.0 校园地图 2D / 3D / 像素 ----
        const map = await cdp.evaluate(MAP_PROBE)
        metrics.map390 = map
        const mapPixelShot = join(outDir, 'map-pixel-390.png')
        await cdp.screenshot(mapPixelShot)
        artifacts.push(relative(ROOT, mapPixelShot))
        await cdp.evaluate(`(() => { document.querySelector('[data-map-mode="2d"]')?.click(); return true })()`)
        await sleep(400)
        const map2dShot = join(outDir, 'map-2d-390.png')
        await cdp.screenshot(map2dShot)
        artifacts.push(relative(ROOT, map2dShot))
        await cdp.evaluate(`(() => { document.querySelector('[data-map-mode="3d"]')?.click(); return true })()`)
        await sleep(1100)
        const map3dShot = join(outDir, 'map-3d-390.png')
        await cdp.screenshot(map3dShot)
        artifacts.push(relative(ROOT, map3dShot))
        if (map.error) problems.push(`校园地图页：${map.error}`)
        else {
          if (!map.visible) problems.push('校园地图页不可见')
          if (!map.mobileEntry) problems.push('手机底栏「我」页找不到校园地图入口')
          if ((map.modes || []).join(',') !== '2d,3d,pixel') problems.push(`校园地图视图按钮不对：${(map.modes || []).join(',')}`)
          if (map.initialMode !== '2d') problems.push(`校园地图初始视图不是 2D：${map.initialMode}`)
          if (map.totalPlaces2d < 5) problems.push(`校园地图 2D 默认标记数 ${map.totalPlaces2d}（应 ≥5，标签与标记一对一）`)
          if (map.allRows2d !== 54) problems.push(`校园地图地点清单 ${map.allRows2d} 个（应 54）`)
          if (map.geoBuildings < 350 || map.geoRoads < 300) problems.push(`校园地图真实几何数量异常：buildings=${map.geoBuildings} roads=${map.geoRoads}`)
          if (map.canteenRows !== 5) problems.push(`校园地图「食堂」筛选 ${map.canteenRows} 个（应 5）`)
          if (map.canteenDetail !== '桃园食堂') problems.push(`切换「食堂」后选中地点不对：「${map.canteenDetail}」（应 桃园食堂）`)
          if (map.searchRows < 1 || map.searchRows > 5 || map.searchDetail !== '图书馆') problems.push(`搜索「图书馆」结果不对：${map.searchRows} 个 / ${map.searchDetail}`)
          if (!map.favPressed) problems.push('校园地图收藏切换未生效')
          if (map.favOnlyRows !== 1) problems.push(`只看收藏结果 ${map.favOnlyRows} 个（应 1）`)
          if (map.markerDetail !== '西大门') problems.push(`点地图标记未切换地点：「${map.markerDetail}」（应 西大门）`)
          if (!map.zoomWorks) problems.push('校园地图放大/全图复位按钮未改变视图')
          if (!map.locateWorks) problems.push('校园地图「定位」按钮未移动视图')
          if (!map.pinchWorks) problems.push(`校园地图 2D 双指捏合未生效：zoom=${map.pinchZoom}`)
          if (!map.packTwinPrompt) problems.push('3D 数字孪生数据包没有走"先下载"面板（疑似被打进安装包）')
          if (!map.packPixelPrompt) problems.push('像素画稿包没有走"先下载"面板（疑似被打进安装包）')
          if (!map.namesToggle3d) problems.push('3D 视图缺少「显示名称」开关')
          if (map.mode3d !== '3d' || map.count3d < 20 || map.buildings3d !== 423 || !map.ready3d) problems.push(`3D 视图异常：mode=${map.mode3d} places=${map.count3d} buildings=${map.buildings3d} ready=${map.ready3d}`)
          if (!map.yawWorks) problems.push(`3D 视图拖动旋转未生效：yaw ${map.yawBefore} -> ${map.yawAfter}`)
          if (map.pins3d < 4 || map.labels3d < 4 || map.pins3d !== map.labels3d || !map.hud3d) problems.push(`3D 标记/标注异常：pins=${map.pins3d} labels=${map.labels3d} hud=${map.hud3d || '空'}`)
          if (map.modePixel !== 'pixel' || map.countPixel < 5 || map.pixelCols !== 125 || map.pixelRows !== 86 || !map.caption) problems.push(`像素视图切换异常：mode=${map.modePixel} places=${map.countPixel} grid=${map.pixelCols}×${map.pixelRows} caption=${map.caption || '空'}`)
          if (map.overflow > 1) problems.push(`校园地图页横向溢出 ${map.overflow}px`)
          if (map.bad?.length) problems.push(`校园地图页出现渐变/投影：${map.bad.join(' ')}`)
          if (map.accent !== '#2e7be9') problems.push(`校园地图页品牌强调色异常：${map.accent || '空'}`)
        }

        // 360 宽再量一次：取件码 + 校历 + 校园服务 + 学习工具不能挤爆
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 2, mobile: true })
        const narrowOpen = cdp.once('Page.loadEventFired', 10000).catch(() => null)
        await cdp.send('Page.navigate', { url: `http://127.0.0.1:${previewPort}/` })
        await narrowOpen
        await sleep(2200)
        await cdp.evaluate(DISMISS_SCRIPT)
        await sleep(300)
        await cdp.evaluate(`window.__zlkOpenPage && window.__zlkOpenPage('pickup')`)
        await sleep(700)
        const pickup360 = await cdp.evaluate(OVERFLOW_PROBE)
        const pickup360Shot = join(outDir, 'pickup-360.png')
        await cdp.screenshot(pickup360Shot)
        artifacts.push(relative(ROOT, pickup360Shot))
        await cdp.evaluate(`window.__zlkOpenPage && window.__zlkOpenPage('calendar')`)
        await sleep(900)
        const calendar360 = await cdp.evaluate(OVERFLOW_PROBE)
        const campus360 = await cdp.evaluate(CAMPUS_OVERFLOW_PROBE)
        const campus360Shot = join(outDir, 'campus-360.png')
        await cdp.screenshot(campus360Shot)
        artifacts.push(relative(ROOT, campus360Shot))
        const tools360 = await cdp.evaluate(TOOLS_OVERFLOW_PROBE)
        const tools360Shot = join(outDir, 'tools-360.png')
        await cdp.screenshot(tools360Shot)
        artifacts.push(relative(ROOT, tools360Shot))
        const life360 = await cdp.evaluate(LIFE_OVERFLOW_PROBE)
        const life360Shot = join(outDir, 'life-360.png')
        await cdp.screenshot(life360Shot)
        artifacts.push(relative(ROOT, life360Shot))
        const map360 = await cdp.evaluate(MAP_OVERFLOW_PROBE)
        const map360Shot = join(outDir, 'map-360.png')
        await cdp.screenshot(map360Shot)
        artifacts.push(relative(ROOT, map360Shot))
        metrics.overflow360 = { pickup: pickup360, calendar: calendar360, campus: campus360, tools: tools360, life: life360, map: map360 }
        if (pickup360 > 1) problems.push(`360 宽取件码页横向溢出 ${pickup360}px`)
        if (calendar360 > 1) problems.push(`360 宽校历页横向溢出 ${calendar360}px`)
        for (const [key, value] of Object.entries(campus360 || {})) {
          if (value > 1) problems.push(`360 宽校园服务「${key}」横向溢出 ${value}px`)
        }
        for (const [key, value] of Object.entries(tools360 || {})) {
          if (value > 1) problems.push(`360 宽学习工具「${key}」横向溢出 ${value}px`)
        }
        for (const [key, value] of Object.entries(life360 || {})) {
          if (value > 1) problems.push(`360 宽校园生活「${key}」横向溢出 ${value}px`)
        }
        for (const [key, value] of Object.entries(map360 || {})) {
          if (value > 1) problems.push(`360 宽校园地图「${key}」横向溢出 ${value}px`)
        }
      } finally { cdp.close() }
    } finally { killTree(chrome) }
  } finally { killTree(preview); packServer.close() }

  return {
    status: problems.length ? 'fail' : 'pass',
    detail: problems.length
      ? problems.join('；')
      : `取件码 7 入口 + 包裹簿大字码「${metrics.pickup390?.bigCodeText}」/ 品牌色 ${metrics.pickup390?.accent} / 倒数日真实新增「${metrics.calendar390?.daysText}」/ 课表表格真实导入=${metrics.timetable390?.tableImported} / 手机「我」页入口可进校园服务/学习工具/校园生活/校园地图 / 校园服务 4 页签（网课 ${metrics.campus390?.onlineCount}、馆藏 ${metrics.campus390?.libraryCount}、攻略 ${metrics.campus390?.guideCount}）/ 考试新增「${metrics.campus390?.daysText}」并加入倒数日 / 学习工具 4 页签（待办/绩点 ${metrics.tools390?.gradeGpa}/目标 ${metrics.tools390?.goalText}/计时 ${metrics.tools390?.studySummary || ''}/记账 ${metrics.tools390?.ledgerToday || ''}）/ 校园生活 5 页签全真实操作（空教室 ${metrics.life390?.roomsAdded}、洗衣 ${metrics.life390?.laundryFreed}、洗浴 ${metrics.life390?.showerLogged}、座位 ${metrics.life390?.seatChecked}、考研「${metrics.life390?.kaoyanCountdown || ''}」/倒数日 ${metrics.life390?.kaoyanCountdownAdded}）/ 校园地图真实几何 2D/3D/像素三视图（地点 ${metrics.map390?.totalPlaces2d}、建筑 ${metrics.map390?.geoBuildings}、道路 ${metrics.map390?.geoRoads}、收藏 ${metrics.map390?.favPressed}、3D 建筑 ${metrics.map390?.buildings3d}、3D/像素先下载面板 ${metrics.map390?.packTwinPrompt}/${metrics.map390?.packPixelPrompt}、缩放/定位 ${metrics.map390?.zoomWorks}/${metrics.map390?.locateWorks}）/ 360 宽无溢出`,
    metrics,
    artifacts,
  }
}

/** 4) 真机安装门禁：复用既有 device 门禁（装最新签名包 → 冷启 → 前台/首屏/返回/崩溃日志），再补版本自检。 */
async function deviceInstallGate(ctx) {
  const result = await gates.device(ctx)
  if (result.status === 'skip') {
    return { ...result, status: 'fail', detail: `验收要求装到手机上，但没有可用设备：${result.detail || ''}` }
  }
  if (result.status !== 'pass') return result
  const pkgVersion = JSON.parse(readText('package.json')).version
  const serial = result.metrics?.serial
  const args = [...(serial ? ['-s', serial] : []), 'shell', 'dumpsys', 'package', 'com.ziliaoku.app']
  const dump = await ctx.run(CONFIG.env.ADB, args, { timeout: 30000, shell: false })
  const installed = (dump.stdout.match(/versionName=([^\s]+)/) || [])[1] || ''
  if (installed !== pkgVersion) {
    return { ...result, status: 'fail', detail: `真机版本自检失败：已装 ${installed || '?'}，应为 ${pkgVersion}；${result.detail}` }
  }
  return { ...result, detail: `${result.detail} · 真机版本自检 v${installed} 与 package.json 一致` }
}

const SUITE = [
  { id: 'contract', title: '本轮验收契约（功能/版本/样式/APK 新鲜度）', run: contractGate, timeout: 60000 },
  { id: 'typecheck', title: 'TypeScript 类型', run: ctx => gates.typecheck(ctx), timeout: 240000 },
  { id: 'lint', title: 'oxlint 静态检查', run: ctx => gates.lint(ctx), timeout: 180000 },
  { id: 'unit', title: '单元测试', run: ctx => gates.unit(ctx), timeout: 180000 },
  { id: 'web', title: '前端生产构建', run: ctx => gates.web(ctx), timeout: 300000 },
  { id: 'cave-ui', title: '真浏览器验收新页面（取件码/包裹簿/倒数日/课表 ICS+表格/校园服务/学习工具/校园生活五件套/校园地图三视图，390/360）', run: caveUiGate, timeout: 360000 },
  { id: 'spec', title: '规格门禁（版本/底栏/更新弹窗）', run: ctx => gates.spec(ctx), timeout: 150000 },
  { id: 'visual', title: '视觉门禁（品牌规范）', run: ctx => gates.visual(ctx), timeout: 200000 },
  { id: 'apk', title: '安装包内容门禁（前端/内嵌 .so）', run: ctx => gates.apk(ctx), timeout: 120000 },
  { id: 'device', title: '真机安装 + 冷启 + 版本自检', run: deviceInstallGate, timeout: 600000, installs: true },
]

function spawner(command, args) {
  const env = { ...process.env }
  for (const [key, value] of Object.entries(CONFIG.env || {})) if (key !== 'CARGO_BIN' && value) env[key] = value
  const extra = [CONFIG.env.CARGO_BIN, join(CONFIG.env.ANDROID_HOME, 'platform-tools'), join(CONFIG.env.JAVA_HOME, 'bin')].filter(Boolean)
  env.PATH = [...extra, env.PATH || env.Path || ''].join(';')
  if (process.platform === 'win32') env.Path = env.PATH
  return spawn(command, args, { cwd: ROOT, env, shell: true, windowsHide: true, stdio: 'ignore' })
}

async function runSuite(attempt, flags) {
  const outDir = join(OUTPUT, `attempt-${attempt}`)
  mkdirSync(outDir, { recursive: true })
  const runner = makeRunner({ root: ROOT, config: CONFIG, log: () => {} })
  const ctx = { root: ROOT, config: CONFIG, outDir, run: runner, spawn: spawner, attempt }
  let selected = flags.gates
    ? String(flags.gates).split(',').map(item => item.trim()).filter(Boolean)
    : SUITE.map(item => item.id)
  const unknown = selected.filter(name => !SUITE.some(item => item.id === name))
  if (unknown.length) throw new Error(`未知门禁：${unknown.join(', ')}（可选 ${SUITE.map(item => item.id).join('/')}）`)
  selected = SUITE.filter(item => selected.includes(item.id)).map(item => item.id)

  const results = []
  let installBlocked = false
  for (const id of selected) {
    const item = SUITE.find(entry => entry.id === id)
    if (item.installs && results.some(result => result.status !== 'pass')) {
      installBlocked = true
      results.push({ id, title: item.title, status: 'blocked', ms: 0, detail: '前面有门禁未通过，禁止执行真机安装', metrics: {}, artifacts: [] })
      continue
    }
    process.stdout.write(`▶ ${id.padEnd(9)} ${item.title} … `)
    const startedAt = Date.now()
    let result
    try {
      result = await Promise.race([
        item.run(ctx),
        sleep(item.timeout || 120000).then(() => ({ status: 'unavailable', detail: `门禁超时（>${Math.round((item.timeout || 120000) / 1000)}s）`, metrics: {} })),
      ])
    } catch (error) {
      result = { status: 'fail', detail: `门禁自身异常：${error?.message || error}`, metrics: {} }
    }
    const gate = {
      id, title: item.title, status: result.status,
      ms: Date.now() - startedAt, detail: result.detail || '', metrics: result.metrics || {}, artifacts: result.artifacts || [],
    }
    results.push(gate)
    const firstLine = String(gate.detail || '').split('\n')[0].slice(0, 110)
    console.log(`${gate.status.toUpperCase().padEnd(11)} ${(gate.ms / 1000).toFixed(1)}s  ${firstLine}`)
    if (gate.status !== 'pass') {
      // 后面还没跑的门禁标 blocked；device（安装）绝不跳过失败项继续
      const rest = selected.slice(selected.indexOf(id) + 1)
      for (const restId of rest) {
        const restItem = SUITE.find(entry => entry.id === restId)
        results.push({
          id: restId, title: restItem.title, status: 'blocked', ms: 0,
          detail: restItem.installs ? '前面有门禁未通过，禁止执行真机安装' : `等待 ${id} 通过后才运行`,
          metrics: {}, artifacts: [],
        })
      }
      break
    }
  }
  return { attempt, outDir: relative(ROOT, outDir), results, installBlocked }
}

function writeReport(report) {
  mkdirSync(OUTPUT, { recursive: true })
  writeFileSync(join(OUTPUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  const lines = [
    `# Cave Verify 报告（${report.finishedAt}）`,
    '',
    `- 结论：**${report.verdict}**`,
    `- 分支/提交：${report.git.branch} @ ${report.git.head}${report.git.dirty ? '（工作区有改动）' : ''}`,
    `- 尝试轮次：${report.attemptsUsed}/${report.maxAttempts}${report.stoppedBy ? `（${report.stoppedBy}）` : ''}`,
    `- 真机安装：${report.installed ? '已安装并冷启验证' : '未安装'}`,
    '',
    '| 门禁 | 状态 | 耗时 | 说明 |',
    '| --- | --- | --- | --- |',
  ]
  for (const item of report.lastAttempt?.results || []) {
    lines.push(`| ${item.id} | ${item.status} | ${(item.ms / 1000).toFixed(1)}s | ${String(item.detail || '').replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 220)} |`)
  }
  lines.push('')
  writeFileSync(join(OUTPUT, 'report.md'), lines.join('\n'), 'utf8')
}

async function main() {
  const flags = parseArgs(process.argv.slice(2))
  const maxAttempts = Math.max(1, Number(flags.attempts || 3))
  const backoffMs = Math.max(0, Number(flags.backoff ?? 1500))
  const startedAt = new Date()
  mkdirSync(OUTPUT, { recursive: true })
  const branchRes = await new Promise(resolve => {
    const child = spawn('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, windowsHide: true })
    let out = ''
    child.stdout.on('data', chunk => { out += chunk.toString() })
    child.on('close', () => resolve(out.trim()))
  })
  const headRes = await new Promise(resolve => {
    const child = spawn('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, windowsHide: true })
    let out = ''
    child.stdout.on('data', chunk => { out += chunk.toString() })
    child.on('close', () => resolve(out.trim()))
  })
  const statusRes = await new Promise(resolve => {
    const child = spawn('git', ['status', '--short'], { cwd: ROOT, windowsHide: true })
    let out = ''
    child.stdout.on('data', chunk => { out += chunk.toString() })
    child.on('close', () => resolve(out.trim()))
  })

  console.log(`Cave Verify · 分支 ${branchRes} @ ${headRes} · 最多 ${maxAttempts} 轮 · 全绿才安装`)
  let lastAttempt = null
  let attemptsUsed = 0
  let stoppedBy = ''
  let previousSignature = ''
  let passed = false

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attemptsUsed = attempt
    console.log(`\n=== 第 ${attempt}/${maxAttempts} 轮 ===`)
    lastAttempt = await runSuite(attempt, flags)
    const firstFail = lastAttempt.results.find(item => item.status !== 'pass')
    if (!firstFail) { passed = true; break }
    const signature = `${firstFail.id}::${String(firstFail.detail || '').slice(0, 160)}`
    if (previousSignature && previousSignature === signature) {
      stoppedBy = `无进展：门禁 ${firstFail.id} 连续两轮同样失败，提前停止`
      break
    }
    previousSignature = signature
    if (attempt < maxAttempts) {
      console.log(`↻ ${firstFail.id} 未通过（${firstFail.status}），${backoffMs}ms 后重试整轮`)
      await sleep(backoffMs)
    }
  }

  const deviceResult = lastAttempt?.results.find(item => item.id === 'device')
  const installed = Boolean(passed && deviceResult?.status === 'pass')
  const report = {
    tool: 'cave-verify',
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toLocaleString('zh-CN'),
    verdict: passed ? 'pass' : (stoppedBy ? `fail（${stoppedBy}）` : 'fail'),
    pass: passed,
    installed,
    maxAttempts,
    attemptsUsed,
    stoppedBy,
    git: { branch: branchRes, head: headRes, dirty: Boolean(statusRes) },
    lastAttempt,
  }
  writeReport(report)
  console.log(`\n结论：${report.verdict} · 真机安装：${installed ? '已完成' : '未执行（门禁未全绿，不安装）'}`)
  console.log(`报告：${relative(ROOT, join(OUTPUT, 'report.md'))}`)
  process.exit(passed ? 0 : 1)
}

main().catch(error => {
  console.error(`Cave Verify 自身异常：${error?.stack || error}`)
  process.exit(2)
})