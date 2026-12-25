/**
 * 应用内更新：检查 GitHub Release，下载 APK，交给安卓系统安装器。
 *
 * 不依赖 Tauri updater 插件：安卓端的安装必须走原生 DownloadManager + FileProvider，
 * 这里用最小桥接完成，不引入额外签名密钥和远端更新服务器。
 * 桌面端目前只打开 GitHub Release 页面，安卓端可完整下载并安装。
 */
export type ReleaseAsset = {
  name: string
  url: string
  size: number
  sha256: string
}

export type UpdateRelease = {
  version: string
  notes: string
  releaseUrl: string
  apk: ReleaseAsset | null
  /** Release 正文里的「最低支持版本」；低于它必须更新才能继续使用 */
  minSupportedVersion?: string
  /** Release 正文里的「崩溃上报地址」（飞书机器人 webhook）；未配置时崩溃只进本机队列 */
  crashWebhook?: string
}

export type UpdateCheck = {
  release: UpdateRelease | null
  hasUpdate: boolean
  forced: boolean
  minSupportedVersion: string
  error: string
}

// 源码仓库已转私有，release 资产只在公开分发仓库里出现；
// 私有仓库的 releases API 对匿名请求返回 404，所以这里必须指向分发仓库。
// 1.0.x 公开稳定版只看 /releases/latest（不含预发布）；1.1.x 测试线看 releases 列表，
// 这样预发布也能触发强更，而不会把待测包推给 1.0.86 的普通用户。
const REPO = 'yangzhisheng594-ux/ziliaoku-release'
const STABLE_API = `https://api.github.com/repos/${REPO}/releases/latest`
const PRERELEASE_API = `https://api.github.com/repos/${REPO}/releases?per_page=30`
const PRERELEASE_FLOOR = '1.1.0'
const CACHE_KEY = 'zlk.update.latest.v2'
const CACHE_TTL = 24 * 60 * 60 * 1000

type ApiRelease = {
  tag_name?: string
  body?: string
  html_url?: string
  draft?: boolean
  assets?: Array<{ name?: string; browser_download_url?: string; size?: number; digest?: string }>
}

export function compareVersions(a: string, b: string): number {
  const clean = (value: string) => value.trim().replace(/^v/i, '').split(/[.+-]/).map(item => Number.parseInt(item, 10) || 0)
  const left = clean(a)
  const right = clean(b)
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

function normalizeVersion(tag: string): string {
  return tag.trim().replace(/^v/i, '')
}

function digestOf(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return ''
  return value.trim().toLowerCase().replace(/^sha256:/, '')
}

const MIN_SUPPORTED_LINE = /^(?:min-supported-version|最低支持版本|最低可用版本)\s*[:：]\s*v?(\d+(?:\.\d+){1,3})\s*$/i
const CRASH_WEBHOOK_LINE = /^(?:crash-webhook|崩溃上报地址)\s*[:：]\s*(https:\/\/\S+)\s*$/i

/**
 * 从 Release 正文里取机器可读的配置行，取完从展示文案里剔掉：
 *   最低支持版本: 1.1.29
 *   崩溃上报地址: https://open.feishu.cn/open-apis/bot/v2/hook/xxx
 * 没有这两行就当作普通发布：不强制更新、不上报崩溃。
 */
export function parseReleaseManifest(body: string): { notes: string; minSupportedVersion: string; crashWebhook: string } {
  const notes: string[] = []
  let minSupportedVersion = ''
  let crashWebhook = ''
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim()
    const min = MIN_SUPPORTED_LINE.exec(line)
    if (min) { minSupportedVersion = min[1]; continue }
    const hook = CRASH_WEBHOOK_LINE.exec(line)
    if (hook) { crashWebhook = hook[1]; continue }
    notes.push(raw)
  }
  return { notes: notes.join('\n').trim(), minSupportedVersion, crashWebhook }
}

export function isForcedUpdate(currentVersion: string, minSupportedVersion: string | undefined): boolean {
  if (!minSupportedVersion) return false
  return compareVersions(currentVersion, minSupportedVersion) < 0
}

export function releaseChannel(currentVersion: string): 'stable' | 'prerelease' {
  return compareVersions(currentVersion, PRERELEASE_FLOOR) >= 0 ? 'prerelease' : 'stable'
}

function toUpdateRelease(data: ApiRelease): UpdateRelease | null {
  if (!data.tag_name) return null
  const manifest = parseReleaseManifest(data.body ?? '')
  const apkAsset = data.assets?.find(asset => /\.apk$/i.test(asset.name ?? ''))
  return {
    version: normalizeVersion(data.tag_name),
    notes: manifest.notes,
    releaseUrl: data.html_url ?? `https://github.com/${REPO}/releases`,
    apk: apkAsset?.browser_download_url
      ? {
          name: apkAsset.name ?? 'update.apk',
          url: apkAsset.browser_download_url,
          size: apkAsset.size ?? 0,
          sha256: digestOf(apkAsset.digest),
        }
      : null,
    minSupportedVersion: manifest.minSupportedVersion,
    crashWebhook: manifest.crashWebhook,
  }
}

/** 从 releases 列表里取版本号最高的一条（忽略草稿；预发布也可参与）。 */
export function pickLatestRelease(list: ApiRelease[]): UpdateRelease | null {
  let best: UpdateRelease | null = null
  for (const item of list) {
    if (item.draft) continue
    const release = toUpdateRelease(item)
    if (!release) continue
    if (!best || compareVersions(release.version, best.version) > 0) best = release
  }
  return best
}

async function requestLatestRelease(currentVersion: string): Promise<UpdateRelease | null> {
  // 弱网下 fetch 拿到响应头后 body 也可能迟迟不收尾；超时必须覆盖到 .json() 读完。
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const url = releaseChannel(currentVersion) === 'prerelease' ? PRERELEASE_API : STABLE_API
    const response = await fetch(url, { headers: { Accept: 'application/vnd.github+json' }, signal: controller.signal })
    if (!response.ok) return null
    const data = await response.json() as ApiRelease | ApiRelease[]
    return Array.isArray(data) ? pickLatestRelease(data) : toUpdateRelease(data)
  } finally {
    clearTimeout(timeout)
  }
}

function currentAppVersion(): string {
  return typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0'
}

export async function fetchLatestRelease(currentVersion = currentAppVersion()): Promise<UpdateRelease | null> {
  try {
    const release = await requestLatestRelease(currentVersion)
    if (release) localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), release }))
    return release
  } catch {
    return null
  }
}

export function cachedRelease(): UpdateRelease | null {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as { at?: number; release?: UpdateRelease } | null
    if (!cached?.release || !cached.at) return null
    // 缓存过期就当没有：面板不能一直把 24 小时前的版本号当「GitHub 最新」
    if (Date.now() - cached.at > CACHE_TTL) return null
    return cached.release
  } catch {
    return null
  }
}

/** 启动时静默检查一次，24 小时内不重复请求；失败不影响主流程。 */
export async function refreshUpdateCache(currentVersion = currentAppVersion()): Promise<UpdateRelease | null> {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as { at?: number; release?: UpdateRelease } | null
    if (cached?.release && cached.at && Date.now() - cached.at < CACHE_TTL) return cached.release
    const release = await fetchLatestRelease(currentVersion)
    if (!release) return null
    if (compareVersions(release.version, currentVersion) > 0 && !release.apk) return release
    return release
  } catch {
    return null
  }
}

export async function checkForUpdate(currentVersion = currentAppVersion()): Promise<UpdateCheck> {
  const release = await fetchLatestRelease(currentVersion)
  if (!release) return { release: null, hasUpdate: false, forced: false, minSupportedVersion: '', error: '暂时无法获取版本信息' }
  const minSupportedVersion = release.minSupportedVersion ?? ''
  return {
    release,
    hasUpdate: compareVersions(release.version, currentVersion) > 0,
    forced: isForcedUpdate(currentVersion, minSupportedVersion),
    minSupportedVersion,
    error: '',
  }
}

export type ForceCheck = {
  forced: boolean
  minSupportedVersion: string
  release: UpdateRelease | null
  hasUpdate: boolean
}

/**
 * 启动时的强制更新检查：联网失败（离线/超时）就不拦，保证离线可用；
 * 拿到 Release 且当前版本低于「最低支持版本」才返回 forced。
 */
export async function checkForceUpdate(currentVersion = currentAppVersion()): Promise<ForceCheck> {
  const cached = cachedRelease()
  const fresh = await fetchLatestRelease(currentVersion)
  const release = fresh ?? cached
  // 只用这次联网成功拿到的配置判断强更：离线时即使 24 小时缓存里写了更高门槛，也不能拦住离线使用。
  const minSupportedVersion = fresh?.minSupportedVersion ?? ''
  return {
    forced: isForcedUpdate(currentVersion, minSupportedVersion),
    minSupportedVersion,
    release,
    hasUpdate: Boolean(release && compareVersions(release.version, currentVersion) > 0),
  }
}

export type NativeUpdateBridge = {
  download?: (url: string, version: string) => string
  progress?: (id: string) => string
  verify?: (id: string, sha256: string) => string
  install?: (id: string) => string
  canInstall?: () => string
  openInstallSettings?: () => void
  cancel?: (id: string) => void
  exitApp?: () => void
}

export function nativeUpdateBridge(): NativeUpdateBridge | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { ZlkUpdate?: NativeUpdateBridge }).ZlkUpdate ?? null
}

/** 强制更新页的「退出应用」：安卓走原生桥，桌面关主窗口（主窗口关闭即整体退出）。 */
export function exitApp(): void {
  try {
    const bridge = nativeUpdateBridge()
    if (bridge?.exitApp) { bridge.exitApp(); return }
  } catch { /* 落到桌面/浏览器路径 */ }
  void import('@tauri-apps/api/window')
    .then(({ getCurrentWindow }) => getCurrentWindow().close())
    .catch(() => { try { window.close() } catch { /* 浏览器里关不掉就算了 */ } })
}
