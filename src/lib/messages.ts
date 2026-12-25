/**
 * 通知：先存本机。1.0 只有团队欢迎通知，发布与私信都还没开发。
 * 字段按 2.0 云端接口留好，后面换数据源不用改界面。
 */
import { readJson, writeJson } from './safeStorage'

export type Notice = {
  id: string
  title: string
  body: string
  at: number
  read: boolean
  from: string
}

const NOTICE_KEY = 'ziliaoku-notices-v1'

const WELCOME: Notice = {
  id: 'welcome',
  title: '欢迎使用资料库',
  body: `你好，华农的同学。

欢迎来到这里。课件、真题、课堂录音，都可以安安静静地放在一个地方。不用注册，不用联网，打开就能用。

愿你少花一点时间找资料，多留一点时间给学习本身。在狮山下的每一天，都学得踏实、过得自在。

友友校园 · 狮山百事通团队`,
  at: new Date('2026-12-11T09:00:00+08:00').getTime(),
  read: false,
  from: '友友校园 · 狮山百事通团队',
}

const read = (): Notice[] => {
  // 以前解析失败只 return [WELCOME]，坏数据留在盘里，之后每次进来都只剩一条欢迎语。
  // 现在解析不出来就重建，至少不会再丢新通知。
  const raw = readJson<Notice[] | null>(NOTICE_KEY, null)
  if (!Array.isArray(raw) || raw.length === 0) {
    writeJson(NOTICE_KEY, [WELCOME])
    return [WELCOME]
  }
  return raw.filter(item => item && typeof item.id === 'string')
}

/** 老安装里存的是旧欢迎语，这里原地换成新版，已读状态保留。 */
export const loadNotices = (): Notice[] => {
  const list = read()
  const old = list.find(item => item.id === WELCOME.id)
  const fresh = old ? { ...WELCOME, at: old.at, read: old.read } : WELCOME
  return [fresh, ...list.filter(item => item.id !== WELCOME.id)]
}

export const markNoticeRead = (id: string) => {
  writeJson(NOTICE_KEY, loadNotices().map(item => item.id === id ? { ...item, read: true } : item))
}

export const markAllNoticesRead = () => {
  writeJson(NOTICE_KEY, loadNotices().map(item => ({ ...item, read: true })))
}

export const unreadCount = () => loadNotices().filter(item => !item.read).length
