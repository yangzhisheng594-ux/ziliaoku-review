/** EPUB 章节/块级 CFI 约定（App 内部使用）：纯函数，不依赖 pdf.js，供阅读器与搜索共用。 */

/** EPUB 章节的简化 CFI：按 OPF spine 序号生成，用于回跳和页锚校验。 */
export function epubCfiForChapter(chapterIndex: number): string {
  const spineIndex = Math.max(0, chapterIndex)
  return `epubcfi(/6/${(spineIndex + 1) * 2}!/4/2)`
}

/** 在章节级 CFI 后附带块序号（App 内部约定 #bN），用于精确回到章节内某一段。 */
export function epubCfiForBlock(chapterIndex: number, blockIndex: number): string {
  const block = Number.isFinite(blockIndex) ? Math.max(0, Math.floor(blockIndex)) : 0
  return `${epubCfiForChapter(chapterIndex)}#b${block}`
}

export function epubBlockFromCfi(cfi?: string | null): number {
  if (!cfi) return 0
  const match = /#b(\d+)\s*$/.exec(cfi)
  if (!match) return 0
  const value = Number(match[1])
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}