import { describe, expect, it } from 'vitest'
import {
  TODO_MAX, addTodo, addStudySession, formatClock, gpaSummary, loadCourses, loadSessions, loadTodos,
  removeCourse, removeStudySession, removeTodo, sanitizeCourses, sanitizeSessions, sanitizeTodos, saveCourses,
  saveSessions, saveTodos, scoreToGpa, sortTodos, studySessionsToCsv, studyStats, targetGpaPlan, todoDueLabel,
  toggleTodo, updateTodo, upsertCourse, type StudySession, type TodoItem,
} from './tools'

const TODAY = '2026-12-21'

describe('待办清单（B3 精简版）', () => {
  const make = (id: string, title: string, due: string | undefined, done: boolean, createdAt: number, doneAt?: number): TodoItem =>
    ({ id, title, due, done, createdAt, doneAt })

  it('新增去空格、校验空标题与坏日期、封顶 200 条', () => {
    const one = addTodo([], { title: '  背单词  ', due: '2026-12-25' }, 1000)
    expect(one).toHaveLength(1)
    expect(one[0]).toMatchObject({ title: '背单词', due: '2026-12-25', done: false, createdAt: 1000 })
    expect(one[0].id.startsWith('todo-')).toBe(true)
    expect(() => addTodo([], { title: '  ' }, 1)).toThrow('先写待办内容')
    expect(() => addTodo([], { title: '交报告', due: '2026-13-01' }, 1)).toThrow('日期格式应为 YYYY-MM-DD')
    const full: TodoItem[] = Array.from({ length: TODO_MAX }, (_, i) => make(`t${i}`, '满', undefined, false, i))
    expect(() => addTodo(full, { title: '多一条' }, 1)).toThrow(`待办最多存 ${TODO_MAX} 条`)
  })

  it('勾选完成/取消记录 doneAt，编辑可清空日期，删除按 id', () => {
    const one = addTodo([], { title: '交报告', due: '2026-12-22' }, 1000)[0]
    const done = toggleTodo([one], one.id, 2000)
    expect(done[0].done).toBe(true)
    expect(done[0].doneAt).toBe(2000)
    const undone = toggleTodo(done, one.id, 3000)
    expect(undone[0].done).toBe(false)
    expect(undone[0].doneAt).toBeUndefined()
    const edited = updateTodo(undone, one.id, { title: '交实验报告', due: '' })
    expect(edited[0]).toMatchObject({ id: one.id, title: '交实验报告', done: false })
    expect(edited[0].due).toBeUndefined()
    expect(removeTodo(edited, one.id)).toEqual([])
  })

  it('排序：未完成在前（有日期按临近，无日期排后），已完成沉底', () => {
    const items = [
      make('done', '已完成', '2026-12-21', true, 1, 100),
      make('no-due', '没日期', undefined, false, 2),
      make('later', '以后', '2026-12-30', false, 3),
      make('today', '今天', TODAY, false, 4),
      make('past', '过期', '2026-12-20', false, 5),
    ]
    expect(sortTodos(items, TODAY).map(item => item.id)).toEqual(['past', 'today', 'later', 'no-due', 'done'])
  })

  it('到期标签与清洗/本机读写', () => {
    expect(todoDueLabel(make('a', 'a', undefined, false, 1), TODAY)).toBe('')
    expect(todoDueLabel(make('a', 'a', TODAY, false, 1), TODAY)).toBe('今天')
    expect(todoDueLabel(make('a', 'a', '2026-12-25', false, 1), TODAY)).toBe('4 天后')
    expect(todoDueLabel(make('a', 'a', '2026-12-20', false, 1), TODAY)).toBe('1 天前已过')
    const clean = sanitizeTodos([
      { id: 'ok', title: ' 写作业 ', due: '2026-12-25', done: false, createdAt: 5 },
      { id: 'ok', title: '重复' },
      { id: 'bad', title: '', due: '2026-12-25' },
      { id: 'bad-date', title: '坏日期', due: '2026-02-30' },
      123,
    ])
    expect(clean).toEqual([{ id: 'ok', title: '写作业', due: '2026-12-25', done: false, createdAt: 5 }])
    saveTodos(clean)
    expect(loadTodos()).toEqual(clean)
    saveTodos([])
  })
})

describe('成绩与加权绩点（A11 离线）', () => {
  it('4.0 分段与 5.0 换算', () => {
    expect(scoreToGpa(95, 4)).toBe(4)
    expect(scoreToGpa(90, 4)).toBe(4)
    expect(scoreToGpa(89, 4)).toBe(3.7)
    expect(scoreToGpa(78, 4)).toBe(3)
    expect(scoreToGpa(60, 4)).toBe(1)
    expect(scoreToGpa(59.9, 4)).toBe(0)
    expect(scoreToGpa(85, 5)).toBe(3.5)
    expect(scoreToGpa(60, 5)).toBe(1)
    expect(scoreToGpa(40, 5)).toBe(0)
    expect(scoreToGpa(120, 5)).toBe(5)
  })

  it('新增/编辑校验：名称、学分 0.5–20、成绩 0–100；编辑保留 id 与 createdAt', () => {
    const one = upsertCourse([], { name: ' 高等数学 ', credits: '4', score: '85', required: true }, 1000)[0]
    expect(one).toMatchObject({ name: '高等数学', credits: 4, score: 85, required: true, createdAt: 1000 })
    expect(() => upsertCourse([], { name: '', credits: 4, score: 85, required: true }, 1)).toThrow('先写课程名称')
    expect(() => upsertCourse([], { name: '课', credits: 0, score: 85, required: true }, 1)).toThrow('学分应在 0.5 到 20 之间')
    expect(() => upsertCourse([], { name: '课', credits: 'abc', score: 85, required: true }, 1)).toThrow('学分应在 0.5 到 20 之间')
    expect(() => upsertCourse([], { name: '课', credits: 2, score: 101, required: true }, 1)).toThrow('成绩应在 0 到 100 之间')
    const edited = upsertCourse([one], { id: one.id, name: '高等数学', credits: 4, score: 92, required: false }, 2000)[0]
    expect(edited).toMatchObject({ id: one.id, score: 92, required: false, createdAt: 1000 })
    expect(removeCourse([edited], one.id)).toEqual([])
  })

  it('加权平均、总绩点、必修绩点计算正确（空列表返回 null）', () => {
    const empty = gpaSummary([], 4)
    expect(empty).toEqual({ credits: 0, weightedAverage: null, gpa: null, requiredCredits: 0, requiredGpa: null })
    const courses = [
      { id: 'a', name: '高数', credits: 4, score: 85, required: true, createdAt: 1 },
      { id: 'b', name: '英语', credits: 2, score: 78, required: true, createdAt: 2 },
      { id: 'c', name: '体育', credits: 1, score: 60, required: false, createdAt: 3 },
    ]
    const s = gpaSummary(courses, 4)
    expect(s.credits).toBe(7)
    expect(s.weightedAverage).toBeCloseTo(79.43, 2)
    expect(s.gpa).toBeCloseTo(3.11, 2)
    expect(s.requiredCredits).toBe(6)
    expect(s.requiredGpa).toBeCloseTo((4 * 3.7 + 2 * 3) / 6, 2)
  })

  it('清洗/本机读写：丢弃非法项、重复 id，封顶 100 条', () => {
    const raw = [
      { id: 'ok', name: ' 高数 ', credits: 4, score: 85, required: true, createdAt: 5 },
      { id: 'ok', name: '重复', credits: 2, score: 80, required: false },
      { id: 'zero', name: '零学分', credits: 0, score: 80, required: false },
      { id: 'big', name: '超分', credits: 2, score: 101, required: false },
      { id: 'no-name', name: ' ', credits: 2, score: 80, required: false },
      ...Array.from({ length: 120 }, (_, i) => ({ id: `c${i}`, name: '批量', credits: 2, score: 80, required: false })),
    ]
    const clean = sanitizeCourses(raw)
    expect(clean).toHaveLength(100)
    expect(clean[0]).toMatchObject({ id: 'ok', name: '高数', credits: 4, score: 85, required: true, createdAt: 5 })
    saveCourses([])
    expect(loadCourses()).toEqual([])
  })
})

describe('学习计时与补录（B4 精简版）', () => {
  it('formatClock：分秒与小时', () => {
    expect(formatClock(0)).toBe('00:00')
    expect(formatClock(65)).toBe('01:05')
    expect(formatClock(3661)).toBe('1:01:01')
    expect(formatClock(-5)).toBe('00:00')
  })

  it('新增记录校验：内容、分钟数、日期', () => {
    const next = addStudySession([], { subject: ' 高数 ', minutes: '45', date: TODAY }, 1000)
    expect(next).toHaveLength(1)
    expect(next[0]).toMatchObject({ subject: '高数', seconds: 2700, date: TODAY, createdAt: 1000 })
    expect(() => addStudySession([], { subject: '', minutes: 20, date: TODAY }, 1)).toThrow('先写学习内容')
    expect(() => addStudySession([], { subject: '英语', minutes: 0, date: TODAY }, 1)).toThrow('时长应在 1 到 600 分钟之间')
    expect(() => addStudySession([], { subject: '英语', minutes: 601, date: TODAY }, 1)).toThrow('时长应在 1 到 600 分钟之间')
    expect(() => addStudySession([], { subject: '英语', minutes: 20, date: 'bad' }, 1)).toThrow('日期格式应为 YYYY-MM-DD')
    expect(removeStudySession(next, next[0].id)).toEqual([])
  })

  it('统计今日/累计时长与条数', () => {
    const sessions: StudySession[] = [
      { id: 'a', subject: '高数', seconds: 1800, date: TODAY, createdAt: 1 },
      { id: 'b', subject: '英语', seconds: 600, date: TODAY, createdAt: 2 },
      { id: 'c', subject: '政治', seconds: 1200, date: '2026-12-20', createdAt: 3 },
    ]
    expect(studyStats(sessions, TODAY)).toEqual({ todayMinutes: 40, totalMinutes: 60, todayCount: 2, totalCount: 3 })
  })

  it('清洗/本机读写', () => {
    const clean = sanitizeSessions([
      { id: 'ok', subject: ' 高数 ', seconds: 120, date: TODAY, createdAt: 5 },
      { id: 'ok', subject: '重复', seconds: 60, date: TODAY },
      { id: 'zero', subject: '零', seconds: 0, date: TODAY },
      { id: 'bad-date', subject: '坏', seconds: 60, date: 'x' },
    ])
    expect(clean).toEqual([{ id: 'ok', subject: '高数', seconds: 120, date: TODAY, createdAt: 5 }])
    saveSessions(clean)
    expect(loadSessions()).toEqual(clean)
    saveSessions([])
  })
})

describe('目标绩点计算与学习记录导出（A11 增强 / B4 增强）', () => {
  it('当前 1.99 绩点、84 学分，想再修 30 学分到 2.5：新课程平均绩点需达到 3.93（4.0 制可行）', () => {
    const plan = targetGpaPlan(1.99, 84, 2.5, 30, 4)
    expect(plan).toEqual({ ok: true, requiredGpa: 3.93, feasible: true })
  })

  it('目标低于当前时也按加权算所需绩点；低到负值归零；超过满分时标不可行；参数非法报错', () => {
    expect(targetGpaPlan(3.2, 50, 3.0, 10, 4)).toEqual({ ok: true, requiredGpa: 2, feasible: true })
    expect(targetGpaPlan(3.2, 50, 1.0, 10, 4)).toEqual({ ok: true, requiredGpa: 0, feasible: true })
    const impossible = targetGpaPlan(1.99, 84, 6, 10, 5)
    expect(impossible.ok).toBe(false)
    const tooHigh = targetGpaPlan(1.99, 84, 4.0, 2, 4)
    expect(tooHigh.ok).toBe(true)
    if (tooHigh.ok) expect(tooHigh.feasible).toBe(false)
    expect(targetGpaPlan(2, 20, 0, 10, 4).ok).toBe(false)
    expect(targetGpaPlan(2, 20, 3, 0, 4).ok).toBe(false)
    expect(targetGpaPlan(2, 20, 5.5, 10, 5).ok).toBe(false)
  })

  it('学习记录 CSV：按日期倒序、转义引号逗号、带 BOM', () => {
    const csv = studySessionsToCsv([
      { id: 'a', subject: '高数', seconds: 1800, date: '2026-12-20', createdAt: 1 },
      { id: 'b', subject: '英语,"阅读"', seconds: 2700, date: '2026-12-21', createdAt: 2 },
    ])
    expect(csv.startsWith('\uFEFF日期,学习内容,分钟\r\n')).toBe(true)
    expect(csv).toContain('2026-12-21,"英语,""阅读""",45')
    expect(csv.indexOf('2026-12-21')).toBeLessThan(csv.indexOf('2026-12-20'))
  })
})