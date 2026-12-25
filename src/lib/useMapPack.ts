/**
 * 校园地图扩展包 React Hook（1.8.2）：进地图页先查 IndexedDB 里有没有，没有就停在 missing 等用户点下载。
 * 下载进度、失败原因、取消（组件卸载时中止）都在这里收口，页面只按 phase 渲染。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { MAP_PACKS, downloadPack, getStoredPack, storePack, type MapPackId } from './mapPacks'

export type MapPackPhase = 'checking' | 'missing' | 'downloading' | 'ready' | 'error'

export type MapPackStatus = {
  phase: MapPackPhase
  received: number
  total: number
  error: string
}

export function useMapPack(id: MapPackId) {
  const meta = MAP_PACKS[id]
  const [status, setStatus] = useState<MapPackStatus>({ phase: 'checking', received: 0, total: meta.bytes, error: '' })
  const [blob, setBlob] = useState<Blob | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    let cancelled = false
    getStoredPack(id).then(stored => {
      if (cancelled) return
      if (stored) {
        setBlob(stored)
        setStatus({ phase: 'ready', received: stored.size, total: stored.size, error: '' })
      } else {
        setStatus(prev => (prev.phase === 'checking' ? { ...prev, phase: 'missing' } : prev))
      }
    })
    return () => {
      cancelled = true
      abortRef.current?.abort()
    }
  }, [id])

  const download = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setStatus({ phase: 'downloading', received: 0, total: meta.bytes, error: '' })
    try {
      const fetched = await downloadPack(id, (received, total) => {
        if (controller.signal.aborted) return
        setStatus(prev => (prev.phase === 'downloading' ? { ...prev, received, total } : prev))
      }, controller.signal)
      await storePack(id, fetched)
      if (controller.signal.aborted) return
      setBlob(fetched)
      setStatus({ phase: 'ready', received: fetched.size, total: fetched.size, error: '' })
    } catch (error) {
      if (controller.signal.aborted) return
      setStatus(prev => ({ ...prev, phase: 'error', error: error instanceof Error ? error.message : String(error) }))
    }
  }, [id, meta.bytes])

  return { status, blob, download }
}