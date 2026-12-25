import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { releaseNotesFor } from '../data/releaseNotes'
import { releaseStatusFor } from './releaseStatus'

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }

describe('更新说明', () => {
  it('当前版本必须有更新说明，否则弹窗会念上一版的稿子', () => {
    const notes = releaseNotesFor(pkg.version)
    expect(notes.length, `package.json 是 ${pkg.version}，但 releaseNotes.ts 里没有这一版`).toBeGreaterThan(0)
  })

  it('每条说明都不为空，且不写死别的版本号', () => {
    for (const note of releaseNotesFor(pkg.version)) {
      expect(note.trim().length).toBeGreaterThan(0)
      const other = note.match(/1\.0\.\d{2,3}/g)?.filter(v => v !== pkg.version) ?? []
      expect(other, `这条说明里出现了别的版本号：${note}`).toHaveLength(0)
    }
  })

  it('发布状态由版本号推导：1.0.43 稳定版，4.x 实验线，其余待测', () => {
    expect(releaseStatusFor('1.0.43')).toBe('稳定版')
    expect(releaseStatusFor('1.1.17')).toBe('待测')
    expect(releaseStatusFor('4.0.0')).toBe('实验')
    expect(releaseStatusFor(pkg.version)).toBe(pkg.version.startsWith('4.') ? '实验' : pkg.version === '1.0.43' ? '稳定版' : '待测')
  })
})