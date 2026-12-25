/**
 * 课表顶部两行文案的唯一实现。
 *
 * 为什么单独拎出来：这两行被用户来回挑过三次——「非本周」要放括号里、放周次前面，
 * 本周又必须不显示前缀；同时左上角日期必须是 YYYY/MM/DD。散在组件里改一次忘一处，
 * 现在只有这一份实现，属性测试直接钉死。
 */

/** 「（非本周）第17周 5节」；本周不写前缀。非法周次按 1 处理，节数 0 就不写。 */
export function formatWeekLabel(week: number, currentWeek: number, dayCount = 0): string {
  const safeWeek = Number.isFinite(week) ? Math.max(1, Math.floor(week)) : 1
  const prefix = safeWeek === currentWeek ? '' : '（非本周）'
  const count = Number.isFinite(dayCount) && dayCount > 0 ? ` ${Math.floor(dayCount)}节` : ''
  return `${prefix}第${safeWeek}周${count}`
}

/** ISO 日期 → 2026/12/15；非法或空串返回 ''，交给调用方退回「第 N 周」 */
export function formatDayTitle(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!match) return ''
  const date = new Date(`${isoDate}T00:00:00`)
  if (Number.isNaN(date.getTime())) return ''
  // 2 月 30 日这种会被 Date 自动进位，必须回读三个字段确认没被改
  if (date.getFullYear() !== Number(match[1]) || date.getMonth() + 1 !== Number(match[2]) || date.getDate() !== Number(match[3])) return ''
  return `${match[1]}/${match[2]}/${match[3]}`
}