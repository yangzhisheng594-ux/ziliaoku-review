import { useEffect, useRef, useState } from 'react'
import { DownloadCloud, X } from 'lucide-react'
import { androidAsrPackage } from '../lib/pkgManager'
import { downloadNativeAsrModel, subscribeNativeModel } from '../lib/nativeAsr'
import './PkgGate.css'

/** 安卓空壳：模型不进 APK，首次录音时下载 zip 到 filesDir。 */
export function MobileAsrGate({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [phase, setPhase] = useState<'idle' | 'downloading' | 'done' | 'error'>('idle')
  const [percent, setPercent] = useState(0)
  const [receivedText, setReceivedText] = useState('')
  const [error, setError] = useState('')
  const [sizeText, setSizeText] = useState('约 126MB')
  // onDone 是父层每次渲染新建的函数；订阅只挂一次，用它转一层，不然退订/重订之间会漏掉 ready 事件
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone
  const doneRef = useRef(false)

  useEffect(() => {
    let alive = true
    void androidAsrPackage().then(entry => {
      if (alive && entry) setSizeText(`约 ${Math.round(Math.max(1, Number(entry.size) || 0) / 1048576)}MB`)
    }).catch(() => undefined)
    return () => { alive = false }
  }, [])

  useEffect(() => subscribeNativeModel(event => {
    if (event.type !== 'model') return
    if (event.state === 'downloading') {
      const total = event.total || 0
      if (total) setPercent(Math.min(99, Math.round((event.received ?? 0) * 100 / total)))
      const received = event.received ?? 0
      if (received) setReceivedText(`${(received / 1048576).toFixed(1)} MB`)
    }
    if (event.state === 'ready') {
      if (doneRef.current) return
      doneRef.current = true
      setPercent(100); setPhase('done'); onDoneRef.current()
    }
    if (event.state === 'failed') { setPhase('error'); setError(event.message || '下载失败') }
  }), [])

  const start = async () => {
    setPhase('downloading'); setError('')
    const entry = await androidAsrPackage()
    if (!entry) { setPhase('error'); setError('清单没拉到，检查网络后重试'); return }
    setSizeText(`约 ${Math.round(Math.max(1, Number(entry.size) || 0) / 1048576)}MB`)
    if (!downloadNativeAsrModel(entry.urls, entry.size)) {
      setPhase('error'); setError('这个安装包没有下载桥，重装 1.0.100 再试')
    }
  }

  return <div className="pkg-gate-layer" role="dialog" aria-modal="true" aria-label="下载语音模型">
    <button type="button" className="pkg-gate-mask" aria-label="关闭" onClick={onClose} />
    <section className="pkg-gate-card">
      <button type="button" className="pkg-gate-close" aria-label="关闭" onClick={onClose}><X size={18} /></button>
      <span className="pkg-gate-icon"><DownloadCloud size={26} /></span>
      <b>需要语音模型（{sizeText}）</b>
      {phase === 'downloading' && <div className="pkg-gate-progress">
        <div className="pkg-gate-track"><i style={{ width: `${percent}%` }} /></div>
        <small>{percent}%{receivedText ? ` · 已下 ${receivedText}` : ''}</small>
      </div>}
      {phase === 'error' && <p className="pkg-gate-error">{error}</p>}
      {phase === 'done' ? <p className="pkg-gate-ok">已就绪，重新打开录音页就能用</p> : <div className="pkg-gate-actions">
        <button type="button" className="button button-primary" disabled={phase === 'downloading'} onClick={() => void start()}>
          {phase === 'downloading' ? '下载中…' : phase === 'error' ? '重试' : '下载语音模型'}
        </button>
        <button type="button" className="button button-secondary" disabled={phase === 'downloading'} onClick={onClose}>以后再说</button>
      </div>}
      <small className="pkg-gate-hint">下载中断就重试</small>
    </section>
  </div>
}
