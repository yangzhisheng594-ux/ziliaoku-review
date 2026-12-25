import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, RefreshCw } from 'lucide-react'
import { buildLocalWidgetSnapshot, isWidgetBridgeAvailable, pushWidgetSnapshot, requestPinWidget, type WidgetKind, type WidgetSnapshot } from './lib/widgetBridge'
import { readJson, writeJson } from './lib/safeStorage'
import { WIDGET_LAYOUT_KEY } from './lib/agent/localAgentData'
import { WIDGET_DEFAULT_ORDER, WIDGET_META, WidgetPreview } from './WidgetPreview'
import { CustomWidgetsSection } from './CustomWidgetsSection'
import './nextPages.css'
import './WidgetsHub.css'

type LayoutItem = { kind: WidgetKind; enabled: boolean }

function defaultLayout(): LayoutItem[] {
  return WIDGET_DEFAULT_ORDER.map(kind => ({ kind, enabled: true }))
}

function loadLayout(): LayoutItem[] {
  const raw = readJson<unknown>(WIDGET_LAYOUT_KEY, null)
  if (!Array.isArray(raw)) return defaultLayout()
  const known = raw
    .filter((x): x is LayoutItem => Boolean(x && typeof (x as LayoutItem).kind === 'string' && WIDGET_DEFAULT_ORDER.includes((x as LayoutItem).kind)))
    .map(x => ({ kind: x.kind, enabled: Boolean(x.enabled) }))
  for (const kind of WIDGET_DEFAULT_ORDER) if (!known.some(k => k.kind === kind)) known.push({ kind, enabled: true })
  return known
}

export function WidgetsHubPage(_props: { onNavigate: (page: string) => void }) {
  const [snapshot, setSnapshot] = useState<WidgetSnapshot | null>(null)
  const [layout, setLayout] = useState<LayoutItem[]>(() => loadLayout())
  const [msg, setMsg] = useState<{ text: string; warn: boolean } | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const canPin = isWidgetBridgeAvailable()

  const refresh = async (manual = false) => {
    if (manual) setRefreshing(true)
    try {
      const snap = await buildLocalWidgetSnapshot()
      setSnapshot(snap)
      const pushed = await pushWidgetSnapshot()
      if (manual) {
        setMsg(pushed
          ? { text: '已同步到桌面', warn: false }
          : { text: isWidgetBridgeAvailable() ? '同步失败，请重试' : '预览已刷新', warn: false })
      }
    } catch (err) {
      if (manual) setMsg({ text: `刷新失败：${err instanceof Error ? err.message : String(err)}（保留上次预览）`, warn: true })
    } finally {
      if (manual) setRefreshing(false)
    }
  }

  useEffect(() => { void refresh() }, [])
  useEffect(() => { writeJson(WIDGET_LAYOUT_KEY, layout) }, [layout])

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir
    if (target < 0 || target >= layout.length) return
    const next = [...layout]
    ;[next[index], next[target]] = [next[target], next[index]]
    setLayout(next)
  }

  const pin = (kind: WidgetKind) => {
    const res = requestPinWidget(kind)
    setMsg({ text: res.message, warn: !res.ok })
    if (res.ok) void pushWidgetSnapshot()
  }

  const visible = layout.filter(item => item.enabled)

  return (
    <section className="np-page wg-page" data-page="widgets">
      <div className="wg-head">
        <h1>桌面小组件</h1>
        <button
          type="button"
          className={`np-btn wg-refresh ${refreshing ? 'is-spinning' : ''}`}
          disabled={refreshing}
          aria-label="刷新小组件预览"
          title="刷新预览数据"
          onClick={() => void refresh(true)}
        >
          <RefreshCw size={16} />
        </button>
      </div>

      {msg && <div className={`wg-toast ${msg.warn ? 'is-warn' : ''}`} role="status">{msg.text}</div>}

      <CustomWidgetsSection snapshot={snapshot} onNotice={(text, warn) => setMsg({ text, warn: Boolean(warn) })} />

      <h2 className="wg-section-title">系统组件</h2>
      <div className="wg-grid">
        {visible.map(({ kind }) => {
          const meta = WIDGET_META[kind]
          const preview = snapshot?.[kind]
          return (
            <article key={kind} className="wg-tile" data-widget-kind={kind}>
              {preview
                ? <WidgetPreview kind={kind} data={preview} />
                : <div className={`wv-preview wv-${meta.span}`}><div className="wv-card"><div className="wv-title">{meta.name}</div><div className="wv-line">正在读取…</div></div></div>}
              <div className="wg-tile-meta">
                <b>{meta.name}</b>
                <span className="wg-size">{meta.size}</span>
                {canPin && (
                  <button type="button" className="wg-add" aria-label={`添加${meta.name}到桌面`} title="添加到桌面" onClick={() => pin(kind)}>
                    <Plus size={16} />
                  </button>
                )}
              </div>
            </article>
          )
        })}
      </div>

      <details className="wg-custom">
        <summary>显示与排序（{visible.length}/{layout.length}）</summary>
        <div style={{ marginTop: 6 }}>
          {layout.map((item, idx) => (
            <div key={item.kind} className="wg-custom-row">
              <label>
                <input type="checkbox" checked={item.enabled} onChange={e => setLayout(layout.map((l, i) => i === idx ? { ...l, enabled: e.target.checked } : l))} />
                {WIDGET_META[item.kind].name}
              </label>
              <button type="button" className="np-btn" disabled={idx === 0} onClick={() => move(idx, -1)} aria-label="上移"><ArrowUp size={14} /></button>
              <button type="button" className="np-btn" disabled={idx === layout.length - 1} onClick={() => move(idx, 1)} aria-label="下移"><ArrowDown size={14} /></button>
            </div>
          ))}
        </div>
      </details>
    </section>
  )
}