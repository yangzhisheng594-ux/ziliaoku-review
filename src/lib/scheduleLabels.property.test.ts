import { describe, expect, it } from 'vitest'
import { formatDayTitle, formatWeekLabel } from './scheduleLabels'
import { forAll, intBetween } from './propertyTestUtils'

/**
 * 课表文案的属性测试——用户为这两行字返工过三次，规则必须钉死：
 * 1. 本周不写「非本周」，其他周必须写，且括号在前、周次紧随；
 * 2. 节数为 0 时不出现「0节」；
 * 3. 日期只输出 YYYY/MM/DD，非法日期一律空串（让界面退回第 N 周）。
 */
describe('课表周次文案：属性不变量', () => {
  it('本周无前缀，非本周有前缀，周次永远只有一处', () => {
    forAll(1113, 300, rng => ({ week: intBetween(rng, 1, 30), current: intBetween(rng, 1, 30), days: intBetween(rng, 0, 12) }), ({ week, current, days }) => {
      const label = formatWeekLabel(week, current, days)
      if (week === current) expect(label.startsWith('（非本周）')).toBe(false)
      else expect(label.startsWith('（非本周）')).toBe(true)
      expect(label.match(/第/g)?.length).toBe(1)
      expect(label.match(/（非本周）/g)?.length ?? 0).toBe(week === current ? 0 : 1)
      expect(label).toContain(`第${week}周`)
      if (days > 0) expect(label.endsWith(` ${days}节`)).toBe(true)
      else expect(label.includes('节')).toBe(false)
    })
  })

  it('非法周次退到 1，不出现 NaN / 0 / 负数', () => {
    for (const week of [0, -3, 1.7, Number.NaN, Number.POSITIVE_INFINITY]) {
      const label = formatWeekLabel(week, 5)
      expect(label).not.toMatch(/NaN|Infinity|-|第0周/)
      expect(label).toMatch(/第[1-9]\d*周/)
    }
  })

  it('日期标题只出 YYYY/MM/DD，且和原日期对得上', () => {
    forAll(2612, 200, rng => {
      const year = intBetween(rng, 2000, 2099)
      const month = intBetween(rng, 1, 12)
      const day = intBetween(rng, 1, 28)
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }, iso => {
      const title = formatDayTitle(iso)
      expect(title).toMatch(/^\d{4}\/\d{2}\/\d{2}$/)
      expect(title.replace(/\//g, '-')).toBe(iso)
    })
  })

  it('不存在的日期、乱写的日期都返回空串', () => {
    for (const value of ['', '2026-02-30', '2026-13-01', '26-12-15', '2026/12/15', '2026-1-5', 'abc']) {
      expect(formatDayTitle(value)).toBe('')
    }
  })
})