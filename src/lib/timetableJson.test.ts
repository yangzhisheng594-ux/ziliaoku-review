import { describe, expect, it } from 'vitest'
import type { CourseBlock, Term } from './timetable'
import {
  TIMETABLE_SCHEMA, TIMETABLE_SCHEMA_VERSION, buildTimetableFile, exportTimetableJson, parseTimetableJson,
} from './timetableJson'

const block = (patch: Partial<CourseBlock> = {}): CourseBlock => ({
  id: 'b1', name: '高等数学', teacher: '张老师', weekday: 1, startSlot: 1, endSlot: 2, room: 'A101', weeks: '1-16', ...patch,
})
const term: Term = { startDate: '2026-09-07', totalWeeks: 18 }

describe('课表 JSON：导出', () => {
  it('导出的文件带 schema / schemaVersion / exportedAt / term / courses', () => {
    const file = buildTimetableFile([block()], term, new Date('2026-12-21T08:00:00.000Z'))
    expect(file.schema).toBe(TIMETABLE_SCHEMA)
    expect(file.schemaVersion).toBe(TIMETABLE_SCHEMA_VERSION)
    expect(file.exportedAt).toBe('2026-12-21T08:00:00.000Z')
    expect(file.term).toEqual(term)
    expect(file.courses).toEqual([block()])
  })

  it('非法开学日导出为空串，周数封顶 40；空课表也能导出', () => {
    const file = buildTimetableFile([], { startDate: '2026/09/07', totalWeeks: 999 })
    expect(file.term).toEqual({ startDate: '', totalWeeks: 40 })
    expect(file.courses).toEqual([])
    expect(JSON.parse(exportTimetableJson([], term)).courses).toEqual([])
  })
})

describe('课表 JSON：导入', () => {
  it('导出后再导入，课程与学期原样还原（往返一致）', () => {
    const blocks = [block(), block({ id: 'b2', name: '大学英语', weekday: 3, startSlot: 5, endSlot: 6, room: 'B203', weeks: '1-8,10-16' })]
    const text = exportTimetableJson(blocks, term, new Date('2026-12-21T08:00:00.000Z'))
    const parsed = parseTimetableJson(text)
    expect(parsed).toEqual({ ok: true, blocks, term, skipped: 0 })
  })

  it('坏文件给出明确中文原因：非 JSON / 顶层非对象 / schema 不对 / 版本不支持 / 缺 courses', () => {
    expect(parseTimetableJson('{oops')).toEqual({ ok: false, error: '不是有效的 JSON 文件' })
    expect(parseTimetableJson('[]')).toEqual({ ok: false, error: '课表 JSON 顶层应为对象' })
    expect(parseTimetableJson('{"schema":"other","schemaVersion":1,"courses":[]}')).toMatchObject({ ok: false, error: expect.stringContaining('schema 应为 ziliaoku.timetable') })
    expect(parseTimetableJson(JSON.stringify({ schema: TIMETABLE_SCHEMA, schemaVersion: 2, courses: [] })))
      .toEqual({ ok: false, error: '课表文件版本不支持（schemaVersion=2，当前只支持 1）' })
    expect(parseTimetableJson(JSON.stringify({ schema: TIMETABLE_SCHEMA, schemaVersion: 1 })))
      .toEqual({ ok: false, error: '课表文件缺少 courses 数组' })
  })

  it('逐条校验：非法课程跳过计数，合法课程做 trim/截断', () => {
    const text = JSON.stringify({
      schema: TIMETABLE_SCHEMA,
      schemaVersion: 1,
      term: { startDate: '2026-09-07', totalWeeks: 20 },
      courses: [
        { id: 'ok', name: '  线性   代数 ', teacher: ' 李 老师 ', weekday: 2, startSlot: 3, endSlot: 4, room: ' C301 ', weeks: ' 1-16 ' },
        null,
        { name: '无id', weekday: 2, startSlot: 1, endSlot: 2 },
        { name: '星期非法', weekday: 8, startSlot: 1, endSlot: 2 },
        { name: '节次倒挂', weekday: 2, startSlot: 5, endSlot: 3 },
        { name: '超出12节', weekday: 2, startSlot: 11, endSlot: 13 },
        { name: '周末', weekday: 7, startSlot: 12, endSlot: 12, id: 'sun' },
        { name: '   ', weekday: 1, startSlot: 1, endSlot: 2, id: 'blank' },
      ],
    })
    const parsed = parseTimetableJson(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.skipped).toBe(5)
    expect(parsed.term).toEqual({ startDate: '2026-09-07', totalWeeks: 20 })
    expect(parsed.blocks.map(item => item.id)).toEqual(['ok', 'import-3', 'sun'])
    expect(parsed.blocks[0]).toEqual({ id: 'ok', name: '线性 代数', teacher: '李 老师', weekday: 2, startSlot: 3, endSlot: 4, room: 'C301', weeks: '1-16' })
  })

  it('重复 id 自动改名，不会互相覆盖', () => {
    const text = JSON.stringify({
      schema: TIMETABLE_SCHEMA, schemaVersion: 1,
      courses: [
        { id: 'dup', name: 'A', weekday: 1, startSlot: 1, endSlot: 2 },
        { id: 'dup', name: 'B', weekday: 2, startSlot: 1, endSlot: 2 },
        { id: 'dup', name: 'C', weekday: 3, startSlot: 1, endSlot: 2 },
      ],
    })
    const parsed = parseTimetableJson(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.blocks.map(item => item.id)).toEqual(['dup', 'dup-2', 'dup-3'].map((id, index) => id === 'dup' ? 'dup' : `dup-${index + 1}`))
    expect(new Set(parsed.blocks.map(item => item.id)).size).toBe(3)
  })

  it('全部课程都无效时拒绝导入；空课表允许导入', () => {
    const bad = JSON.stringify({ schema: TIMETABLE_SCHEMA, schemaVersion: 1, courses: [{ name: '', weekday: 1, startSlot: 1, endSlot: 2 }] })
    expect(parseTimetableJson(bad)).toEqual({ ok: false, error: '课表里有 1 条无效课程，没有可导入的内容' })
    const empty = parseTimetableJson(JSON.stringify({ schema: TIMETABLE_SCHEMA, schemaVersion: 1, term: {}, courses: [] }))
    expect(empty).toEqual({ ok: true, blocks: [], term: { startDate: '', totalWeeks: 18 }, skipped: 0 })
  })

  it('学期字段脏数据回退默认值，不污染本地课表', () => {
    const parsed = parseTimetableJson(JSON.stringify({ schema: TIMETABLE_SCHEMA, schemaVersion: 1, term: { startDate: 'bad', totalWeeks: 1.5 }, courses: [] }))
    expect(parsed).toEqual({ ok: true, blocks: [], term: { startDate: '', totalWeeks: 1 }, skipped: 0 })
  })
})