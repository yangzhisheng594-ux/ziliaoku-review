/** 本地导入试卷：只存题目文本，不存扫描原图，几十套也不会把内存撑爆。 */
import type { PaperDoc, PaperQuestion, PaperSection, PaperType } from './paperBank'
import { getAll, put, remove, replaceQuestions, type QuizQuestion } from './localStore'

export type LocalPaper = {
  id: string
  title: string
  course: string
  createdAt: number
  sections: PaperSection[]
  sourceName?: string
  sourceKind?: 'pdf' | 'docx' | 'txt' | 'image'
}

const PALETTE = ['#2563eb', '#0f766e', '#7c3aed', '#b45309', '#be123c', '#0369a1', '#15803d']

/** 本地试卷 id：只靠 Date.now() 时，同一毫秒连存两次会互相覆盖（后一次把前一次顶掉） */
export function newLocalPaperId(): string {
  return `local-paper-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function paperQuestionCount(paper: LocalPaper): number {
  return paper.sections.reduce((sum, section) => sum + section.questions.length, 0)
}

/** 练习题写错题本用的稳定 id：必须和同步题库时完全一致（含大题序号），否则刷题结果对不上错题本 */
export function paperQuestionReviewId(paperId: string, sections: PaperSection[] | undefined, question: PaperQuestion): string {
  const sectionIndex = sections?.findIndex(section => section.questions.includes(question)) ?? -1
  return sectionIndex >= 0 ? `${paperId}:${sectionIndex}:${question.no}` : `${paperId}:${question.no}`
}

export function localPaperToDoc(paper: LocalPaper): PaperDoc {
  const sections = paper.sections
  const types = [...new Set(sections.map(section => section.type))] as PaperType[]
  const accent = PALETTE[paper.course.length % PALETTE.length]
  return {
    id: paper.id,
    title: paper.title,
    subtitle: paper.sourceName ? `本地导入 · ${paper.sourceName}` : '本地导入',
    course: paper.course || '未分课',
    subject: '专业课',
    kind: 'drill',
    format: paper.sourceKind === 'docx' ? 'word' : paper.sourceKind === 'txt' ? 'txt' : paper.sourceKind === 'image' ? 'image' : 'pdf',
    formatLabel: '本地',
    sizeLabel: `${paperQuestionCount(paper)} 题`,
    questionCount: paperQuestionCount(paper),
    sections,
    local: true,
    sectionTypes: types.length ? types : undefined,
    coverChar: paper.course.slice(0, 1) || '题',
    accent,
    copyright: false,
    netdiskUrl: '',
    tags: ['本地导入', ...types.map(type => ({ choice: '单选', multi: '多选', judge: '判断', blank: '填空', term: '名词解释', short: '简答', essay: '论述' } as Record<PaperType, string>)[type]).filter(Boolean)],
    updatedAt: new Date(paper.createdAt).toISOString(),
    description: `${paper.course || '未分课'} 本地导入，${paperQuestionCount(paper)} 题。`,
  }
}

export async function listLocalPapers(): Promise<LocalPaper[]> {
  const rows = await getAll<LocalPaper>('papers')
  return rows.sort((a, b) => b.createdAt - a.createdAt)
}

export async function saveLocalPaper(paper: LocalPaper): Promise<void> {
  await put('papers', paper)
  await syncLocalPaperQuestions(paper)
}

/** 把导入试卷的客观题同步到 questions，复习页/题库页才认得到它们。没答案的题不同步，别拿编出来的答案骗人。 */
export async function syncLocalPaperQuestions(paper: LocalPaper): Promise<void> {
  // 两个大题可能都从第 1 题编号，只按题号拼 id 会互相覆盖丢题；带上大题序号
  const rows = paper.sections.flatMap(section => section.questions
    .filter(question => question.type === 'choice' || question.type === 'multi' || question.type === 'judge')
    .map(question => {
      const answers = answerIndexes(question)
      return {
        id: paperQuestionReviewId(paper.id, paper.sections, question),
        setId: paper.id,
        source: 'real',
        course: paper.course || '未分课',
        stem: question.stem,
        options: question.options,
        answer: answers[0] ?? -1,
        answers,
        type: question.type === 'multi' ? 'multi' as const : question.type === 'judge' ? 'judge' as const : 'single' as const,
        analysis: question.analysis,
      } satisfies QuizQuestion
    })
    .filter(row => row.answers.length > 0))
  // 删旧题和写新题必须同一个事务：旧写法分两步，中途被杀会留下「卷子在、题没了」，还每题开一个连接
  await replaceQuestions(paper.id, rows)
}

/** 客观题（单选/多选/判断）——有选项或可判定语义 */
export function isObjectiveQuestion(question: PaperQuestion): boolean {
  return question.type === 'choice' || question.type === 'multi' || question.type === 'judge'
}

/** 有标准答案的客观题才可判分；没答案的题只能当背题看，不能算用户答错 */
export function isGradablePaperQuestion(question: PaperQuestion): boolean {
  return isObjectiveQuestion(question) && answerIndexes(question).length > 0
}

/** 答案在选项里的全部下标（多选返回多个）；识别不出返回空数组。导出只为单测。 */
export function answerIndexes(question: PaperQuestion): number[] {
  const value = question.answer.trim()
  // 没写答案就是没答案：以前空字符串会把选择题当 A、判断题当「错」
  if (!value) return []
  if (question.type === 'judge') {
    if (/^(√|对|正确|是|t|true|a|1)$/i.test(value)) return [0]
    if (/^(×|✗|x|错|错误|否|f|false|b|2)$/i.test(value)) return [1]
    return []
  }
  if (!question.options.length) return []
  // 「选C」「答案：C」「C、」「C」都先剥成字母串；多选 AB / A,B / A、B 全部识别
  const cleaned = value.replace(/^(?:正确)?答案\s*[:：]?\s*/, '').replace(/^选\s*/, '').toUpperCase()
  const letters = [...new Set(cleaned.match(/[A-H]/g) ?? [])]
  if (!letters.length) {
    const byText = question.options.findIndex(option => {
      const clean = option.replace(/^[A-H]\s*[、.．)）:：]\s*/, '').trim()
      return Boolean(clean) && (value.includes(clean) || clean.includes(value))
    })
    return byText >= 0 ? [byText] : []
  }
  const indexes: number[] = []
  for (const letter of letters) {
    // 只认「A.」「A、」「A)」「A 」「A：」这种选项字母前缀，选项文本自己以 A 开头不算（B051）
    const byLetter = question.options.findIndex(option => new RegExp(`^\\s*${letter}(?:\\s*[、.．)）:：]|\\s|$)`).test(option.trim()))
    const order = 'ABCDEFGH'.indexOf(letter)
    const resolved = byLetter >= 0 ? byLetter : order >= 0 && order < question.options.length ? order : -1
    if (resolved >= 0) indexes.push(resolved)
  }
  return [...new Set(indexes)].sort((a, b) => a - b)
}

/** 兼容旧调用：返回首个答案下标，识别不出返回 -1。 */
export function answerIndex(question: PaperQuestion): number {
  return answerIndexes(question)[0] ?? -1
}

export async function deleteLocalPaper(id: string): Promise<void> {
  await remove('papers', id)
  // 同事务清掉这张卷子的题：以前 getAll 全表扫再逐条 remove，题多时又慢又容易半途而废
  await replaceQuestions(id, [])
}

export function flattenSections(sections: PaperSection[]): PaperQuestion[] {
  return sections.flatMap(section => section.questions)
}
