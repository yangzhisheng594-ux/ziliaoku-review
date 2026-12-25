/**
 * A/B 按需包下载器。
 *
 * 壳只有二十多兆，语音/OCR 引擎单独放公开仓库。这里只做四件事：
 * 读 manifest（缓存 24h）→ 多源并发探测 → Range 断点续传到 AppLocalData/packages →
 * 校验/落位，最后让 Rust 重启引擎。任何一步失败都能重来，不会把壳弄坏。
 */
import { exists, stat } from '@tauri-apps/plugin-fs'
import { appLocalDataDir, join } from '@tauri-apps/api/path'
import { invoke } from '@tauri-apps/api/core'

export type PkgKey = 'asr' | 'ocr'

export type PkgEntry = {
  label: string
  file: string
  size: number
  sha256: string
  urls: string[]
}

type Manifest = {
  version: string
  packages: Record<PkgKey, PkgEntry> & { asrAndroid?: PkgEntry }
  index?: { urls?: string[] }
}

export type PkgProgress = { key: PkgKey; received: number; total: number; source: string; speed: number }

const MANIFEST_CACHE = 'zlk.pkg.manifest.v1'
// 优先 GitHub API 直连：清单决定包的 SHA256，不能只信第三方镜像；
// 连不上再退 gh-proxy 镜像，最后裸 raw。ghfast.top 2026-12-19 实测已不可解析，移除。
const MANIFEST_URLS = [
  'https://api.github.com/repos/yangzhisheng594-ux/zlk-assets/contents/manifest.json?ref=main',
  'https://gh-proxy.com/https://raw.githubusercontent.com/yangzhisheng594-ux/zlk-assets/main/manifest.json',
  'https://raw.githubusercontent.com/yangzhisheng594-ux/zlk-assets/main/manifest.json',
]
const TARGET: Record<PkgKey, string> = { asr: 'asr-connector.exe', ocr: 'ocr-connector.exe' }

let manifestPromise: Promise<Manifest | null> | null = null

async function fetchJson(url: string, timeoutMs = 20_000): Promise<Manifest> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github.raw+json' },
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json() as Manifest
  } finally { clearTimeout(timer) }
}

/** 清单里至少要有当前要下的那个包；OCR 包以后下架不该连带语音包也下不了 */
function manifestHas(data: Manifest | null | undefined, key?: PkgKey): data is Manifest {
  if (!data?.packages) return false
  return key ? Boolean(data.packages[key]) : Boolean(data.packages.asr)
}

export async function loadManifest(force = false, key?: PkgKey): Promise<Manifest | null> {
  if (!force) {
    try {
      const cached = JSON.parse(localStorage.getItem(MANIFEST_CACHE) ?? 'null') as { at: number; data: Manifest } | null
      if (manifestHas(cached?.data, key) && Date.now() - cached.at < 24 * 60 * 60 * 1000) return cached.data
    } catch { /* 缓存坏了就重拉 */ }
  }
  if (!manifestPromise || force) {
    manifestPromise = (async () => {
      for (const url of MANIFEST_URLS) {
        try {
          const data = await fetchJson(url)
          if (manifestHas(data, key)) {
            localStorage.setItem(MANIFEST_CACHE, JSON.stringify({ at: Date.now(), data }))
            return data
          }
        } catch { /* 换下一个源 */ }
      }
      return null
    })()
    // 全部源都失败时不缓存空结果，否则「重试」按钮永远不会再发请求
    manifestPromise.catch(() => undefined).then(result => { if (!result) manifestPromise = null })
  }
  return manifestPromise
}

async function packagePath(key: PkgKey) {
  return join(await appLocalDataDir(), 'packages', TARGET[key])
}

export async function packageInstalled(key: PkgKey): Promise<boolean> {
  try { return await exists(await packagePath(key)) } catch { return false }
}

/** 安卓空壳的语音模型包：zip 解到 filesDir，不进 APK。 */
export async function androidAsrPackage(): Promise<PkgEntry | null> {
  const manifest = await loadManifest(false, 'asr')
  return manifest?.packages?.asrAndroid ?? null
}

/** 正在下载的那个包；关掉弹窗再打开时界面要接着显示进度，而不是让人再点一次又起一个下载 */
let activeDownload: { key: PkgKey; received: number; total: number } | null = null
export function activePackageDownload() { return activeDownload }

export async function cancelPackageDownload(): Promise<void> {
  try { await invoke('rain_cancel_download') } catch { /* 桥不在（非桌面）就当取消完成 */ }
}

export async function downloadPackage(
  key: PkgKey,
  onProgress: (progress: PkgProgress) => void,
  signal = new AbortController().signal,
): Promise<{ ok: boolean; error?: string; cancelled?: boolean }> {
  const manifest = await loadManifest(false, key)
  const entry = manifest?.packages?.[key]
  if (!entry) return { ok: false, error: '清单没拉到，检查网络后再试' }
  const target = await packagePath(key)
  const part = `${target}.part`
  let lastReceived = 0
  let lastAt = Date.now()
  // 速度按两次采样之间的字节差算；第一秒没有基准就不显示，不要写死 0
  const sample = async () => {
    try {
      const info = await stat(part)
      const now = Date.now()
      const elapsed = (now - lastAt) / 1000
      const speed = elapsed > 0.2 ? Math.max(0, (info.size - lastReceived) / elapsed) : 0
      lastReceived = info.size
      lastAt = now
      activeDownload = { key, received: info.size, total: entry.size }
      onProgress({ key, received: info.size, total: entry.size, source: entry.urls[0] ?? '', speed })
    } catch {
      // .part 还没出现：刚开始，报 0
      onProgress({ key, received: 0, total: entry.size, source: entry.urls[0] ?? '', speed: 0 })
    }
  }
  const timer = window.setInterval(() => { void sample() }, 800)
  await sample()
  try {
    // GitHub release 资产没有 CORS 头，WebView fetch 必被拦；交给 Rust 里的系统 curl。
    const ok = await invoke<boolean>('rain_download_package', { key, urls: entry.urls, size: entry.size })
    if (!ok) return { ok: false, error: '所有下载源都连不上，先去网盘下吧' }
    const info = await stat(target).catch(() => null)
    if (entry.size > 0 && info?.size !== entry.size) {
      return { ok: false, error: `文件不完整（${info?.size ?? 0}/${entry.size} 字节），再点一次续传` }
    }
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, error: message, cancelled: message.includes('已取消') }
  } finally {
    window.clearInterval(timer)
    activeDownload = null
    signal.removeEventListener('abort', () => undefined)
  }
}

/** 下载完成后让 Rust 立即用新引擎，不用用户重启整个应用。Rust 起不来会返回 false，不能当成功。 */
export async function activatePackage(key: PkgKey, invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>) {
  const started = await invoke<boolean>(key === 'asr' ? 'rain_asr_restart' : 'rain_ocr_restart')
  if (!started) throw new Error('engine-not-started')
}

export const PACKAGE_LABEL: Record<PkgKey, string> = { asr: '语音包 A', ocr: 'OCR 包 B' }
