import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import { Download, Pencil, Play, Plus, ShieldCheck, Trash2, Upload, Wand2, X } from 'lucide-react'
import { askConfirm } from './lib/uiConfirm'
import { saveTextFile } from './lib/saveTextFile'
import { loadTodos, saveTodos } from './lib/tools'
import { newId } from './lib/ids'
import {
  PERMISSION_LABEL,
  WIDGET_PERMISSIONS,
  WIDGET_SIZES,
  buildWidgetSrcdoc,
  customWidgetSizeLabel,
  deleteWidgetStorage,
  grantWidget,
  loadCustomWidgets,
  loadWidgetGrants,
  loadWidgetStorage,
  parseWidgetFile,
  pendingGrant,
  revokeWidgetGrant,
  saveCustomWidgets,
  saveWidgetStorage,
  serializeWidget,
  validateCustomWidget,
  type CustomWidget,
  type WidgetGrant,
  type WidgetPermission,
  type WidgetSize,
} from './lib/geek/widgets'

const STARTER_HTML = `<style>
  .w { height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 4px; padding: 14px; }
  .t { font-size: 13px; font-weight: 700; color: #2e7be9; }
  .v { font-size: 18px; font-weight: 700; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .s { font-size: 11px; opacity: .6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
<div class="w">
  <div class="t" id="title">今日待办</div>
  <div class="v" id="main">正在读取…</div>
  <div class="s" id="sub"></div>
</div>
<script>
  (function () {
    var d = ZlkWidget.getData();
    var todo = d.snapshot && d.snapshot.todo;
    if (!todo) { document.getElementById('main').textContent = '暂无待办'; return; }
    document.getElementById('title').textContent = todo.title || '今日待办';
    document.getElementById('main').textContent = (todo.lines && todo.lines[0]) || '今天没有待办';
    document.getElementById('sub').textContent = todo.footer || '';
  })();
</script>`

type EditorDraft = {
  id: string
  createdAt: number
  name: string
  size: WidgetSize
  permissions: WidgetPermission[]
  domainsInput: string
  reason: string
  html: string
  prompt: string
}

function emptyDraft(): EditorDraft {
  return {
    id: '',
    createdAt: 0,
    name: '',
    size: '4x2',
    permissions: ['data'],
    domainsInput: '',
    reason: '',
    html: STARTER_HTML,
    prompt: '',
  }
}

function draftToWidget(draft: EditorDraft): CustomWidget {
  const checked = validateCustomWidget({
    schema: 'zlkwidget/1',
    manifest: {
      id: draft.id || 'draft-preview',
      name: draft.name || '预览',
      size: draft.size,
      permissions: draft.permissions,
      allowedDomains: draft.permissions.includes('network')
        ? draft.domainsInput.split(/[\s,，;；]+/).map(s => s.trim()).filter(Boolean)
        : [],
      reason: draft.reason,
      createdAt: draft.createdAt || Date.now(),
      updatedAt: Date.now(),
    },
    html: draft.html,
  })
  if (!checked.ok) throw new Error(checked.error)
  return checked.widget
}

export function CustomWidgetFrame({
  widget,
  snapshot,
  grants,
  onGrantsChange,
  skipGrantGate = false,
  onNotice,
}: {
  widget: CustomWidget
  snapshot: unknown
  grants: Record<string, WidgetGrant>
  onGrantsChange?: (next: Record<string, WidgetGrant>) => void
  skipGrantGate?: boolean
  onNotice?: (text: string, warn?: boolean) => void
}) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const need = pendingGrant(widget, grants[widget.manifest.id])
  const gated = !skipGrantGate && (need.permissions.length > 0 || need.domains.length > 0)
  const srcDoc = useMemo(() => buildWidgetSrcdoc(widget, snapshot), [widget.manifest.updatedAt, widget.manifest.id, widget.manifest.size, widget.html, snapshot])

  useEffect(() => {
    if (gated) return
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current
      if (!frame || event.source !== frame.contentWindow) return
      const msg = event.data as {
        source?: string; type?: string; widgetId?: string; action?: string;
        payload?: { title?: string }; key?: string; value?: unknown; id?: number
      }
      if (!msg || msg.source !== 'zlk-widget' || msg.widgetId !== widget.manifest.id) return
      const reply = (id: number | undefined, value: unknown) => {
        if (typeof id !== 'number') return
        frame.contentWindow?.postMessage({ source: 'zlk-host', type: 'zlk-widget-storage-value', id, value }, '*')
      }
      if (msg.type === 'zlk-widget-storage-get') {
        const store = loadWidgetStorage(widget.manifest.id)
        reply(msg.id, typeof msg.key === 'string' && msg.key in store ? store[msg.key] : null)
        return
      }
      if (msg.type === 'zlk-widget-storage-set') {
        if (typeof msg.key !== 'string') { reply(msg.id, null); return }
        const store = loadWidgetStorage(widget.manifest.id)
        const serialized = JSON.stringify(msg.value ?? null)
        if (serialized.length > 20_000) { reply(msg.id, null); return }
        store[msg.key] = msg.value ?? null
        saveWidgetStorage(widget.manifest.id, store)
        reply(msg.id, true)
        return
      }
      if (msg.type === 'zlk-widget-write' && msg.action === 'add-todo') {
        const title = typeof msg.payload?.title === 'string' ? msg.payload.title.trim().slice(0, 80) : ''
        if (!title) return
        void (async () => {
          const ok = await askConfirm('小组件请求修改数据', `添加待办：${title}`, '添加')
          if (!ok) return
          const todos = loadTodos()
          const saved = saveTodos([...todos, { id: newId(), title, done: false, createdAt: Date.now() }])
          onNotice?.(saved ? `已添加待办：${title}` : '待办保存失败', !saved)
        })()
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [gated, widget.manifest.id, widget.manifest.updatedAt, onNotice])

  const shortNeed = [
    ...need.permissions.map(p => ({ data: '本地数据', write: '写入待办', network: '联网', storage: '本地状态' }[p])),
    ...need.domains.map(d => `联网 · ${d}`),
  ].join('、')

  if (gated) {
    return (
      <div className="cw-gate" data-cw-gate={widget.manifest.id}>
        <div className="cw-gate-row">
          <ShieldCheck size={15} />
          <span>申请 <b>{shortNeed}</b></span>
          <button type="button" className="cw-gate-allow" onClick={() => {
            if (!onGrantsChange) return
            onGrantsChange(grantWidget(widget, grants))
          }}>允许</button>
        </div>
        {widget.manifest.reason ? <p>{widget.manifest.reason}</p> : null}
      </div>
    )
  }

  return (
    <div className={`cw-frame cw-${widget.manifest.size}`} data-custom-widget={widget.manifest.id}>
      <iframe
        ref={frameRef}
        title={widget.manifest.name}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        loading="lazy"
      />
    </div>
  )
}

export function CustomWidgetsSection({
  snapshot,
  onNotice,
}: {
  snapshot: unknown
  onNotice: (text: string, warn?: boolean) => void
}) {
  const [widgets, setWidgets] = useState<CustomWidget[]>(() => loadCustomWidgets())
  const [grants, setGrants] = useState<Record<string, WidgetGrant>>(() => loadWidgetGrants())
  const [draft, setDraft] = useState<EditorDraft | null>(null)
  const [error, setError] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const importRef = useRef<HTMLInputElement>(null)

  const persist = (next: CustomWidget[]) => setWidgets(saveCustomWidgets(next))

  const openNew = () => {
    setError('')
    setDraft(emptyDraft())
  }

  const openEdit = (widget: CustomWidget) => {
    setError('')
    setDraft({
      id: widget.manifest.id,
      createdAt: widget.manifest.createdAt,
      name: widget.manifest.name,
      size: widget.manifest.size,
      permissions: [...widget.manifest.permissions],
      domainsInput: widget.manifest.allowedDomains.join(', '),
      reason: widget.manifest.reason,
      html: widget.html,
      prompt: '',
    })
  }

  const saveDraft = () => {
    if (!draft) return
    const checked = validateCustomWidget({
      schema: 'zlkwidget/1',
      manifest: {
        id: draft.id || `cw-${Date.now().toString(36)}-${Math.floor(Math.random() * 1296).toString(36)}`,
        name: draft.name.trim() || '未命名小组件',
        size: draft.size,
        permissions: draft.permissions,
        allowedDomains: draft.permissions.includes('network')
          ? draft.domainsInput.split(/[\s,，;；]+/).map(s => s.trim()).filter(Boolean)
          : [],
        reason: draft.reason,
        createdAt: draft.createdAt || Date.now(),
        updatedAt: Date.now(),
      },
      html: draft.html,
    })
    if (!checked.ok) { setError(checked.error); return }
    const widget = checked.widget
    if (widget.manifest.permissions.includes('network') && widget.manifest.allowedDomains.length === 0) {
      setError('声明了联网权限，就得至少填一个允许的域名')
      return
    }
    const exists = widgets.some(w => w.manifest.id === widget.manifest.id)
    persist(exists ? widgets.map(w => (w.manifest.id === widget.manifest.id ? widget : w)) : [...widgets, widget])
    if (exists) {
      // 代码变了，授权重新确认
      setGrants(revokeWidgetGrant(widget.manifest.id, grants))
    }
    setDraft(null)
    setError('')
    onNotice(`已保存「${widget.manifest.name}」`)
  }

  const removeWidget = async (widget: CustomWidget) => {
    const ok = await askConfirm('删除小组件', `「${widget.manifest.name}」会从列表和本地存储删掉。`)
    if (!ok) return
    persist(widgets.filter(w => w.manifest.id !== widget.manifest.id))
    deleteWidgetStorage(widget.manifest.id)
    setGrants(revokeWidgetGrant(widget.manifest.id, grants))
    onNotice('已删除')
  }

  const exportWidget = async (widget: CustomWidget) => {
    try {
      const result = await saveTextFile(`${widget.manifest.name || widget.manifest.id}.zlkwidget`, serializeWidget(widget), 'application/json')
      if (result === 'none') onNotice('当前环境不支持导出文件', true)
      else onNotice(`已导出「${widget.manifest.name}」`)
    } catch (err) {
      onNotice(err instanceof Error ? err.message : '导出失败', true)
    }
  }

  const importFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    void (async () => {
      try {
        const text = await file.text()
        const parsed = parseWidgetFile(text)
        if (!parsed.ok) { onNotice(parsed.error, true); return }
        const widget = parsed.widget
        const exists = widgets.some(w => w.manifest.id === widget.manifest.id)
        persist(exists ? widgets.map(w => (w.manifest.id === widget.manifest.id ? widget : w)) : [...widgets, widget])
        setGrants(revokeWidgetGrant(widget.manifest.id, grants))
        onNotice(`已导入「${widget.manifest.name}」${exists ? '（覆盖旧版）' : ''}`)
      } catch {
        onNotice('读取文件失败', true)
      }
    })()
  }

  const runAi = async () => {
    if (!draft || aiBusy) return
    if (!draft.prompt.trim()) { setError('先写一句想让小组件干什么'); return }
    setAiBusy(true)
    setError('')
    try {
      const { callRawChatCompletion, parseModelJson } = await import('./lib/classAi')
      const { buildWidgetAiMessages } = await import('./lib/geek/widgets')
      const { raw } = await callRawChatCompletion({
        messages: buildWidgetAiMessages(draft.prompt.trim(), draft.html),
        max_tokens: 4000,
        temperature: 0.3,
      })
      const parsed = parseModelJson(raw) as Record<string, unknown>
      if (!parsed || typeof parsed !== 'object' || typeof parsed.html !== 'string') {
        setError('模型没按格式返回，再试一次')
        return
      }
      const perms = Array.isArray(parsed.permissions)
        ? WIDGET_PERMISSIONS.filter(p => (parsed.permissions as unknown[]).includes(p))
        : draft.permissions
      const domains = Array.isArray(parsed.allowedDomains)
        ? (parsed.allowedDomains as unknown[]).filter((x): x is string => typeof x === 'string').join(', ')
        : draft.domainsInput
      setDraft({
        ...draft,
        name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 40) : draft.name,
        size: WIDGET_SIZES.includes(parsed.size as WidgetSize) ? (parsed.size as WidgetSize) : draft.size,
        permissions: perms,
        domainsInput: domains,
        reason: typeof parsed.reason === 'string' ? parsed.reason.slice(0, 160) : draft.reason,
        html: parsed.html,
      })
      onNotice('AI 已生成，右侧可预览')
    } catch (err) {
      setError(`生成失败：${err instanceof Error ? err.message : '未知原因'}`)
    } finally {
      setAiBusy(false)
    }
  }

  let previewWidget: CustomWidget | null = null
  if (draft?.html.trim()) {
    try { previewWidget = draftToWidget(draft) } catch { previewWidget = null }
  }

  const shortPermission: Record<WidgetPermission, string> = { data: '数据', write: '写入', network: '联网', storage: '存储' }

  return (
    <section className="cw-section">
      <div className="cw-section-head">
        <h2>我的小组件</h2>
        <div className="cw-head-ops">
          <button type="button" className="cw-op" onClick={() => importRef.current?.click()}><Upload size={14} />导入</button>
          <button type="button" className="cw-op is-strong" onClick={openNew}><Plus size={14} />新建</button>
        </div>
      </div>
      <input ref={importRef} type="file" accept=".zlkwidget,application/json" hidden onChange={importFile} />

      {widgets.length === 0 ? (
        <p className="cw-empty">还没有自建小组件</p>
      ) : (
        <div className="wg-grid cw-grid">
          {widgets.map(widget => (
            <article key={widget.manifest.id} className="wg-tile">
              <CustomWidgetFrame
                widget={widget}
                snapshot={snapshot}
                grants={grants}
                onGrantsChange={setGrants}
                onNotice={onNotice}
              />
              <div className="wg-tile-meta">
                <b>{widget.manifest.name}</b>
                <span className="wg-size">{customWidgetSizeLabel(widget.manifest.size)}</span>
                <button type="button" className="cw-icon-btn" aria-label={`编辑${widget.manifest.name}`} title="编辑" onClick={() => openEdit(widget)}><Pencil size={14} /></button>
                <button type="button" className="cw-icon-btn" aria-label={`导出${widget.manifest.name}`} title="导出 .zlkwidget" onClick={() => void exportWidget(widget)}><Download size={14} /></button>
                <button type="button" className="cw-icon-btn is-danger" aria-label={`删除${widget.manifest.name}`} title="删除" onClick={() => void removeWidget(widget)}><Trash2 size={14} /></button>
              </div>
            </article>
          ))}
        </div>
      )}

      {draft && createPortal(
        (<div className="cw-modal-wrap" role="dialog" aria-modal="true" aria-label="小组件工坊">
          <div className="cw-modal-scrim" onClick={() => setDraft(null)} />
          <div className="cw-modal">
            <div className="cw-modal-head">
              <input
                className="cw-name-input"
                aria-label="小组件名称"
                value={draft.name}
                maxLength={40}
                placeholder="未命名小组件"
                onChange={e => setDraft({ ...draft, name: e.target.value })}
              />
              <div className="cw-size-seg" role="group" aria-label="尺寸">
                {WIDGET_SIZES.map(s => (
                  <button type="button" key={s} className={draft.size === s ? 'is-on' : ''} onClick={() => setDraft({ ...draft, size: s })}>
                    {customWidgetSizeLabel(s)}
                  </button>
                ))}
              </div>
              <button type="button" className="cw-icon-btn" aria-label="关闭" onClick={() => setDraft(null)}><X size={18} /></button>
            </div>
            <div className="cw-modal-body">
              <div className="cw-form">
                <div className="cw-ai-row">
                  <input value={draft.prompt} placeholder="告诉 AI 要做什么，或留空自己写" onChange={e => setDraft({ ...draft, prompt: e.target.value })} />
                  <button type="button" className="cw-op is-strong" disabled={aiBusy} onClick={() => void runAi()}>
                    {aiBusy ? <Play size={14} /> : <Wand2 size={14} />}{aiBusy ? '生成中' : '生成'}
                  </button>
                </div>
                <textarea
                  className="cw-code"
                  aria-label="小组件 HTML 代码"
                  spellCheck={false}
                  placeholder="HTML / CSS / JS"
                  value={draft.html}
                  onChange={e => setDraft({ ...draft, html: e.target.value })}
                />
                <div className="cw-perm-row">
                  <span className="cw-perm-label">权限</span>
                  {WIDGET_PERMISSIONS.map(p => {
                    const on = draft.permissions.includes(p)
                    return (
                      <button
                        type="button" key={p} title={PERMISSION_LABEL[p]} aria-pressed={on}
                        className={`cw-perm-chip ${on ? 'is-on' : ''}`}
                        onClick={() => setDraft({ ...draft, permissions: on ? draft.permissions.filter(x => x !== p) : [...draft.permissions, p] })}
                      >{shortPermission[p]}</button>
                    )
                  })}
                </div>
                {draft.permissions.includes('network') && (
                  <input className="cw-inline-input" aria-label="允许联网的域名" value={draft.domainsInput} placeholder="允许域名，逗号分隔" onChange={e => setDraft({ ...draft, domainsInput: e.target.value })} />
                )}
                {draft.permissions.length > 0 && (
                  <input className="cw-inline-input" aria-label="授权理由" value={draft.reason} maxLength={160} placeholder="授权理由（可选）" onChange={e => setDraft({ ...draft, reason: e.target.value })} />
                )}
                {error ? <div className="cw-error" role="alert">{error}</div> : null}
              </div>
              <div className="cw-preview-col">
                <span className="cw-preview-label">预览</span>
                {previewWidget ? (
                  <CustomWidgetFrame widget={previewWidget} snapshot={snapshot} grants={{}} skipGrantGate />
                ) : (
                  <div className="cw-empty">写点 HTML 就能预览</div>
                )}
              </div>
            </div>
            <div className="cw-modal-foot">
              <button type="button" className="cw-op" onClick={() => setDraft(null)}>取消</button>
              <button type="button" className="cw-op is-solid" onClick={saveDraft}>保存</button>
            </div>
          </div>
        </div>),
        document.body,
      )}
    </section>
  )
}