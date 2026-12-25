/** B100：发布状态只由版本号推导，不再手写「待测」，避免升版漏改状态。 */
export const STABLE_VERSION = '1.0.43'

export function releaseStatusFor(version: string): '稳定版' | '待测' | '实验' {
  const normalized = (version || '').trim().replace(/^v/i, '')
  if (normalized.startsWith('4.')) return '实验'
  return normalized === STABLE_VERSION ? '稳定版' : '待测'
}