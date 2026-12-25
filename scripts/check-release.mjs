import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** B100：打包前检查版本说明与发布状态门禁，别把上一版的稿子打进新包。 */
const root = process.cwd()
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const notes = readFileSync(resolve(root, 'src/data/releaseNotes.ts'), 'utf8')
const app = readFileSync(resolve(root, 'src/App.tsx'), 'utf8')
const errors = []
if (!notes.includes(`'${pkg.version}'`) && !notes.includes(`"${pkg.version}"`)) {
  errors.push(`releaseNotes.ts 里没有 ${pkg.version} 的更新说明`)
}
if (/const\s+RELEASE_STATUS\s*=\s*['"]/.test(app)) {
  errors.push('App.tsx 里还在手写 RELEASE_STATUS，应改为由版本号推导')
}
if (errors.length) {
  console.error(`[release-check] 发版门禁未通过：\n- ${errors.join('\n- ')}`)
  process.exit(1)
}
console.log(`[release-check] ${pkg.version} 更新说明与发布状态检查通过`)