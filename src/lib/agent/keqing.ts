/**
 * 2.0 课醒（纯逻辑）：
 * 从课堂转写文本中识别点名/签到、作业布置、考试通知、明确截止日、老师划重点，
 * 并从「下周三交」「12月25日截止」「M月D日」等口语里抽出 YYYY-MM-DD。
 * 识别结果可一键转待办/进 Deadline 雷达，也可提取关键词到 PDF 页文本里定位「课件标红」页。
 */

export type KeqingKind = 'exam' | 'assignment' | 'deadline' | 'signup' | 'rollcall' | 'keypoint'

export type KeqingEvent = {
  id: string
  kind: KeqingKind
  quote: string
  summary: string
  dueDate?: string
  atMs: number
  offsetMs?: number
  confidence: number
  course?: string
  /** 用户处理状态：转了待办 / 加了雷达提醒 / 忽略 */
  handled?: 'todo' | 'deadline' | 'ignored' | null
}

export const KEQING_KIND_LABELS: Record<KeqingKind, string> = {
  exam: '考试通知', assignment: '作业布置', deadline: '截止时间', signup: '签到签退', rollcall: '课堂点名', keypoint: '老师划重点',
}

const PATTERNS: { kind: KeqingKind; re: RegExp; weight: number }[] = [
  { kind: 'exam', re: /(期中考|期中考试|期末考|期末考试|闭卷|开卷考试|随堂测|课堂测验|单元测验|考试范围|第[一二三四五六七八九十\d]+周.{0,6}(考试|测验)|月考)/, weight: 0.9 },
  { kind: 'assignment', re: /((作业|实验报告|实习报告|课程论文|思考题|课后习题|课后练习|小组汇报|展示汇报|小组展示|实践报告).{0,28}(布置|完成|交|提交|上传|截止|写|做|发到|传给|收)|(布置|提交).{0,10}(作业|实验报告|报告))/, weight: 0.86 },
  { kind: 'deadline', re: /(截止|截至|DDL|ddl|前交|之前交|之前提交|前提交|前发到|\d{1,2}月\d{1,2}[日号]?前|下周[一二三四五六日天1-7]前|周[一二三四五六日天1-7]前|星期[一二三四五六日天1-7]前)/, weight: 0.8 },
  { kind: 'signup', re: /(雨课堂.{0,8}(签到|签退)|二维码.{0,8}(签到|签退)|扫码.{0,6}(签到|签退)|手机.{0,6}(签到|签退))/, weight: 0.84 },
  { kind: 'rollcall', re: /(点名|点到|查一下人|查人|报数|抽查出勤|核对一下人数)/, weight: 0.8 },
  { kind: 'keypoint', re: /(划重点|重点掌握|这个要考|这里要考|这题必考|必考|每年必考|一定记住|高频考点|重点红线|很重要.{0,6}考)/, weight: 0.78 },
]

const KIND_PRIORITY: KeqingKind[] = ['exam', 'assignment', 'signup', 'rollcall', 'deadline', 'keypoint']

function pad2(n: number): string { return String(n).padStart(2, '0') }
function formatYmd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}
function addDays(base: Date, days: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 12, 0, 0, 0)
  d.setDate(d.getDate() + days)
  return d
}

const WEEKDAY_MAP: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7 }

/** 从口语句子里解析最近的目标日期（YYYY-MM-DD），解析不出返回 undefined。 */
export function parseSpokenDueDate(text: string, now = new Date()): string | undefined {
  // 1) 明确年月日 2026-12-25 / 2026年12月25日
  const full = /(20\d{2})\s*(?:年|[-/])\s*(\d{1,2})\s*(?:月|[-/])\s*(\d{1,2})\s*[日号]?/.exec(text)
  if (full) {
    const y = Number(full[1]), m = Number(full[2]), day = Number(full[3])
    const d = new Date(y, m - 1, day)
    if (d.getFullYear() === y && d.getMonth() === m - 1 && d.getDate() === day) return formatYmd(d)
  }
  // 2) X月Y日 / X月Y号（今年；若比今天早超过 45 天且上下文是下学期/明年考试才推明年，保守只加 1 年当明显跨年）
  const md = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/.exec(text)
  if (md) {
    const m = Number(md[1]), day = Number(md[2])
    let y = now.getFullYear()
    const candidate = new Date(y, m - 1, day, 12)
    if (candidate.getFullYear() !== y || candidate.getMonth() !== m - 1 || candidate.getDate() !== day) return undefined
    if (candidate.getTime() < now.getTime() - 45 * 86_400_000) {
      y += 1
      const nextYear = new Date(y, m - 1, day, 12)
      if (nextYear.getFullYear() === y && nextYear.getMonth() === m - 1 && nextYear.getDate() === day) return formatYmd(nextYear)
      return undefined
    }
    return formatYmd(candidate)
  }
  const weekday = (ch: string) => WEEKDAY_MAP[ch] || 1
  // 当前 JS 周日 getDay()=0 转成 7
  const todayWeek = now.getDay() === 0 ? 7 : now.getDay()
  // 3) 下下周X / 下周X
  const next2 = /下下周([一二三四五六日天1-7])/.exec(text)
  if (next2) {
    const target = weekday(next2[1])
    const delta = 14 - todayWeek + target
    return formatYmd(addDays(now, delta))
  }
  const nextW = /下周([一二三四五六日天1-7])|下星期([一二三四五六日天1-7])/.exec(text)
  if (nextW) {
    const target = weekday(nextW[1] || nextW[2])
    const delta = 7 - todayWeek + target
    return formatYmd(addDays(now, delta))
  }
  // 4) 这周五 / 周五 / 星期天（本周未过取本周，已过取下周）
  const thisW = /(?:这周|本周|这周星期|本星期|这星期)?(?:星期|周)([一二三四五六日天1-7])/.exec(text)
  if (thisW) {
    const target = weekday(thisW[1])
    let delta = target - todayWeek
    if (delta < 0) delta += 7
    return formatYmd(addDays(now, delta))
  }
  if (/后天/.test(text)) return formatYmd(addDays(now, 2))
  if (/明天|明晚/.test(text)) return formatYmd(addDays(now, 1))
  if (/今天|今日|今晚/.test(text)) return formatYmd(now)
  return undefined
}

function splitSentences(text: string): string[] {
  return text
    .split(/[\n。！？!?]+/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(s => s.length >= 4)
    .flatMap(s => (s.length <= 140 ? [s] : s.split(/[，,；;]/).map(p => p.trim()).filter(p => p.length >= 4)))
}

/** 只处理「截止/交/考试」相关句子的日期，避免把普通讲课里的「公元前 2 月」当 deadline。 */
function shouldAttachDueDate(kind: KeqingKind): boolean {
  return kind === 'assignment' || kind === 'exam' || kind === 'deadline'
}

export function detectKeqing(
  text: string,
  options: { now?: Date; course?: string; offsetMs?: number } = {},
): Omit<KeqingEvent, 'id' | 'atMs'>[] {
  const now = options.now || new Date()
  const results: Omit<KeqingEvent, 'id' | 'atMs'>[] = []
  for (const sentence of splitSentences(text).slice(0, 400)) {
    const matched = PATTERNS.filter(rule => rule.re.test(sentence))
    if (!matched.length) continue
    let kind: KeqingKind = matched[0].kind
    for (const priority of KIND_PRIORITY) {
      if (matched.some(m => m.kind === priority)) { kind = priority; break }
    }
    // 点名句里顺带一句「点名前把作业交了」归作业更实用；反之作业句里的「点名」不抢
    const dueDate = shouldAttachDueDate(kind) ? parseSpokenDueDate(sentence, now) : undefined
    if (kind === 'deadline' && !dueDate) continue // 只有「截止」两个字但听不出日期的，别乱造提醒
    const bestWeight = Math.max(...matched.filter(m => m.kind === kind).map(m => m.weight))
    const confidence = Math.min(0.99, bestWeight + (dueDate ? 0.08 : 0))
    const shortSummary = sentence.length > 42 ? `${sentence.slice(0, 40)}…` : sentence
    results.push({
      kind,
      quote: sentence.slice(0, 160),
      summary: dueDate ? `${shortSummary}（${dueDate}）` : shortSummary,
      dueDate,
      offsetMs: options.offsetMs,
      confidence: Number(confidence.toFixed(2)),
      course: options.course,
    })
  }
  return results
}

export function sanitizeKeqingEvents(raw: unknown, max = 400): KeqingEvent[] {
  if (!Array.isArray(raw)) return []
  const out: KeqingEvent[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.id !== 'string' || typeof row.quote !== 'string') continue
    if (typeof row.kind !== 'string' || !(row.kind in KEQING_KIND_LABELS)) continue
    out.push({
      id: row.id,
      kind: row.kind as KeqingKind,
      quote: row.quote.slice(0, 200),
      summary: typeof row.summary === 'string' ? row.summary.slice(0, 90) : row.quote.slice(0, 40),
      dueDate: typeof row.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.dueDate) ? row.dueDate : undefined,
      atMs: typeof row.atMs === 'number' ? row.atMs : 0,
      offsetMs: typeof row.offsetMs === 'number' ? row.offsetMs : undefined,
      confidence: typeof row.confidence === 'number' ? row.confidence : 0.8,
      course: typeof row.course === 'string' ? row.course.slice(0, 40) : undefined,
      handled: row.handled === 'todo' || row.handled === 'deadline' || row.handled === 'ignored' ? row.handled : null,
    })
    if (out.length >= max) break
  }
  return out
}

/** 合并新识别结果，按 quote 前 20 字 + kind 去重，保留最近 max 条（新在前）。 */
export function mergeKeqingEvents(existing: KeqingEvent[], incoming: Omit<KeqingEvent, 'id' | 'atMs'>[], nowMs: number, max = 400): KeqingEvent[] {
  const seen = new Set(existing.map(e => `${e.kind}|${e.quote.slice(0, 20)}`))
  const fresh: KeqingEvent[] = []
  for (const item of incoming) {
    const key = `${item.kind}|${item.quote.slice(0, 20)}`
    if (seen.has(key)) continue
    seen.add(key)
    fresh.push({ ...item, id: `kq-${nowMs}-${fresh.length}-${Math.random().toString(36).slice(2, 6)}`, atMs: nowMs + fresh.length })
  }
  return [...fresh.reverse(), ...existing].slice(0, max)
}

/** 提取课件标红检索词：重点句里的核心名词短语 + 作业/考试名称。 */
export function keqingHighlightTerms(events: KeqingEvent[]): string[] {
  const terms = new Set<string>()
  for (const event of events) {
    if (event.handled === 'ignored') continue
    if (event.kind === 'keypoint') {
      const cleaned = event.quote
        .replace(/这个|这里|这块|那个|老师|我们|大家|就是|一定|记住|这个要考|这里要考|划重点|重点掌握|必考|要考|标红/g, ' ')
        .split(/[\s，,、：:；;的了是]+/)
        .map(w => w.trim())
        .filter(w => w.length >= 2 && w.length <= 12)
      for (const word of cleaned.slice(0, 5)) terms.add(word)
    } else if (event.kind === 'assignment' || event.kind === 'exam') {
      const match = /(实验报告|课程论文|实习报告|小组展示|思考题|课后习题|期中考试?|期末考试?|随堂测验|闭卷)/.exec(event.quote)
      if (match) terms.add(match[1])
    }
  }
  return [...terms].slice(0, 40)
}

/** 给定一份资料每页纯文本与标红关键词，找出命中页码与命中词（供跳转到阅读器对应页）。 */
export function findHighlightPages(pageTexts: string[], keywords: string[]): { page: number; hits: string[] }[] {
  const out: { page: number; hits: string[] }[] = []
  pageTexts.forEach((text, index) => {
    const normalized = text.replace(/\s+/g, '')
    const hits = keywords.filter(kw => normalized.includes(kw.replace(/\s+/g, '')))
    if (hits.length) out.push({ page: index + 1, hits })
  })
  return out
}
