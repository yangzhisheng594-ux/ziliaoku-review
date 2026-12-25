import { describe, expect, it } from 'vitest'
import {
  CAMPUS_GUIDES, CAMPUS_LIBRARY_LINKS, CAMPUS_ONLINE_PLATFORMS, EXAM_MAX_ITEMS, examCountdownTitle,
  examDaysLabel, loadExams, removeExam, sanitizeExams, saveExams, sortExams, upsertExam,
  type ExamItem,
} from './campus'

const TODAY = '2026-12-21'

describe('校园服务内置数据', () => {
  it('网课入口不少于 5 个、馆藏入口不少于 3 个、攻略不少于 5 篇，且全部是 https 链接', () => {
    expect(CAMPUS_ONLINE_PLATFORMS.length).toBeGreaterThanOrEqual(5)
    expect(CAMPUS_LIBRARY_LINKS.length).toBeGreaterThanOrEqual(3)
    expect(CAMPUS_GUIDES.length).toBeGreaterThanOrEqual(5)
    for (const item of [...CAMPUS_ONLINE_PLATFORMS, ...CAMPUS_LIBRARY_LINKS]) {
      expect(item.url.startsWith('https://'), `${item.title} 必须是 https`).toBe(true)
      expect(() => new URL(item.url)).not.toThrow()
      expect(item.title.trim().length).toBeGreaterThan(0)
      expect(item.subtitle.trim().length).toBeGreaterThan(0)
    }
  })

  it('key / id 唯一，攻略每篇至少有 2 步', () => {
    const keys = [...CAMPUS_ONLINE_PLATFORMS, ...CAMPUS_LIBRARY_LINKS].map(item => item.key)
    expect(new Set(keys).size).toBe(keys.length)
    const ids = CAMPUS_GUIDES.map(guide => guide.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const guide of CAMPUS_GUIDES) {
      expect(guide.steps.length).toBeGreaterThanOrEqual(2)
      for (const step of guide.steps) expect(step.trim().length).toBeGreaterThan(0)
    }
  })
})

describe('考试信息：增改删与校验', () => {
  it('新增会去掉首尾空格并写入必填字段', () => {
    const next = upsertExam([], {
      title: '  高等数学期末 ', date: '2026-12-30', time: '09:00', location: ' 一教 101 ', seat: ' 12 ',
    }, 1000)
    expect(next).toHaveLength(1)
    expect(next[0]).toMatchObject({ title: '高等数学期末', date: '2026-12-30', time: '09:00', location: '一教 101', seat: '12', createdAt: 1000 })
    expect(next[0].id.startsWith('exam-')).toBe(true)
  })

  it('空标题、非法日期、非法时间、超过上限都会被中文原因拦下', () => {
    expect(() => upsertExam([], { title: '  ', date: '2026-12-30' }, 1)).toThrow('先写考试名称')
    expect(() => upsertExam([], { title: '高数', date: '2026-13-40' }, 1)).toThrow('考试日期格式应为 YYYY-MM-DD')
    expect(() => upsertExam([], { title: '高数', date: '2026-12-30', time: '25:99' }, 1)).toThrow('考试时间格式应为 HH:mm')
    const full: ExamItem[] = Array.from({ length: EXAM_MAX_ITEMS }, (_, index) => ({
      id: `exam-${index}`, title: `考试${index}`, date: '2026-12-30', createdAt: index,
    }))
    expect(() => upsertExam(full, { title: '多出来的', date: '2026-12-31' }, 1)).toThrow(`考试最多存 ${EXAM_MAX_ITEMS} 场`)
  })

  it('编辑保留 id 与 createdAt；清空可选字段会真的移除', () => {
    const first = upsertExam([], { title: '高数', date: '2026-12-30', time: '09:00', location: '一教', seat: '12' }, 1000)[0]
    const next = upsertExam([first], { id: first.id, title: '高数（补考）', date: '2027-01-05' }, 2000)
    expect(next).toHaveLength(1)
    expect(next[0]).toMatchObject({ id: first.id, title: '高数（补考）', date: '2027-01-05', createdAt: 1000 })
    expect(next[0].time).toBeUndefined()
    expect(next[0].location).toBeUndefined()
    expect(next[0].seat).toBeUndefined()
    expect(removeExam(next, first.id)).toEqual([])
  })
})

describe('考试信息：排序、天数与清洗', () => {
  const make = (id: string, date: string, createdAt: number, time?: string): ExamItem => ({ id, title: id, date, createdAt, time })

  it('未过期按临近优先（今天最前），已过期排最后且最近过的在前', () => {
    const items = [
      make('past-3', '2026-12-18', 1),
      make('future-15', '2027-01-05', 2),
      make('past-1', '2026-12-20', 3),
      make('future-4', '2026-12-25', 4),
      make('today', '2026-12-21', 5),
    ]
    expect(sortExams(items, TODAY).map(item => item.id)).toEqual(['today', 'future-4', 'future-15', 'past-1', 'past-3'])
  })

  it('同一天按时间从早到晚，没写时间的排后面', () => {
    const items = [make('b-no-time', '2026-12-25', 1), make('c-night', '2026-12-25', 2, '19:00'), make('a-morning', '2026-12-25', 3, '09:00')]
    expect(sortExams(items, TODAY).map(item => item.id)).toEqual(['a-morning', 'c-night', 'b-no-time'])
  })

  it('天数标签：今天 / N 天后 / N 天前已过', () => {
    expect(examDaysLabel({ date: TODAY }, TODAY)).toBe('今天')
    expect(examDaysLabel({ date: '2026-12-25' }, TODAY)).toBe('4 天后')
    expect(examDaysLabel({ date: '2026-12-20' }, TODAY)).toBe('1 天前已过')
  })

  it('清洗：丢弃空 id、重复 id、空标题、坏日期；坏时间只丢弃时间不丢整条；封顶 50 条', () => {
    const raw = [
      { id: 'ok', title: ' 高数 ', date: '2026-12-30', time: '08:30', location: ' 一教 ', seat: ' 7 ', createdAt: 5 },
      { id: 'ok', title: '重复的', date: '2026-12-31' },
      { id: '', title: '没 id', date: '2026-12-30' },
      { id: 'bad-date', title: '坏日期', date: '2026-02-30' },
      { id: 'bad-time', title: '坏时间', date: '2027-01-01', time: '9点' },
      { id: 'no-title', title: ' ', date: '2027-01-02' },
      'not-an-object',
      ...Array.from({ length: 60 }, (_, index) => ({ id: `many-${index}`, title: '批量', date: '2027-02-01' })),
    ]
    const clean = sanitizeExams(raw)
    expect(clean).toHaveLength(EXAM_MAX_ITEMS)
    expect(clean[0]).toMatchObject({ id: 'ok', title: '高数', date: '2026-12-30', time: '08:30', location: '一教', seat: '7', createdAt: 5 })
    const badTime = clean.find(item => item.id === 'bad-time')
    expect(badTime).toBeTruthy()
    expect(badTime?.time).toBeUndefined()
    expect(clean.some(item => item.title === '重复的' || item.id === 'no-title')).toBe(false)
  })

  it('加入倒数日的标题带「考试 · 」且不超过倒数日 24 字上限', () => {
    const title = examCountdownTitle({ title: '很长很长很长很长很长很长很长很长的课程期末考试' })
    expect(title.startsWith('考试 · ')).toBe(true)
    expect(title.length).toBeLessThanOrEqual(24)
  })

  it('本机读写走同一套清洗', () => {
    saveExams([{ id: 'e1', title: '英语四级', date: '2026-12-26', createdAt: 1 }])
    expect(loadExams()).toEqual([{ id: 'e1', title: '英语四级', date: '2026-12-26', createdAt: 1 }])
    saveExams([])
    expect(loadExams()).toEqual([])
  })
})