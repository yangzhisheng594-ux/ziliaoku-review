import { useState } from 'react'
import { ChevronLeft, ChevronRight, Clock, FolderOpen, MessageCircle, X } from 'lucide-react'
import { IMPORT_KINDS, type ImportKind } from './importKinds'
import { openExternal } from '../../lib/links'
import './ImportCenter.css'

type Props = {
  busy: boolean
  hasLocalFiles: boolean
  onClose: () => void
  onPick: (kind: ImportKind) => void
  onScan: (mode: 'recent' | 'all') => void
}

/**
 * 导入中心：把「最近文件 / 常用文档 / 微信 QQ」收在一个入口里。
 *
 * 这里只负责展示和回调，不碰原生桥、不碰数据库；文件选择、扫描、落库
 * 由 App 的导入服务和 Android 原生桥各自处理，避免 UI 与平台细节耦合。
 */
export function ImportCenter({ busy, hasLocalFiles, onClose, onPick, onScan }: Props) {
  const [help, setHelp] = useState(false)
  const [helpTip, setHelpTip] = useState('')
  return <div className="import-menu-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="import-menu import-center" role="dialog" aria-modal="true" aria-label="导入资料">
      <div className={`import-menu-title${help ? ' has-back' : ''}`}>
        {help && <button type="button" className="icon-button import-help-back" aria-label="返回导入" onClick={() => { setHelp(false); setHelpTip('') }}><ChevronLeft size={20} /></button>}
        <b>{help ? '从微信 / QQ 导入' : '导入资料'}</b>
        <button type="button" className="icon-button" aria-label="关闭导入" onClick={onClose}><X size={20} /></button>
      </div>
      {help ? <div className="import-help">
        <div className="import-help-icon"><MessageCircle size={24} /></div>
        <p className="import-help-step">长按文件 → 其他应用打开 → 资料哭</p>
        <div className="import-help-actions">
          <button type="button" className="button button-primary" onClick={() => {
            if (!openExternal('weixin://')) setHelpTip('没跳成功：去聊天里长按文件')
          }}>打开微信</button>
          <button type="button" className="button button-secondary" onClick={() => {
            if (!openExternal('mqq://')) setHelpTip('没跳成功：去聊天里长按文件')
          }}>打开 QQ</button>
        </div>
        {helpTip && <p className="import-help-note">{helpTip}</p>}
      </div> : <>
        <div className="import-center-scroll">
          {hasLocalFiles && <button type="button" className="import-recent" disabled={busy} onClick={() => onScan('recent')}>
            <span className="import-recent-icon"><Clock size={22} /></span>
            <span><b>最近的文件</b></span>
            <ChevronRight size={18} />
          </button>}

          <div className="import-center-label">按类型导入</div>
          <div className="import-center-grid">
            {IMPORT_KINDS.map(kind => <button type="button" key={kind.id} className="import-kind" disabled={busy} onClick={() => onPick(kind.id)}>
              <span className={`import-kind-badge kind-${kind.id}`}>{kind.badge}</span>
              <span><b>{kind.label}</b></span>
            </button>)}
          </div>

          <button type="button" className="import-transfer" disabled={busy} onClick={() => setHelp(true)}>
            <MessageCircle size={21} />
            <span><b>从微信 / QQ 导入</b><small>长按文件 → 其他应用打开</small></span>
            <ChevronRight size={18} />
          </button>

          {hasLocalFiles && <button type="button" className="import-transfer" disabled={busy} onClick={() => onScan('all')}>
            <FolderOpen size={21} />
            <span><b>手机里的全部文档</b><small>支持多选</small></span>
            <ChevronRight size={18} />
          </button>}
        </div>
      </>}
    </div>
  </div>
}

