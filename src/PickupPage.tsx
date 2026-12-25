/**
 * 取件码页：身份码大按钮 + 待取快递列表 + 自定义 deeplink。
 * 视觉只引用 theme.css 的 token（白底、单一强调蓝、hairline 分隔），不引入新的强调色。
 */
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ChevronRight, Package, RotateCcw, Save, Settings2, X } from 'lucide-react'
import {
  PICKUP_ENTRIES, customLinksFor, entryInstallState, launchPickup, loadPickupCustomLinks,
  parseCustomLinkLines, pickupBridgeAvailable, readPickupInstalled, savePickupCustomLinks,
  type PickupEntry,
} from './lib/pickup'
import {
  PICKUP_CARRIERS, addLocalParcel, loadLocalParcels, parcelStations, removeLocalParcel,
  saveLocalParcels, sortLocalParcels, toggleLocalParcelPicked, type LocalParcel,
} from './lib/pickupLocal'
import './PickupPage.css'

const CODE_ENTRIES = PICKUP_ENTRIES.filter(entry => entry.category === 'code')
const PENDING_ENTRIES = PICKUP_ENTRIES.filter(entry => entry.category === 'pending')

export function PickupPage() {
  const [custom, setCustom] = useState<Record<string, string[]>>(loadPickupCustomLinks)
  const [installed] = useState<Record<string, boolean> | null>(() => readPickupInstalled())
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorKey, setEditorKey] = useState(PICKUP_ENTRIES[0].key)
  const [draft, setDraft] = useState('')
  const [draftHint, setDraftHint] = useState('')
  // 包裹簿（C4 精简大字码 + C7）：只存本机，不读短信/通知
  const [parcels, setParcels] = useState<LocalParcel[]>(loadLocalParcels)
  const [carrier, setCarrier] = useState<string>(PICKUP_CARRIERS[0])
  const [parcelCode, setParcelCode] = useState('')
  const [parcelStation, setParcelStation] = useState('')
  const [parcelNote, setParcelNote] = useState('')
  const [bigCode, setBigCode] = useState<LocalParcel | null>(null)
  const flashTimer = useRef<number | null>(null)
  const hasBridge = pickupBridgeAvailable()

  useEffect(() => () => {
    if (flashTimer.current) window.clearTimeout(flashTimer.current)
  }, [])

  useEffect(() => {
    if (!bigCode) return
    const onBack = (event: Event) => {
      event.preventDefault()
      setBigCode(null)
    }
    window.addEventListener('library-back', onBack)
    return () => window.removeEventListener('library-back', onBack)
  }, [bigCode])

  const flash = (text: string) => {
    setMessage(text)
    setError('')
    if (flashTimer.current) window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setMessage(current => current === text ? '' : current), 3200)
  }

  const fail = (text: string) => {
    setError(text)
    setMessage('')
  }

  const currentEditor = PICKUP_ENTRIES.find(entry => entry.key === editorKey) ?? PICKUP_ENTRIES[0]

  const openEditor = () => {
    if (!editorOpen) {
      const selected = PICKUP_ENTRIES.find(entry => entry.key === editorKey) ?? PICKUP_ENTRIES[0]
      setDraft(customLinksFor(selected.key, custom).join('\n'))
      setDraftHint('')
    }
    setEditorOpen(!editorOpen)
  }

  const selectEditorEntry = (key: string) => {
    setEditorKey(key)
    setDraft(customLinksFor(key, custom).join('\n'))
    setDraftHint('')
  }

  const saveEditor = () => {
    const { links, invalid } = parseCustomLinkLines(draft)
    const next = { ...custom, [editorKey]: links }
    if (!savePickupCustomLinks(next)) {
      fail('没保存上，手机存储空间可能满了')
      return
    }
    const clean = loadPickupCustomLinks()
    setCustom(clean)
    setDraft(clean[editorKey]?.join('\n') ?? '')
    setDraftHint(invalid.length ? `已保存 ${links.length} 条；忽略 ${invalid.length} 条不支持的链接` : '已保存，优先使用自定义链接')
    flash(links.length ? '已保存自定义入口' : '已清空，改用内置链接')
  }

  const resetEditor = () => {
    const next = { ...custom }
    delete next[editorKey]
    savePickupCustomLinks(next)
    const clean = loadPickupCustomLinks()
    setCustom(clean)
    setDraft('')
    setDraftHint('已恢复内置链接')
    flash('已恢复内置链接')
  }

  const handleOpen = (entry: PickupEntry) => {
    const customUris = customLinksFor(entry.key, custom)
    const result = launchPickup(entry, customUris)
    if (result === 'link') {
      flash(`正在打开「${entry.title}」`)
      return
    }
    if (result === 'app') {
      flash(`「${entry.appName}」没有公开直达页，已打开 App，请在 App 内查看`)
      return
    }
    if (result === 'web') {
      flash(`直达链接没响应，已用网页打开「${entry.title}」`)
      return
    }
    if (result === 'desktop') {
      flash('电脑上没有手机 App，已用网页打开；手机上才会唤起 App')
      return
    }
    fail(entry.webUri
      ? `打不开「${entry.title}」：没装${entry.appName}，网页也没打开`
      : `打不开「${entry.title}」：手机里要先装${entry.appName}`)
  }

  const stateText = (entry: PickupEntry): { label: string; cls: string } => {
    const state = entryInstallState(entry, installed)
    if (state === 'ready') return { label: '已安装', cls: 'is-ready' }
    if (state === 'missing') return { label: entry.webUri ? '未安装 · 网页打开' : '未安装', cls: 'is-missing' }
    return { label: hasBridge ? '打开' : '网页打开', cls: '' }
  }

  const commitParcels = (next: LocalParcel[], okText: string) => {
    if (!saveLocalParcels(next)) {
      fail('没保存上，手机存储空间可能满了')
      return
    }
    setParcels(next)
    flash(okText)
  }

  const submitParcel = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const result = addLocalParcel(parcels, { carrier, code: parcelCode, station: parcelStation, note: parcelNote })
    if (!result.ok) {
      fail(result.error)
      return
    }
    if (!saveLocalParcels(result.items)) {
      fail('没保存上，手机存储空间可能满了')
      return
    }
    setParcels(result.items)
    setParcelCode('')
    setParcelNote('')
    flash(`已记下 ${result.parcel.carrier} 取件码`)
  }

  const toggleParcelPicked = (parcel: LocalParcel) => {
    const next = toggleLocalParcelPicked(parcels, parcel.id)
    commitParcels(next, parcel.picked ? '已恢复为待取' : '已标记取件')
  }

  const deleteParcel = (parcel: LocalParcel) => {
    if (bigCode?.id === parcel.id) setBigCode(null)
    commitParcels(removeLocalParcel(parcels, parcel.id), '已删除包裹')
  }

  const sortedParcels = sortLocalParcels(parcels)
  const pendingCount = parcels.filter(parcel => !parcel.picked).length

  return <section className="pickup-page">
    <div className="pickup-head">
      <div>
        <h1><Package size={20} />取件码</h1>
        <p>一键跳到各平台身份码和待取快递。只发起跳转，不读账号、短信、取件码和通知。</p>
      </div>
      <button type="button" className="button" onClick={openEditor} aria-expanded={editorOpen}>
        <Settings2 size={15} />自定义链接
      </button>
    </div>

    {(message || error) && <div className={`pickup-notice${error ? ' is-error' : ''}`} role="status">{error || message}</div>}

    {!hasBridge && <p className="pickup-foot">当前是电脑端：点身份码会用网页打开，待取快递类入口需在手机上看。</p>}

    <div className="pickup-section">
      <div className="pickup-section-title"><b>身份码</b><small>驿站亮码</small></div>
      <div className="pickup-code-grid">
        {CODE_ENTRIES.map(entry => {
          const state = stateText(entry)
          return <button type="button" key={entry.key} className="pickup-tile" data-pickup-key={entry.key} onClick={() => handleOpen(entry)}>
            <span className="pickup-tile-name">{entry.title}</span>
            <span className="pickup-tile-sub">{entry.subtitle}</span>
            <span className={`pickup-state ${state.cls}`}>{state.label}</span>
          </button>
        })}
      </div>
    </div>

    <div className="pickup-section">
      <div className="pickup-section-title"><b>待取快递</b><small>看取件码和驿站</small></div>
      <div className="pickup-list">
        {PENDING_ENTRIES.map(entry => {
          const state = stateText(entry)
          return <button type="button" key={entry.key} className="pickup-row" data-pickup-key={entry.key} onClick={() => handleOpen(entry)}>
            <span className="pickup-row-main"><b>{entry.title}</b><small>{entry.subtitle}</small></span>
            <span className={`pickup-state ${state.cls}`}>{state.label}</span>
            <ChevronRight size={17} />
          </button>
        })}
      </div>
    </div>

    <div className="pickup-section" data-pickup-local>
      <div className="pickup-section-title"><b>我的包裹簿</b><small>{pendingCount ? `${pendingCount} 件待取 · 本机保存` : '本机保存 · 不读短信'}</small></div>
      <form className="pickup-local-form" onSubmit={submitParcel}>
        <label className="pickup-local-field pickup-local-field-carrier">快递
          <select aria-label="包裹快递公司" value={carrier} onChange={event => setCarrier(event.target.value)}>
            {PICKUP_CARRIERS.map(item => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <label className="pickup-local-field pickup-local-field-code">取件码
          <input aria-label="包裹取件码" value={parcelCode} maxLength={30} placeholder="如 3-2-1024"
            onChange={event => setParcelCode(event.target.value)} />
        </label>
        <label className="pickup-local-field">驿站 / 地址
          <input aria-label="包裹驿站" value={parcelStation} maxLength={40} list="pickup-stations" placeholder="如 菜鸟驿站(东门)"
            onChange={event => setParcelStation(event.target.value)} />
        </label>
        <label className="pickup-local-field">备注
          <input aria-label="包裹备注" value={parcelNote} maxLength={60} placeholder="选填，如 两件 / 大件"
            onChange={event => setParcelNote(event.target.value)} />
        </label>
        <button type="submit" className="button button-primary pickup-local-add" aria-label="添加包裹">添加包裹</button>
        <datalist id="pickup-stations">
          {parcelStations(parcels).map(station => <option key={station} value={station} />)}
        </datalist>
      </form>
      {sortedParcels.length > 0 ? <div className="pickup-local-list">
        {sortedParcels.map(parcel => {
          const detail = [parcel.station, parcel.note].filter(Boolean).join(' · ') || '未填驿站'
          return <div key={parcel.id} className={`pickup-local-item${parcel.picked ? ' is-picked' : ''}`} data-parcel-id={parcel.id}>
            <div className="pickup-local-main">
              <span className="pickup-local-carrier">{parcel.carrier}</span>
              <b className="pickup-local-code">{parcel.code}</b>
              <small>{detail}</small>
            </div>
            <div className="pickup-local-actions">
              {!parcel.picked && <button type="button" className="button button-secondary" data-parcel-big onClick={() => setBigCode(parcel)}>大字</button>}
              <button type="button" className="button button-secondary" data-parcel-toggle onClick={() => toggleParcelPicked(parcel)}>{parcel.picked ? '撤销' : '已取'}</button>
              <button type="button" className="icon-button" aria-label={`删除包裹 ${parcel.code}`} onClick={() => deleteParcel(parcel)}><X size={15} /></button>
            </div>
          </div>
        })}
      </div> : <p className="pickup-foot">还没有包裹。把取件码记在这里，到驿站点「大字」亮码。</p>}
    </div>

    {editorOpen && <div className="pickup-editor">
      <div className="pickup-editor-head">
        <b>入口设置</b>
        <button type="button" className="icon-button" aria-label="关闭入口设置" onClick={() => setEditorOpen(false)}><X size={16} /></button>
      </div>
      <label className="pickup-editor-field">选择入口
        <select value={editorKey} onChange={event => selectEditorEntry(event.target.value)} aria-label="选择要修改的入口">
          {PICKUP_ENTRIES.map(entry => <option key={entry.key} value={entry.key}>{entry.title}</option>)}
        </select>
      </label>
      <label className="pickup-editor-field">自定义 deeplink（每行一条，优先尝试）
        <textarea rows={4} value={draft} spellCheck={false} aria-label="自定义 deeplink"
          placeholder={currentEditor.chains.flatMap(chain => chain.uris).join('\n')}
          onChange={event => { setDraft(event.target.value); setDraftHint('') }} />
      </label>
      {draftHint && <p className="pickup-editor-hint">{draftHint}</p>}
      <div className="pickup-editor-actions">
        <button type="button" className="button button-primary" onClick={saveEditor}><Save size={15} />保存</button>
        <button type="button" className="button" onClick={resetEditor}><RotateCcw size={15} />恢复默认</button>
      </div>
      <p className="pickup-editor-note">留空或恢复默认即用内置链接。只接受普通 deeplink 或 http(s) 链接。</p>
    </div>}

    <p className="pickup-foot">内置入口链接来自开源项目 QuickJump（MIT）。平台改版导致失效时，在「自定义链接」里粘贴新链接即可。</p>

    {bigCode && <div className="pickup-bigcode" role="dialog" aria-modal="true" aria-label="取件大字码" data-pickup-bigcode>
      <div className="pickup-bigcode-head">
        <span>{bigCode.carrier}</span>
        <button type="button" className="icon-button" aria-label="关闭大字码" onClick={() => setBigCode(null)}><X size={20} /></button>
      </div>
      <div className="pickup-bigcode-body">
        <small>{bigCode.station || '取件码'}</small>
        <b className="pickup-bigcode-code">{bigCode.code}</b>
        {bigCode.note && <p>{bigCode.note}</p>}
      </div>
      <div className="pickup-bigcode-actions">
        <button type="button" className="button button-secondary" onClick={() => setBigCode(null)}>关闭</button>
        <button type="button" className="button button-primary" onClick={() => { toggleParcelPicked(bigCode); setBigCode(null) }}>标记已取</button>
      </div>
    </div>}
  </section>
}