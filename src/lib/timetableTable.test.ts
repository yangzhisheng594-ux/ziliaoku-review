import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import {
  courseTableTemplateCsv, parseCourseTableFile, parseCourseTableRows, parseDelimited, parseXlsxRows,
} from './timetableTable'

describe('课表表格导入（A5）', () => {
  it('CSV 模板直接能导入：列序、中文星期、节次区间、周次、教室、老师都认', async () => {
    const rows = parseDelimited(courseTableTemplateCsv())
    const result = parseCourseTableRows(rows)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.blocks).toHaveLength(3)
    expect(result.skipped).toBe(0)
    expect(result.blocks[0]).toMatchObject({
      name: '高等数学', weekday: 1, startSlot: 1, endSlot: 2, weeks: '1-16', room: '一教101', teacher: '张老师',
    })
    expect(result.blocks[1]).toMatchObject({ name: '大学英语', weekday: 3, startSlot: 3, endSlot: 4 })
  })

  it('表头顺序打乱、别名、合并节次列、阿拉伯数字星期都支持；坏行跳过并计数', () => {
    const rows = [
      ['备注', '教师', '地点', '周次', '节次', '星期几', '课程名称'],
      ['必修', '李老师', '教二', '1-8', '第3-4节', '3', '线性代数'],
      ['', '', '', '', '5-6', '星期天', '体育'],
      ['坏行', '', '', '乱写', '1-2', '周一', '坏周次'],
      ['坏行2', '', '', '1-8', '1-99', '周一', '坏节次'],
      ['缺名', '', '', '1-8', '1-2', '8', ''],
    ]
    const result = parseCourseTableRows(rows)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.blocks).toHaveLength(2)
    expect(result.blocks[0]).toMatchObject({ name: '线性代数', weekday: 3, startSlot: 3, endSlot: 4, weeks: '1-8', room: '教二', teacher: '李老师' })
    expect(result.blocks[1]).toMatchObject({ name: '体育', weekday: 7, startSlot: 5, endSlot: 6, weeks: '' })
    expect(result.skipped).toBe(3)
  })

  it('没有表头或全坏时返回可读错误', () => {
    expect(parseCourseTableRows([])).toEqual({ ok: false, error: expect.stringContaining('空') })
    expect(parseCourseTableRows([['高数', '1-2']])).toEqual({ ok: false, error: expect.stringContaining('表头') })
    expect(parseCourseTableRows([['课程名', '星期', '开始节', '结束节'], ['高数', '乱写', '1', '2']])).toEqual({ ok: false, error: expect.stringContaining('无法识别') })
  })

  it('CSV 支持引号、引号内逗号/换行和 BOM；TSV 自动识别', () => {
    const rows = parseDelimited('\uFEFF课程名,星期,节次,周次\r\n"高数,上",周一,"1-2","1-16"\r\n"含\n换行",周二,3,1-8\r\n')
    expect(rows[1][0]).toBe('高数,上')
    expect(rows[2][0]).toBe('含\n换行')
    expect(parseDelimited('课程名\t星期\t节次\n高数\t周一\t1-2')[1]).toEqual(['高数', '周一', '1-2'])
  })

  it('xlsx 第一张表能读 sharedStrings 和 inlineStr', async () => {
    const zip = new JSZip()
    zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="课表" sheetId="1" r:id="rId1"/></sheets></workbook>')
    zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet2.xml"/></Relationships>')
    zip.file('xl/sharedStrings.xml', '<sst><si><t>课程名</t></si><si><r><t>高</t></r><r><t>等数学</t></r></si><si><t>星期</t></si><si><t>节次</t></si><si><t>周次</t></si></sst>')
    zip.file('xl/worksheets/sheet2.xml', [
      '<worksheet><sheetData>',
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>2</v></c><c r="C1" t="s"><v>3</v></c><c r="D1" t="s"><v>4</v></c></row>',
      '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="inlineStr"><is><t>周一</t></is></c><c r="C2"><v>1-2</v></c><c r="D2" t="inlineStr"><is><t>1-16</t></is></c></row>',
      '</sheetData></worksheet>',
    ].join(''))
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    const rows = await parseXlsxRows(bytes)
    expect(rows[0]).toEqual(['课程名', '星期', '节次', '周次'])
    const result = parseCourseTableRows(rows)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.blocks[0]).toMatchObject({ name: '高等数学', weekday: 1, startSlot: 1, endSlot: 2, weeks: '1-16' })
  })

  it('parseCourseTableFile 按后缀分流并拒绝不支持格式', async () => {
    const ok = await parseCourseTableFile({
      name: '课表.csv', size: 10, arrayBuffer: async () => new ArrayBuffer(0), text: async () => courseTableTemplateCsv(),
    })
    expect(ok.ok).toBe(true)
    const failed = await parseCourseTableFile({
      name: '课表.xls', size: 1, arrayBuffer: async () => new ArrayBuffer(1), text: async () => 'x',
    })
    expect(failed).toEqual({ ok: false, error: expect.stringContaining('.xlsx') })
  })
})