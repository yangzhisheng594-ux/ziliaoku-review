import { describe, expect, it, vi } from 'vitest'
import { orderOcrLines } from './paperText'
import { parsePaperText, recognizeOcrLines } from './paperParser'

const box = (x: number, y: number, w: number, h: number) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]

describe('OCR 框版面还原（视觉排题）', () => {
  it('通栏标题 + 左右两栏：按 标题→左栏→右栏 的阅读顺序输出', () => {
    const lines = [
      { text: '2. 右栏第一题', box: box(330, 60, 260, 24) },
      { text: '1. 左栏第一题', box: box(10, 60, 280, 24) },
      { text: '期中测试卷', box: box(180, 10, 240, 30) },
      { text: 'A. 左一', box: box(10, 94, 120, 22) },
      { text: 'A. 右一', box: box(330, 94, 120, 22) },
      { text: 'B. 左二', box: box(10, 124, 120, 22) },
      { text: 'B. 右二', box: box(330, 124, 120, 22) },
    ]
    const ordered = orderOcrLines(lines).map(line => line.text)
    expect(ordered[0]).toBe('期中测试卷')
    expect(ordered.indexOf('1. 左栏第一题')).toBeLessThan(ordered.indexOf('2. 右栏第一题'))
    expect(ordered.indexOf('A. 左一')).toBeLessThan(ordered.indexOf('A. 右一'))
    expect(ordered.indexOf('B. 左二')).toBeLessThan(ordered.indexOf('B. 右二'))
  })

  it('安卓原生 OCR 桥（拆开下载的模型）通过 window.ZlkOcr.recognize 接入并带回坐标', async () => {
    vi.stubGlobal('window', {
      ZlkOcr: {
        recognize: async () => JSON.stringify({ lines: [
          { text: '1. 题干', box: box(10, 10, 200, 24), score: 0.9 },
          { text: 'A. 选项', box: box(10, 44, 120, 22), score: 0.8 },
        ] }),
      },
    })
    try {
      const lines = await recognizeOcrLines('data:image/png;base64,xx')
      expect(lines).toHaveLength(2)
      expect(lines?.[0].text).toBe('1. 题干')
      expect(lines?.[0].box).toHaveLength(4)
      expect(orderOcrLines(lines ?? []).map(line => line.text)).toEqual(['1. 题干', 'A. 选项'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('没有坐标框时退回原顺序，不瞎排', () => {
    const ordered = orderOcrLines([{ text: '一' }, { text: '二' }, { text: '三' }]).map(line => line.text)
    expect(ordered).toEqual(['一', '二', '三'])
  })
})

describe('试卷解析边界', () => {
  it('英文行尾连字符软换行合并（photo- / synthesis）', () => {
    const paper = parsePaperText('1. The process of photo-\nsynthesis is important.\nA. 甲\nB. 乙\n答案：A')
    const stem = paper.sections[0].questions[0].stem
    expect(stem).toContain('photosynthesis')
    expect(stem).not.toContain('photo-\n')
  })
})
describe('OCR 中文空格与安卓原生桥报错', () => {
  it('OCR 把中文/全角标点按字拆开时自动去空格', () => {
    const ordered = orderOcrLines([{ text: '下 列 哪 项 属 于 淡 水 鱼 ？' }]).map(line => line.text)
    expect(ordered).toEqual(['下列哪项属于淡水鱼？'])
  })

  it('安卓原生 OCR 返回 error 时抛出真实原因，不吞成「没认出来」', async () => {
    vi.stubGlobal('window', {
      ZlkOcr: { recognize: async () => JSON.stringify({ lines: [], error: '图片解码失败' }) },
    })
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 15)' })
    try {
      await expect(recognizeOcrLines('data:image/png;base64,xx')).rejects.toThrow('OCR 识别失败：图片解码失败')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
