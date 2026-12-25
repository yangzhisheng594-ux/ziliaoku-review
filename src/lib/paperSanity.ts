import type { PaperQuestion } from './paperBank'

/**
 * 识别 1.0.100 旧解析器留下的坏卷子：PDF 文本层把「题干＋A/B/C/D＋答案＋解析」压成一行，
 * 旧规则认不出来，于是整卷 46 题全判成简答题，选项答案糊在题干里。
 * 这些数据已经存进本地库了，光修解析器救不回来，得在详情页明确告诉用户「重导一遍」。
 */
export function looksLikeLegacyParse(questions: PaperQuestion[]): boolean {
  const list = questions.filter(question => question.stem.trim())
  if (list.length < 5) return false
  if (!list.every(question => question.type === 'essay')) return false
  const polluted = list.filter(question => /[ABCD][．.、]\s*\S/.test(question.stem) && /【?答\s*案】?/.test(question.stem)).length
  return polluted >= Math.ceil(list.length * 0.3)
}