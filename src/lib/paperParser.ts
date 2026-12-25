/**
 * 试卷文本解析：分层管线
 *   1. 文本规范化（全角→半角、去零宽/控制符）           paperText.normalizePaperText
 *   2. 版面还原（pdf.js 坐标聚行 / OCR box 排序 / 两栏判定） paperText.layoutPdfPageItems / orderOcrLines
 *   3. 版面清洗（页眉页脚、页码、跨页重复卷头）           paperText.cleanPageFurniture
 *   4. 结构切分（大题标题、多语法题号、题号递增校验）      本文件
 *   5. 字段抽取（顺序扫描选项、答案/解析）                本文件
 *   6. 级联兜底（行解析失败 → 题号顺延扫描；仍失败 → 空卷 + 诊断，不伪造简答题）
 *
 * 重要约束：这是纯前端离线解析，不引入 MinerU / PaddleOCR-VL / YOLO 这类 Python 重栈；
 * 扫描件只走桌面已有的 OCR 连接器（ocrImageText）做页面兜底。
 */
import type { PaperQuestion, PaperSection, PaperType } from './paperBank'
import {
  cleanPageFurniture,
  docxXmlToText,
  isFurnitureLine,
  layoutPdfPageItems,
  normalizePaperText,
  orderOcrLines,
  type OcrLineLike,
  type PageLine,
  type PdfTextItemLike,
} from './paperText'
import type { PDFDocumentProxy } from 'pdfjs-dist'

export type ParseStrategy = 'lines' | 'number-scan' | 'empty'

export type ParseReport = {
  strategy: ParseStrategy
  questionCount: number
  warnings: string[]
}

export type ParsedPaper = {
  title: string
  sections: PaperSection[]
  report: ParseReport
}

const TYPE_WORDS: { type: PaperType; re: RegExp }[] = [
  { type: 'multi', re: /多选|多项|不定项/ },
  { type: 'choice', re: /选择|单选/ },
  { type: 'judge', re: /判断/ },
  { type: 'blank', re: /填空/ },
  { type: 'term', re: /名词解释|名词|概念/ },
  { type: 'short', re: /简答|问答|计算/ },
  { type: 'essay', re: /论述|分析|综合|材料/ },
]

const SECTION_TITLE_TYPE_WORDS = /单项|多项|多选|不定项|选择|判断|填空|名词|概念|简答|问答|计算|论述|分析|综合|材料|阅读|翻译|写作|应用|实验|设计|案例/
/** OCR 常把大题序号吃掉，只剩一行「多项选择题」「不定项选择题（每题2分）」；这种也要能开新大题 */
const STANDALONE_SECTION_RE = /^(?:(?:单项选择|多项选择|不定项选择|单项|多项|多选|单选|不定项|选择|判断|是非|简答|问答|论述|计算|分析|案例分析|材料分析|综合)题|名词解释题?)(?:\s*[（(【\[].*)?$/
const INSTRUCTION_RE = /^(?:本大?题|本部分|本题|注意|说明|考生须知|得分|评卷人|评卷|阅卷|请将答案|请把答案|姓名|学号|班级|考号)/
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'

function sectionType(title: string, fallback: PaperType): PaperType {
  return TYPE_WORDS.find(item => item.re.test(title))?.type ?? fallback
}

function sectionLabel(title: string, type: PaperType): string {
  const clean = (title || '')
    .trim()
    .replace(/^第\s*[一二三四五六七八九十\d]{1,3}\s*(?:部分|大题|卷|篇)\s*[、.．,，:：]?\s*/, '')
    .replace(/^[一二三四五六七八九十]{1,3}\s*[、.．,，]\s*/, '')
    .replace(/^\(\s*[一二三四五六七八九十\d]{1,3}\s*\)\s*/, '')
    .trim()
  return clean || { choice: '选择题', multi: '多选题', judge: '判断题', blank: '填空题', term: '名词解释', short: '简答题', essay: '论述题' }[type]
}

function cleanLine(line: string): string {
  return line.replace(/\r/g, '').replace(/[\u00a0\u3000]/g, ' ').trim()
}

/** 一组题里占多数的题型；数量相同时按「客观题优先」挑，宁可显示单选也别把选择题塞进简答里 */
function dominantType(questions: PaperQuestion[], fallback: PaperType): PaperType {
  if (!questions.length) return fallback
  const order: PaperType[] = ['choice', 'multi', 'judge', 'blank', 'term', 'short', 'essay']
  const count = new Map<PaperType, number>()
  for (const question of questions) count.set(question.type, (count.get(question.type) ?? 0) + 1)
  return order.reduce((best, type) => (count.get(type) ?? 0) > (count.get(best) ?? 0) ? type : best, fallback)
}

// ---------- 选项顺序扫描 ----------

/**
 * 从 from 开始找「字母 A-H 开头 + 标点（、. ． ) ）)」的选项标记。
 * 边界规则：字母前一个字符不能是 ASCII 字母/数字（「维生素A」可以，但「RNA.」不算）；
 * 「A.5」这种小数/编号不算选项。
 */
function findOptionMarker(line: string, letter: string, from: number): { markStart: number; contentStart: number } | null {
  const re = new RegExp(`(^|[^A-Za-z0-9])${letter}\\s*[、.．)）]\\s*`, 'gi')
  re.lastIndex = from
  let match: RegExpExecArray | null
  while ((match = re.exec(line))) {
    const markStart = match.index + match[1].length
    const contentStart = match.index + match[0].length
    const between = line.slice(markStart + 1, contentStart)
    if (between.includes('.') && /^\d/.test(line.slice(contentStart))) {
      re.lastIndex = markStart + 1
      continue
    }
    return { markStart, contentStart }
  }
  return null
}

type ParsedOptions = {
  prefix: string
  options: string[]
  hitCount: number
}

/**
 * 顺序扫描一行里的选项：从 A（或已有选项的下一字母）开始逐个找 A→B→C→D，
 * 遇到断号就停。这样「A.甲B.乙」无空格能认，「C. R. A. Lindeman」里的人名缩写
 * 也不会被当成分隔符（D 之后只找 E，不会回头找 A）。
 */
function parseOptionLine(line: string, existingCount: number): ParsedOptions | null {
  const startCode = 65 + existingCount
  if (startCode > 72) return null
  type Hit = { letter: string; markStart: number; contentStart: number }
  const hits: Hit[] = []
  let cursor = 0
  for (let code = startCode; code <= 72; code += 1) {
    const letter = String.fromCharCode(code)
    const hit = findOptionMarker(line, letter, cursor)
    if (!hit) break
    if (existingCount > 0 && hits.length === 0 && hit.markStart > 0) {
      // 括号里的「(B. subtilis)」不是选项；其余情况允许（长选项换行后 B 出现在行中间）
      const before = line.slice(0, hit.markStart).trimEnd()
      if (!before || /[(\[（【]$/.test(before)) break
    }
    hits.push({ letter, markStart: hit.markStart, contentStart: hit.contentStart })
    cursor = hit.contentStart
  }
  if (!hits.length) return null
  const options: string[] = []
  for (let index = 0; index < hits.length; index += 1) {
    const end = index + 1 < hits.length ? hits[index + 1].markStart : line.length
    const content = line.slice(hits[index].contentStart, end).trim()
    if (content) options.push(`${hits[index].letter}. ${content}`)
  }
  if (!options.length) return null
  const prefix = line.slice(0, hits[0].markStart).trim()
  return { prefix, options, hitCount: hits.length }
}

/** 行内只找到一个选项标记时，必须像选项才拆（行首 A. 或题干以（ ）/问号/冒号收尾），防止误切正文里的「A.」 */
function acceptsInlineOptions(parsed: ParsedOptions, existingCount: number): boolean {
  if (!parsed.options.length) return false
  if (existingCount === 0 && parsed.hitCount === 1) {
    if (parsed.prefix && !/[)）?？:：]$/.test(parsed.prefix)) return false
  }
  return true
}

// ---------- 一行摊多行 ----------

/**
 * PDF 抽出来的正文经常把「题干＋四个选项＋【答案】＋【解析】」压在同一行。
 * 只按标记摊开：答案/解析标记、大题标题、行内挤在一起的选项（≥2 个才拆）。
 * 不在这里拆「行内题号」——那会把正文里的「2、」数字误切成新题；整页压成一行的情况走
 * parsePaperText 的题号顺延兜底（要求 1→2→3 连续，才不会乱切）。
 */
export function expandInline(raw: string): string[] {
  const text = (raw || '').replace(/\r\n?/g, '\n').replace(/[\u00a0\u3000]/g, ' ')
  const prepared = text
    // 英文行尾连字符软换行：recogni-/tion → recognition（B060）
    .replace(/([A-Za-z])[-‐‑–—][ \t]*\n[ \t]*([a-z])/g, '$1$2')
    // 行尾只吃横向空白：\s* 会把下一行的「2、」「8、」题号吞进解析/答案行（属性测试抓到的真实 bug）
    .replace(/\s*【\s*(?:参考)?答案\s*】\s*[:：]?[ \t]*/g, '\n答案：')
    .replace(/\s*【\s*(?:答案)?解析\s*】\s*[:：]?[ \t]*/g, '\n解析：')
    .replace(/([^\n\s])\s+(?:参考)?答案\s*[:：][ \t]*/g, '$1\n答案：')
    .replace(/([^\n\s])\s+(?:答案)?解析\s*[:：][ \t]*/g, '$1\n解析：')
    .replace(/([）)。？?！!])\s*(?:参考)?答案\s*[:：][ \t]*/g, '$1\n答案：')
    .replace(/\s+([一二三四五六七八九十]{1,3})\s*[、.．]\s*(?=(?:单项|多项|选择|判断|填空|名词|概念|简答|问答|计算|论述|分析|综合|材料|阅读|翻译|写作|应用|实验|设计|案例))/g, '\n$1、')
  const out: string[] = []
  for (const rawLine of prepared.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const pieces: string[] = []
    for (const glued of splitSectionGlued(line)) pieces.push(...splitEmbeddedQuestions(glued))
    for (const piece of pieces) {
      const parsed = parseOptionLine(piece, 0)
      if (parsed && parsed.hitCount >= 2 && parsed.options.length >= 2) {
        if (parsed.prefix) out.push(parsed.prefix)
        out.push(...parsed.options)
      } else {
        out.push(piece)
      }
    }
  }
  return out
}

/**
 * 压扁成一行时，一行里可能粘着多道题。两种安全拆法：
 * ① 答案 token 后面紧跟下一题号（「答案：A 2. 题干…」）
 * ② 行内至少有 2 个 A/B/C/D 选项标记（确定是压扁的题目行），才在「空格+题号」处断行
 */
function splitEmbeddedQuestions(line: string): string[] {
  const answerKey = /^((?:参考)?答案|正确答案|答)\s*[:：]\s*([A-H](?:\s*[,，、]?\s*[A-H]){0,5}|对|错|正确|错误|√|×|✓|✗)\s+(?=\d{1,3}\s*(?:、|．|[)）]|\.(?!\d)))/.exec(line)
  if (answerKey) {
    const cut = answerKey.index + answerKey[0].length
    const head = line.slice(0, cut).trim()
    const rest = line.slice(cut).trim()
    return rest ? [head, rest] : [line]
  }
  const markerHits = line.match(/(?:^|[^A-Za-z0-9])[A-Ha-h]\s*[、.．)）]\s*\S/g)
  if (!markerHits || markerHits.length < 2) return [line]
  return line.split(/\s+(?=\d{1,3}\s*(?:、|．|[)）]|\.(?!\d)))/).map(part => part.trim()).filter(Boolean)
}

const SECTION_HEAD_RE = /^(?:第?\s*[一二三四五六七八九十]{1,3}\s*[、.．,，]|\(\s*[一二三四五六七八九十]{1,3}\s*\)|第\s*[一二三四五六七八九十\d]{1,3}\s*(?:部分|大题|卷|篇))/

/** 「二、判断题 2. 题干…」这种大题标题和题号粘在同一行的，拆成两行 */
function splitSectionGlued(line: string): string[] {
  if (!SECTION_HEAD_RE.test(line)) return [line]
  const match = /^(.+?)\s+(\d{1,3}\s*(?:、|．|[)）]|\.(?!\d)).*)$/.exec(line)
  if (!match) return [line]
  const head = match[1].trim()
  const rest = match[2].trim()
  if (!head || !rest) return [line]
  if (!SECTION_TITLE_TYPE_WORDS.test(head) && head.length > 14) return [line]
  return [head, rest]
}

// ---------- 结构切分 ----------

type QScheme = 'arabic' | 'paren' | 'circled'

type QMatch = { no: number; text: string; scheme: QScheme }

/** 中文数字 → 整数（一…九十九），只给「第一题」这种题号用 */
function chineseNumber(text: string): number {
  const digits = '零一二三四五六七八九'
  if (!/^[一二三四五六七八九十]{1,3}$/.test(text)) return 0
  if (text === '十') return 10
  const tenIndex = text.indexOf('十')
  if (tenIndex < 0) return text.length === 1 ? digits.indexOf(text) : 0
  const tens = tenIndex === 0 ? 1 : digits.indexOf(text[0])
  const ones = tenIndex === text.length - 1 ? 0 : digits.indexOf(text[text.length - 1])
  if (tens <= 0 || ones < 0) return 0
  return tens * 10 + ones
}

function matchSection(line: string): boolean {
  if (/^第?\s*[一二三四五六七八九十]{1,3}\s*[、.．,，]\s*/.test(line)) return true
  if (STANDALONE_SECTION_RE.test(line)) return true
  let match = /^\(\s*([一二三四五六七八九十]{1,3})\s*\)\s*(.*)$/.exec(line)
  if (match && SECTION_TITLE_TYPE_WORDS.test(match[2])) return true
  match = /^第\s*([一二三四五六七八九十\d]{1,3})\s*(?:部分|大题|卷|篇)\s*[、.．,，:：]?\s*(.*)$/.exec(line)
  return Boolean(match)
}

function matchQuestionStart(line: string): QMatch | null {
  // 小数（1.5）、年份（2024.）不认：半角句点后紧跟数字就不算题号；`1、2023年`、`1．1942年` 照常认
  let match = /^(\d{1,3})\s*(?:、|．|[)）]|\.(?!\d))\s*(.*)$/.exec(line)
  if (match) return { no: Number(match[1]), text: match[2].trim(), scheme: 'arabic' }
  match = /^第\s*(\d{1,3})\s*题\s*(?:[：:.．、)）](?!\d))?\s*(.*)$/.exec(line)
  if (match) return { no: Number(match[1]), text: match[2].trim(), scheme: 'arabic' }
  // 中文题号：第一题 / 第十二题
  match = /^第\s*([一二三四五六七八九十]{1,3})\s*题\s*[：:.．、]?\s*(.*)$/.exec(line)
  if (match) {
    const no = chineseNumber(match[1])
    if (no > 0) return { no, text: match[2].trim(), scheme: 'arabic' }
  }
  match = /^[（(]\s*(\d{1,3})\s*[）)]\s*(.*)$/.exec(line)
  if (match) return { no: Number(match[1]), text: match[2].trim(), scheme: 'paren' }
  match = /^([①-⑳])\s*(.*)$/.exec(line)
  if (match) {
    const index = CIRCLED.indexOf(match[1])
    if (index >= 0) return { no: index + 1, text: match[2].trim(), scheme: 'circled' }
  }
  return null
}

const ANSWER_LINE_RE = /^(?:【\s*(?:参考)?答案\s*】\s*[:：]?|(?:参考)?答案\s*[:：]|正确答案\s*[:：]|答\s*[:：])\s*(.*)$/
const ANSWER_TOKEN_LINE_RE = /^(?:参考)?答案[ \t]+([A-H](?:\s*[,，、]?\s*[A-H]){0,5}|对|错|正确|错误|√|×|✓|✗)\s*$/

/** 认答案行：「答案：A」「【答案】A」「答案 A」都算；不是答案行返回 null */
function matchAnswerLine(line: string): string | null {
  const match = ANSWER_LINE_RE.exec(line)
  if (match) return match[1].trim()
  const token = ANSWER_TOKEN_LINE_RE.exec(line)
  return token ? token[1] : null
}
const ANALYSIS_LINE_RE = /^(?:【\s*(?:答案)?解析\s*】\s*[:：]?|(?:答案)?解析\s*[:：]|详解\s*[:：]|解答\s*[:：])\s*(.*)$/
const JUDGE_ANSWER_RE = /^(对|错|正确|错误|√|×|✓|✗|T|F)$/i

type Draft = {
  no: number
  type: PaperType
  stem: string
  options: string[]
  answer: string
  analysis: string
  answerMode: boolean
  answerPending: boolean
}

type AnswerKeyEntry = { no: number; answer: string }
const ANSWER_TOKEN = String.raw`[A-H](?:\s*[,，、]?\s*[A-H]){0,7}|正确|错误|对|错|[√×✓✗]|[TF]`

/**
 * 答案表一行可能塞多题：`1.AB 2.ACD`、`1-5 ABCDA`、`1-5 A AB BCD C BD`。
 * 只认明确的答案表形态，避免把普通题干/选项误当答案。
 */
function parseAnswerKeyLine(line: string): AnswerKeyEntry[] {
  const trimmed = line.trim()
  if (!trimmed) return []
  const single = new RegExp(String.raw`^(\d{1,3})\s*[、.．)）:：]\s*(${ANSWER_TOKEN})\s*$`, 'i').exec(trimmed)
  if (single) return [{ no: Number(single[1]), answer: single[2].trim().toUpperCase() }]

  const range = /^(\d{1,3})\s*[-—–~～至]\s*(\d{1,3})\s*[：:.、]?\s*(.+)$/.exec(trimmed)
  if (range) {
    const start = Number(range[1])
    const end = Number(range[2])
    const count = end - start + 1
    if (start >= 1 && count >= 2 && count <= 60) {
      const payload = range[3].trim()
      const tokenRe = new RegExp(`^(?:${ANSWER_TOKEN})$`, 'i')
      const tokens = payload.split(/[\s,，、;；]+/).filter(Boolean)
      if (tokens.length === count && tokens.every(token => tokenRe.test(token))) {
        return tokens.map((token, index) => ({ no: start + index, answer: token.toUpperCase() }))
      }
      const chars = Array.from(payload)
      if (tokens.length === 1 && chars.length === count && chars.every(char => tokenRe.test(char))) {
        return chars.map((char, index) => ({ no: start + index, answer: char.toUpperCase() }))
      }
    }
  }

  const entries: AnswerKeyEntry[] = []
  const pair = new RegExp(String.raw`(\d{1,3})\s*[、.．)）:：]\s*(${ANSWER_TOKEN})(?=\s|[,，;；]|$)`, 'gi')
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = pair.exec(trimmed))) {
    const gap = trimmed.slice(cursor, match.index).replace(/[\s,，;；、]/g, '')
    if (gap) { entries.length = 0; break }
    entries.push({ no: Number(match[1]), answer: match[2].replace(/\s+/g, '').toUpperCase() })
    cursor = pair.lastIndex
  }
  if (entries.length >= 2 && !trimmed.slice(cursor).replace(/[\s,，;；、]/g, '')) return entries
  return []
}

function parseLines(lines: string[]): PaperSection[] {
  const sections: PaperSection[] = []
  const pushed: PaperQuestion[] = []
  let currentSection: PaperSection | null = null
  let currentQuestion: Draft | null = null
  let currentType: PaperType = 'short'
  let expected = 1
  let lastNo = 0
  let scheme: QScheme | null = null

  const pushSection = (rawTitle: string) => {
    const type = rawTitle ? sectionType(rawTitle, currentType) : currentType
    if (rawTitle) currentType = type
    const label = sectionLabel(rawTitle, type)
    // 没有大题标题的默认分组不存标题：最终按题目的实际题型（dominantType）定组型，
    // 否则「选择题」会被叫作「简答题」
    currentSection = { title: rawTitle ? label : '', type, label, points: 0, questions: [] }
    sections.push(currentSection)
  }

  const ensureSection = (): PaperSection => {
    if (!currentSection) pushSection('')
    return currentSection!
  }

  const pushQuestion = () => {
    const draft = currentQuestion
    currentQuestion = null
    if (!draft) return
    const stem = draft.stem.trim()
    if (!stem) return
    const answer = draft.answer.trim()
    let type = draft.type
    if (draft.options.length >= 2) {
      const answerLetters = new Set((answer.toUpperCase().match(/[A-H]/g) ?? []))
      type = draft.type === 'multi' || answerLetters.size > 1 ? 'multi' : 'choice'
    }
    if (JUDGE_ANSWER_RE.test(answer)) type = 'judge'
    const question: PaperQuestion = { no: draft.no, type, stem, options: draft.options, answer, analysis: draft.analysis.trim() }
    ensureSection().questions.push(question)
    pushed.push(question)
  }

  const acceptCandidate = (candidate: QMatch): boolean => {
    // 本大题已有阿拉伯题号时，(1)(2)、① 是小问，不再切题
    if ((candidate.scheme === 'paren' || candidate.scheme === 'circled') && scheme === 'arabic') return false
    if (lastNo === 0) return candidate.no >= 1 && candidate.no <= 999
    if (candidate.no === expected || candidate.no === lastNo + 1) return true
    // PDF 丢页/跳题：允许小幅向前跳号
    if (candidate.no > lastNo && candidate.no <= lastNo + 3) return true
    // 没有大题标题的试卷，每部分重新从 1 开始编号（至少已经出过 3 题，排除正文里的孤立「1.」）
    if (candidate.no === 1 && lastNo >= 3) return true
    return false
  }

  const acceptQuestion = (candidate: QMatch) => {
    pushQuestion()
    const baseStem = candidate.text.trim()
    let type = sectionType(currentSection?.title ?? '', currentType)
    // 题干里带（ ）且题型是判断，直接归判断
    if (/（\s*）|\(\s*\)/.test(baseStem) && /判断|对错|正确|错误/.test(baseStem)) type = 'judge'
    const draft: Draft = { no: candidate.no, type, stem: baseStem, options: [], answer: '', analysis: '', answerMode: false, answerPending: false }
    const inline = parseOptionLine(baseStem, 0)
    // 只有题干文字后面跟着真选项才切；「3、A. …」整行只有一个 A. 开头是题干本身，不能把题干吞成空
    if (inline && (inline.hitCount >= 2 || inline.prefix.length > 0) && acceptsInlineOptions(inline, 0)) {
      draft.stem = inline.prefix
      draft.options = inline.options
    }
    currentQuestion = draft
    lastNo = candidate.no
    expected = candidate.no + 1
    scheme = candidate.scheme
  }

  for (const line of lines) {
    // 1) 大题标题
    if (matchSection(line)) {
      pushQuestion()
      pushSection(line)
      expected = 1
      lastNo = 0
      scheme = null
      continue
    }

    // 2) 答案表：「1. A」「1.AB 2.ACD」「1-5 ABCDA」——已有同号题时直接回填答案，不再造新题
    const keyEntries = parseAnswerKeyLine(line)
    if (keyEntries.length) {
      const live = currentQuestion as Draft | null
      let matched = 0
      for (const entry of keyEntries) {
        const target = live && live.no === entry.no ? live : pushed.find(question => question.no === entry.no)
        if (!target || target.answer.trim()) continue
        target.answer = entry.answer
        if ('answerMode' in target) (target as Draft).answerMode = true
        matched += 1
      }
      if (matched && (keyEntries.length > 1 || matched === keyEntries.length)) continue
    }

    // 3) 题号
    const candidate = matchQuestionStart(line)
    if (candidate && !INSTRUCTION_RE.test(candidate.text) && acceptCandidate(candidate)) {
      acceptQuestion(candidate)
      continue
    }

    if (!currentQuestion) continue
    // currentQuestion 的赋值都在闭包里（acceptQuestion/pushQuestion），tsc 控制流分析看不出来，这里显式断言
    const draft = currentQuestion as Draft

    // 4) 答案 / 解析
    const answerValue = matchAnswerLine(line)
    if (answerValue !== null) {
      draft.answer = answerValue
      draft.answerMode = true
      draft.answerPending = answerValue === ''
      continue
    }
    const analysisMatch = ANALYSIS_LINE_RE.exec(line)
    if (analysisMatch) {
      draft.analysis = [draft.analysis, analysisMatch[1].trim()].filter(Boolean).join('\n')
      draft.answerMode = true
      draft.answerPending = false
      continue
    }
    if (draft.answerPending) {
      // 「答案：」单独一行：下一行短内容就是答案
      const token = line.trim()
      if (token.length <= 8 && !/[。；;]/.test(token)) {
        draft.answer = token
        draft.answerPending = false
        continue
      }
      draft.answerPending = false
    }

    // 5) 选项（单行一个/同行多个都走顺序扫描）
    const option = parseOptionLine(line, draft.options.length)
    if (option && acceptsInlineOptions(option, draft.options.length)) {
      if (option.prefix) {
        if (draft.options.length) {
          // 长选项换行：续行并回上一个选项
          draft.options[draft.options.length - 1] += ` ${option.prefix}`
        } else {
          draft.stem = [draft.stem, option.prefix].filter(Boolean).join('\n')
        }
      }
      draft.options.push(...option.options)
      continue
    }

    // 6) 续行：已有选项时接在上一个选项后面（长选项被 PDF 折行/跨页折行），否则接到题干
    if (draft.answerMode) {
      draft.analysis = [draft.analysis, line.trim()].filter(Boolean).join('\n')
    } else if (draft.options.length) {
      const last = draft.options.length - 1
      draft.options[last] = `${draft.options[last]} ${line.trim()}`
    } else {
      draft.stem = [draft.stem, line.trim()].filter(Boolean).join('\n')
    }
  }
  pushQuestion()

  return sections
    .map(section => {
      const questions = section.questions.filter(question => question.stem.trim())
      // 标题里没写题型（PDF 常把大题标题吃掉）时按题目实际类型定这一组的型
      const titled = TYPE_WORDS.some(item => item.re.test(section.title))
      const type = titled ? section.type : dominantType(questions, section.type)
      return { ...section, type, label: sectionLabel(titled ? section.title : '', type), questions }
    })
    .filter(section => section.questions.length)
}

// ---------- 级联兜底：题号顺延扫描 ----------

type NumberedSegment = { no: number; body: string; header: string | null }

/**
 * 整份文本被压成一行/丢了大题标题时：按 1→2→3 严格顺延的题号切段。
 * 只认连续递增的题号，年份、分值、小数不会被当题号；段尾粘着的大题标题（「二、判断题」）摘出来。
 */
function scanNumberedSegments(text: string): NumberedSegment[] {
  const flat = (text || '').replace(/\s+/g, ' ').trim()
  if (!flat) return []
  const marks: { no: number; at: number; contentStart: number }[] = []
  let cursor = 0
  let expect = 1
  while (expect <= 199) {
    const re = new RegExp(`(?:^|[\\s:：])(${expect})\\s*(?:、|．|[)）]|\\.(?!\\d))\\s*`, 'g')
    re.lastIndex = cursor
    const match = re.exec(flat)
    if (!match) break
    const at = match.index + Math.max(0, match[0].indexOf(match[1]))
    const contentStart = match.index + match[0].length
    if (contentStart >= flat.length) break
    marks.push({ no: expect, at, contentStart })
    cursor = contentStart
    expect += 1
  }
  if (marks.length < 2) return []
  return marks.map((mark, index) => {
    const end = index + 1 < marks.length ? marks[index + 1].at : flat.length
    let body = flat.slice(mark.contentStart, end).trim()
    let header: string | null = null
    const headerMatch = /(?:^|\s)(第?\s*[一二三四五六七八九十]{1,3}\s*[、.．,，]\s*[^。？?！!]{1,24})$/.exec(body)
    if (headerMatch) {
      header = headerMatch[1].trim()
      body = body.slice(0, headerMatch.index).trim()
    }
    return { no: mark.no, body, header }
  }).filter(segment => segment.body.length > 0)
}

/** 把被压扁的文本按顺延题号切成题目正文（单测/外部调试用）。 */
export function splitByNumberSequence(text: string): string[] {
  return scanNumberedSegments(text).map(segment => segment.body)
}

// ---------- 入口 ----------

function countQuestions(sections: PaperSection[]): number {
  return sections.reduce((sum, section) => sum + section.questions.length, 0)
}

/**
 * 文本 → 试卷。级联：
 *   1. 行级解析（版面还原后的正常路径）
 *   2. 0 题时：题号顺延扫描（整卷压成一行 / 没有换行）→ 重建行再解析
 *   3. 仍 0 题：返回空卷 + report.warnings，不把整份文本伪造成一道简答题
 */
export function parsePaperText(raw: string, fallbackTitle = '导入试卷'): ParsedPaper {
  const normalized = normalizePaperText(raw)
  const lines = expandInline(normalized).map(cleanLine).filter(line => line.trim() && !isFurnitureLine(line))
  const titleLine = lines[0] ?? ''
  const hasTitle = titleLine.length > 0
    && titleLine.length <= 40
    && /试卷|真题|模拟|练习|考试|测验|期末|期中|自测|作业/.test(titleLine)
    && !matchSection(titleLine)
    && !matchQuestionStart(titleLine)
  const title = hasTitle ? titleLine : fallbackTitle
  const body = hasTitle ? lines.slice(1) : lines

  let sections = parseLines(body)
  let strategy: ParseStrategy = 'lines'
  if (!countQuestions(sections)) {
    const segments = scanNumberedSegments(normalized)
    if (segments.length >= 2) {
      const rebuilt: string[] = []
      segments.forEach((segment, index) => {
        rebuilt.push(`${segment.no}. ${segment.body}`)
        // 段尾粘着的大题标题属于下一题之前
        if (segment.header && index + 1 < segments.length) rebuilt.push(segment.header)
      })
      const lines2 = expandInline(rebuilt.join('\n')).map(cleanLine).filter(line => line.trim())
      const sections2 = parseLines(lines2)
      if (countQuestions(sections2)) {
        sections = sections2
        strategy = 'number-scan'
      }
    }
  }

  const questionCount = countQuestions(sections)
  const warnings: string[] = []
  if (!questionCount) {
    strategy = 'empty'
    warnings.push('没认出题号：文本里找不到「1.」「1、」「(1)」这样连贯的题号')
  }
  return {
    title,
    sections: questionCount ? sections : [],
    report: { strategy, questionCount, warnings },
  }
}

export function paperCourseFromTitle(title: string, fallback = ''): string {
  const match = title.match(/([\u4e00-\u9fa5A-Za-z]{2,12})(?:期末|期中|真题|试卷|模拟|考试)/)
  return match?.[1] ?? fallback
}

// ---------- 文件读取 ----------

export type OcrPageResult = string | OcrLineLike[]
export type ExtractPdfTextOptions = {
  maxPages?: number
  /** 扫描件 OCR 兜底：把一页渲染成图后的识别结果（字符串或带坐标的行，测试可注入；默认走 OCR 桥） */
  ocrPage?: (imageDataUrl: string) => Promise<OcrPageResult>
  /** 截断等提示回调（超 80 页/超 24 页），界面用来告诉用户只读了哪一段 */
  onNotice?: (notice: string) => void
}

export type ExtractPdfTextResult = {
  text: string
  totalPages: number
  readPages: number
  usedOcr: boolean
  warnings: string[]
}

type NativeOcrBridge = {
  recognize?: (dataUrl: string) => string | OcrLineLike[] | Promise<string | OcrLineLike[]>
}

/**
 * 统一 OCR 入口：原生桥（安卓按需下载的 OCR 模型）优先，桌面再走 127.0.0.1:18766。
 * 返回 null = 这条设备上还没有可用的 OCR 引擎；返回 [] = 引擎可用但这页没字。
 * 原生桥约定：window.ZlkOcr.recognize(dataUrl) → JSON 字符串 / 数组，形如 {lines:[{text,score,box}]}。
 */
export async function recognizeOcrLines(dataUrl: string): Promise<OcrLineLike[] | null> {
  const native = typeof window !== 'undefined'
    ? (window as unknown as { ZlkOcr?: NativeOcrBridge }).ZlkOcr
    : undefined
  if (native && typeof native.recognize === 'function') {
    try {
      const result = await native.recognize(dataUrl)
      const parsed: unknown = typeof result === 'string' ? JSON.parse(result) : result
      const record = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as { lines?: unknown; error?: unknown }
        : null
      const raw = Array.isArray(parsed) ? parsed : record?.lines
      const nativeError = typeof record?.error === 'string' ? record.error.trim() : ''
      if (Array.isArray(raw) && raw.length === 0 && nativeError) throw new Error(`OCR 识别失败：${nativeError}`)
      if (!Array.isArray(raw) && nativeError) throw new Error(`OCR 识别失败：${nativeError}`)
      if (Array.isArray(raw)) {
        return raw.map(item => item as OcrLineLike)
          .filter(line => typeof line?.text === 'string' && line.text.trim().length > 0)
          .map(line => ({ text: line.text, score: line.score, box: Array.isArray(line.box) ? line.box : undefined }))
      }
    } catch (error) {
      // 安卓没有桌面 sidecar：原生桥失败必须把真实原因交给上层，不能吞成「没认出来」
      if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)) {
        if (error instanceof Error && error.message.startsWith('OCR 识别失败')) throw error
        throw new Error(`OCR 识别失败：${error instanceof Error ? error.message : '未知错误'}`)
      }
      // 桌面桥异常时继续尝试本地 OCR 连接器
    }
  }
  // 安卓 WebView 没有桌面 sidecar，别白等 45 秒超时
  if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)) return null
  let response: Response
  try {
    response = await fetch('http://127.0.0.1:18766/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: dataUrl }),
      signal: AbortSignal.timeout(45_000),
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') throw new Error('识别超时')
    return null
  }
  if (!response.ok) throw new Error(`图片识别失败（${response.status}）`)
  const payload = await response.json().catch(() => null) as { lines?: OcrLineLike[] } | null
  return (payload?.lines ?? []).filter(line => typeof line?.text === 'string' && line.text.trim().length > 0)
}

async function renderPageDataUrl(pdf: PDFDocumentProxy, pageNo: number): Promise<string> {
  const page = await pdf.getPage(pageNo)
  const base = page.getViewport({ scale: 1 })
  const scale = Math.min(2.5, Math.max(1.2, 1400 / Math.max(1, base.width)))
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('画布不可用，无法做 PDF 扫描件识别')
  await page.render({ canvas, viewport } as Parameters<typeof page.render>[0]).promise
  return canvas.toDataURL('image/jpeg', 0.82)
}

function ocrResultToLines(result: OcrPageResult, pageNo: number): PageLine[] | null {
  if (typeof result === 'string') {
    if (!result.trim()) return null
    return orderOcrLines(result.split('\n').map(text => ({ text })), pageNo)
  }
  if (!Array.isArray(result)) return null
  return orderOcrLines(result, pageNo)
}

async function ocrPdfPages(
  pdf: PDFDocumentProxy,
  pages: number,
  ocrPage?: (dataUrl: string) => Promise<OcrPageResult>,
  onNotice?: (notice: string) => void,
): Promise<PageLine[][] | null> {
  const cap = Math.min(pages, 24)
  if (pages > cap) onNotice?.(`扫描件只识别了前 ${cap} 页`)
  const out: PageLine[][] = []
  for (let pageNo = 1; pageNo <= cap; pageNo += 1) {
    const dataUrl = await renderPageDataUrl(pdf, pageNo)
    let result: OcrPageResult
    try {
      const raw = ocrPage ? await ocrPage(dataUrl) : await recognizeOcrLines(dataUrl)
      if (raw === null) {
        if (!out.length) return null
        break
      }
      result = raw
    } catch (error) {
      // 第一页就报错（超时/引擎 500）直接抛给用户看原因；中途失败保留已识别的页
      if (!out.length) throw error
      onNotice?.(`第 ${pageNo} 页识别失败，已保留前 ${out.length} 页`)
      break
    }
    const lines = ocrResultToLines(result, pageNo)
    if (lines === null) {
      // 引擎不可用（空串）：第一页就空 → 直接放弃，让上层提示装 OCR 包
      if (!out.length) return null
      break
    }
    out.push(lines)
  }
  return out.length ? out : null
}

/**
 * PDF → 文本 + 元信息。先读文字层，用 pdf.js text item 坐标还原版面（行/两栏）；
 * 文字层为空或极少（扫描件）→ 逐页渲染成图走 OCR 桥（桌面连接器 / 安卓原生 ZlkOcr，最多 24 页）。
 * 超过 80 页、超过 24 页 OCR 都会回调 onNotice，不再静默截断（B052）。
 */
export async function extractPdfDocument(file: File, options: number | ExtractPdfTextOptions = 80): Promise<ExtractPdfTextResult> {
  const maxPages = typeof options === 'number' ? options : options.maxPages ?? 80
  const ocrPage = typeof options === 'number' ? undefined : options.ocrPage
  const onNotice = typeof options === 'number' ? undefined : options.onNotice
  const warnings: string[] = []
  const notice = (message: string) => { warnings.push(message); onNotice?.(message) }
  const pdfjs = await import('pdfjs-dist')
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = worker
  const data = new Uint8Array(await file.arrayBuffer())
  const task = pdfjs.getDocument({ data, disableFontFace: true })
  const pdf = await task.promise
  try {
    const pages = Math.min(pdf.numPages, maxPages)
    if (pdf.numPages > pages) notice(`这份 PDF 共 ${pdf.numPages} 页，只读了前 ${pages} 页`)
    const pageLines: PageLine[][] = []
    let textChars = 0
    for (let pageNo = 1; pageNo <= pages; pageNo += 1) {
      const page = await pdf.getPage(pageNo)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const lines = layoutPdfPageItems(content.items as unknown as PdfTextItemLike[], viewport.height, pageNo, viewport.width)
      textChars += lines.reduce((sum, line) => sum + line.text.length, 0)
      pageLines.push(lines)
    }
    const text = cleanPageFurniture(pageLines).map(line => line.text).join('\n')
    if (textChars >= 10 && text.trim()) {
      return { text, totalPages: pdf.numPages, readPages: pages, usedOcr: false, warnings }
    }

    const ocrPages = await ocrPdfPages(pdf, pages, ocrPage, notice)
    if (ocrPages) {
      const ocrText = cleanPageFurniture(ocrPages).map(line => line.text).join('\n')
      if (ocrText.trim()) {
        return { text: ocrText, totalPages: pdf.numPages, readPages: pages, usedOcr: true, warnings }
      }
    }
    return { text, totalPages: pdf.numPages, readPages: pages, usedOcr: false, warnings }
  } finally {
    await pdf.destroy()
  }
}

/** PDF → 文本（兼容旧调用）：需要截断提示时用 extractPdfDocument。 */
export async function extractPdfText(file: File, options: number | ExtractPdfTextOptions = 80): Promise<string> {
  return (await extractPdfDocument(file, options)).text
}

/** Word 正文：解 zip 拿 word/document.xml，按段落转行，不引第三方解析器。 */
export async function extractDocxText(file: File): Promise<string> {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const xml = await zip.file('word/document.xml')?.async('string')
  if (!xml) return ''
  return docxXmlToText(xml)
}

/** 图片/扫描页 OCR → 文本：按框还原行与两栏阅读顺序，不再把引擎输出顺序当阅读顺序。 */
export async function ocrImageText(dataUrl: string): Promise<string> {
  const lines = await recognizeOcrLines(dataUrl) ?? []
  return orderOcrLines(lines).map(line => line.text).join('\n')
}