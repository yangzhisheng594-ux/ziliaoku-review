/**
 * 2.0 声纹说话人分离前端封装（桥接安卓 NativeDiarization，读取本地模型状态、触发模型下载与对已落盘 PCM 的分轨）。
 * 模型策略（学离线方案已验证的 assetManager=null 文件加载方式）：
 * - 模型不再打进安装包；用户在面板填入模型直链（可分别填 segmentation 与 embedding 两个 onnx 的下载地址），下载到应用私有目录 filesDir/diar/。
 * - 本机有模型直接跑 NativeDiarization.run；未配置本机桥或模型未就绪时给明确提示，也可配云端声纹中转（由服务端配 ZLK_VOICEPRINT_URL）。
 */

export type DiarSegment = { start: number; end: number; speaker: number }

export type NativeDiarBridge = {
  isAvailable?: () => boolean
  isRunning?: () => boolean
  modelStatus?: () => string
  downloadModel?: (urlsJson: string) => void
  run?: (pcmPath: string, seconds: number) => boolean
  cancel?: () => boolean
}

export type DiarEvent =
  | { type: 'result'; segments?: DiarSegment[]; speakers?: number; truncated?: boolean; elapsedMs?: number }
  | { type: 'error'; message?: string }
  | { type: 'state'; stage?: string }
  | { type: 'download'; progress?: number; message?: string }
  | { type: 'download_done' }

function getBridge(): NativeDiarBridge | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { NativeDiarization?: NativeDiarBridge }).NativeDiarization || null
}

export function isNativeDiarizationBridgePresent(): boolean {
  return getBridge() !== null
}

export function nativeDiarModelStatus(): { available: boolean; detail: string } {
  const b = getBridge()
  if (!b) return { available: false, detail: '非安卓原生环境（或未安装 NativeDiarization 桥）' }
  if (typeof b.modelStatus === 'function') {
    try {
      const text = b.modelStatus()
      const parsed = JSON.parse(text) as { available?: boolean; detail?: string }
      return { available: Boolean(parsed.available), detail: parsed.detail || '' }
    } catch { /* 老版本只返回布尔文本 */ }
  }
  const avail = typeof b.isAvailable === 'function' ? Boolean(b.isAvailable()) : false
  return { available: avail, detail: avail ? '模型已就绪' : '本机未找到说话人分离模型' }
}

export function startNativeDiarModelDownload(segmentationUrl: string, embeddingUrl: string): void {
  const b = getBridge()
  if (!b?.downloadModel) throw new Error('当前 APP 未提供模型下载接口（需要新版安卓原生桥）')
  b.downloadModel(JSON.stringify({ segmentation: segmentationUrl.trim(), embedding: embeddingUrl.trim() }))
}

export type DiarRunCallbacks = {
  onSegmentProgress?: (stage: string) => void
  onDownloadProgress?: (msg: string) => void
  onDownloadDone?: () => void
  onResult: (result: { segments: DiarSegment[]; speakers: number; truncated?: boolean }) => void
  onError: (message: string) => void
}

/** 订阅一次声纹事件流，返回清理函数（组件卸载时调用）。 */
export function subscribeDiarEvents(callbacks: DiarRunCallbacks): () => void {
  if (typeof window === 'undefined') return () => {}
  const host = window as unknown as { __nativeDiarEvent?: (ev: DiarEvent) => void }
  const prev = host.__nativeDiarEvent
  const handler = (ev: DiarEvent) => {
    if (!ev || typeof ev !== 'object') return
    if (ev.type === 'result') {
      callbacks.onResult({ segments: ev.segments || [], speakers: ev.speakers || 0, truncated: ev.truncated })
    } else if (ev.type === 'error') {
      callbacks.onError(ev.message || '声纹分离失败')
    } else if (ev.type === 'state') {
      callbacks.onSegmentProgress?.(ev.stage || '')
    } else if (ev.type === 'download') {
      callbacks.onDownloadProgress?.(ev.message || `下载中 ${ev.progress ?? ''}`)
    } else if (ev.type === 'download_done') {
      callbacks.onDownloadDone?.()
    }
    // 不阻止其它模块监听（若之前已有监听则不覆盖执行链——本模块用链式调用）
    if (typeof prev === 'function' && prev !== handler) {
      try { prev(ev) } catch { /* 旧监听异常不扩散 */ }
    }
  }
  host.__nativeDiarEvent = handler
  return () => {
    if (host.__nativeDiarEvent === handler) host.__nativeDiarEvent = prev
  }
}

export function runDiarizationOnPcm(pcmPath: string, seconds: number): void {
  const b = getBridge()
  if (!b?.run) throw new Error('当前环境不支持本机声纹分轨（仅安卓录音 PCM 支持）')
  b.run(pcmPath, seconds)
}

export function cancelDiarization(): void {
  const b = getBridge()
  b?.cancel?.()
}
