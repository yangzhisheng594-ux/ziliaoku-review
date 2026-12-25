/**
 * 安装包门禁：APK 里必须真的有「当前这份前端 + 原生库」。
 *
 * 历史（2026-12-06 白屏事故）：Tauri 在 Windows 上会卡在 .so 的 symlink 上，后面的「把 dist 复制进 assets」
 * 整段被跳过，结果 APK 只有模型和 tauri.conf.json，一装就是全白。
 * 所以出包之后必须回头验一次包内容，而不是相信构建脚本「跑完了」。
 *
 * 2026-12-21 更新（1.1.39 起架构变化）：前端已由 Rust custom-protocol 编译期内嵌进 libapp_lib.so，
 * APK 的 assets 目录自 1.1.39 起不再打包前端与离线模型（减少约 8.5MB；离线语音模型由 App 首次按需拉取）。
 * 旧门禁还在找 assets/index.html、assets/assets/index-*.js、assets/asr/，对 1.1.39 之后的包必然误报。
 * 新门禁改为检查当前架构真正该在的东西：
 * 1) APK（zip 中央目录）里有 libapp_lib.so + onnxruntime/sherpa-onnx/mlkit OCR 原生库；
 * 2) jniLibs 里待打包的 libapp_lib.so 内嵌的主 js hash == 当前 E 盘最新 dist 的主 js hash（防旧 so 旧前端）；
 * 3) APK 的修改时间不早于这份 so（防拿旧包冒充新包）。
 */
import { existsSync, openSync, readSync, closeSync, readdirSync, statSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DELIVERY_DIR = 'D:\\资料哭'

const REQUIRED_LIBS = [
  'lib/arm64-v8a/libapp_lib.so',
  'lib/arm64-v8a/libonnxruntime.so',
  'lib/arm64-v8a/libsherpa-onnx-jni.so',
  'lib/arm64-v8a/libmlkit_google_ocr_pipeline.so',
]

/** 从文件尾部读一段，转成 latin1 字符串：zip 中央目录里的文件名是明文，够用来点名。 */
function tailText(file, bytes = 3 * 1024 * 1024) {
  const fd = openSync(file, 'r')
  try {
    const size = statSync(file).size
    const length = Math.min(bytes, size)
    const buffer = Buffer.alloc(length)
    readSync(fd, buffer, 0, length, size - length)
    return buffer.toString('latin1')
  } finally {
    closeSync(fd)
  }
}

function latestApk() {
  if (!existsSync(DELIVERY_DIR)) return null
  const found = readdirSync(DELIVERY_DIR)
    .filter(name => /^资料哭-.*-android-arm64\.apk$/.test(name))
    .map(name => join(DELIVERY_DIR, name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return found[0] ?? null
}

export async function apkContentGate() {
  const apk = latestApk()
  if (!apk) {
    return { status: 'fail', detail: `交付目录里没有 arm64 安装包：${DELIVERY_DIR}`, metrics: {} }
  }
  const text = tailText(apk)
  const sizeMb = Math.round(statSync(apk).size / 1024 / 1024)

  const problems = []
  for (const lib of REQUIRED_LIBS) {
    if (!text.includes(lib)) problems.push(`缺原生库 ${lib}`)
  }

  const root = join(import.meta.dirname, '..', '..')
  const soPath = join(root, 'src-tauri/gen/android/app/src/main/jniLibs/arm64-v8a/libapp_lib.so')
  const htmlPath = [
    'E:\\zlk-build\\dist\\index.html',
    join(root, 'dist/index.html'),
  ].find(candidate => existsSync(candidate))
  let soDetail = 'so 未检查'
  if (existsSync(soPath) && htmlPath) {
    const expected = (readFileSync(htmlPath, 'utf8').match(/index-[A-Za-z0-9_-]+\.js/) || [])[0]
    const soText = readFileSync(soPath).toString('latin1')
    const embedded = [...new Set((soText.match(/index-[A-Za-z0-9_-]+\.js/g) || []))]
    if (!expected) problems.push(`${htmlPath} 里找不到主 js 引用`)
    else if (!embedded.includes(expected)) problems.push(`so 内嵌的不是当前前端（应 ${expected}，实 ${embedded.join(',') || '无'}）—— rust 没重编，装上必白屏`)
    else if (embedded.length > 1) problems.push(`so 里残留旧前端 hash：${embedded.join(',')}`)
    else soDetail = `so 内嵌 ${embedded.join(',')}`
    if (statSync(apk).mtimeMs + 1000 < statSync(soPath).mtimeMs) problems.push('APK 比新 so 旧，是旧包')
  } else {
    problems.push('找不到 jniLibs/libapp_lib.so 或 dist/index.html，无法验证内嵌前端')
  }

  const name = apk.split('\\').pop()
  return {
    status: problems.length ? 'fail' : 'pass',
    detail: problems.length
      ? `${name}（${sizeMb}MB）包内容不对：${problems.join('、')} —— 装上不是白屏就是残包`
      : `${name}（${sizeMb}MB）前端已内嵌 libapp_lib.so（${soDetail}），onnxruntime / sherpa-onnx / mlkit OCR 原生库齐全`,
    metrics: { sizeMb },
  }
}