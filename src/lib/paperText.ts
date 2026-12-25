/**
 * 试卷文本层：把 PDF 文字坐标 / OCR 框 / 整页压扁的文本，统一还原成「按阅读顺序排列的行」，
 * 再洗掉页眉页脚、页码、跨页重复的卷头，最后交给 paperParser 做结构切分。
 *
 * 为什么单独一层：旧实现把一页所有 text item 用空格 join 成一行，坐标、换行全丢，
 * 题号、选项、答案全糊成一段，只能靠正则碰运气。社区通行做法（pdf.js getTextContent）是
 * 按 transform 的 y 聚类成行、行内按 x 排序、按字距补空格 —— 版面还原对了，切题才不是碰运气。
 */

export type PageLine = {
  page: number
  text: string
  /** 页面顶部为 0 的纵坐标（越大越靠下），纯文本输入为 0 */
  y: number
  /** 行首 x */
  x: number
  /** 字号（估算），纯文本输入为 0 */
  size: number
  /** 行尾 x（两栏排版判定用），未知为 0 */
  endX: number
}

export type PdfTextItemLike = {
  str?: string
  transform?: number[]
  width?: number
  height?: number
  hasEOL?: boolean
}

export type OcrLineLike = {
  text?: string
  score?: number
  box?: number[][]
}

const CJK_CHAR = /[\u2E80-\u9FFF\uF900-\uFAFF]/
const FULLWIDTH_ALNUM = /[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g

/**
 * 文本规范化：全角数字/字母/常用标点 → 半角，去零宽字符、软连字符，统一换行。
 * 显示的题干也因此更干净（全角 `１．` 变 `1.`），且所有下游正则只认半角。
 */
export function normalizePaperText(raw: string): string {
  return (raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(FULLWIDTH_ALNUM, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    // 全角句点 `．` 保留：它是题号分隔符（1．1942年…），转成半角 `.` 会和「1.5」混淆
    .replace(/\uFF0C/g, ',')
    .replace(/\uFF1A/g, ':')
    .replace(/\uFF1B/g, ';')
    .replace(/\uFF08/g, '(')
    .replace(/\uFF09/g, ')')
}

function estimateWidth(text: string, size: number): number {
  let width = 0
  for (const ch of text) {
    width += CJK_CHAR.test(ch) || /[，。；：、！？—…“”‘’]/.test(ch) ? size : size * 0.55
  }
  return width
}

function cleanInlineSpaces(text: string): string {
  return text.replace(/[ \t\u00a0\u3000]+/g, ' ').trim()
}

type PositionedItem = {
  str: string
  x: number
  y: number
  endX: number
  size: number
  valid: boolean
}

function fallbackByEol(items: PdfTextItemLike[], page: number): PageLine[] {
  const out: PageLine[] = []
  let buffer = ''
  let y = 0
  const push = () => {
    const text = cleanInlineSpaces(buffer)
    if (text) out.push({ page, text, y, x: 0, size: 0, endX: 0 })
    y += 1
    buffer = ''
  }
  for (const item of items) {
    buffer += item.str || ''
    if (item.hasEOL) push()
  }
  push()
  return out
}

/**
 * 一页 pdf.js text items → 行。
 * - 按纵坐标聚类（容差半行高；上下标小字放宽到主字号 0.9 倍）
 * - 行内按 x 排序，字距 > 0.3 个字号才补空格（中文逐字 PDF 不会被插成「1 . 下 列」）
 * - 两栏排版（试卷 A3 对折很常见）：先判栏，再分别还原，避免左右栏同一行被拼在一起
 */
export function layoutPdfPageItems(items: PdfTextItemLike[], pageHeight: number, pageNo = 1, pageWidth = 0): PageLine[] {
  const usable = (items || []).filter((item): item is PdfTextItemLike & { str: string } =>
    Boolean(item) && typeof item.str === 'string' && item.str.trim().length > 0)
  if (!usable.length) return []

  const height = Number.isFinite(pageHeight) && pageHeight > 0 ? pageHeight : 842
  const positioned: PositionedItem[] = []
  let validCount = 0
  for (const item of usable) {
    const t = Array.isArray(item.transform) ? item.transform : null
    const valid = Boolean(t && Number.isFinite(t[4]) && Number.isFinite(t[5]))
    const t3 = t ? Math.abs(Number(t[3]) || 0) : 0
    const size = Math.max(1, Math.abs(Number(item.height) || 0) || t3 || 10)
    const x = valid && t ? Number(t[4]) : 0
    const yPdf = valid && t ? Number(t[5]) : 0
    const width = Number.isFinite(Number(item.width)) ? Number(item.width) : estimateWidth(item.str, size)
    if (valid) validCount += 1
    positioned.push({
      str: item.str,
      x,
      y: height - yPdf,
      endX: x + Math.max(0, width),
      size,
      valid,
    })
  }
  // 坐标缺失（极少见），退回内容流 + hasEOL 顺序
  if (validCount < positioned.length * 0.5) return fallbackByEol(usable, pageNo)

  const widthMin = Math.min(...positioned.map(p => p.x))
  const widthMax = Math.max(...positioned.map(p => p.endX))
  const layoutWidth = pageWidth > 0 ? pageWidth : Math.max(widthMax - widthMin, 1)

  // 两栏检测：中线附近几乎没有文字横跨，且左右两侧都有足量文字
  if (layoutWidth > 300 && positioned.length >= 12) {
    const start = Math.min(...positioned.map(p => p.x))
    const mid = start + layoutWidth / 2
    let left = 0
    let right = 0
    let crossing = 0
    for (const p of positioned) {
      if (p.endX <= mid + layoutWidth * 0.02) left += 1
      else if (p.x >= mid - layoutWidth * 0.02) right += 1
      else crossing += 1
    }
    if (crossing <= positioned.length * 0.08 && left >= positioned.length * 0.2 && right >= positioned.length * 0.2) {
      const leftItems = positioned.filter(p => p.endX <= mid + layoutWidth * 0.02)
      const rightItems = positioned.filter(p => p.endX > mid + layoutWidth * 0.02).map(p => ({ ...p, x: p.x - mid, endX: p.endX - mid }))
      const out = [...layoutPositioned(leftItems, pageNo), ...layoutPositioned(rightItems, pageNo)]
      return out
    }
  }
  return layoutPositioned(positioned, pageNo)
}

function layoutPositioned(positioned: PositionedItem[], page: number): PageLine[] {
  if (!positioned.length) return []
  const sorted = [...positioned].sort((a, b) => (a.y - b.y) || (a.x - b.x))
  type Bucket = { y: number; size: number; items: PositionedItem[] }
  const buckets: Bucket[] = []
  for (const item of sorted) {
    const last = buckets[buckets.length - 1]
    if (last) {
      // 容差随主字号走；上下标小字放宽到主字号 0.9 倍（基线与主行差半个字高内都算同一行）
      const main = Math.max(last.size, item.size)
      const small = Math.min(last.size, item.size)
      const tolerance = small < main * 0.8 ? main * 0.9 : Math.max(1.5, main * 0.5)
      if (Math.abs(item.y - last.y) <= tolerance) {
        last.items.push(item)
        // 主字号锚定行基准线（防止上标小字先把行带偏）
        if (item.size >= last.size) {
          last.y = item.y
          last.size = item.size
        }
        continue
      }
    }
    buckets.push({ y: item.y, size: item.size, items: [item] })
  }
  const lines: PageLine[] = []
  for (const bucket of buckets) {
    const row = [...bucket.items].sort((a, b) => (a.x - b.x))
    let text = ''
    for (let i = 0; i < row.length; i++) {
      const cur = row[i]
      if (i > 0) {
        const prev = row[i - 1]
        const gap = cur.x - prev.endX
        if (gap > Math.max(prev.size, cur.size) * 0.3 && !/\s$/.test(text) && !/^\s/.test(cur.str)) {
          text += ' '
        }
      }
      text += cur.str
    }
    const cleaned = cleanInlineSpaces(text)
    if (!cleaned) continue
    const x = Math.min(...row.map(r => r.x))
    const endX = Math.max(...row.map(r => r.endX))
    lines.push({ page, text: cleaned, y: bucket.y, x, size: bucket.size, endX })
  }
  return lines
}

// ---------- 版面清洗：页眉页脚 / 页码 / 跨页重复卷头 ----------

const FURNITURE_PATTERNS: RegExp[] = [
  /^第\s*\d{1,4}\s*页\s*[,，/]?\s*(?:共\s*\d{1,4}\s*页)?$/,
  /^共\s*\d{1,4}\s*页\s*[,，/]?\s*(?:第\s*\d{1,4}\s*页)?$/,
  /^第\s*\d{1,4}\s*页\s*[(（]?\s*共\s*\d{1,4}\s*页\s*[)）]?$/,
  /^[/\-—–~·\s]*\d{1,4}[/\-—–~·\s]*$/,
  /^\d{1,4}\s*\/\s*\d{1,4}$/,
  /^(?:page|p\.?)\s*\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/i,
  /^第\s*[一二三四五六七八九十百]+\s*页$/,
  /第\s*\d{1,4}\s*页.{0,8}共\s*\d{1,4}\s*页/,
  /^(?:密\s*封\s*线|装\s*订\s*线|此卷.{0,8}密封|请在密封线内作答).*$/,
]

const CONTENT_START = /^(?:\d{1,3}\s*[、.．)）]|[A-Ha-h]\s*[、.．)）]|[一二三四五六七八九十]{1,3}\s*[、.．]|[（(]\s*[\d一二三四五六七八九十]{1,3}\s*[)）]|[①-⑳]|【?(?:参考)?答案|【?(?:答案)?解析|第\s*\d{1,3}\s*题)/
// 校名/学年抬头的卷头（如「华中农业大学 2024-2025 学年第一学期期末考试试卷」）：不是题干，正文里出现就洗掉
const RUNNING_HEADER_RE = /(?:大学|学院|学校|中学).{0,30}(?:学年|学期|期末|期中|试卷|试题|考试|模拟)/

function furnitureKey(text: string): string {
  return text.replace(/\d+/g, '#').replace(/\s+/g, '')
}

/** 页码/「第 X 页 共 Y 页」/密封线这类纯版面杂物行 */
export function isFurnitureLine(text: string): boolean {
  const trimmed = (text || '').trim()
  if (!trimmed) return false
  return FURNITURE_PATTERNS.some(re => re.test(trimmed))
}

/**
 * 清洗页面杂物，返回按页顺序拍平的行。
 * - 页码/「第 X 页 共 Y 页」/ 密封线直接丢
 * - 跨页重复出现的短行（≥2 页）：视为页眉页脚/卷头（如「华中农业大学 2024-2025 学年期末考试试卷」），
 *   但题干、选项、答案、大题标题不丢
 */
export function cleanPageFurniture(pages: PageLine[][]): PageLine[] {
  const pageIndexes = new Map<string, Set<number>>()
  if (pages.length >= 2) {
    pages.forEach((lines, index) => {
      for (const line of lines) {
        const trimmed = line.text.trim()
        if (!trimmed || trimmed.length > 48 || CONTENT_START.test(trimmed)) continue
        const key = furnitureKey(trimmed)
        if (!key) continue
        const set = pageIndexes.get(key) ?? new Set<number>()
        set.add(index)
        pageIndexes.set(key, set)
      }
    })
  }
  const repeated = new Set<string>()
  for (const [key, set] of pageIndexes) {
    if (set.size >= 2) repeated.add(key)
  }
  const out: PageLine[] = []
  let index = 0
  for (const line of pages.flat()) {
    const trimmed = line.text.trim()
    if (!trimmed) continue
    const position = index
    index += 1
    if (isFurnitureLine(trimmed)) continue
    if (repeated.has(furnitureKey(trimmed)) && trimmed.length <= 48 && !CONTENT_START.test(trimmed)) continue
    // 第一行保留（它就是卷名，留给标题识别）；正文中间再冒出来的校名卷头是页眉漏网
    if (position > 0 && trimmed.length <= 48 && RUNNING_HEADER_RE.test(trimmed) && !/[。？！；;]/.test(trimmed)) continue
    out.push({ ...line, text: line.text.replace(/\s+/g, ' ').trim() })
  }
  return out
}

type OcrEntry = {
  text: string
  valid: boolean
  x: number
  endX: number
  top: number
  bottom: number
  y: number
  size: number
  order: number
}

function rowsFromOcrEntries(entries: OcrEntry[], page: number): PageLine[] {
  const sorted = [...entries].sort((a, b) => (a.y - b.y) || (a.x - b.x))
  type Bucket = { y: number; size: number; items: OcrEntry[] }
  const buckets: Bucket[] = []
  for (const entry of sorted) {
    const last = buckets[buckets.length - 1]
    if (last) {
      const tolerance = Math.max(3, Math.min(last.size, entry.size) * 0.6)
      if (Math.abs(entry.y - last.y) <= tolerance) {
        last.items.push(entry)
        continue
      }
    }
    buckets.push({ y: entry.y, size: entry.size, items: [entry] })
  }
  const lines: PageLine[] = []
  for (const bucket of buckets) {
    const row = [...bucket.items].sort((a, b) => a.x - b.x)
    let text = ''
    for (let index = 0; index < row.length; index += 1) {
      const cur = row[index]
      if (index > 0) {
        const prev = row[index - 1]
        if (cur.x - prev.endX > Math.max(prev.size, cur.size) * 0.8 && !/\s$/.test(text) && !/^\s/.test(cur.text)) text += ' '
      }
      text += cur.text
    }
    const cleaned = cleanInlineSpaces(text)
    if (!cleaned) continue
    lines.push({
      page,
      text: cleaned,
      y: Math.round(bucket.y * 100) / 100,
      x: Math.min(...row.map(item => item.x)),
      size: bucket.size,
      endX: Math.max(...row.map(item => item.endX)),
    })
  }
  return lines
}

/**
 * 在 [25%, 75%] 页宽里找一条竖直分割线：尽量少的框横跨它，左右各至少 2 条框，左右数量尽量平衡。
 * 通栏标题/页眉会横跨栏缝，只作为 crossing（按纵坐标插在栏前/栏间），不因为一条标题就放弃整页分栏。
 */
function findColumnSplit(entries: OcrEntry[], minX: number, span: number): number | null {
  if (entries.length < 4 || span <= 0) return null
  let best: { x: number; score: number } | null = null
  const steps = 80
  for (let step = 0; step <= steps; step += 1) {
    const x = minX + span * (0.25 + 0.5 * step / steps)
    let left = 0
    let right = 0
    let crossing = 0
    for (const entry of entries) {
      if (entry.endX <= x) left += 1
      else if (entry.x >= x) right += 1
      else crossing += 1
    }
    if (left < 2 || right < 2) continue
    // crossing 多于 15% 说明这不是分栏页（是同一列的散框），宁可不分
    if (crossing > Math.max(1, Math.floor(entries.length * 0.15))) continue
    const score = crossing * 10 + Math.abs(left - right)
    if (!best || score < best.score) best = { x, score }
  }
  return best ? best.x : null
}

/**
 * OCR 结果（{text, box}）→ 按阅读顺序排列的行。
 * 不是简单按 y 排序：试卷/讲义常见「通栏标题 + 左右两栏」，先按窄框找栏缝，
 * 横跨栏缝的大标题按纵坐标插在栏前/栏间；栏内再按 y 聚行、x 拼字。
 * 没有框或框无效时退回原顺序，绝不把引擎顺序当阅读顺序。
 */
export function orderOcrLines(lines: OcrLineLike[], page = 1): PageLine[] {
  const entries = (lines || []).filter(line => typeof line?.text === 'string' && line.text.trim().length > 0)
  if (!entries.length) return []
  const withBox: OcrEntry[] = entries.map((line, index) => {
    const box = Array.isArray(line.box) ? line.box.filter(point => Array.isArray(point) && point.length >= 2) : []
    const xs = box.map(point => Number(point[0]))
    const ys = box.map(point => Number(point[1]))
    const valid = xs.length > 0 && xs.every(Number.isFinite) && ys.every(Number.isFinite)
    const minX = valid ? Math.min(...xs) : 0
    const minY = valid ? Math.min(...ys) : 0
    const maxX = valid ? Math.max(...xs) : 0
    const maxY = valid ? Math.max(...ys) : 0
    return {
      text: String(line.text ?? '')
        .trim()
        // OCR 常把中文/全角标点拆成「下 列 哪 项 ？ 」；中文语境里这些空格全去掉
        .replace(/(?<=[\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF])[ \t\u00a0\u3000]+(?=[\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF])/g, ''),
      valid,
      x: minX,
      endX: maxX,
      top: minY,
      bottom: maxY,
      y: valid ? (minY + maxY) / 2 : index,
      size: valid ? Math.max(1, maxY - minY) : 12,
      order: index,
    }
  })
  if (!withBox.some(entry => entry.valid)) {
    return withBox.map(entry => ({ page, text: entry.text, y: 0, x: 0, size: 0, endX: 0 }))
  }
  const valid = withBox.filter(entry => entry.valid)
  const invalid = withBox.filter(entry => !entry.valid)
  const minX = Math.min(...valid.map(entry => entry.x))
  const maxX = Math.max(...valid.map(entry => entry.endX))
  const pageWidth = Math.max(1, maxX - minX)

  const splitX = findColumnSplit(valid, minX, pageWidth)
  if (splitX === null) return rowsFromOcrEntries(valid, page)
  const gap = { left: splitX, right: splitX }

  const crossing = valid.filter(entry => entry.x < gap.right - 0.5 && entry.endX > gap.left + 0.5)
  const narrowValid = valid.filter(entry => !crossing.includes(entry))
  const left = narrowValid.filter(entry => entry.endX <= gap.left + 0.5)
  const right = narrowValid.filter(entry => entry.x >= gap.right - 0.5)
  // 有窄框跨在栏缝上（排版误差）：退回单栏，宁可不分栏也不打乱顺序
  if (left.length + right.length < narrowValid.length) return rowsFromOcrEntries(valid, page)

  const orderedCrossing = [...crossing].sort((a, b) => a.y - b.y)
  const bands: OcrEntry[][] = Array.from({ length: orderedCrossing.length + 1 }, () => [])
  for (const entry of narrowValid) {
    // 落在第几个通栏块之后：通栏块纵坐标在它上面的都算前置
    let band = 0
    while (band < orderedCrossing.length && orderedCrossing[band].y < entry.y) band += 1
    bands[band].push(entry)
  }
  const out: PageLine[] = []
  for (let band = 0; band <= orderedCrossing.length; band += 1) {
    if (band > 0) out.push(...rowsFromOcrEntries([orderedCrossing[band - 1]], page))
    const bandLeft = bands[band].filter(entry => entry.endX <= gap.left + 0.5)
    const bandRight = bands[band].filter(entry => entry.x >= gap.right - 0.5)
    out.push(...rowsFromOcrEntries(bandLeft, page), ...rowsFromOcrEntries(bandRight, page))
  }
  if (invalid.length) out.push(...rowsFromOcrEntries(invalid, page))
  return out
}

/**
 * docx 的 word/document.xml → 文本。
 * 处理 w:tab / w:br / 段落分隔 / 表格单元格分隔 / 常见 XML 实体（含数字实体）。
 */
export function docxXmlToText(xml: string): string {
  const decoded = (xml || '')
    .replace(/<w:tab\b[^>]*\/>/g, ' ')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tc>/g, ' ')
    .replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g, '$1')
  return decoded
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&')
    .replace(/\r/g, '')
}
