/**
 * 把文本文件交给用户保存：安卓走 LibraryImport 原生导出桥（系统分享/另存），
 * 桌面浏览器退回 <a download>。与 CalendarPage 导出 ICS 的路径一致。
 */
type ExportBridge = {
  beginExport: (name: string) => string
  exportChunk: (id: string, data: string) => void
  openExport: (id: string) => void
}

export async function saveTextFile(fileName: string, text: string, mime: string): Promise<'export' | 'download' | 'none'> {
  return saveBlobFile(fileName, new Blob([text], { type: mime }))
}

/** 二进制文件同样走分块原生导出桥（安卓 WebView 直接 <a download> blob: 会被系统静默忽略），浏览器端退回下载 */
export async function saveBlobFile(fileName: string, blob: Blob): Promise<'export' | 'download' | 'none'> {
  if (typeof document === 'undefined') return 'none'
  const bridge = (window as unknown as { LibraryImport?: ExportBridge }).LibraryImport
  if (bridge) {
    const id = bridge.beginExport(fileName)
    if (!id) throw new Error('系统没有给导出分配临时文件')
    const chunkSize = 24576
    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      const bytes = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer())
      bridge.exportChunk(id, btoa(String.fromCharCode(...bytes)))
    }
    bridge.openExport(id)
    return 'export'
  }
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return 'download'
}