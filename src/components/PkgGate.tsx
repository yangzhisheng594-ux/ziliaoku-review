import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { DownloadCloud, X } from 'lucide-react'
import {
  activatePackage, activePackageDownload, cancelPackageDownload, downloadPackage, loadManifest, packageInstalled, type PkgKey,
} from '../lib/pkgManager'
import './PkgGate.css'

function formatMb(bytes: number) { return `${Math.max(1, Math.round(bytes / 1048576))}MB` }

/** 缺包拦截：只在桌面端引擎没就绪时出现，文案固定，别把用户吓回 GitHub。 */
export function PkgGate({ pkg, onDone, onClose }: { pkg: PkgKey; onDone: () => void; onClose: () => void }) {
  const [phase, setPhase] = useState<'idle' | 'downloading' | 'activating' | 'done' | 'error'>('idle')
  const [percent, setPercent] = useState(0)
  const [receivedText, setReceivedText] = useState('')
  const [speed, setSpeed] = useState('')
  const [error, setError] = useState('')
  const [sizeText, setSizeText] = useState(pkg === 'asr' ? '约 370MB' : '约 120MB')
  // 正在跑的下载只有一个；关掉弹窗再打开要接着显示进度，不能再起一个
  const running = useRef(false)

  useEffect(() => {
    let alive = true
    void loadManifest(false, pkg).then(manifest => {
      const size = manifest?.packages?.[pkg]?.size
      if (alive && size) setSizeText(formatMb(size))
    }).catch(() => undefined)
    const active = activePackageDownload()
    if (active?.key === pkg) {
      running.current = true
      setPhase('downloading')
      setPercent(active.total ? Math.min(99, Math.round(active.received * 100 / active.total)) : 0)
      setReceivedText(formatMb(active.received))
    }
    return () => { alive = false }
  }, [pkg])

  const close = () => {
    // 用户眼里的「关掉」就是「不要下了」：弹窗没了下载还在跑，下次打开又起一个，会把文件写坏
    if (running.current) { running.current = false; void cancelPackageDownload() }
    onClose()
  }

  const start = async () => {
    if (running.current) return
    running.current = true
    setPhase('downloading'); setError(''); setPercent(0); setSpeed(''); setReceivedText('')
    const result = await downloadPackage(pkg, progress => {
      const total = progress.total || 0
      if (total) setPercent(Math.min(99, Math.round(progress.received * 100 / total)))
      if (progress.received) setReceivedText(`${(progress.received / 1048576).toFixed(1)} MB`)
      setSpeed(progress.speed > 0 ? `${(progress.speed / 1048576).toFixed(1)} MB/s` : '')
    })
    running.current = false
    if (result.cancelled) { setPhase('idle'); setPercent(0); setReceivedText(''); return }
    if (!result.ok) { setPhase('error'); setError(result.error ?? '下载失败'); return }
    // 下载已完成，引擎正在切换：进度条到 100，文案换成「正在启用」，不要让人盯着 99% 以为卡死
    setPercent(100); setSpeed(''); setPhase('activating')
    try {
      await activatePackage(pkg, invoke)
      setPhase('done')
      onDone()
    } catch {
      setPhase('error'); setError('包下好了，但引擎没起来；重启一下资料哭再试')
    }
  }

  return <div className="pkg-gate-layer" role="dialog" aria-modal="true" aria-label="下载引擎包">
    <button type="button" className="pkg-gate-mask" aria-label="关闭" onClick={close} />
    <section className="pkg-gate-card">
      <button type="button" className="pkg-gate-close" aria-label="关闭" onClick={close}><X size={18} /></button>
      <span className="pkg-gate-icon"><DownloadCloud size={26} /></span>
      <b>需要{pkg === 'asr' ? '语音包' : 'OCR 包'}（{sizeText}）</b>
      {(phase === 'downloading' || phase === 'activating') && <div className="pkg-gate-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <div className="pkg-gate-track"><i style={{ width: `${percent}%` }} /></div>
        <small>{phase === 'activating' ? '下载完成，正在启用…' : `${percent}%${receivedText ? ` · 已下 ${receivedText}` : ''}${speed ? ` · ${speed}` : ''}`}</small>
      </div>}
      {phase === 'error' && <p className="pkg-gate-error" role="alert">{error}</p>}
      {phase === 'done' ? <p className="pkg-gate-ok">已就绪，可以用了</p> : <div className="pkg-gate-actions">
        {phase === 'downloading'
          ? <button type="button" className="button button-secondary" onClick={close}>取消下载</button>
          : <>
            <button type="button" className="button button-primary" disabled={phase === 'activating'} onClick={() => void start()}>
              {phase === 'activating' ? '正在启用…' : phase === 'error' ? '重试' : `下载 ${pkg === 'asr' ? '语音包' : 'OCR 包'}`}
            </button>
            <button type="button" className="button button-secondary" onClick={close}>以后再说</button>
          </>}
      </div>}
      <small className="pkg-gate-hint">关掉会保留进度</small>
    </section>
  </div>
}

export async function hasPackage(pkg: PkgKey) {
  return packageInstalled(pkg)
}
