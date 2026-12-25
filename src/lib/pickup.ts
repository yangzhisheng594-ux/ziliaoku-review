/**
 * 取件码 / 身份码快捷入口（C6）。
 *
 * 只做一件事：按平台官方 App 的公开 deeplink（ACTION_VIEW + setPackage）跳过去，
 * 不读短信、通知、剪贴板、账号，也不申请任何新权限。链接与包名取自 QuickJump（MIT）
 * 的默认入口；平台改版后链接可能失效，所以允许用户在页面里覆盖成自定义 deeplink。
 */
import { openExternal } from './links'
import { readJson, removeKey, writeJson } from './safeStorage'

export type PickupCategory = 'code' | 'pending'
export type PickupChain = { pkg: string; uris: string[] }

export type PickupEntry = {
  key: string
  title: string
  subtitle: string
  appName: string
  category: PickupCategory
  chains: PickupChain[]
  openAppPkgs: string[]
  webUri?: string
}

export type PickupPayload = {
  chains: PickupChain[]
  apps: string[]
  web?: string
}

export type PickupLaunchResult = 'link' | 'app' | 'web' | 'desktop' | 'fail'

export const PICKUP_CUSTOM_KEY = 'ziliaoku-pickup-links-v1'
export const PICKUP_MAX_CUSTOM_LINKS = 10
const MAX_LINK_LENGTH = 2048
const BLOCKED_SCHEMES = new Set(['javascript', 'file', 'content', 'intent', 'about', 'data', 'vbscript', 'android.resource'])

const PKG_CAINIAO = 'com.cainiao.wireless'
const PKG_TAOBAO = 'com.taobao.taobao'
const PKG_PDD = 'com.xunmeng.pinduoduo'
const PKG_DOUYIN = 'com.ss.android.ugc.aweme'
const PKG_DOUYIN_LITE = 'com.ss.android.ugc.aweme.lite'
const PKG_JD = 'com.jingdong.app.mall'

/** 与 QuickJump 默认入口一致；平台更新后失效可由用户在「自定义链接」里覆盖。 */
export const PICKUP_ENTRIES: PickupEntry[] = [
  {
    key: 'cainiao',
    title: '菜鸟身份码',
    subtitle: '菜鸟驿站亮码取件',
    appName: '菜鸟',
    category: 'code',
    chains: [{
      pkg: PKG_CAINIAO,
      uris: ['cainiao://desktop/station_code', 'cainiao://client.main'],
    }],
    openAppPkgs: [PKG_CAINIAO],
    webUri: 'https://market.m.taobao.com/app/cn-yz/multi-activity/authCode.html?bizEntry=ALIPAY_GUOGUO',
  },
  {
    key: 'taobao',
    title: '淘宝身份码',
    subtitle: '淘宝取件码与身份码',
    appName: '淘宝',
    category: 'code',
    chains: [{
      pkg: PKG_TAOBAO,
      uris: [
        'taobao://m.taobao.com/tbopen/index.html?h5Url=https%3A%2F%2Fpages-fast.m.taobao.com%2Fwow%2Fz%2Funiapp%2F1011717%2Flast-mile-fe%2Fend-collect-platform%2Fidentity-code%3Fx-ssr%3Dtrue',
        'tbopen://m.taobao.com/tbopen/index.html?h5Url=https%3A%2F%2Fpages-fast.m.taobao.com%2Fwow%2Fz%2Funiapp%2F1011717%2Flast-mile-fe%2Fend-collect-platform%2Fidentity-code%3Fx-ssr%3Dtrue',
      ],
    }],
    openAppPkgs: [PKG_TAOBAO],
    webUri: 'https://pages-fast.m.taobao.com/wow/z/uniapp/1011717/last-mile-fe/end-collect-platform/identity-code?x-ssr=true',
  },
  {
    key: 'pdd',
    title: '拼多多身份码',
    subtitle: '多多买菜 / 驿站身份码',
    appName: '拼多多',
    category: 'code',
    chains: [{
      pkg: PKG_PDD,
      uris: [
        'pinduoduo://com.xunmeng.pinduoduo/mdkd/package?tab=ID_CODE&entry_source=11&refer_page_name=login&refer_page_sn=10169',
        'pinduoduo://com.xunmeng.pinduoduo/mdkd/package?tab=ID_CODE&entry_source=11',
        'pinduoduo://com.xunmeng.pinduoduo/mdkd/package',
      ],
    }],
    openAppPkgs: [PKG_PDD],
    webUri: 'https://m.pinduoduo.net/mdkd/package?entry_source=18&extra_params=from_wx_jump%3D1&p_channel=0',
  },
  {
    key: 'express',
    title: '淘宝待取快递',
    subtitle: '淘宝里的待取快递列表',
    appName: '淘宝',
    category: 'pending',
    chains: [{
      pkg: PKG_TAOBAO,
      uris: [
        'taobao://m.taobao.com/tbopen/index.html?h5Url=https%3A%2F%2Fpages-fast.m.taobao.com%2Fwow%2Fz%2Funiapp%2F1100333%2Flast-mile-fe%2Fm-end-school-tab%2Fhome',
        'tbopen://m.taobao.com/tbopen/index.html?h5Url=https%3A%2F%2Fpages-fast.m.taobao.com%2Fwow%2Fz%2Funiapp%2F1100333%2Flast-mile-fe%2Fm-end-school-tab%2Fhome',
      ],
    }],
    openAppPkgs: [PKG_TAOBAO],
    webUri: 'https://pages-fast.m.taobao.com/wow/z/uniapp/1100333/last-mile-fe/m-end-school-tab/home',
  },
  {
    key: 'pdd_pending',
    title: '拼多多待取快递',
    subtitle: '拼多多里的待取快递列表',
    appName: '拼多多',
    category: 'pending',
    chains: [{
      pkg: PKG_PDD,
      uris: ['pinduoduo://com.xunmeng.pinduoduo/mdkd/package'],
    }],
    openAppPkgs: [PKG_PDD],
    webUri: 'https://m.pinduoduo.net/mdkd/package?entry_source=18&extra_params=from_wx_jump%3D1&p_channel=0',
  },
  {
    key: 'douyin',
    title: '抖音待取快递',
    subtitle: '抖音订单与取件码（含极速版）',
    appName: '抖音',
    category: 'pending',
    chains: [
      { pkg: PKG_DOUYIN, uris: ['snssdk1128://ecom_order_list', 'snssdk1128://wallet'] },
      { pkg: PKG_DOUYIN_LITE, uris: ['snssdk2329://ecom_order_list', 'snssdk2329://wallet'] },
    ],
    openAppPkgs: [PKG_DOUYIN, PKG_DOUYIN_LITE],
  },
  {
    key: 'jd',
    title: '京东待取快递',
    subtitle: '京东订单与取件码',
    appName: '京东',
    category: 'pending',
    chains: [{
      pkg: PKG_JD,
      uris: ['openjd://virtual?params=%7B%22category%22%3A%22jump%22%2C%22des%22%3A%22orderlist%22%7D'],
    }],
    openAppPkgs: [PKG_JD],
    webUri: 'https://order.jd.com/center/list.action',
  },
]

export function pickupEntry(key: string): PickupEntry | undefined {
  return PICKUP_ENTRIES.find(entry => entry.key === key)
}

/** 状态查询需要检查的全部包名（去重）。 */
export function allPickupPackages(): string[] {
  const packages = new Set<string>()
  for (const entry of PICKUP_ENTRIES) {
    for (const chain of entry.chains) packages.add(chain.pkg)
    for (const pkg of entry.openAppPkgs) packages.add(pkg)
  }
  return [...packages]
}

/** 只放行普通的应用 deep link / http(s)；脚本、本地文件、Intent 拼接一律拒绝。 */
export function isSafePickupLink(raw: string): boolean {
  const value = (raw || '').trim()
  if (!value || value.length > MAX_LINK_LENGTH) return false
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(value)
  if (!match) return false
  return !BLOCKED_SCHEMES.has(match[1].toLowerCase())
}

/** 当前入口实际生效的自定义链接（已过滤非法行并限条数）。 */
export function customLinksFor(entryKey: string, custom: Record<string, string[]> | null | undefined): string[] {
  const lines = custom?.[entryKey]
  if (!Array.isArray(lines)) return []
  return lines.filter(line => typeof line === 'string' && isSafePickupLink(line)).slice(0, PICKUP_MAX_CUSTOM_LINKS)
}

/** 把用户粘贴的多行文本拆成链接；返回非法行方便界面提示，不静默吞掉。 */
export function parseCustomLinkLines(text: string): { links: string[]; invalid: string[] } {
  const links: string[] = []
  const invalid: string[] = []
  for (const raw of (text || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (isSafePickupLink(line)) links.push(line)
    else invalid.push(line)
  }
  return { links: links.slice(0, PICKUP_MAX_CUSTOM_LINKS), invalid }
}

export function sanitizeCustomLinks(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const source = raw as Record<string, unknown>
  const result: Record<string, string[]> = {}
  for (const entry of PICKUP_ENTRIES) {
    const value = source[entry.key]
    if (!Array.isArray(value)) continue
    const links = value.filter((item): item is string => typeof item === 'string' && isSafePickupLink(item)).slice(0, PICKUP_MAX_CUSTOM_LINKS)
    if (links.length) result[entry.key] = [...new Set(links)]
  }
  return result
}

export function loadPickupCustomLinks(): Record<string, string[]> {
  return sanitizeCustomLinks(readJson<unknown>(PICKUP_CUSTOM_KEY, {}))
}

export function savePickupCustomLinks(custom: Record<string, string[]>): boolean {
  const clean = sanitizeCustomLinks(custom)
  if (Object.keys(clean).length === 0) {
    // 全清空 = 恢复默认：删掉存储键，不把空数组留在本地
    removeKey(PICKUP_CUSTOM_KEY)
    return true
  }
  return writeJson(PICKUP_CUSTOM_KEY, clean)
}

/** 自定义链接与内置链接按顺序合并：自定义优先，去重后交给原生逐条尝试。 */
export function buildPickupPayload(entry: PickupEntry, customUris: string[] = []): PickupPayload {
  const custom = customUris.filter(uri => isSafePickupLink(uri))
  const chains = entry.chains.map((chain, index) => ({
    pkg: chain.pkg,
    uris: index === 0 ? [...new Set([...custom, ...chain.uris])] : [...chain.uris],
  }))
  const web = entry.webUri && /^https?:\/\//i.test(entry.webUri) ? entry.webUri : undefined
  return { chains, apps: [...new Set(entry.openAppPkgs)], web }
}

type PickupBridge = {
  open: (payload: string) => string
  status?: (pkgsJson: string) => string
}

function pickupBridge(): PickupBridge | null {
  const bridge = (window as unknown as { ZlkPickup?: Partial<PickupBridge> }).ZlkPickup
  return bridge && typeof bridge.open === 'function' ? bridge as PickupBridge : null
}

export function pickupBridgeAvailable(): boolean {
  return Boolean(pickupBridge())
}

/** 原生桥查询各平台是否已安装；桌面端或桥异常返回 null（界面不显示安装状态）。 */
export function readPickupInstalled(): Record<string, boolean> | null {
  const bridge = pickupBridge()
  if (!bridge || typeof bridge.status !== 'function') return null
  try {
    const parsed = JSON.parse(bridge.status(JSON.stringify(allPickupPackages()))) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const result: Record<string, boolean> = {}
    for (const [pkg, value] of Object.entries(parsed as Record<string, unknown>)) result[pkg] = value === true
    return result
  } catch {
    return null
  }
}

/** 打开一个取件入口：安卓走 ZlkPickup 链式回退；桌面端没有 App，用网页兜底。 */
export function launchPickup(entry: PickupEntry, customUris: string[] = []): PickupLaunchResult {
  const bridge = pickupBridge()
  if (bridge) {
    try {
      const result = bridge.open(JSON.stringify(buildPickupPayload(entry, customUris)))
      return result === 'link' || result === 'app' || result === 'web' ? result : 'fail'
    } catch {
      return 'fail'
    }
  }
  if (entry.webUri && openExternal(entry.webUri)) return 'desktop'
  return 'fail'
}

/** 入口的安装状态：任一关联 App 已安装即算已安装；全部未安装才算缺。 */
export function entryInstallState(entry: PickupEntry, installed: Record<string, boolean> | null): 'ready' | 'missing' | 'unknown' {
  if (!installed) return 'unknown'
  const packages = [...new Set([...entry.chains.map(chain => chain.pkg), ...entry.openAppPkgs])]
  const known = packages.filter(pkg => typeof installed[pkg] === 'boolean')
  if (!known.length) return 'unknown'
  if (known.some(pkg => installed[pkg])) return 'ready'
  return known.length === packages.length ? 'missing' : 'unknown'
}