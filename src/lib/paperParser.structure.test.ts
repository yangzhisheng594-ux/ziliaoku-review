import { describe, expect, it } from 'vitest'
import { cleanPageFurniture, docxXmlToText, layoutPdfPageItems, normalizePaperText, orderOcrLines, type PageLine, type PdfTextItemLike } from './paperText'
import { parsePaperText, splitByNumberSequence } from './paperParser'

/**
 * 新解析架构的回归：文本规范化 → 版面还原（坐标聚行/两栏/OCR 排序）→ 版面清洗 →
 * 多语法题号切分 → 选项顺序扫描 → 题号顺延兜底 → 空卷诊断。对应 100-bug 文档 B043–B060。
 */

const item = (str: string, x: number, baselineY: number, width: number, size = 12): PdfTextItemLike => ({
  str,
  transform: [size, 0, 0, size, x, baselineY],
  width,
  height: size,
})

const line = (page: number, text: string): PageLine => ({ page, text, y: 0, x: 0, size: 12, endX: 0 })

describe('paperText：版面还原（pdf.js text items）', () => {
  it('同一基线逐字 item 拼成中文行，不插空格；有明显间距才补空格', () => {
    const lines = layoutPdfPageItems([
      item('下列', 72, 700, 24),
      item('湖泊', 96, 700, 24),
      item('中，', 120, 700, 24),
      item('每题2分', 160, 700, 48),
    ], 842, 1, 595)
    expect(lines.map(l => l.text)).toEqual(['下列湖泊中， 每题2分'])
  })

  it('不同纵坐标的行从上到下排序；上标小字留在原行', () => {
    const lines = layoutPdfPageItems([
      item('第二行', 72, 650, 36),
      item('第一行', 72, 700, 36),
      item('²', 110, 704, 5, 7),
    ], 842, 1, 595)
    expect(lines.map(l => l.text)).toEqual(['第一行²', '第二行'])
  })

  it('两栏排版先左栏后右栏，不把左右栏同一水平线拼成一行', () => {
    const items: PdfTextItemLike[] = []
    for (let i = 0; i < 6; i += 1) {
      items.push(item(`左栏第${i + 1}行`, 40, 760 - i * 20, 120))
      items.push(item(`右栏第${i + 1}行`, 340, 760 - i * 20, 120))
    }
    const lines = layoutPdfPageItems(items, 842, 1, 600)
    expect(lines.map(l => l.text)).toEqual([
      '左栏第1行', '左栏第2行', '左栏第3行', '左栏第4行', '左栏第5行', '左栏第6行',
      '右栏第1行', '右栏第2行', '右栏第3行', '右栏第4行', '右栏第5行', '右栏第6行',
    ])
  })

  it('没有坐标的 text item 退回按 hasEOL 还原行', () => {
    const lines = layoutPdfPageItems([
      { str: '第一行', hasEOL: true },
      { str: '第二', hasEOL: false },
      { str: '行', hasEOL: true },
    ], 842, 1)
    expect(lines.map(l => l.text)).toEqual(['第一行', '第二行'])
  })
})

describe('paperText：版面清洗', () => {
  it('跨页重复的卷头、页码、密封线被洗掉；大题标题和题干不动', () => {
    const page = (no: number): PageLine[] => [
      line(no, '华中农业大学 2024-2025 学年第一学期期末考试试卷'),
      line(no, '一、单项选择题（每题 2 分）'),
      line(no, no === 1 ? '1. 题干一' : '2. 题干二'),
      line(no, `第 ${no} 页 共 2 页`),
      line(no, '密封线内不要答题'),
    ]
    const cleaned = cleanPageFurniture([page(1), page(2)])
    expect(cleaned.map(l => l.text)).toEqual([
      '一、单项选择题（每题 2 分）',
      '1. 题干一',
      '一、单项选择题（每题 2 分）',
      '2. 题干二',
    ])
  })

  it('OCR 结果按框的纵坐标重排阅读顺序', () => {
    const lines = orderOcrLines([
      { text: '第二题', box: [[100, 200], [200, 200], [200, 220], [100, 220]] },
      { text: '第一题', box: [[100, 100], [200, 100], [200, 120], [100, 120]] },
    ])
    expect(lines.map(l => l.text)).toEqual(['第一题', '第二题'])
  })

  it('docx 段落/制表符/实体正确还原', () => {
    const xml = '<w:document><w:body><w:p><w:r><w:t>第一题</w:t><w:tab/><w:t>题干 &amp; 条件</w:t></w:r></w:p><w:p><w:r><w:t>第二段</w:t></w:r></w:p></w:body></w:document>'
    expect(docxXmlToText(xml).split('\n').filter(Boolean)).toEqual(['第一题 题干 & 条件', '第二段'])
  })

  it('全角数字/字母归一，但全角句点保留给题号分隔用', () => {
    expect(normalizePaperText('１２３ＡＢＣ　１．题干')).toBe('123ABC\u30001．题干')
  })
})

describe('paperParser：结构切分与字段抽取', () => {
  it('全角数字题号 + 无空格选项也能认出四个选项', () => {
    const paper = parsePaperText('一、选择题\n１．下列属于淡水鱼的是（　）Ａ．草鱼Ｂ．鲤鱼Ｃ．鳙鱼Ｄ．鲢鱼\n答案：Ａ')
    const question = paper.sections[0].questions[0]
    expect(question.no).toBe(1)
    expect(question.options).toEqual(['A. 草鱼', 'B. 鲤鱼', 'C. 鳙鱼', 'D. 鲢鱼'])
    expect(question.answer).toBe('A')
    expect(question.type).toBe('choice')
    expect(paper.report.strategy).toBe('lines')
  })

  it('题干、选项、大题标题和下一题号粘在同一行也能全部拆开', () => {
    const paper = parsePaperText('1. 题干一（ ） A. 甲 B. 乙 二、判断题 2. 题干二（ ） 【答案】对')
    expect(paper.sections.map(section => section.type)).toEqual(['choice', 'judge'])
    expect(paper.sections[1].questions[0].answer).toBe('对')
    expect(paper.sections[1].questions[0].type).toBe('judge')
  })

  it('括号小问 (1)(2) 在已有 1./2. 的卷子里不会被切成新题', () => {
    const paper = parsePaperText('一、简答题\n1. 阅读材料，回答问题\n(1) 第一问\n(2) 第二问\n2. 下一题')
    const questions = paper.sections.flatMap(section => section.questions)
    expect(questions.map(question => question.no)).toEqual([1, 2])
    expect(questions[0].stem).toContain('第一问')
  })

  it('整卷用 (1)(2) 编号时照样切题', () => {
    const paper = parsePaperText('(1) 题干一（ ）\nA. 甲 B. 乙\n(2) 题干二（ ）\nA. 丙 B. 丁')
    expect(paper.sections.flatMap(section => section.questions)).toHaveLength(2)
  })

  it('超过 24 字的大题标题照样识别，题干不被截断', () => {
    const title = '一、单项选择题（本大题共 20 小题，每小题 2 分，共 40 分。在每小题列出的四个备选项中只有一个是符合题目要求的）'
    const paper = parsePaperText(`${title}\n1. 下列属于淡水鱼的是（ ）\nA. 草鱼\nB. 鲤鱼\nC. 鳙鱼\nD. 鲢鱼`)
    expect(paper.sections).toHaveLength(1)
    expect(paper.sections[0].type).toBe('choice')
    expect(paper.sections[0].label).toContain('单项选择题')
    expect(paper.sections[0].questions).toHaveLength(1)
  })

  it('整卷压成一行时行内题号照样拆开（含答案/选项）', () => {
    const raw = '一、选择题 1. 题干一（ ） A. 甲 B. 乙 【答案】A 2. 题干二（ ） A. 丙 B. 丁 【答案】B'
    const paper = parsePaperText(raw, '导入试卷')
    const questions = paper.sections.flatMap(section => section.questions)
    expect(questions.map(question => question.no)).toEqual([1, 2])
    expect(questions[0].options).toEqual(['A. 甲', 'B. 乙'])
    expect(questions[0].answer).toBe('A')
    expect(questions[1].answer).toBe('B')
  })

  it('行解析一道题都认不出时，走题号顺延兜底（无选项/答案标记的压扁文本）', () => {
    const raw = '姓名：张三  1. 简述藻类在水体中的作用 2. 简述鱼类洄游的生态意义'
    const paper = parsePaperText(raw, '导入试卷')
    const questions = paper.sections.flatMap(section => section.questions)
    expect(questions.map(question => question.no)).toEqual([1, 2])
    expect(questions[0].stem).toContain('藻类在水体')
    expect(paper.report.strategy).toBe('number-scan')
  })

  it('顺延题号扫描只认连续递增，不把小数/年份当题号', () => {
    expect(splitByNumberSequence('测得 3.14 米，2024.5 年数据，误差 0.01。')).toEqual([])
    expect(splitByNumberSequence('1. 甲 2. 乙 3. 丙')).toEqual(['甲', '乙', '丙'])
  })

  it('认不出题号时返回空卷和诊断原因，不再伪造一道大简答题', () => {
    const paper = parsePaperText('这是一段随手粘贴的课堂笔记。\n没有任何题号。')
    expect(paper.sections).toHaveLength(0)
    expect(paper.report.strategy).toBe('empty')
    expect(paper.report.warnings[0]).toContain('没认出题号')
  })

  it('跨页断题 + 页眉页脚：版面还原后题干接得上、题号不丢', () => {
    const page1 = layoutPdfPageItems([
      item('水生生物学 期末考试试卷', 72, 800, 160),
      item('一、简答题', 72, 760, 70),
      item('1. 简述藻类在水体', 72, 720, 140),
    ], 842, 1, 595)
    const page2 = layoutPdfPageItems([
      item('水生生物学 期末考试试卷', 72, 800, 160),
      item('生态系统中的作用。', 72, 780, 120),
      item('2. 简述鱼类洄游', 72, 740, 130),
      item('第 2 页 共 2 页', 250, 40, 90),
    ], 842, 2, 595)
    const text = cleanPageFurniture([page1, page2]).map(entry => entry.text).join('\n')
    const paper = parsePaperText(text, '水生生物学 期末考试试卷')
    const questions = paper.sections.flatMap(section => section.questions)
    expect(questions.map(question => question.no)).toEqual([1, 2])
    expect(questions[0].stem).toContain('生态系统中的作用')
  })

  it('「本大题共 5 小题」这种说明行不会被当成题号', () => {
    const paper = parsePaperText('一、选择题\n本大题共 5 小题，每小题 2 分\n1. 题干一（ ）\nA. 甲 B. 乙')
    const questions = paper.sections.flatMap(section => section.questions)
    expect(questions).toHaveLength(1)
    expect(questions[0].stem).toBe('题干一( )')
  })

  it('答案表「1. A」回填到已有题目而不是再切一题', () => {
    const paper = parsePaperText('一、选择题\n1. 题干一（ ）\nA. 甲 B. 乙\n2. 题干二（ ）\nA. 丙 B. 丁\n1. A\n2. B')
    const questions = paper.sections.flatMap(section => section.questions)
    expect(questions).toHaveLength(2)
    expect(questions[0].answer).toBe('A')
    expect(questions[1].answer).toBe('B')
  })

  it('长选项被 PDF 折行（Tansley 掉到下一行）：续行并回上一个选项，不糊进题干', () => {
    const raw = [
      '一、单项选择题（每题 2 分）',
      '1．下列学者是（ ）',
      'A．Charles Elton B．Eugene Odum C．R. A. Lindeman D．A. G.',
      'Tansley',
      '2．下一题（ ）',
      'A. 甲 B. 乙',
    ].join('\n')
    const paper = parsePaperText(raw)
    const question = paper.sections[0].questions[0]
    expect(question.options).toHaveLength(4)
    expect(question.options[3]).toBe('D. A. G. Tansley')
    expect(question.stem).toBe('下列学者是( )')
  })

  it('「解析：」单独一行时不会吞掉下一行的题号', () => {
    const raw = '一、选择题\n1. 题干一（ ）\nA. 甲 B. 乙\n【答案】A\n解析：\n2. 题干二（ ）\nA. 丙 B. 丁'
    const paper = parsePaperText(raw)
    expect(paper.sections.flatMap(section => section.questions).map(question => question.no)).toEqual([1, 2])
  })

  it('中文题号「第一题」「第二题」与无冒号「答案 A」也能认', () => {
    const paper = parsePaperText('一、简答题\n第一题 简述藻类在水体中的作用\n答案 B\n第二题 简述鱼类洄游的意义')
    const questions = paper.sections.flatMap(section => section.questions)
    expect(questions.map(question => question.no)).toEqual([1, 2])
    expect(questions[0].answer).toBe('B')
  })

  it('小写选项字母 c. R. A. Lindeman 按顺序认成 C 选项', () => {
    const raw = '一、选择题\n1. 下列学者（ ）\nA. Charles Elton\nB. Eugene Odum\nc. R. A. Lindeman\nD. A. G. Tansley'
    const question = parsePaperText(raw).sections[0].questions[0]
    expect(question.options).toEqual(['A. Charles Elton', 'B. Eugene Odum', 'C. R. A. Lindeman', 'D. A. G. Tansley'])
  })

  it('粘贴文本里的页码行被丢掉，不粘到上一题选项里', () => {
    const raw = '一、选择题\n1. 题干一（ ）\nA. 甲 B. 乙\n第 2 页 共 3 页\n2. 题干二（ ）\nA. 丙 B. 丁\n答案：A'
    const questions = parsePaperText(raw).sections.flatMap(section => section.questions)
    expect(questions).toHaveLength(2)
    expect(questions[0].options[1]).toBe('B. 乙')
    expect(questions[1].answer).toBe('A')
  })

  it('题干本身以「A.」开头（单选项形态）不会被吞成空题干', () => {
    const paper = parsePaperText('一、选择题\n3、A.】误释B述\nA. 错 B. 鲢鱼')
    const question = paper.sections[0].questions[0]
    expect(question.no).toBe(3)
    expect(question.stem).toContain('A.】')
    expect(question.options).toEqual(['A. 错', 'B. 鲢鱼'])
  })

  it('换行后选项字母出现在行中间（Elton B. Eugene）：前半截并回上一选项，B 正常开新项', () => {
    const raw = '一、选择题\n1. 题干（ ）\nA. Charles\nElton B. Eugene Odum\nC. 丙\nD. 丁'
    const paper = parsePaperText(raw)
    const question = paper.sections[0].questions[0]
    expect(question.options).toEqual(['A. Charles Elton', 'B. Eugene Odum', 'C. 丙', 'D. 丁'])
  })
})

describe('paperText：真实 PDF 版面回归', () => {
  it('正文中间冒出来的校名卷头（仅出现一次）也会被洗掉，第一行卷名保留', () => {
    const pages: PageLine[][] = [[
      line(1, '《水域生态学》结课试卷'),
      line(1, '一、单项选择题'),
      line(1, '1. 题干一'),
      line(1, '华中农业大学 2024-2025 学年第一学期期末考试试卷'),
    ]]
    const cleaned = cleanPageFurniture(pages)
    expect(cleaned.map(entry => entry.text)).toEqual(['《水域生态学》结课试卷', '一、单项选择题', '1. 题干一'])
  })
})
describe('多选 / 不定项选择题', () => {
  it('多项选择题大题下题型为 multi，AB 答案完整保留', () => {
    const text = [
      '二、多项选择题（每题 2 分，共 6 分）',
      '1. 下列属于淡水鱼类的是（ ）',
      'A. 草鱼 B. 鲨鱼 C. 鲤鱼 D. 带鱼',
      '2. 下列属于水产养殖对象的是（ ）',
      'A. 对虾 B. 河蟹 C. 企鹅 D. 罗非鱼',
      '1. AB',
      '2. A、B、D',
    ].join('\n')
    const paper = parsePaperText(text)
    const questions = paper.sections[0].questions
    expect(paper.sections[0].type).toBe('multi')
    expect(questions.every(question => question.type === 'multi')).toBe(true)
    expect(questions[0].answer).toBe('AB')
    expect(questions[1].answer).toBe('A、B、D')
  })

  it('没有大题标题时答案多个字母自动归为 multi', () => {
    const paper = parsePaperText('1. 题干\nA. 甲 B. 乙 C. 丙\n答案：AC')
    expect(paper.sections[0].questions[0].type).toBe('multi')
  })
})

describe('OCR 多选/不定项出卷闭环加固', () => {
  it('答案表压成一行 1.AB 2.ACD 3.BD 也能回填并标成 multi', () => {
    const paper = parsePaperText([
      '二、多项选择题',
      '1. 下列属于淡水鱼类的是（ ）',
      'A. 草鱼 B. 鲨鱼 C. 鲤鱼 D. 带鱼',
      '2. 下列属于甲壳类的是（ ）',
      'A. 对虾 B. 河蟹 C. 企鹅 D. 罗非鱼',
      '3. 下列属于水产养殖对象的是（ ）',
      'A. 鳙鱼 B. 带鱼 C. 青鱼 D. 鲨鱼',
      '1.AB 2.A、C、D 3. B D',
    ].join('\n'))
    const questions = paper.sections[0].questions
    expect(questions.map(question => question.type)).toEqual(['multi', 'multi', 'multi'])
    expect(questions.map(question => question.answer)).toEqual(['AB', 'A、C、D', 'BD'])
  })

  it('答案表范围格式：1-5 A AB BCD C BD 逐题回填', () => {
    const paper = parsePaperText([
      '不定项选择题',
      '1. 题一（ ） A. 甲 B. 乙 C. 丙 D. 丁',
      '2. 题二（ ） A. 甲 B. 乙 C. 丙 D. 丁',
      '3. 题三（ ） A. 甲 B. 乙 C. 丙 D. 丁',
      '4. 题四（ ） A. 甲 B. 乙 C. 丙 D. 丁',
      '5. 题五（ ） A. 甲 B. 乙 C. 丙 D. 丁',
      '1-5 A AB BCD C BD',
    ].join('\n'))
    const questions = paper.sections[0].questions
    expect(questions.map(question => question.answer)).toEqual(['A', 'AB', 'BCD', 'C', 'BD'])
    expect(questions[1].type).toBe('multi')
    expect(questions[2].type).toBe('multi')
  })

  it('答案表范围压缩 1-5 ABCDA 按单字母逐题回填', () => {
    const paper = parsePaperText([
      '一、单项选择题',
      '1. 题一（ ） A. 甲 B. 乙',
      '2. 题二（ ） A. 甲 B. 乙',
      '3. 题三（ ） A. 甲 B. 乙',
      '4. 题四（ ） A. 甲 B. 乙',
      '5. 题五（ ） A. 甲 B. 乙',
      '1-5 ABCDA',
    ].join('\n'))
    expect(paper.sections[0].questions.map(question => question.answer)).toEqual(['A', 'B', 'C', 'D', 'A'])
  })
})

describe('8 个选项 A-H 全选答案', () => {
  it('ABCDEFGH 被完整识别为 multi', () => {
    const paper = parsePaperText('1. 八项全选（ ）\nA. 甲 B. 乙 C. 丙 D. 丁 E. 戊 F. 己 G. 庚 H. 辛\n答案：ABCDEFGH')
    expect(paper.sections[0].questions[0].type).toBe('multi')
    expect(paper.sections[0].questions[0].answer).toBe('ABCDEFGH')
  })
})
