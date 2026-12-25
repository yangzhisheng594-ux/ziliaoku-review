import { Check, Download, Loader2, Mic, ShieldAlert, X } from 'lucide-react'
import './PkgGate.css'

export type ReadyItem = 'ok' | 'denied' | 'off' | 'missing' | 'unknown' | 'none'

export type ReadyStatus = {
  mic: ReadyItem
  battery: ReadyItem
  notify: ReadyItem
  model: ReadyItem
}

export type ModelDownloadState = { phase: 'idle' | 'downloading' | 'error'; percent: number; message: string }

/**
 * 录音前的一次性检查清单：麦克风、电池、通知、语音模型全在这一张里说完。
 * 模型下载直接在本行显示进度，不再另弹第二个窗口（B069）。
 */
export function RecordReady({ status, modelDl, onAllowMic, onBattery, onNotify, onModel, onStart, onClose }: {
  status: ReadyStatus
  modelDl?: ModelDownloadState
  onAllowMic: () => void
  onBattery: () => void
  onNotify: () => void
  onModel: () => void
  onStart: () => void
  onClose: () => void
}) {
  const rows: Array<{ key: keyof ReadyStatus; title: string; bad: string; ok: string; action?: () => void; actionText?: string }> = [
    { key: 'mic', title: '麦克风', bad: '还没允许', ok: '已允许', action: onAllowMic, actionText: '允许麦克风' },
    { key: 'battery', title: '锁屏继续录', bad: '锁屏可能被掐断', ok: '已关掉电池优化', action: onBattery, actionText: '去关掉' },
    { key: 'notify', title: '录音状态通知', bad: '看不到录音状态', ok: '通知已开', action: onNotify, actionText: '打开通知' },
    { key: 'model', title: '语音转文字', bad: '模型没下，只能存音频', ok: '离线模型已就绪', action: onModel, actionText: '下载模型' },
  ]
  const visible = rows.filter(row => status[row.key] !== 'none' && status[row.key] !== 'unknown')
  const blocking = visible.some(row => status[row.key] !== 'ok')
  const downloadingModel = modelDl?.phase === 'downloading'
  const downloadLabel = downloadingModel ? `正在下载中 ${modelDl.percent}%` : ''

  return <div className="pkg-gate-layer" role="dialog" aria-modal="true" aria-label="开始录音前检查">
    <button type="button" className="pkg-gate-mask" aria-label="关闭" onClick={onClose} />
    <section className="pkg-gate-card ready-card">
      <button type="button" className="pkg-gate-close" aria-label="关闭" onClick={onClose}><X size={18} /></button>
      <span className="pkg-gate-icon">{blocking ? <ShieldAlert size={26} /> : <Mic size={26} />}</span>
      <b>开始录音前，先过这 {visible.length} 项</b>
      <p className="ready-how">{downloadingModel ? '模型正在后台下载，下载完再点开始录音。' : '点右边按钮，系统弹窗选「允许」；回来点开始录音。'}</p>
      <ul className="ready-list">
        {visible.map(row => {
          const done = status[row.key] === 'ok'
          const downloading = row.key === 'model' && modelDl?.phase === 'downloading'
          const failed = row.key === 'model' && modelDl?.phase === 'error'
          const label = downloading ? `下载中 ${modelDl.percent}%` : failed ? '重试' : row.actionText
          return <li key={row.key} className={done ? 'is-done' : ''}>
            <span className="ready-mark">{done ? <Check size={15} /> : <Loader2 size={15} className={downloading ? 'is-spin' : undefined} />}</span>
            <span className="ready-text"><b>{row.title}</b><small>{done ? row.ok : downloading ? `正在下载中 ${modelDl.percent}%` : failed ? modelDl.message : row.bad}</small></span>
            {!done && row.action && <button type="button" className="ready-action" disabled={downloading} onClick={row.action}>{row.key === 'model' && !downloading && <Download size={13} />}{label}</button>}
          </li>
        })}
      </ul>
      <div className="pkg-gate-actions">
        <button type="button" className="button button-primary" onClick={onStart}>{downloadingModel ? downloadLabel : '开始录音'}</button>
        <button type="button" className="button button-secondary" onClick={onClose}>先不录</button>
      </div>
    </section>
  </div>
}
