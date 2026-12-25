import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, KeyRound, Loader2, RefreshCw, Sparkles, X } from 'lucide-react'
import { putRecording, type Recording } from '../lib/localStore'
import { putNote } from '../lib/storage'
import {
  DEFAULT_ENDPOINT, DEFAULT_MODEL, generateClassNotes, formatClassNoteMarkdown, readClassAiConfig, writeClassAiConfig,
  type ClassAiConfig, type ClassNoteResult,
} from '../lib/classAi'
import '../ClassAi.css'

type Props = {
  record: Recording
  transcript: string
  onClose: () => void
  onSaved: (updated: Recording) => void
}

function isLocalEndpoint(endpoint: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(endpoint.trim())
}

function needsSetup(config: ClassAiConfig): boolean {
  if (!config.endpoint || !config.model) return true
  return !config.apiKey && !isLocalEndpoint(config.endpoint)
}

export function ClassAiPanel({ record, transcript, onClose, onSaved }: Props) {
  return createPortal(
    <ClassAiDialog record={record} transcript={transcript} onClose={onClose} onSaved={onSaved} />,
    document.body,
  )
}

export function ClassAiDialog({ record, transcript, onClose, onSaved }: Props) {
  const [config, setConfig] = useState<ClassAiConfig>(readClassAiConfig)
  const [endpoint, setEndpoint] = useState(config.endpoint || DEFAULT_ENDPOINT)
  const [model, setModel] = useState(config.model || DEFAULT_MODEL)
  const [apiKey, setApiKey] = useState(config.apiKey)
  const [showConfig, setShowConfig] = useState(() => needsSetup(config))
  const [configNotice, setConfigNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<ClassNoteResult | null>(record.classAi?.result ?? null)
  const [savedNotice, setSavedNotice] = useState('')

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  function persistConfig(): ClassAiConfig | null {
    if (!endpoint.trim()) { setError('先填模型接口地址'); setShowConfig(true); return null }
    if (!model.trim()) { setError('先填模型名'); setShowConfig(true); return null }
    try {
      const next = writeClassAiConfig({ endpoint, model, apiKey })
      setConfig(next)
      setEndpoint(next.endpoint)
      setModel(next.model)
      setApiKey(next.apiKey)
      return next
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存模型配置失败')
      return null
    }
  }

  function handleSaveConfig() {
    setError('')
    setConfigNotice('')
    const next = persistConfig()
    if (!next) return
    setConfigNotice('配置已保存在本机')
  }

  async function handleGenerate() {
    if (busy) return
    setError('')
    setConfigNotice('')
    setSavedNotice('')
    if (!transcript.trim()) { setError('这条录音还没有转写文稿，先完成转写或粘贴文稿'); return }
    const nextConfig = persistConfig()
    if (!nextConfig) return
    setShowConfig(false)
    setBusy(true)
    setProgress('准备整理文稿…')
    try {
      const generated = await generateClassNotes(transcript, record.title, nextConfig, setProgress)
      setProgress('正在保存到笔记…')
      const now = Date.now()
      const title = `${record.title.trim() || '课堂录音'} · 课堂整理`
      const noteId = `class-ai-${record.id}`
      await putNote({
        id: noteId,
        title,
        content: formatClassNoteMarkdown(record.title, generated),
        updatedAt: now,
        documentId: null,
        anchor: null,
      })
      const updated: Recording = { ...record, classAi: { noteId, result: generated, updatedAt: now } }
      await putRecording(updated)
      setResult(generated)
      setSavedNotice('已存到「笔记」，可直接打开修改')
      onSaved(updated)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '整理失败，请重试')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  const configSummary = config.model
    ? `${config.model} · ${config.endpoint.replace(/^https?:\/\//i, '')}${config.apiKey ? ' · 已存 Key' : ' · 未填 Key'}`
    : '还没配置模型接口'

  return (
    <div
      className="class-ai-backdrop"
      role="presentation"
      onClick={event => { if (event.target === event.currentTarget && !busy) onClose() }}
    >
      <section className="class-ai-sheet" role="dialog" aria-modal="true" aria-label="AI 课堂整理">
        <header className="class-ai-head">
          <div className="class-ai-head-text">
            <b><Sparkles size={16} />AI 课堂整理</b>
            <small>{record.title || '课堂录音'}</small>
          </div>
          <button type="button" className="icon-button" aria-label="关闭" title="关闭" onClick={onClose} disabled={busy}>
            <X size={18} />
          </button>
        </header>

        <div className="class-ai-body">
          <div className="class-ai-config-bar">
            <div>
              <b>模型接口</b>
              <small>{configSummary}</small>
            </div>
            <button type="button" className="button button-secondary class-ai-small-btn" onClick={() => setShowConfig(open => !open)} disabled={busy}>
              <KeyRound size={14} />{showConfig ? '收起' : '配置'}
            </button>
          </div>

          {showConfig && (
            <div className="class-ai-config">
              <label className="field-label">接口地址
                <input
                  value={endpoint}
                  onChange={event => setEndpoint(event.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={busy}
                />
              </label>
              <label className="field-label">模型名
                <input
                  value={model}
                  onChange={event => setModel(event.target.value)}
                  placeholder="deepseek-chat"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={busy}
                />
              </label>
              <label className="field-label">API Key（本机模型可留空）
                <input
                  type="password"
                  value={apiKey}
                  onChange={event => setApiKey(event.target.value)}
                  placeholder="sk-..."
                  autoComplete="off"
                  spellCheck={false}
                  disabled={busy}
                />
              </label>
              <p className="class-ai-tip">兼容 OpenAI 接口；也可填本机模型地址（如 http://127.0.0.1:61438/v1）。Key 只存本机，不进备份和日志。</p>
              <div className="class-ai-config-actions">
                {configNotice && <span className="class-ai-config-notice" role="status"><CheckCircle2 size={14} />{configNotice}</span>}
                <button type="button" className="button button-secondary" onClick={handleSaveConfig} disabled={busy}>保存配置</button>
              </div>
            </div>
          )}

          {!result && !busy && (
            <div className="class-ai-empty">
              <p>把这条录音的转写整理成：<b>课堂摘要、考点清单、复习卡</b>。</p>
              <p className="class-ai-tip">结果会存进「笔记」，能直接看、能改、能导出备份。长转写会自动分段整理。</p>
            </div>
          )}

          {busy && (
            <div className="class-ai-busy" role="status">
              <Loader2 size={18} className="is-spin" />
              <div>
                <b>{progress || '正在整理…'}</b>
                <small>本地模型可能要 30 秒以上，先别退出；超过 2 分钟会自动中止。</small>
              </div>
            </div>
          )}

          {error && <div className="class-ai-error" role="alert">{error}</div>}
          {savedNotice && <div className="class-ai-saved" role="status"><CheckCircle2 size={14} />{savedNotice}</div>}

          {result && (
            <div className="class-ai-result">
              <section>
                <h3>课堂摘要</h3>
                <p>{result.summary}</p>
              </section>
              <section>
                <h3>考点清单</h3>
                <ul>{result.examPoints.map((point, index) => <li key={`${index}-${point.slice(0, 12)}`}>{point}</li>)}</ul>
              </section>
              <section>
                <h3>复习卡 <small>{result.cards.length} 张</small></h3>
                <div className="class-ai-cards">
                  {result.cards.map((card, index) => (
                    <article key={`${index}-${card.question.slice(0, 12)}`} className="class-ai-card">
                      <b>{index + 1}. {card.question}</b>
                      <p>{card.answer}</p>
                    </article>
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>

        <footer className="class-ai-foot">
          <span>{result ? '重新生成会覆盖同一条笔记' : '仅整理这条录音的文稿'}</span>
          <div>
            {result && (
              <button type="button" className="button button-secondary" onClick={() => void handleGenerate()} disabled={busy}>
                {busy ? <Loader2 size={15} className="is-spin" /> : <RefreshCw size={15} />}{busy ? '整理中…' : '重新生成'}
              </button>
            )}
            {!result && (
              <button type="button" className="button button-primary" onClick={() => void handleGenerate()} disabled={busy || !transcript.trim()}>
                {busy ? <Loader2 size={15} className="is-spin" /> : <Sparkles size={15} />}{busy ? '整理中…' : '生成课堂整理'}
              </button>
            )}
            <button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>关闭</button>
          </div>
        </footer>
      </section>
    </div>
  )
}