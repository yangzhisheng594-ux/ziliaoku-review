/**
 * 站外链接统一放这里，避免散落在组件里。
 * 总网盘地址走 VITE_NETDISK_URL；没配就留空，界面不显示假链接（B082：以前占位成百度首页）。
 */
export const NETDISK_URL = ((import.meta.env.VITE_NETDISK_URL as string | undefined) ?? '').trim()

/** 是不是一条真正能打开资料的有效网盘链接：裸百度首页/占位域名一律当没填。 */
export function validNetdiskUrl(raw: string): string {
  const value = (raw || '').trim()
  if (!/^https?:\/\//i.test(value)) return ''
  try {
    const url = new URL(value)
    if (/^(www\.)?pan\.baidu\.com$/i.test(url.hostname)) {
      const path = url.pathname.replace(/\/+$/, '')
      if (!path || path === '/s' || (!path.startsWith('/s/') && !url.searchParams.has('surl'))) return ''
    }
    if (url.hostname === 'pan.baidu.com' && url.pathname === '/') return ''
    return value
  } catch { return '' }
}

type OpenLinkHost = { open?: (url: string) => boolean }

/**
 * 打开站外链接。安卓走原生桥用系统浏览器开，**绝不**退化成 location.href：
 * 在 WebView 里把当前页导航走，用户按返回键会把整个 App 退掉，看着就像闪退。
 * 桌面端没有这个桥时退回新窗口；打不开就返回 false，由调用方自己给提示。
 */
export function openExternal(url: string): boolean {
  if (!url) return false
  const bridge = (window as unknown as { ZlkOpenLink?: OpenLinkHost }).ZlkOpenLink
  if (bridge && typeof bridge.open === 'function') {
    try {
      if (bridge.open(url)) return true
    } catch { /* 落到下面的新窗口 */ }
  }
  try {
    const opened = window.open(url, '_blank', 'noopener,noreferrer')
    if (opened) return true
  } catch { /* 忽略：交给调用方提示 */ }
  return false
}
