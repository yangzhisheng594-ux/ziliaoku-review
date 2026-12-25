/**
 * 校园服务（1.4.0）：网课入口、考试信息、馆藏入口、校园攻略。
 *
 * 轻入口版：网课/馆藏只外跳官方平台与学校官网，考试信息只存本机（safeStorage），
 * 攻略为内置文本；不登录、不抓教务/学习通/图书馆账号。决策见 docs/adr/0001。
 */
import { readJson, writeJson } from './safeStorage'
import { diffDays, isValidTime, isValidYmd } from './schoolCalendar'
import { COUNTDOWN_TITLE_MAX, normalizeCountdownTitle } from './countdowns'

export type CampusLink = {
  key: string
  title: string
  subtitle: string
  url: string
  tag: string
}

export type CampusGuide = {
  id: string
  title: string
  tag: string
  summary: string
  steps: string[]
}

export const CAMPUS_ONLINE_PLATFORMS: CampusLink[] = [
  { key: 'chaoxing', title: '学习通', subtitle: '超星课程、作业与考试通知', url: 'https://i.chaoxing.com/', tag: '常用' },
  { key: 'zhihuishu', title: '智慧树', subtitle: '知到网课与见面课', url: 'https://www.zhihuishu.com/', tag: '网课' },
  { key: 'icourse163', title: '中国大学MOOC', subtitle: '校选慕课与证书课', url: 'https://www.icourse163.org/', tag: '慕课' },
  { key: 'yuketang', title: '雨课堂', subtitle: '课堂互动、课件与作业', url: 'https://www.yuketang.cn/', tag: '课堂' },
  { key: 'xuetangx', title: '学堂在线', subtitle: '中文慕课与公开课', url: 'https://www.xuetangx.com/', tag: '慕课' },
]

export const CAMPUS_LIBRARY_LINKS: CampusLink[] = [
  { key: 'hzau-lib', title: '华中农业大学图书馆', subtitle: '馆藏书刊检索、我的图书馆、座位预约', url: 'https://lib.hzau.edu.cn/', tag: '本校' },
  { key: 'hzau-bksy', title: '华中农业大学本科生院', subtitle: '教务通知、校历、考试与学籍事项', url: 'https://bksy.hzau.edu.cn/', tag: '本校' },
  { key: 'cnki', title: '中国知网', subtitle: '查论文与期刊；校外访问走图书馆远程访问', url: 'https://www.cnki.net/', tag: '文献' },
]

export const CAMPUS_GUIDES: CampusGuide[] = [
  {
    id: 'freshman',
    title: '开学第一周怎么排',
    tag: '新生',
    summary: '先把通知、校历、课表三件事对齐，后面不乱。',
    steps: [
      '报到、选课和缴费时间以本科生院与学院最新通知为准。',
      '在「校历倒计时」里设置本学期开学日期，方便看第几周。',
      '在「课表」页手动添加课程，或用课表 JSON 导入现成课表。',
      '把本科生院、图书馆入口留在「校园服务 → 馆藏」里随手能点开。',
    ],
  },
  {
    id: 'course-change',
    title: '调课、停课与单双周',
    tag: '学业',
    summary: '课表变了就改本机课表，别等它自己同步。',
    steps: [
      '收到调课/停课通知后，打开「课表」改对应周次的课程。',
      '单双周和短周课在周次里勾清楚，导出 JSON 备份一份。',
      '换手机或发给同学时，用「课表 → 导入 → 导入 JSON」还原。',
      '校历里的节假日和考试安排也顺手记一条，避免撞课。',
    ],
  },
  {
    id: 'exam-week',
    title: '考试周清单',
    tag: '考试',
    summary: '考场、座位、倒计时一次记全，考前一晚不用翻通知。',
    steps: [
      '在「校园服务 → 考试」新增一场：写清名称、日期、时间、地点和座位号。',
      '点这场考试的「加入倒数日」，它就会出现在校历倒数日里。',
      '同一天多场考试按时间排好，提前确认考场楼栋和证件要求。',
      '考完在考试列表里删掉，剩下的下一场会自动排到最前面。',
    ],
  },
  {
    id: 'library',
    title: '图书馆与馆藏检索',
    tag: '图书馆',
    summary: '查书、查论文先到图书馆主页；校外访问要过统一身份认证。',
    steps: [
      '点「校园服务 → 馆藏」进入华中农业大学图书馆主页。',
      '在馆藏书刊检索里搜书名或作者，记下索书号和馆藏位置。',
      '校外用电子资源时，走图书馆主页的远程访问或 CARSI，按统一身份认证登录。',
      '开馆时间、借阅期限和座位预约规则以图书馆官网最新通知为准。',
    ],
  },
  {
    id: 'pickup',
    title: '取快递少走两趟',
    tag: '生活',
    summary: '到驿站前先把身份码或待取列表打开，亮码就走。',
    steps: [
      '打开「取件码」页，菜鸟、淘宝、拼多多身份码一键跳转。',
      '看还有哪些快递没取，用淘宝、拼多多、抖音、京东待取快递入口。',
      '入口失效时在「自定义链接」里粘贴平台新链接，保存即生效。',
      '资料哭只负责跳转，不读你的账号、短信和通知。',
    ],
  },
]

export type ExamItem = {
  id: string
  title: string
  /** YYYY-MM-DD */
  date: string
  /** HH:mm，可选 */
  time?: string
  location?: string
  seat?: string
  createdAt: number
}

export type ExamInput = {
  id?: string
  title: string
  date: string
  time?: string
  location?: string
  seat?: string
}

export const EXAM_STORAGE_KEY = 'ziliaoku-exams-v1'
export const EXAM_TITLE_MAX = 40
export const EXAM_LOCATION_MAX = 40
export const EXAM_SEAT_MAX = 20
export const EXAM_MAX_ITEMS = 50

function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, max)
}

export function normalizeExamTitle(raw: string): string {
  return cleanText(raw, EXAM_TITLE_MAX)
}

/** 清洗本地/外部数据：非法项丢弃，重复 id 只留第一条，坏时间只去掉时间，封顶 50 条。 */
export function sanitizeExams(raw: unknown): ExamItem[] {
  if (!Array.isArray(raw)) return []
  const result: ExamItem[] = []
  const seen = new Set<string>()
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue
    const item = value as Partial<ExamItem>
    const id = typeof item.id === 'string' ? item.id.trim().slice(0, 80) : ''
    const title = normalizeExamTitle(typeof item.title === 'string' ? item.title : '')
    const date = typeof item.date === 'string' ? item.date.trim() : ''
    if (!id || seen.has(id) || !title || !isValidYmd(date)) continue
    seen.add(id)
    const next: ExamItem = {
      id,
      title,
      date,
      createdAt: typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : 0,
    }
    const time = typeof item.time === 'string' ? item.time.trim() : ''
    if (time && isValidTime(time)) next.time = time
    const location = cleanText(item.location, EXAM_LOCATION_MAX)
    if (location) next.location = location
    const seat = cleanText(item.seat, EXAM_SEAT_MAX)
    if (seat) next.seat = seat
    result.push(next)
    if (result.length >= EXAM_MAX_ITEMS) break
  }
  return result
}

/** 新增或修改一场考试（按 id 判断），返回新数组；校验失败抛中文原因给界面显示。 */
export function upsertExam(items: ExamItem[], input: ExamInput, now: number): ExamItem[] {
  const title = normalizeExamTitle(input.title)
  if (!title) throw new Error('先写考试名称')
  const date = (input.date || '').trim()
  if (!isValidYmd(date)) throw new Error('考试日期格式应为 YYYY-MM-DD')
  const time = (input.time || '').trim()
  if (time && !isValidTime(time)) throw new Error('考试时间格式应为 HH:mm')
  const location = cleanText(input.location, EXAM_LOCATION_MAX)
  const seat = cleanText(input.seat, EXAM_SEAT_MAX)
  const existingIndex = input.id ? items.findIndex(item => item.id === input.id) : -1
  if (existingIndex >= 0) {
    return items.map((item, index) => index === existingIndex
      ? { ...item, title, date, time: time || undefined, location: location || undefined, seat: seat || undefined }
      : item)
  }
  if (items.length >= EXAM_MAX_ITEMS) throw new Error(`考试最多存 ${EXAM_MAX_ITEMS} 场`)
  let id = `exam-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  while (items.some(item => item.id === id)) id = `exam-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  return [...items, { id, title, date, time: time || undefined, location: location || undefined, seat: seat || undefined, createdAt: now }]
}

export function removeExam(items: ExamItem[], id: string): ExamItem[] {
  return items.filter(item => item.id !== id)
}

/** 天数标签：今天 / N 天后 / N 天前已过。 */
export function examDaysLabel(exam: Pick<ExamItem, 'date'>, today: string): string {
  const days = diffDays(today, exam.date)
  if (days === 0) return '今天'
  return days > 0 ? `${days} 天后` : `${Math.abs(days)} 天前已过`
}

/** 未过期按临近优先（今天最前）；已过期排最后且最近过的在前；同一天按时间早到晚。 */
export function sortExams(items: ExamItem[], today: string): ExamItem[] {
  const upcoming = (exam: ExamItem) => diffDays(today, exam.date) >= 0
  return [...items].sort((a, b) => {
    const aUpcoming = upcoming(a)
    const bUpcoming = upcoming(b)
    if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1
    const daysA = diffDays(today, a.date)
    const daysB = diffDays(today, b.date)
    if (daysA !== daysB) return aUpcoming ? daysA - daysB : daysB - daysA
    if (a.time && b.time && a.time !== b.time) return aUpcoming ? a.time.localeCompare(b.time) : b.time.localeCompare(a.time)
    if (a.time && !b.time) return -1
    if (!a.time && b.time) return 1
    return a.createdAt - b.createdAt
  })
}

/** 加入倒数日时用的标题：带「考试 · 」前缀，并遵守倒数日 24 字上限。 */
export function examCountdownTitle(exam: Pick<ExamItem, 'title'>): string {
  return normalizeCountdownTitle(`考试 · ${normalizeExamTitle(exam.title)}`).slice(0, COUNTDOWN_TITLE_MAX)
}

export function loadExams(): ExamItem[] {
  return sanitizeExams(readJson<unknown>(EXAM_STORAGE_KEY, []))
}

export function saveExams(items: ExamItem[]): boolean {
  return writeJson(EXAM_STORAGE_KEY, sanitizeExams(items))
}