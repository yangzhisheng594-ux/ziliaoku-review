/**
 * 全站确认框的调用入口：任何组件都能 `await askConfirm(...)`，不用层层传 prop。
 * 真正的 UI 在 components/ConfirmHost.tsx，App 挂一次即可。
 * 没有挂载宿主时退化成原生 confirm，保证逻辑不会卡死。
 */
export type AskConfirm = (title: string, body: string, confirmText?: string) => Promise<boolean>

let handler: AskConfirm | null = null

export function setConfirmHandler(next: AskConfirm | null) {
  handler = next
}

export function askConfirm(title: string, body: string, confirmText = '删除'): Promise<boolean> {
  if (handler) return handler(title, body, confirmText)
  // 没有宿主（还没挂载完 / 单测环境）时退回原生 confirm，保证调用方不会永远等下去
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    return Promise.resolve(window.confirm(`${title}\n\n${body}`))
  }
  return Promise.resolve(false)
}