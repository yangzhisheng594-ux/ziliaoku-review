import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * 界面文案与交互的「契约测试」——把这些轮用户当场骂过的点，写成机器能守的规则。
 *
 * 属性测试管「输入怎么变，行为都不能坏」；这一组管「代码怎么改，嘴和手都不能退回去」：
 * 不写操作教程、图标必须带字、录音前置一次说完、课表文案只有一个出口。
 * 以后再有人（包括我自己）往空状态里塞说明文字，这里先红。
 */

const read = (path: string) => readFileSync(path, 'utf8')

const SOURCES = ['src/App.tsx', 'src/PaperLibrary.tsx', 'src/Recorder.tsx', 'src/ProfilePage.tsx', 'src/ProfileEditPage.tsx', 'src/MyCommentsPage.tsx']

describe('界面文案契约：不写教程、不摆术语', () => {
  it('APP 内不出现「点右上角」「粘贴题目不花钱」这类操作教程', () => {
    const banned = ['点右上角', '粘贴题目', '不花钱', '需系统授权']
    for (const file of SOURCES) {
      const source = read(file)
      for (const phrase of banned) expect(source, `${file} 不该出现「${phrase}」`).not.toContain(phrase)
    }
  })

  it('录音模式卡片的说明不超过 8 个字（只讲能录多久）', () => {
    const source = read('src/Recorder.tsx')
    const descs = [...source.matchAll(/desc:\s*'([^']*)'/g)].map(match => match[1])
    expect(descs.length).toBeGreaterThan(0)
    for (const desc of descs) expect(desc.trim().length, `「${desc}」太长了`).toBeLessThanOrEqual(8)
  })

  it('录音前置项在一张清单里说完：麦克风、电池、通知、语音模型', () => {
    const ready = read('src/components/RecordReady.tsx')
    for (const item of ['麦克风', '电池', '通知']) expect(ready).toContain(item)
    expect(ready).toContain('语音转文字')
    const recorder = read('src/Recorder.tsx')
    expect(recorder).toContain('RecordReady')
    expect(recorder).not.toContain('StartGuard')
  })

  it('录音模型点下载后后台继续，开始录音时显示正在下载中，麦克风状态读系统真实权限', () => {
    const recorder = read('src/Recorder.tsx')
    expect(recorder).toContain('nativeAsrDownloadStatus')
    expect(recorder).toContain('正在下载中')
    expect(recorder).toContain('setReady(null)')
    expect(recorder).toContain('__zlkPowerChanged')
    expect(recorder).not.toContain("if (power?.requestRecordPermission?.() !== '1') power?.openAppSettings?.()")
    const native = read('src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/LocalAsr.kt')
    expect(native).toContain('fun modelDownloadStatus()')
    expect(native).toContain('if (modelDownloading) return')
    const power = read('src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/MainActivity.kt')
    expect(power).toContain('OPSTR_RECORD_AUDIO')
    expect(power).toContain('requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 4701)')
  })
})

describe('交互契约：按钮必须让人看懂', () => {
  it('资料库的排列切换必须是汉字，书架保持原来的图标工具栏不被顺手改掉', () => {
    const source = read('src/App.tsx')
    const blocks = [...source.matchAll(/className="view-switch"[^>]*>([\s\S]*?)<\/div>/g)].map(match => match[1])
    expect(blocks.length).toBeGreaterThanOrEqual(1)
    for (const block of blocks) {
      for (const label of ['封面', '网格', '列表', '选择']) expect(block).toContain(label)
      for (const icon of ['<BookOpen', '<Grid2X2', '<List', '<Check']) expect(block).not.toContain(icon)
    }
    const shelf = source.match(/className="home-view-switch"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? ''
    for (const icon of ['<BookOpen', '<Grid2X2', '<List']) expect(shelf).toContain(icon)
    expect(shelf).not.toContain('<Check')
    expect(shelf).not.toContain('多选')
    for (const label of ['>封面<', '>网格<', '>列表<', '>选择<']) expect(shelf).not.toContain(label)
    expect(shelf).toContain('aria-label="预加载封面"')
    expect(shelf).toContain('setCoverPreloadEnabled(!preloadCovers)')
    expect(source).toContain('setSelectRequest({ id: doc.id, page })')
    expect(source).toContain('<ListChecks size={16} />多选')
  })

  it('真题工具条也用汉字，不挂纯图标', () => {
    const source = read('src/PaperLibrary.tsx')
    const start = source.indexOf('const tools =')
    const end = source.indexOf('// 空的时候')
    expect(start).toBeGreaterThan(0)
    expect(end).toBeGreaterThan(start)
    const block = source.slice(start, end)
    for (const label of ['筛选', '网格', '列表']) expect(block).toContain(label)
    for (const icon of ['<SlidersHorizontal', '<Grid2X2', '<List']) expect(block).not.toContain(icon)
  })

  it('真题空状态把导入按钮放中间，且不在右上角挂加号', () => {
    const source = read('src/PaperLibrary.tsx')
    expect(source).toContain('emptyState')
    const css = read('src/PaperLibrary.css')
    expect(css).toMatch(/\.paper-empty-state[\s\S]*?justify-content:\s*center/)
  })

  it('课表查某一天必须点确认才跳，改日期时不能偷偷跳', () => {
    const source = read('src/TimetablePage.tsx')
    expect(source).toContain('确认')
    const changeDate = source.match(/const changeDate =[\s\S]*?\n  \}/)?.[0] ?? ''
    expect(changeDate).not.toContain('jumpToDate')
    expect(source).toContain('const confirmJump =')
  })

  it('手机课表贴边铺满：不要四边卡片缝、时间列靠左、顶部三个图标略放大', () => {
    const css = read('src/Timetable.css')
    expect(css).toMatch(/\.page-timetable \.page-content\s*\{[\s\S]*?padding:\s*0 0 calc\(var\(--tabbar-h/)
    expect(css).toMatch(/\.page-timetable \.tt-week\s*\{[\s\S]*?border:\s*0;[\s\S]*?border-radius:\s*0;/)
    expect(css).toMatch(/\.page-timetable \.tt-time-cell\s*\{[\s\S]*?align-items:\s*flex-start/)
    expect(css).toMatch(/\.tt-head-tools \.icon-button svg\s*\{\s*width:\s*19px/)
    expect(css).toContain('.tt-focus-column i { grid-row: 1; height: 100%; background: var(--wr-veil); }')
    expect(read('src/TimetablePage.tsx')).toContain('className="tt-focus-column"')
  })

  it('我的资料只有六行，字段固定，不允许悄悄少一行', () => {
    const source = read('src/ProfileEditPage.tsx')
    for (const label of ['姓名', '昵称', '性别', '年级', '专业', '简介']) expect(source).toContain(`'${label}'`)
    const rows = [...source.matchAll(/\{ field: '/g)]
    expect(rows).toHaveLength(6)
  })
})

describe('课表文案契约：只有一个出口', () => {
  it('「非本周」只能出现在 scheduleLabels.ts，组件里不许再手拼', () => {
    for (const file of ['src/TimetablePage.tsx', 'src/App.tsx']) {
      expect(read(file), `${file} 不该手写「非本周」`).not.toContain('非本周')
    }
    expect(read('src/lib/scheduleLabels.ts')).toContain('非本周')
  })

  it('课表顶部日期走 formatDayTitle，不再用 slice 硬切', () => {
    const source = read('src/TimetablePage.tsx')
    expect(source).toContain('formatDayTitle')
    expect(source).not.toMatch(/focusDate\.slice\(2\)/)
  })
})