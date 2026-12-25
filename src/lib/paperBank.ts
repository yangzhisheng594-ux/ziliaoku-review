import { getExamIndex, subscribeExamIndex, type ExamIndexItem } from './examIndex'

export type PaperType = 'choice' | 'multi' | 'judge' | 'blank' | 'term' | 'short' | 'essay'
export type PaperDocKind = 'original' | 'answer' | 'drill'

export type PaperQuestion = {
  no: number
  type: PaperType
  stem: string
  options: string[]
  answer: string
  analysis: string
}

export type PaperSection = {
  title: string
  type: PaperType
  label: string
  points: number
  questions: PaperQuestion[]
}

/** 题目改由「导入试卷」写进本地库；壳里不再内置任何一套写死的试卷。 */
export const PAPER_SECTIONS: PaperSection[] = []
export const ALL_PAPER_QUESTIONS: (PaperQuestion & { sectionLabel: string })[] = []

export type PaperDoc = {
  id: string
  title: string
  subtitle: string
  course: string
  subject: '专业课' | '公共课'
  kind: PaperDocKind
  format: 'word' | 'pdf' | 'txt' | 'image'
  formatLabel: string
  sizeLabel: string
  questionCount: number
  /** 本地导入的试卷把整份题目挂在这里；网盘索引卡片没有。 */
  sections?: PaperSection[]
  local?: boolean
  sectionTypes?: PaperType[]
  coverImage?: string
  coverChar: string
  accent: string
  copyright: boolean
  netdiskUrl: string
  netdiskDemo?: boolean
  tags: string[]
  updatedAt: string
  description: string
}

const PALETTE = ['#2563eb', '#0f766e', '#7c3aed', '#b45309', '#be123c', '#0369a1', '#15803d']

/** 索引条目 → 真题页卡片。字段缺省都给了兜底，索引里只有网盘链接也能渲染。 */
export function toPaperDoc(item: ExamIndexItem): PaperDoc {
  const paletteIndex = item.course.length ? item.course.charCodeAt(0) % PALETTE.length : 0
  const isPublic = /英语|政治|数学|四六级/.test(item.course)
  return {
    id: item.id,
    title: `${item.course}${item.year && item.year !== '未知' ? ` · ${item.year}` : ''}`,
    subtitle: item.note || `${item.school || '本校'} ${item.type}`,
    course: item.course,
    subject: isPublic ? '公共课' : '专业课',
    kind: 'original',
    format: 'pdf',
    formatLabel: item.platform,
    sizeLabel: item.code ? `提取码 ${item.code}` : '网盘',
    questionCount: 0,
    coverChar: item.course.slice(0, 1) || '题',
    accent: PALETTE[paletteIndex],
    copyright: true,
    netdiskUrl: item.url,
    tags: [item.type, item.year].filter(Boolean) as string[],
    updatedAt: '',
    description: item.note || `${item.school || ''}${item.course}${item.type}，来自${item.platform}。`,
  }
}

/** 当前生效的真题卡片（由索引派生）。远端索引更新时原地替换，长度随之变化。 */
export const PAPER_DOCS: PaperDoc[] = []

export function syncPaperDocs(items: ExamIndexItem[]) {
  PAPER_DOCS.splice(0, PAPER_DOCS.length, ...items.map(toPaperDoc))
}

syncPaperDocs(getExamIndex().items)
subscribeExamIndex(items => syncPaperDocs(items))

export function docQuestions(doc: PaperDoc): PaperQuestion[] {
  if (doc.sections?.length) return doc.sections.flatMap(section => section.questions)
  if (!doc.sectionTypes?.length) return ALL_PAPER_QUESTIONS
  return ALL_PAPER_QUESTIONS.filter(question => (doc.sectionTypes ?? []).includes(question.type))
}

const STRIP = /[\s，。、；：？！“”‘’（）()《》〈〉【】\[\]·,.;:'"!?/\\|+_-]/g

function normalize(value: string): string {
  return value.toLowerCase().replace(STRIP, '')
}

/** 0 = 不命中；1 = 完整子串；0.75 = 逐字顺序命中；0.4 = 覆盖一半以上字符 */
export function fuzzyScore(query: string, text: string): number {
  const q = normalize(query)
  if (!q) return 1
  const t = normalize(text)
  if (!t) return 0
  if (t.includes(q)) return 1
  // 中文按二元字组做模糊：允许词序不同、少量字错，但不能把散落在全文里的单字拼成命中
  if (q.length < 2) return 0
  const grams: string[] = []
  for (let index = 0; index < q.length - 1; index += 1) grams.push(q.slice(index, index + 2))
  const hit = grams.filter(gram => t.includes(gram)).length
  if (hit === grams.length) return 0.75
  return hit / grams.length >= 0.6 ? 0.4 : 0
}

export function splitQuery(query: string): string[] {
  return query.trim().split(/\s+/).filter(Boolean)
}

export function scoreText(query: string, text: string): number {
  const terms = splitQuery(query)
  if (!terms.length) return 1
  const scores = terms.map(term => fuzzyScore(term, text))
  if (scores.some(score => score === 0)) return 0
  return scores.reduce((sum, score) => sum + score, 0) / scores.length
}

export function questionText(question: PaperQuestion): string {
  return [question.stem, ...question.options, question.answer, question.analysis].join(' ')
}

export const TYPE_LABELS: Record<PaperType, string> = {
  choice: '单选',
  multi: '多选',
  judge: '判断',
  blank: '填空',
  term: '名词解释',
  short: '简答',
  essay: '论述',
}
