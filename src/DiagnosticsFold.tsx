import { useMemo, useState } from 'react'
import { Copy, Trash2, Share2 } from 'lucide-react'
import { nativeBuildInfo } from './lib/buildInfo'
import {
  DIAG_LABEL, clearDiagnostics, clearNativeCrash, nativeReport,
  readDiagnostics, systemSnapshot, type DiagEntry,
} from './lib/diagnostics'

type ShareBridge = { text?: (text: string, title: string) => string }
type ClipboardBridge = { copy?: (text: string) => boolean }

function copyText(text: string): boolean {
  const bridge = (window as unknown as { ZlkClipboard?: ClipboardBridge }).ZlkClipboard
  try { if (bridge?.copy?.(text)) return true } catch { /* 落回 navigator */ }
  try { void navigator.clipboard?.writeText(text); return Boolean(navigator.clipboard) } catch { return false }
}

function shareText(text: string) {
  const bridge = (window as unknown as { ZlkShare?: ShareBridge }).ZlkShare
  try { if (bridge?.text?.(text, '资料哭诊断日志')) return } catch { /* 没有分享桥就复制 */ }
  copyText(text)
}

function formatTime(at: number) {
  const date = new Date(at)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * 诊断日志（设置页内嵌版）。
 *
 * 1.0.89 那版把 WebView、屏幕、内存、系统原文、前端全量都摊开，用户反馈「不想看」。
 * 这里只留三行话：最近有没有出事、最近三条是什么、要不要复制给开发者。
 * 完整报告仍然保留在「复制全部」里，需要排查时一键带走。
 */
export function DiagnosticsFold() {
  const build = nativeBuildInfo()
  const [entries, setEntries] = useState<DiagEntry[]>(() => readDiagnostics())
  const [native, setNative] = useState<string>(() => nativeReport() ?? '')
  const [toast, setToast] = useState('')

  const snapshot = useMemo(() => systemSnapshot(build?.versionName || __APP_VERSION__), [build])

  const crashLines = useMemo(
    () => native.split('\n').map(line => line.trim()).filter(line => line && /崩溃|ANR|无响应|低内存|crash/i.test(line)).slice(0, 3),
    [native],
  )

  const report = useMemo(() => [
    '===== 资料哭诊断日志 =====',
    `生成时间：${new Date().toLocaleString('zh-CN')}`,
    `版本：${snapshot.version} · WebView：${snapshot.webview} · 屏幕：${snapshot.screen} · JS 内存：${snapshot.memory}`,
    '',
    '----- 系统记录 -----',
    native || '（没有）',
    '',
    '----- 前端记录 -----',
    entries.length ? entries.map(item => `${formatTime(item.at)} [${DIAG_LABEL[item.kind]}] ${item.message}`).join('\n') : '（没有记录）',
  ].join('\n'), [entries, native, snapshot])

  const flash = (text: string) => {
    setToast(text)
    window.setTimeout(() => setToast(''), 1600)
  }

  const recent = entries.slice(0, 3)

  return <div className="diag-fold">
    <p className="diag-sum">
      {entries.length === 0 && crashLines.length === 0
        ? '最近没报错，也没闪退。'
        : `${crashLines.length ? `闪退/无响应 ${crashLines.length} 条` : '没有闪退'} · 前端报错 ${entries.length} 条`}
    </p>
    {recent.length > 0 && <ul className="diag-recent">
      {recent.map(item => <li key={`${item.at}-${item.kind}-${item.message.slice(0, 10)}`}>
        <span className={`diag-kind diag-${item.kind}`}>{DIAG_LABEL[item.kind]}</span>
        <b>{formatTime(item.at)}</b>
        <small>{item.message.length > 60 ? `${item.message.slice(0, 60)}…` : item.message}</small>
      </li>)}
    </ul>}
    <div className="diag-actions">
      <button type="button" onClick={() => { copyText(report); flash('已复制') }}><Copy size={14} />复制全部</button>
      <button type="button" onClick={() => { shareText(report); flash('已发起分享') }}><Share2 size={14} />发给别人</button>
      <button type="button" onClick={() => {
        clearDiagnostics()
        clearNativeCrash()
        setEntries([])
        setNative('')
        flash('已清空')
      }}><Trash2 size={14} />清空</button>
    </div>
    <p className="diag-note">只留最近 7 天、最多 60 条，过期自动清。</p>
    {toast && <p className="diag-toast">{toast}</p>}
  </div>
}
