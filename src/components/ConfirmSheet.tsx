import { useEffect, useRef } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import './PkgGate.css'

/**
 * 应用内确认框：替换 window.confirm。
 * 原生 confirm 在安卓 WebView 里会顶着「127.0.0.1 说…」这种标题，样式割裂还会阻塞渲染；
 * 这里复用 PkgGate 的弹层样式，保证和全站一致。
 */
export function ConfirmSheet({ title, body, confirmText = '删除', cancelText = '取消', danger = true, onConfirm, onClose }: {
  title: string
  body: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLElement | null>(null)

  // B099：焦点陷阱 + Esc 关闭 + 关闭后焦点还给触发按钮
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const dialog = dialogRef.current
    const focusables = () => Array.from(dialog?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) ?? []).filter(element => element.offsetParent !== null || element === document.activeElement)
    const first = focusables()[0]
    first?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
      if (event.key !== 'Tab') return
      const items = focusables()
      if (!items.length) { event.preventDefault(); return }
      const head = items[0]
      const tail = items[items.length - 1]
      if (event.shiftKey && document.activeElement === head) { event.preventDefault(); tail.focus() }
      else if (!event.shiftKey && document.activeElement === tail) { event.preventDefault(); head.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (previous && typeof previous.focus === 'function') previous.focus()
    }
  }, [onClose])

  return <div className="pkg-gate-layer" role="dialog" aria-modal="true" aria-label={title}>
    <button type="button" className="pkg-gate-mask" aria-label="取消" tabIndex={-1} onClick={onClose} />
    <section ref={dialogRef} className="pkg-gate-card" tabIndex={-1}>
      <button type="button" className="pkg-gate-close" aria-label="取消" onClick={onClose}><X size={18} /></button>
      <span className="pkg-gate-icon">{<AlertTriangle size={26} />}</span>
      <b>{title}</b>
      <p>{body}</p>
      <div className="pkg-gate-actions">
        <button type="button" className={`button ${danger ? 'button-danger' : 'button-primary'}`} onClick={onConfirm}>{confirmText}</button>
        <button type="button" className="button button-secondary" onClick={onClose}>{cancelText}</button>
      </div>
    </section>
  </div>
}
