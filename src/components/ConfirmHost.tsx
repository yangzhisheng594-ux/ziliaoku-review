import { useEffect, useRef, useState } from 'react'
import { ConfirmSheet } from './ConfirmSheet'
import { setConfirmHandler } from '../lib/uiConfirm'

/**
 * 应用内确认框的宿主：挂在 App 根部一份。
 * 用全局 handler 而不是 prop 传递，是因为批量删除这类调用发生在深层子组件里，
 * 一层层传 confirm 进去比这更容易漏。
 */
export function ConfirmHost() {
  const [ask, setAsk] = useState<null | { title: string; body: string; confirmText: string }>(null)
  const resolveRef = useRef<((ok: boolean) => void) | null>(null)

  useEffect(() => {
    setConfirmHandler((title, body, confirmText = '删除') => new Promise<boolean>(resolve => {
      // 上一问还没答就来了新的一问：旧的那个按「取消」处理，避免 Promise 永远悬着
      resolveRef.current?.(false)
      resolveRef.current = resolve
      setAsk({ title, body, confirmText })
    }))
    return () => setConfirmHandler(null)
  }, [])

  const settle = (ok: boolean) => {
    resolveRef.current?.(ok)
    resolveRef.current = null
    setAsk(null)
  }

  if (!ask) return null
  return <ConfirmSheet
    title={ask.title}
    body={ask.body}
    confirmText={ask.confirmText}
    onConfirm={() => settle(true)}
    onClose={() => settle(false)}
  />
}