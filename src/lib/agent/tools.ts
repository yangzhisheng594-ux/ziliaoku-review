/**
 * 3.5 Agent 工具注册表与纯执行器。
 * 所有本地数据读写通过注入的 ToolContext 完成，因此 Node 单测可完全 mock，不碰 localStorage/DOM。
 * 风险分级学 Mika RunTool / ApprovalStore：
 * - read：只读，免确认
 * - write：改本机数据，需确认（支持 once/task/session 放行）
 * - external：对外发布/上传/扣费，需确认且永远不支持 session 放行
 */
import type { ToolRisk } from './approvalGate'
import type { RadarItem } from './deadlineRadar'
import { ymdFromLocalDate, ymdToLocalDate } from './deadlineRadar'
import { elementCenter, PHONE_ACCESSIBILITY_HINT, PHONE_UNSUPPORTED_TEXT, type PhoneObserveResult, type PhonePort, type PhoneResult } from './phoneControl'

function diffYmdDays(aYmd: string, bYmd: string): number {
  const a = ymdToLocalDate(aYmd), b = ymdToLocalDate(bYmd)
  if (!a || !b) return 0
  return Math.round((a.getTime() - b.getTime()) / 86_400_000)
}

export type TodoLite = { id: string; title: string; due?: string; done: boolean; createdAt?: number; doneAt?: number }
export type ExamLite = { id: string; title: string; date: string; time?: string; location?: string; seat?: string; createdAt?: number }
export type CourseLite = { id?: string; name: string; teacher?: string; weekday: number; startSlot: number; endSlot: number; room?: string; weeks?: number[] }
export type NoteLite = { id: string; title: string; content: string; updatedAt?: string | number }
export type MaterialLite = { id: string; title: string; course?: string; subject?: string; fileName?: string }
export type LedgerLite = { id: string; kind: 'expense' | 'income'; amount: number; category: string; note: string; date: string; createdAt?: number }
export type CustomDeadlineLite = { id: string; title: string; date: string; time?: string; course?: string; note?: string; done?: boolean; createdAt: number }

export type ToolContext = {
  now: () => Date
  todos: { list: () => TodoLite[]; save: (items: TodoLite[]) => void }
  exams: { list: () => ExamLite[]; save: (items: ExamLite[]) => boolean }
  courses: { list: () => CourseLite[]; termStart?: () => string | undefined; totalWeeks?: () => number | undefined }
  notes: { list: () => Promise<NoteLite[]>; create: (title: string, content: string) => Promise<string> }
  materials: { list: () => Promise<MaterialLite[]> }
  /** 2.5 题目与资料分析：按资料 id 提取真实正文（带页码），不存在或无文字层返回 null */
  readMaterial?: (id: string) => Promise<{ title: string; pages: number; text: string } | null>
  ledger: { list: () => LedgerLite[]; add: (entry: Omit<LedgerLite, 'id' | 'createdAt'>) => LedgerLite }
  customDeadlines: { list: () => CustomDeadlineLite[]; save: (items: CustomDeadlineLite[]) => void }
  reviews: { dueCount: () => Promise<number>; totalCount: () => Promise<number> }
  memory: {
    recall: (query: string, limit?: number) => Promise<{ id: string; content: string; kind: string }[]>
    list: () => { id: string; content: string; kind: string }[]
    remember: (content: string, kind: 'fact' | 'preference' | 'procedure', quote?: string) => Promise<{ id: string; content: string }>
    forget: (id: string) => Promise<void>
  }
  radar: () => RadarItem[]
  publishCloudPost?: (input: { title: string; body: string; kind: string }) => Promise<string>
  /** 4.2 手机操控 P0（安卓无障碍读屏 + 手势）；桌面/浏览器为 unsupported 端口 */
  phone?: PhonePort
}

export type AgentToolDef = {
  name: string
  title: string
  risk: ToolRisk
  description: string
  parameters: Record<string, unknown>
}

const strProp = (description: string, maxLength = 200) => ({ type: 'string', description, maxLength })
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/

export const AGENT_TOOLS: AgentToolDef[] = [
  { name: 'get_deadline_radar', title: '看 Deadline 雷达', risk: 'read', description: '查看未来 45 天内考试、作业截止、倒数日、复习到期等全部截止事项与紧急度', parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 30 } } } },
  { name: 'list_todos', title: '看待办清单', risk: 'read', description: '列出待办（默认未完成的排在前面）', parameters: { type: 'object', properties: { includeDone: { type: 'boolean' }, limit: { type: 'integer' } } } },
  { name: 'list_exams', title: '看考试安排', risk: 'read', description: '列出已录入的考试日期、时间与考场', parameters: { type: 'object', properties: {} } },
  { name: 'get_today_courses', title: '看课表', risk: 'read', description: '查看今天或指定日期（YYYY-MM-DD）要上的课，未传日期默认今天', parameters: { type: 'object', properties: { date: strProp('YYYY-MM-DD', 10) } } },
  { name: 'get_review_stats', title: '看复习进度', risk: 'read', description: '查看到期该复习的题数与题库总量', parameters: { type: 'object', properties: {} } },
  { name: 'search_library', title: '搜资料库', risk: 'read', description: '按关键词在资料标题/科目与笔记标题/正文里搜索，返回前 10 条摘要', parameters: { type: 'object', required: ['query'], properties: { query: strProp('搜索关键词', 60) } } },
  { name: 'read_material_content', title: '读资料正文分析', risk: 'read', description: '提取资料库中指定资料（PDF/Word/文本等）的正文与页码，用于题目解析、考点提炼与出练习题；可先调 search_library 确认标题或 id', parameters: { type: 'object', required: ['query'], properties: { query: strProp('资料 id 或标题关键词', 80), maxChars: { type: 'integer', minimum: 500, maximum: 12000, description: '最多返回字数，默认 6000' } } } },
  { name: 'recall_memory', title: '回忆长期记忆', risk: 'read', description: '检索关于用户的长期偏好、事实或习惯记忆', parameters: { type: 'object', required: ['query'], properties: { query: strProp('检索内容', 80) } } },
  { name: 'list_ledger', title: '看记账明细', risk: 'read', description: '看最近记账与本月收支汇总（单位：元）', parameters: { type: 'object', properties: {} } },
  { name: 'add_todo', title: '新建待办', risk: 'write', description: '新增一条待办事项，可带截止日期 YYYY-MM-DD', parameters: { type: 'object', required: ['title'], properties: { title: strProp('待办内容，60字以内', 60), due: strProp('YYYY-MM-DD，可空', 10) } } },
  { name: 'complete_todo', title: '勾掉待办', risk: 'write', description: '把标题匹配或 id 匹配的未完成待办标为已完成', parameters: { type: 'object', required: ['query'], properties: { query: strProp('待办 id 或标题关键词', 60) } } },
  { name: 'reschedule_todo', title: '待办改期', risk: 'write', description: '把某条待办改到新的截止日期 YYYY-MM-DD（常用于没做完改到明天）', parameters: { type: 'object', required: ['query', 'due'], properties: { query: strProp('待办 id 或标题关键词', 60), due: strProp('新的截止日期 YYYY-MM-DD', 10) } } },
  { name: 'add_exam', title: '添加考试', risk: 'write', description: '添加一场考试到考试列表并自动进入 Deadline 雷达', parameters: { type: 'object', required: ['title', 'date'], properties: { title: strProp('科目/考试名', 60), date: strProp('YYYY-MM-DD', 10), time: strProp('如 09:00-11:00', 30), location: strProp('考场地点', 60) } } },
  { name: 'add_custom_deadline', title: '加自定义截止', risk: 'write', description: '添加非考试非待办的自定义截止日（如竞赛报名截止、体测预约截止）', parameters: { type: 'object', required: ['title', 'date'], properties: { title: strProp('事项名', 60), date: strProp('YYYY-MM-DD', 10), note: strProp('备注', 120) } } },
  { name: 'create_note', title: '写笔记', risk: 'write', description: '在笔记里新建一篇笔记（如整理好的复习提纲）', parameters: { type: 'object', required: ['title', 'content'], properties: { title: strProp('笔记标题', 80), content: strProp('Markdown 正文', 20000) } } },
  { name: 'add_ledger_entry', title: '记一笔账', risk: 'write', description: '记一笔支出或收入（金额单位：元）', parameters: { type: 'object', required: ['kind', 'amount', 'category'], properties: { kind: { type: 'string', enum: ['expense', 'income'] }, amount: { type: 'number' }, category: strProp('如 餐饮/学习/交通', 12), note: strProp('备注', 80), date: strProp('YYYY-MM-DD，默认今天', 10) } } },
  { name: 'remember_fact', title: '记住这件事', risk: 'write', description: '把用户明确要求记住的偏好、个人事实或学习习惯存入长期记忆库（敏感信息如密码/身份证/密钥会被拒绝）', parameters: { type: 'object', required: ['content'], properties: { content: strProp('要记住的一句话事实，400字内', 400), kind: { type: 'string', enum: ['fact', 'preference', 'procedure'] } } } },
  { name: 'forget_memory', title: '忘掉这条记忆', risk: 'write', description: '按关键词或记忆 id 删除长期记忆（只删最匹配的一条，执行前需用户确认）', parameters: { type: 'object', required: ['query'], properties: { query: strProp('记忆 id 或内容关键词', 60) } } },
  { name: 'publish_cloud_post', title: '发到云端社区', risk: 'external', description: '把一段笔记/资料说明公开发布到云端社区（外发动作，每次都要单独确认）', parameters: { type: 'object', required: ['title', 'body'], properties: { title: strProp('帖子标题', 80), body: strProp('公开正文', 8000), kind: { type: 'string', enum: ['note', 'material', 'exam'] } } } },
  { name: 'phone_observe', title: '看手机屏幕', risk: 'read', description: '读取当前手机屏幕上可见的文字、按钮、输入框（安卓无障碍控件树，最多 80 个，带 #编号 和屏幕像素坐标），跨 App 操作前先看屏；每次调用都会重新编号', parameters: { type: 'object', properties: {} } },
  { name: 'phone_tap', title: '点手机屏幕', risk: 'write', description: '点按手机屏幕：优先传 element（phone_observe 返回的 #编号），也可传屏幕物理像素坐标 x、y；点完界面可能已变，下一步要先 phone_observe', parameters: { type: 'object', properties: { element: { type: 'integer', minimum: 1, maximum: 80, description: 'phone_observe 返回的元素编号' }, x: { type: 'number', minimum: 0, description: '屏幕物理像素 x（不传 element 时用）' }, y: { type: 'number', minimum: 0, description: '屏幕物理像素 y（不传 element 时用）' } } } },
  { name: 'phone_swipe', title: '滑手机屏幕', risk: 'write', description: '在手机屏幕上从 (x1,y1) 滑到 (x2,y2)，坐标是屏幕物理像素，用于翻页/下拉/回到顶部', parameters: { type: 'object', required: ['x1', 'y1', 'x2', 'y2'], properties: { x1: { type: 'number', minimum: 0 }, y1: { type: 'number', minimum: 0 }, x2: { type: 'number', minimum: 0 }, y2: { type: 'number', minimum: 0 }, durationMs: { type: 'integer', minimum: 100, maximum: 3000, description: '滑动时长毫秒，默认 300' } } } },
  { name: 'phone_back', title: '手机返回键', risk: 'write', description: '按一下手机的系统返回键（回到上一页）', parameters: { type: 'object', properties: {} } },
  { name: 'phone_launch_app', title: '打开手机 App', risk: 'write', description: '按名称或包名打开手机上任一 App（如 微信、QQ、学习通、com.tencent.mm）', parameters: { type: 'object', required: ['app'], properties: { app: strProp('App 名称或包名', 80) } } },
  { name: 'phone_list_apps', title: '列手机已装 App', risk: 'read', description: '列出手机上可启动的 App 名称与包名，可按关键词过滤', parameters: { type: 'object', properties: { query: strProp('名称或包名关键词，可空', 40) } } },
]

export function getAgentTool(name: string): AgentToolDef | undefined {
  return AGENT_TOOLS.find(t => t.name === name)
}

/** OpenAI /chat/completions 的 tools 参数格式。 */
export function openAiToolSpecs(): { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }[] {
  return AGENT_TOOLS.map(tool => ({
    type: 'function',
    function: { name: tool.name, description: `[${tool.risk === 'read' ? '只读免确认' : tool.risk === 'write' ? '写本机需确认' : '外发需逐次确认'}] ${tool.description}`, parameters: tool.parameters },
  }))
}

/**
 * 4.4.26 P2-③：按意图裁工具 —— 每轮只下发跟这句话相关的工具组（以前每步都带全部 25 个，body 9–15KB）。
 * 规则：命中哪组带哪组（多组叠加）；一组都没命中就回全量（宁可不裁，不可错裁漏工具）。
 * 注意：正则只认「明显属于这组」的说法，不确定的一律不命中。
 */
const TOOL_INTENT_GROUPS: { pattern: RegExp; tools: string[] }[] = [
  { pattern: /课表|课程|上课|几节课|第几节|今天.*(有|上).*课|明天.*(有|上).*课|后天.*(有|上).*课/, tools: ['get_today_courses', 'get_deadline_radar'] },
  { pattern: /待办|截止|\bddl\b|deadline|倒数日|考试|要交|作业|提醒/, tools: ['get_deadline_radar', 'list_todos', 'list_exams', 'add_todo', 'complete_todo', 'reschedule_todo', 'add_exam', 'add_custom_deadline'] },
  { pattern: /复习|刷题|错题|题库/, tools: ['get_review_stats'] },
  { pattern: /资料|笔记|pdf|搜一下|搜索|找一下|读一下|正文|提纲|考点|解析/i, tools: ['search_library', 'read_material_content', 'create_note'] },
  { pattern: /记账|记一笔|花了|支出|收入|账单|账本|收支/, tools: ['list_ledger', 'add_ledger_entry'] },
  { pattern: /记住|记得|忘掉|忘了|记忆|偏好|回忆/, tools: ['recall_memory', 'remember_fact', 'forget_memory'] },
  { pattern: /发帖|发到|发布|社区/, tools: ['publish_cloud_post'] },
  { pattern: /手机|打开.*(app|应用|微信|qq|学习通)|点一下|点按|滑动|返回键|屏幕|界面|无障碍/i, tools: ['phone_observe', 'phone_tap', 'phone_swipe', 'phone_back', 'phone_launch_app', 'phone_list_apps'] },
]

/** 按这句话挑出来的工具名；null = 没命中任何意图（调用方回全量）。 */
export function selectAgentToolNamesForText(userText: string): string[] | null {
  const picked = new Set<string>()
  for (const group of TOOL_INTENT_GROUPS) {
    if (group.pattern.test(userText)) group.tools.forEach(name => picked.add(name))
  }
  if (!picked.size) return null
  const known = AGENT_TOOLS.filter(tool => picked.has(tool.name)).map(tool => tool.name)
  return known
}

/** 4.4.26 P2-③：按意图裁过的 tools 参数；没命中意图回全量（和 openAiToolSpecs 一样）。 */
export function openAiToolSpecsForText(userText: string): ReturnType<typeof openAiToolSpecs> {
  const names = selectAgentToolNamesForText(userText)
  if (!names) return openAiToolSpecs()
  const allow = new Set(names)
  return openAiToolSpecs().filter(spec => allow.has(spec.function.name))
}

export type ToolRunOutcome = { ok: boolean; content: string; usedMemoryIds?: string[]; wroteMemoryIds?: string[]; wroteMemories?: { id: string; content: string }[] }

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
  return Math.min(max, Math.max(min, n))
}
function cleanStr(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : ''
}
function validYmd(value: unknown): string | null {
  if (typeof value !== 'string' || !YMD_RE.test(value)) return null
  const [y, m, d] = value.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? value : null
}
function isValidDateKey(value: unknown): value is string { return validYmd(value) !== null }

const RISK_RULES = { todoMax: 200, titleMax: 60 }

/** 手机操控失败 → 给模型看的中文原因（accessibility_disabled 要引导用户去开无障碍）。 */
function phoneFailure(r: PhoneResult): ToolRunOutcome {
  if (r.error === 'unsupported') return { ok: false, content: PHONE_UNSUPPORTED_TEXT }
  if (r.error === 'accessibility_disabled') return { ok: false, content: PHONE_ACCESSIBILITY_HINT }
  if (r.error === 'no_window') return { ok: false, content: '没读到当前窗口（可能锁屏或正在切换页面），稍等一下再 phone_observe' }
  if (r.error === 'untrusted') return { ok: false, content: '调用来源不受信任，已拒绝' }
  if (r.error === 'bad_args') return { ok: false, content: '参数不合法：坐标要是 ≥0 的数字' }
  return { ok: false, content: `手机操作失败：${r.error || r.message || 'unknown'}` }
}

/** 手机屏幕快照 → 紧凑文本行，每行一个可操作元素（#编号 标出来给 phone_tap element 用）。 */
function formatPhoneScreen(r: PhoneObserveResult): string {
  const els = r.elements || []
  if (!els.length) return `当前屏幕：${r.app || r.pkg || '未知'}，没读到可操作的控件；可试 phone_swipe 翻页后再 phone_observe`
  const lines = els.map(el => {
    const flags = [el.click ? '可点' : '', el.edit ? '可输入' : '', el.scroll ? '可滚' : ''].filter(Boolean).join('/')
    const text = el.text ? `「${el.text}」` : ''
    const desc = el.desc && el.desc !== el.text ? `[描述:${el.desc}]` : ''
    const c = elementCenter(el)
    return `#${el.i}${flags ? ` [${flags}]` : ''} ${el.cls || '控件'} ${text}${desc}${c ? ` @(${c.x},${c.y})` : ''}`
  })
  const head = `当前屏幕：${r.app || ''}（${r.pkg || ''}）${r.w ?? '?'}×${r.h ?? '?'}，共 ${els.length} 个元素${r.truncated ? '（已截断）' : ''}`
  return [head, ...lines].join('\n')
}

export async function executeAgentTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolRunOutcome> {
  const args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {}) as Record<string, unknown>
  const now = ctx.now()
  const todayYmd = ymdFromLocalDate(now)

  try {
    switch (name) {
      case 'get_deadline_radar': {
        const limit = clampInt(args.limit, 12, 1, 30)
        const items = ctx.radar().slice(0, limit).map(item => ({
          id: item.id, 标题: item.title, 截止日: item.dueDate, 来源: item.source,
          紧急度: item.risk === 'critical' ? '紧急' : item.risk === 'high' ? '临近' : item.risk === 'medium' ? '一周内' : '宽裕',
          剩余天数: item.daysLeft, 已逾期: item.overdue,
        }))
        return { ok: true, content: JSON.stringify({ 总数: ctx.radar().length, 展示: items }) }
      }
      case 'list_todos': {
        const includeDone = args.includeDone === true
        const limit = clampInt(args.limit, 20, 1, 50)
        const all = ctx.todos.list()
        const filtered = (includeDone ? all : all.filter(t => !t.done))
          .sort((a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999'))
        return {
          ok: true,
          content: JSON.stringify({
            未完成任务数: all.filter(t => !t.done).length,
            列表: filtered.slice(0, limit).map(t => ({ id: t.id, 标题: t.title, 截止: t.due || null, 已完成: t.done })),
          }),
        }
      }
      case 'list_exams': {
        const list = [...ctx.exams.list()].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 30)
        return { ok: true, content: JSON.stringify(list.map(e => ({ id: e.id, 科目: e.title, 日期: e.date, 时间: e.time || null, 考场: e.location || null, 剩余天数: diffYmdDays(e.date, todayYmd) }))) }
      }
      case 'get_today_courses': {
        const dateStr = isValidDateKey(args.date) ? args.date : todayYmd
        const dateObj = ymdToLocalDate(dateStr) || now
        const jsWeek = dateObj.getDay() === 0 ? 7 : dateObj.getDay()
        const termStart = ctx.courses.termStart?.()
        let week = 1
        if (termStart && isValidDateKey(termStart)) {
          week = Math.floor(diffYmdDays(dateStr, termStart) / 7) + 1
        }
        const blocks = ctx.courses.list()
          .filter(b => b.weekday === jsWeek && (!b.weeks || !b.weeks.length || b.weeks.includes(week)))
          .sort((a, b) => a.startSlot - b.startSlot)
        return { ok: true, content: JSON.stringify({ 日期: dateStr, 星期: jsWeek, 周次: week, 课程: blocks.map(b => ({ 名称: b.name, 节次: `${b.startSlot}-${b.endSlot}节`, 教室: b.room || null, 老师: b.teacher || null })) }) }
      }
      case 'get_review_stats': {
        const [due, total] = await Promise.all([ctx.reviews.dueCount(), ctx.reviews.totalCount()])
        return { ok: true, content: JSON.stringify({ 到期该复习题数: due, 题库总题数: total }) }
      }
      case 'search_library': {
        const q = cleanStr(args.query, 60).toLowerCase()
        if (!q) return { ok: false, content: '搜索关键词不能为空' }
        const materials = (await ctx.materials.list()).filter(m => `${m.title} ${m.course || ''} ${m.subject || ''} ${m.fileName || ''}`.toLowerCase().includes(q)).slice(0, 8)
          .map(m => ({ 类型: '资料', id: m.id, 标题: m.title, 科目: m.course || m.subject || '' }))
        const notes = (await ctx.notes.list()).filter(n => `${n.title} ${n.content}`.toLowerCase().includes(q)).slice(0, 8)
          .map(n => ({ 类型: '笔记', id: n.id, 标题: n.title, 摘要: n.content.replace(/\s+/g, ' ').slice(0, 120) }))
        return { ok: true, content: JSON.stringify({ 命中: [...materials, ...notes].slice(0, 16) }) }
      }
      case 'read_material_content': {
        const q = cleanStr(args.query, 80)
        if (!q) return { ok: false, content: '请提供资料 id 或标题关键词' }
        if (!ctx.readMaterial) return { ok: false, content: '当前环境未启用资料正文提取' }
        const list = await ctx.materials.list()
        const lower = q.toLowerCase()
        const target = list.find(m => m.id === q) || list.find(m => `${m.title} ${m.fileName || ''}`.toLowerCase().includes(lower))
        if (!target) return { ok: false, content: `没找到匹配「${q}」的资料，请先用 search_library 搜索确认标题` }
        try {
          const doc = await ctx.readMaterial(target.id)
          if (!doc || !doc.text.trim()) return { ok: false, content: `资料「${target.title}」未提取到文字层（纯扫描图片 PDF 或图片型资料无文字），请换文字版资料或先用 OCR` }
          const maxChars = Math.min(12000, Math.max(500, Math.floor(Number(args.maxChars) || 6000)))
          const text = doc.text.slice(0, maxChars)
          return { ok: true, content: JSON.stringify({ 资料: doc.title, 页数: doc.pages, 已提取总字数: doc.text.length, 本次返回字数: text.length, 已截断: doc.text.length > maxChars, 正文: text }) }
        } catch (err) {
          return { ok: false, content: `读取资料正文失败：${err instanceof Error ? err.message : String(err)}` }
        }
      }
      case 'recall_memory': {
        const q = cleanStr(args.query, 80)
        if (!q) return { ok: false, content: '检索词不能为空' }
        const found = await ctx.memory.recall(q, 5)
        return { ok: true, content: JSON.stringify(found.map(m => ({ id: m.id, 内容: m.content, 类型: m.kind }))), usedMemoryIds: found.map(m => m.id) }
      }
      case 'list_ledger': {
        const list = ctx.ledger.list()
        const month = todayYmd.slice(0, 7)
        let income = 0, expense = 0
        for (const item of list) {
          if (item.date.startsWith(month)) {
            if (item.kind === 'income') income += item.amount; else expense += item.amount
          }
        }
        const recent = list.slice(0, 10).map(l => ({ 日期: l.date, 类型: l.kind === 'income' ? '收入' : '支出', 金额: l.amount, 分类: l.category, 备注: l.note }))
        return { ok: true, content: JSON.stringify({ 本月收入元: Number(income.toFixed(2)), 本月支出元: Number(expense.toFixed(2)), 最近明细: recent }) }
      }
      case 'add_todo': {
        const title = cleanStr(args.title, RISK_RULES.titleMax)
        if (title.length < 1) return { ok: false, content: '待办标题不能为空（60字以内）' }
        const due = args.due === undefined || args.due === '' ? undefined : validYmd(args.due)
        if (args.due && !due) return { ok: false, content: `截止日期格式不对：${String(args.due)}，需要真实日期 YYYY-MM-DD` }
        const current = ctx.todos.list()
        if (current.length >= RISK_RULES.todoMax) return { ok: false, content: `待办已达 ${RISK_RULES.todoMax} 条上限，先清理旧待办` }
        const item: TodoLite = { id: `todo-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`, title, due: due || undefined, done: false, createdAt: now.getTime() }
        ctx.todos.save([item, ...current])
        return { ok: true, content: `已新建待办「${title}」${due ? `，截止 ${due}` : ''}（id: ${item.id}）` }
      }
      case 'complete_todo':
      case 'reschedule_todo': {
        const query = cleanStr(args.query, 60)
        if (!query) return { ok: false, content: '请提供待办 id 或标题关键词' }
        const list = ctx.todos.list()
        const matches = list.filter(t => t.id === query || (!t.done && t.title.toLowerCase().includes(query.toLowerCase())))
        if (!matches.length) return { ok: false, content: `没找到匹配的待办：${query}` }
        const target = matches[0]
        let due: string | null = null
        if (name === 'reschedule_todo') {
          due = validYmd(args.due)
          if (!due) return { ok: false, content: `新的截止日期不对：${String(args.due)}，需要 YYYY-MM-DD` }
        }
        const next = list.map(t => t.id === target.id ? { ...t, ...(name === 'complete_todo' ? { done: true, doneAt: now.getTime() } : { due: due || undefined }) } : t)
        ctx.todos.save(next)
        return { ok: true, content: name === 'complete_todo' ? `已完成待办「${target.title}」` : `已把待办「${target.title}」改期到 ${due}` }
      }
      case 'add_exam': {
        const title = cleanStr(args.title, 60)
        const date = validYmd(args.date)
        if (!title || !date) return { ok: false, content: '考试科目必填，日期须为真实 YYYY-MM-DD' }
        const item: ExamLite = { id: `exam-${now.getTime()}`, title, date, time: cleanStr(args.time, 30) || undefined, location: cleanStr(args.location, 60) || undefined, createdAt: now.getTime() }
        const ok = ctx.exams.save([...ctx.exams.list(), item])
        return ok ? { ok: true, content: `已添加考试「${title}」于 ${date}` } : { ok: false, content: '保存考试失败，本地存储可能已满' }
      }
      case 'add_custom_deadline': {
        const title = cleanStr(args.title, 60)
        const date = validYmd(args.date)
        if (!title || !date) return { ok: false, content: '事项名必填，日期须为真实 YYYY-MM-DD' }
        const list = ctx.customDeadlines.list()
        const item: CustomDeadlineLite = { id: `cdl-${now.getTime()}`, title, date, note: cleanStr(args.note, 120) || undefined, createdAt: now.getTime() }
        ctx.customDeadlines.save([item, ...list].slice(0, 200))
        return { ok: true, content: `已添加截止事项「${title}」（${date}），已纳入 Deadline 雷达` }
      }
      case 'create_note': {
        const title = cleanStr(args.title, 80)
        const content = typeof args.content === 'string' ? args.content.slice(0, 20000) : ''
        if (!title || !content.trim()) return { ok: false, content: '笔记标题和正文都不能为空' }
        const id = await ctx.notes.create(title, content)
        return { ok: true, content: `已创建笔记《${title}》（id: ${id}），可在「笔记」页查看` }
      }
      case 'add_ledger_entry': {
        const kind = args.kind === 'income' ? 'income' : args.kind === 'expense' ? 'expense' : null
        const amount = typeof args.amount === 'number' ? Math.round(args.amount * 100) / 100 : 0
        const category = cleanStr(args.category, 12)
        const date = args.date === undefined ? todayYmd : validYmd(args.date)
        if (!kind || !(amount > 0 && amount <= 100000)) return { ok: false, content: '收支类型须为 expense/income，金额须为 (0, 100000] 的数字' }
        if (!category) return { ok: false, content: '请提供记账分类（如 餐饮、学习）' }
        if (!date) return { ok: false, content: '记账日期格式须为 YYYY-MM-DD' }
        ctx.ledger.add({ kind, amount, category, date, note: cleanStr(args.note, 80) })
        return { ok: true, content: `已记一笔${kind === 'income' ? '收入' : '支出'} ¥${amount}（${category}，${date}）` }
      }
      case 'remember_fact': {
        const content = cleanStr(args.content, 400)
        const kind = args.kind === 'preference' || args.kind === 'procedure' ? args.kind : 'fact'
        if (content.length < 2) return { ok: false, content: '要记住的内容太短' }
        const saved = await ctx.memory.remember(content, kind)
        return { ok: true, content: `已记住：${saved.content}`, wroteMemoryIds: [saved.id], wroteMemories: [{ id: saved.id, content: saved.content }] }
      }
      case 'forget_memory': {
        const q = cleanStr(args.query, 60)
        if (!q) return { ok: false, content: '请提供记忆关键词或 id' }
        const all = ctx.memory.list()
        const target = all.find(m => m.id === q) || all.find(m => m.content.includes(q))
        if (!target) return { ok: false, content: `没找到包含「${q}」的长期记忆` }
        await ctx.memory.forget(target.id)
        return { ok: true, content: `已忘掉这条记忆：${target.content}` }
      }
      case 'publish_cloud_post': {
        if (!ctx.publishCloudPost) return { ok: false, content: '云端社区未配置或未登录，发布未执行' }
        const title = cleanStr(args.title, 80)
        const body = cleanStr(args.body, 8000)
        if (!title || !body) return { ok: false, content: '发布标题和正文不能为空' }
        const urlOrId = await ctx.publishCloudPost({ title, body, kind: cleanStr(args.kind, 20) || 'note' })
        return { ok: true, content: `已发布到云端社区：${urlOrId}` }
      }
      case 'phone_observe': {
        if (!ctx.phone) return { ok: false, content: PHONE_UNSUPPORTED_TEXT }
        const r = ctx.phone.observe()
        if (!r.ok) return phoneFailure(r)
        return { ok: true, content: formatPhoneScreen(r) }
      }
      case 'phone_tap': {
        if (!ctx.phone) return { ok: false, content: PHONE_UNSUPPORTED_TEXT }
        if (args.element !== undefined && args.element !== null) {
          const idx = Number(args.element)
          if (!Number.isInteger(idx) || idx < 1) return { ok: false, content: 'element 必须是 phone_observe 返回的正整数 #编号' }
          const r = ctx.phone.tapElement(idx)
          if (r.error === 'stale_element') return { ok: false, content: `#${idx} 不在当前屏幕快照里，先 phone_observe 重新看屏拿新编号` }
          if (!r.ok) return phoneFailure(r)
          return { ok: true, content: `已点按 #${idx} @(${r.x},${r.y})；界面可能已变，下一步先 phone_observe` }
        }
        const x = typeof args.x === 'number' ? args.x : NaN
        const y = typeof args.y === 'number' ? args.y : NaN
        if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, content: 'phone_tap 要传 element（phone_observe 的 #编号）或屏幕像素坐标 x、y' }
        const r = ctx.phone.tap(x, y)
        if (!r.ok) return phoneFailure(r)
        return { ok: true, content: `已点按 (${x},${y})；界面可能已变，下一步先 phone_observe` }
      }
      case 'phone_swipe': {
        if (!ctx.phone) return { ok: false, content: PHONE_UNSUPPORTED_TEXT }
        const nums = [args.x1, args.y1, args.x2, args.y2].map(n => (typeof n === 'number' ? n : NaN))
        if (nums.some(n => !Number.isFinite(n) || n < 0)) return { ok: false, content: 'phone_swipe 要传 x1、y1、x2、y2 四个屏幕像素坐标（≥0 的数字）' }
        const [x1, y1, x2, y2] = nums as [number, number, number, number]
        const durationMs = clampInt(args.durationMs, 300, 100, 3000)
        const r = ctx.phone.swipe(x1, y1, x2, y2, durationMs)
        if (!r.ok) return phoneFailure(r)
        return { ok: true, content: `已从 (${x1},${y1}) 滑到 (${x2},${y2})，${durationMs}ms；下一步先 phone_observe` }
      }
      case 'phone_back': {
        if (!ctx.phone) return { ok: false, content: PHONE_UNSUPPORTED_TEXT }
        const r = ctx.phone.back()
        if (!r.ok) return phoneFailure(r)
        return { ok: true, content: '已按返回键；下一步先 phone_observe' }
      }
      case 'phone_launch_app': {
        if (!ctx.phone) return { ok: false, content: PHONE_UNSUPPORTED_TEXT }
        const q = cleanStr(args.app, 80)
        if (!q) return { ok: false, content: '要打开哪个 App？请给名称或包名（如 微信、QQ、com.tencent.mm）' }
        const ql = q.toLowerCase()
        if (/^[a-zA-Z][\w]*(\.[\w]+)+$/.test(q)) {
          const byPkg = ctx.phone.launchApp(q)
          if (byPkg.ok) return { ok: true, content: `已打开 ${q}；下一步先 phone_observe` }
          if (byPkg.error !== 'app_not_found') return phoneFailure(byPkg)
        }
        const listed = ctx.phone.listApps()
        if (!listed.ok) return phoneFailure(listed)
        const apps = listed.apps || []
        const exact = apps.filter(a => a.name.toLowerCase() === ql || a.pkg.toLowerCase() === ql)
        const fuzzy = exact.length ? exact : apps.filter(a => a.name.toLowerCase().includes(ql) || a.pkg.toLowerCase().includes(ql))
        if (!fuzzy.length) return { ok: false, content: `手机里没找到叫「${q}」的 App；可先 phone_list_apps 看已装列表` }
        if (fuzzy.length > 1) return { ok: false, content: `「${q}」匹配到多个 App：${fuzzy.slice(0, 6).map(a => `${a.name}（${a.pkg}）`).join('、')}；请用包名再打开一次` }
        const target = fuzzy[0]
        const r = ctx.phone.launchApp(target.pkg)
        if (!r.ok) return phoneFailure(r)
        return { ok: true, content: `已打开 ${target.name}（${target.pkg}）；下一步先 phone_observe` }
      }
      case 'phone_list_apps': {
        if (!ctx.phone) return { ok: false, content: PHONE_UNSUPPORTED_TEXT }
        const listed = ctx.phone.listApps()
        if (!listed.ok) return phoneFailure(listed)
        const q = cleanStr(args.query, 40).toLowerCase()
        const apps = listed.apps || []
        const hit = q ? apps.filter(a => a.name.toLowerCase().includes(q) || a.pkg.toLowerCase().includes(q)) : apps
        if (!hit.length) return { ok: true, content: q ? `没有匹配「${q}」的 App` : '手机上没有可启动的 App' }
        return { ok: true, content: `${q ? `匹配「${q}」的 App` : '可启动的 App'}（${hit.length} 个，格式 名称｜包名）：\n${hit.map(a => `${a.name}｜${a.pkg}`).join('\n')}` }
      }
      default:
        return { ok: false, content: `未注册的工具：${name}` }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, content: `工具 ${name} 执行失败：${message}` }
  }
}
