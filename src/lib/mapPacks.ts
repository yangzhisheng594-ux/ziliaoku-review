/**
 * 校园地图按需数据包（1.8.2）：2D 地图随安装包自带；3D 数字孪生、像素画稿两张图默认不带，
 * 用户点「下载」后才从公开仓库拉取，存进本机 IndexedDB（WebView / 浏览器通用，离线可用）。
 *
 * 数据文件在 zlk-assets 仓库 map-packs/ 目录（raw.githubusercontent.com 与 gh-proxy 镜像都带 CORS *，
 * WebView 里可以直接 fetch；GitHub release 资产没有 CORS 头，所以不放 release）。
 * 调试 / 门禁：localStorage 写 zlk.mappack.base = 本地数据源目录（以 / 结尾）即可改下载源。
 */
export type MapPackId = 'twin' | 'pixel'

export type MapPackMeta = {
  id: MapPackId
  label: string
  file: string
  bytes: number
  note: string
}

export const MAP_PACKS: Record<MapPackId, MapPackMeta> = {
  twin: {
    id: 'twin',
    label: '3D 数字孪生数据',
    file: 'campus-twin.json',
    bytes: 102676,
    note: '423 栋建筑的层数/屋顶配色、2991 棵树、1330 盏路灯、131 辆车、60 块运动场地类型（OSM 真实轮廓 + 程序化布景）',
  },
  pixel: {
    id: 'pixel',
    label: '像素地图画稿',
    file: 'campus-pixel.webp',
    bytes: 1535904,
    note: '3072×2114 星露谷风像素校园整幅画稿（125×86 格，真实建筑 / 道路 / 水体逐栋绘制）',
  },
}

// 实测国内直连 raw.githubusercontent 时通时断（curl 直接 000），gh-proxy 稳定 2 秒内下完 1.5MB，所以镜像放第一位
const PACK_BASES = [
  'https://gh-proxy.com/https://raw.githubusercontent.com/yangzhisheng594-ux/zlk-assets/main/map-packs/',
  'https://raw.githubusercontent.com/yangzhisheng594-ux/zlk-assets/main/map-packs/',
]

function packBases(): string[] {
  try {
    const override = localStorage.getItem('zlk.mappack.base')
    if (override) return [override.endsWith('/') ? override : `${override}/`]
  } catch { /* 隐私模式拿不到 localStorage，走默认源 */ }
  return PACK_BASES
}

// ---------------- IndexedDB 存储（库名 / 表名固定，勿改） ----------------
const DB_NAME = 'zlk-map-packs'
const STORE_NAME = 'packs'

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise(resolve => {
    let request: IDBOpenDBRequest
    try { request = indexedDB.open(DB_NAME, 1) } catch { resolve(null); return }
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(null)
  })
}

function idbRequest<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T | null> {
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, mode)
      const request = run(tx.objectStore(STORE_NAME))
      request.onsuccess = () => resolve((request.result ?? null) as T | null)
      request.onerror = () => resolve(null)
      tx.onabort = () => resolve(null)
    } catch { resolve(null) }
  })
}

/** 读本机已下载的包；没有 / 存储不可用返回 null（不抛错，调用方按未下载处理） */
export async function getStoredPack(id: MapPackId): Promise<Blob | null> {
  const db = await openDb()
  if (!db) return null
  const blob = await idbRequest<Blob>(db, 'readonly', store => store.get(id))
  db.close()
  if (!(blob instanceof Blob) || blob.size < Math.min(MAP_PACKS[id].bytes * 0.5, 1024)) return null
  return blob
}

export async function storePack(id: MapPackId, blob: Blob): Promise<void> {
  const db = await openDb()
  if (!db) return
  await idbRequest(db, 'readwrite', store => store.put(blob, id))
  db.close()
}

/** 带进度的下载：先 raw.githubusercontent，不行再 gh-proxy 镜像；两路都失败才抛错 */
export async function downloadPack(
  id: MapPackId,
  onProgress?: (received: number, total: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const meta = MAP_PACKS[id]
  const errors: string[] = []
  for (const base of packBases()) {
    try {
      const response = await fetch(`${base}${meta.file}`, { signal, cache: 'no-store' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const total = Number(response.headers.get('content-length')) || meta.bytes
      let blob: Blob
      const reader = response.body?.getReader?.()
      if (reader) {
        const chunks: BlobPart[] = []
        let received = 0
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (value) {
            chunks.push(value)
            received += value.byteLength
            onProgress?.(received, total)
          }
        }
        blob = new Blob(chunks, { type: response.headers.get('content-type') || 'application/octet-stream' })
      } else {
        blob = await response.blob()
        onProgress?.(blob.size, blob.size)
      }
      if (blob.size < meta.bytes * 0.5) throw new Error(`文件不完整（${blob.size} 字节）`)
      return blob
    } catch (error) {
      if (signal?.aborted) throw error
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  throw new Error(`连不上下载源（${errors.join(' / ')}）`)
}