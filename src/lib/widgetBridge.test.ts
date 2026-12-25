import { describe, expect, it } from 'vitest'
import { buildWidgetSnapshotFromParts, pickNextCourseToday } from './widgetBridge'

describe('3.0 小组件快照纯逻辑', () => {
  it('把截止、课表、待办、复习、Agent 提醒整理成 3 行槽位快照', () => {
    const snap = buildWidgetSnapshotFromParts({
      now: new Date('2026-12-23T08:00:00'),
      exams: [{ id: 'e1', title: '水产生物学', date: '2026-12-23', time: '20:00' }],
      todos: [{ title: '交实验报告', due: '2026-12-23', done: false }, { title: '已完成的事', due: '2026-12-23', done: true }],
      courses: [
        { name: '水产养殖学', startSlot: 3, endSlot: 4, room: '三教201', weekday: 3 },
        { name: '鱼类学', startSlot: 1, endSlot: 2, room: '二教105', weekday: 3 },
      ],
      reviewDueCount: 7,
      customDeadlines: [],
      agentNotices: [{ title: '今日学习早报', body: '今天有 2 门课\n今晚有考试', read: false }],
    })
    expect(snap.deadline.lines[0]).toContain('今天')
    expect(snap.courses.lines[0]).toContain('鱼类学') // 按节次排序后第 1-2 节排最前
    expect(snap.todo.lines).toHaveLength(1)
    expect(snap.todo.lines[0]).not.toContain('已完成的事')
    expect(snap.review.lines[0]).toContain('7')
    expect(snap.agent.lines[0]).toBe('今日学习早报')
  })

  it('14 种快照全部生成，继续阅读带 targetDocId 直达资料', () => {
    const now = new Date('2026-12-23T09:45:00') // 周三 09:45（第 1-2 节 09:40 已下课，第 3-4 节进行中/未下课）
    const courses = [
      { name: '鱼类学', startSlot: 1, endSlot: 2, room: '二教105', weekday: 3 },
      { name: '水产养殖学', startSlot: 5, endSlot: 6, room: '三教201', weekday: 3 },
    ]
    expect(pickNextCourseToday(courses, now)?.name).toBe('水产养殖学')

    const snap = buildWidgetSnapshotFromParts({
      now, courses, termStart: '2026-08-31',
      exams: [{ id: 'ex1', title: '水产期末考试', date: '2026-12-28' }],
      todos: [], reviewDueCount: 3, customDeadlines: [], agentNotices: [],
      documents: [
        { id: 'doc-old', name: '旧课件.pdf', extension: 'pdf', lastReadAt: 100 },
        { id: 'doc-new', name: '鱼类生理学真题.pdf', extension: 'pdf', lastReadAt: 9999 },
      ],
      notesCount: 2,
      recentNoteTitles: ['第三章重点笔记', '实验报告模板', '期中错题整理', '第四篇不出现'],
      recordings: [{ title: '第10周课', createdAt: 1, durationMs: 45 * 60_000 }],
    })
    expect(snap.continue_read.targetDocId).toBe('doc-new')
    expect(snap.continue_read.title).toContain('鱼类生理学真题')
    // C01 安全约束：最近笔记只显示标题且最多 3 条
    expect(snap.recent_notes.lines).toEqual(['第三章重点笔记', '实验报告模板', '期中错题整理'])
    expect(snap.library_stats.lines[0]).toContain('2 篇')
    expect(snap.exam_countdown.lines.join(' ')).toContain('5 天')
    expect(snap.tomorrow_courses.title).toContain('明日课表')
    expect(snap.week_progress.title).toContain('周')
    expect(snap.quick_grid.lines.join(' ')).toContain('一键录音')
  })

  it('无资料时继续阅读给空态文案且不携带 targetDocId', () => {
    const snap = buildWidgetSnapshotFromParts({
      now: new Date('2026-12-23T22:00:00'), exams: [], todos: [], courses: [],
      reviewDueCount: 0, customDeadlines: [], agentNotices: [],
    })
    expect(snap.continue_read.targetDocId).toBeUndefined()
    expect(snap.next_course.lines[0]).toContain('今天没有后续课程')
  })
})
