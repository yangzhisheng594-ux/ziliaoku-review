/**
 * 3.0 桌面小组件桥（纯函数快照构建 + window.ZlkWidget 推送/固定封装）。
 * 小组件数据快照只包含非敏感学习状态（不写入任何 Key/token，笔记组件只放标题不放正文）；
 * 读取真实本地待办/考试/课表/复习到期/继续阅读/笔记标题/录音统计。
 */
import { loadTodos } from './tools'
import { loadExams } from './campus'
import { loadBlocks, loadTerm, weekOf, parseWeeks, slotTime } from './timetable'
import { getAll, type ReviewItem, type Recording } from './localStore'
import { isDue } from './spacedRepetition'
import { getDocuments, getNotes } from './storage'
import { buildDeadlineRadar, ymdFromLocalDate } from './agent/deadlineRadar'
import { loadCustomDeadlines, loadProactiveState } from './agent/localAgentData'

export type WidgetKind =
  | 'deadline' | 'courses' | 'todo' | 'review' | 'agent'
  | 'next_course' | 'tomorrow_courses' | 'week_progress'
  | 'continue_read' | 'library_stats' | 'recent_notes'
  | 'quick_record' | 'exam_countdown' | 'quick_grid'

export type WidgetCardData = { title: string; lines: string[]; footer: string; targetDocId?: string }

export type WidgetSnapshot = {
  version: 1
  updatedAt: number
  targetDate: string
} & Record<WidgetKind, WidgetCardData>

export type WidgetCourseInput = { name: string; startSlot: number; endSlot: number; room?: string; weekday: number; weeks?: string }

export function filterCoursesForDay(courses: WidgetCourseInput[], weekday: number, week: number): WidgetCourseInput[] {
  return courses
    .filter(c => {
      if (c.weekday !== weekday) return false
      if (!c.weeks) return true
      const ws = parseWeeks(c.weeks)
      if (!ws) return true
      return ws.has(week)
    })
    .sort((a, b) => a.startSlot - b.startSlot)
}

/** 纯函数：找出今天还没结束（按节次结束时间判断）的下一节课；今天没有了返回 null。 */
export function pickNextCourseToday(courses: WidgetCourseInput[], now: Date, termStart?: string): WidgetCourseInput | null {
  const jsWeek = now.getDay() === 0 ? 7 : now.getDay()
  let week = 1
  if (termStart && /^\d{4}-\d{2}-\d{2}$/.test(termStart)) {
    try { week = weekOf({ startDate: termStart, totalWeeks: 20 }, now) } catch { week = 1 }
  }
  const nowHm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const todayList = filterCoursesForDay(courses, jsWeek, week)
  return todayList.find(c => (slotTime(c.endSlot)?.end || '23:59') > nowHm) || null
}

function diffDays(fromYmd: string, toYmd: string): number {
  const a = new Date(`${fromYmd}T00:00:00`).getTime()
  const b = new Date(`${toYmd}T00:00:00`).getTime()
  return Math.round((b - a) / 86_400_000)
}

export function buildWidgetSnapshotFromParts(parts: {
  now: Date
  exams: { id: string; title: string; date: string; time?: string; location?: string }[]
  todos: { title: string; due?: string; done: boolean }[]
  courses: WidgetCourseInput[]
  termStart?: string
  reviewDueCount: number
  customDeadlines: { id?: string; title: string; date: string; time?: string; createdAt?: number; done?: boolean; course?: string }[]
  agentNotices: { title: string; body: string; read: boolean }[]
  documents?: { id: string; name: string; extension?: string; progress?: number | null; lastReadAt?: number | null; importedAt?: number | null }[]
  notesCount?: number
  recentNoteTitles?: string[]
  recordings?: { title: string; createdAt: number; durationMs: number }[]
}): WidgetSnapshot {
  const now = parts.now
  const todayYmd = ymdFromLocalDate(now)
  const jsWeek = now.getDay() === 0 ? 7 : now.getDay()
  const tomorrowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)

  const radar = buildDeadlineRadar({
    exams: parts.exams, todos: parts.todos.map(t => ({ ...t, id: t.title, createdAt: 0 })),
    countdowns: [], custom: parts.customDeadlines.map(c => ({ id: c.id || c.title, title: c.title, date: c.date, time: c.time, createdAt: c.createdAt ?? 0, done: c.done, course: c.course })), keqing: [],
    reviewDueCount: parts.reviewDueCount,
  }, now)
  const urgentLines = radar.slice(0, 3).map(r => {
    const tag = r.overdue ? `逾期${Math.abs(r.daysLeft)}天` : r.daysLeft === 0 ? '今天' : `剩${r.daysLeft}天`
    return `${tag} · ${r.title}`.slice(0, 38)
  })

  let week = 1
  if (parts.termStart && /^\d{4}-\d{2}-\d{2}$/.test(parts.termStart)) {
    try { week = weekOf({ startDate: parts.termStart, totalWeeks: 20 }, now) } catch { week = 1 }
  }
  let tomorrowWeek = week
  if (parts.termStart && /^\d{4}-\d{2}-\d{2}$/.test(parts.termStart)) {
    try { tomorrowWeek = weekOf({ startDate: parts.termStart, totalWeeks: 20 }, tomorrowDate) } catch { tomorrowWeek = week }
  }
  const todayCourses = filterCoursesForDay(parts.courses, jsWeek, week)
  const tomorrowCourses = filterCoursesForDay(parts.courses, (jsWeek % 7) + 1, tomorrowWeek)
  const courseLines = todayCourses.slice(0, 3).map(c => `${c.startSlot}-${c.endSlot}节 · ${c.name}${c.room ? ` @${c.room}` : ''}`.slice(0, 38))
  const nextCourse = pickNextCourseToday(parts.courses, now, parts.termStart)
  const nextEndHm = nextCourse ? (slotTime(nextCourse.endSlot)?.end || '') : ''
  const nowHm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const remainingAfterNext = nextCourse ? todayCourses.filter(c => c.startSlot >= nextCourse.startSlot && (slotTime(c.endSlot)?.end || '23:59') > nowHm) : []

  const undone = parts.todos.filter(t => !t.done)
  const todoLines = undone.slice(0, 3).map(t => `${t.due === todayYmd ? '[今天] ' : ''}${t.title}`.slice(0, 38))

  const latestNotice = parts.agentNotices[0]
  const agentLines = latestNotice
    ? [latestNotice.title.slice(0, 36), ...latestNotice.body.split('\n').slice(0, 2).map(s => s.slice(0, 36))]
    : ['今日学习早报与截止提醒', '开启个人 Agent 主动跟进后这里显示提醒卡']

  const docs = parts.documents || []
  const recentDoc = [...docs].sort((a, b) => (b.lastReadAt || b.importedAt || 0) - (a.lastReadAt || a.importedAt || 0))[0]
  const noteTitles = (parts.recentNoteTitles || []).map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 3)
  const recordings = parts.recordings || []
  const totalRecordMin = Math.round(recordings.reduce((acc, r) => acc + (r.durationMs || 0), 0) / 60_000)

  const upcomingExams = parts.exams
    .filter(e => e.date && diffDays(todayYmd, e.date) >= 0)
    .sort((a, b) => a.date.localeCompare(b.date))
  const nextExam = upcomingExams[0]

  return {
    version: 1,
    updatedAt: now.getTime(),
    targetDate: todayYmd,
    deadline: {
      title: radar.length ? `截止雷达 · ${radar.length} 项` : '截止雷达 · 暂无',
      lines: urgentLines.length ? urgentLines : ['近期没有临期事项，安心推进'],
      footer: '点击查看全部截止与课醒提醒 ›',
    },
    courses: {
      title: `今日课表 · ${todayCourses.length} 节段`,
      lines: courseLines.length ? courseLines : ['今天没有课（或未设置课表周次）'],
      footer: '点击查看课表详情 ›',
    },
    todo: {
      title: `待办清单 · 未完成 ${undone.length}`,
      lines: todoLines.length ? todoLines : ['待办都做完啦，可以预习或复盘'],
      footer: '点击查看待办 ›',
    },
    review: {
      title: parts.reviewDueCount > 0 ? `今日复习 · 到期 ${parts.reviewDueCount} 题` : '今日复习 · 已清完',
      lines: parts.reviewDueCount > 0
        ? [`有 ${parts.reviewDueCount} 道错题/复习卡到期待巩固`, '每天清一点，期末不突击', '点卡片直达「我的复习」刷题']
        : ['今天该复习的题都清完了', '可以整理错题或做一套真题', '点卡片进入复习中心 ›'],
      footer: '点击查看我的复习 ›',
    },
    agent: {
      title: 'Personal Agent 主动提醒',
      lines: agentLines,
      footer: '点击进入个人 Agent ›',
    },
    next_course: {
      title: nextCourse ? `下一节：${nextCourse.name}`.slice(0, 24) : '下一节课 · 今日已上完',
      lines: nextCourse
        ? [
            `${nextCourse.startSlot}-${nextCourse.endSlot}节${nextCourse.room ? ` @${nextCourse.room}` : ''}`.slice(0, 38),
            nextEndHm ? `${nextEndHm} 下课 · 后续还剩 ${Math.max(0, remainingAfterNext.length - 1)} 节` : `后续还剩 ${Math.max(0, remainingAfterNext.length - 1)} 节`,
          ]
        : ['今天没有后续课程了', '可以去复习或看明日课表'],
      footer: '点击打开课表 ›',
    },
    tomorrow_courses: {
      title: `明日课表 · ${tomorrowCourses.length} 节段`,
      lines: tomorrowCourses.length
        ? tomorrowCourses.slice(0, 3).map(c => `${c.startSlot}-${c.endSlot}节 · ${c.name}${c.room ? ` @${c.room}` : ''}`.slice(0, 38))
        : ['明天没有排课，可以自由安排'],
      footer: '点击查看明日课表详情 ›',
    },
    week_progress: {
      title: `学期第 ${week} 周`,
      lines: [
        `本周课程节段共 ${parts.courses.filter(c => !c.weeks || (parseWeeks(c.weeks)?.has(week) ?? true)).length} 个`,
        `今日还剩 ${todayCourses.filter(c => (slotTime(c.endSlot)?.end || '23:59') > nowHm).length} 个节段`,
        `资料库 ${docs.length} 份 · 笔记 ${parts.notesCount ?? noteTitles.length} 篇`,
      ],
      footer: '点击查看本周课表 ›',
    },
    continue_read: recentDoc
      ? {
          title: `继续读：${recentDoc.name.replace(/\.[^.]+$/, '')}`.slice(0, 24),
          lines: [`格式：${recentDoc.extension || '文档'}`, '点卡片直接打开这份资料并回到上次阅读位置'],
          footer: '点击立即继续阅读 ›',
          targetDocId: recentDoc.id,
        }
      : {
          title: '继续阅读',
          lines: ['书架里还没有资料', '点卡片去资料库导入第一份资料'],
          footer: '打开资料库 ›',
        },
    library_stats: {
      title: `资料库 · 共 ${docs.length} 份`,
      lines: [`笔记 ${parts.notesCount ?? noteTitles.length} 篇 · 课堂录音 ${recordings.length} 段`, `复习卡今日到期 ${parts.reviewDueCount} 道`, '点卡片进资料库管理全部文件'],
      footer: '打开资料库 ›',
    },
    // C01 清单安全要求：笔记组件默认只显示标题，绝不显示笔记正文
    recent_notes: {
      title: '最近笔记（仅标题）',
      lines: noteTitles.length ? noteTitles : ['还没有写过笔记', '在阅读器里记笔记后会显示在这里'],
      footer: '点击打开我的笔记 ›',
    },
    quick_record: {
      title: '一键开始录音',
      lines: [
        `已有 ${recordings.length} 段录音（共 ${totalRecordMin} 分钟）`,
        '点卡片直接进录音页并尝试自动开始录音',
        '首次使用需先过麦克风/语音模型检查',
      ],
      footer: '点我立即录音 ›',
    },
    exam_countdown: nextExam
      ? {
          title: `距考试：${nextExam.title}`.slice(0, 24),
          lines: [
            `日期 ${nextExam.date}${nextExam.time ? ` ${nextExam.time}` : ''}`,
            `还剩 ${diffDays(todayYmd, nextExam.date)} 天${diffDays(todayYmd, nextExam.date) === 0 ? ' · 就是今天！' : ''}`,
          ],
          footer: '点击查看考试与截止雷达 ›',
        }
      : {
          title: '考试倒计时',
          lines: ['近期未添加考试日期', '点卡片去校园服务/雷达添加考试时间'],
          footer: '打开截止雷达 ›',
        },
    quick_grid: {
      title: '快捷入口 · 四宫格',
      lines: ['导入资料 | 全局搜索', '一键录音 | 今日课表', '四个按钮各自独立点击直达'],
      footer: '一键固定到桌面 ›',
    },
  }
}

export async function buildLocalWidgetSnapshot(now = new Date()): Promise<WidgetSnapshot> {
  const reviews = await getAll<ReviewItem>('reviews').catch(() => [] as ReviewItem[])
  const nowMs = now.getTime()
  const reviewDue = reviews.filter(r => isDue(r, nowMs)).length
  const proactive = loadProactiveState()
  const term = loadTerm()
  const notices = [...proactive.notices].sort((a, b) => b.createdAt - a.createdAt).slice(0, 1)
  const [docs, notes, recordings] = await Promise.all([
    getDocuments().catch(() => []),
    getNotes().catch(() => []),
    getAll<Recording>('recordings').catch(() => [] as Recording[]),
  ])
  const liveDocs = docs.filter(d => !d.deletedAt)
  const sortedNotes = [...notes].sort((a, b) => b.updatedAt - a.updatedAt)
  return buildWidgetSnapshotFromParts({
    now,
    exams: loadExams(),
    todos: loadTodos(),
    courses: loadBlocks(),
    termStart: term.startDate,
    reviewDueCount: reviewDue,
    customDeadlines: loadCustomDeadlines(),
    agentNotices: notices,
    documents: liveDocs,
    notesCount: sortedNotes.length,
    recentNoteTitles: sortedNotes.map(n => n.title),
    recordings: recordings.map(r => ({ title: r.title, createdAt: r.createdAt, durationMs: r.durationMs || 0 })),
  })
}

type ZlkWidgetBridge = { update?: (json: string) => boolean; canPin?: () => boolean; pin?: (kind: string) => boolean }

function getBridge(): ZlkWidgetBridge | null {
  if (typeof window === 'undefined') return null
  return ((window as unknown as { ZlkWidget?: ZlkWidgetBridge }).ZlkWidget) || null
}

export function isWidgetBridgeAvailable(): boolean {
  const b = getBridge()
  return Boolean(b && typeof b.update === 'function')
}

export async function pushWidgetSnapshot(): Promise<boolean> {
  const bridge = getBridge()
  if (!bridge?.update) return false
  try {
    const snapshot = await buildLocalWidgetSnapshot()
    return bridge.update(JSON.stringify(snapshot)) === true
  } catch {
    return false
  }
}

export type PinResult = { ok: boolean; message: string }

export function requestPinWidget(kind: WidgetKind): PinResult {
  const bridge = getBridge()
  if (!bridge?.pin) {
    return { ok: false, message: '当前环境没有原生小组件桥（需在安卓 APP 内使用）。安卓手机也可长按桌面空白处 →「窗口小工具 / 小组件」→ 找到资料哭对应卡片拖入桌面。' }
  }
  let supported = true
  try { supported = bridge.canPin ? bridge.canPin() : true } catch { supported = true }
  if (!supported) {
    return { ok: false, message: '当前系统启动器不支持一键固定小组件，请长按桌面空白处手动添加资料哭小组件。' }
  }
  try {
    const ok = bridge.pin(kind)
    return ok
      ? { ok: true, message: '已发送固定请求到桌面，请在桌面确认弹窗。若未弹出请检查桌面是否还有空余位置。' }
      : { ok: false, message: '固定请求未被系统接受，请长按桌面手动添加。' }
  } catch {
    return { ok: false, message: '调用小组件固定接口失败，请长按桌面手动添加。' }
  }
}
