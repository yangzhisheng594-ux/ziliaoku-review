import { useMemo, useRef, useState, type ChangeEvent } from 'react'
import { ChevronDown, ChevronLeft, ChevronUp, Eye, EyeOff, RotateCcw } from 'lucide-react'
import {
  MAX_BOTTOM_TABS,
  MODULES,
  MODULE_BY_ID,
  defaultGeekConfig,
  loadGeekConfig,
  saveGeekConfig,
  type GeekConfig,
  type ModuleId,
} from './lib/geek/customization'

type Props = { onBack: () => void }

const MAX_IMAGE_BYTES = 2_500_000

const COLOR_PRESETS: { value: string; label: string; swatch: string }[] = [
  { value: '', label: '默认', swatch: 'var(--c-3e8056)' },
  { value: '#d97757', label: '陶土橙', swatch: '#d97757' },
  { value: '#6a9bcc', label: '雾蓝', swatch: '#6a9bcc' },
  { value: '#788c5d', label: '橄榄绿', swatch: '#788c5d' },
  { value: '#141413', label: '墨黑', swatch: '#141413' },
]

function readImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) { reject(new Error('不是图片文件')); return }
    if (file.size > MAX_IMAGE_BYTES) { reject(new Error('图片太大，换一张小于 2.5MB 的')); return }
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.readAsDataURL(file)
  })
}

export default function GeekCustomizePage({ onBack }: Props) {
  const [config, setConfig] = useState<GeekConfig>(() => loadGeekConfig())
  const [tab, setTab] = useState<'nav' | 'look' | 'css'>('nav')
  const [note, setNote] = useState('')
  const [cssDraft, setCssDraft] = useState(config.appearance.customCss)
  const bgInput = useRef<HTMLInputElement>(null)
  const logoInput = useRef<HTMLInputElement>(null)

  const update = (next: GeekConfig) => setConfig(saveGeekConfig(next))
  const flash = (text: string) => {
    setNote(text)
    window.setTimeout(() => setNote(cur => (cur === text ? '' : cur)), 1800)
  }

  const bottomCandidates = useMemo(
    () => MODULES.filter(m => m.bottom && !m.fixed && !config.bottomTabs.includes(m.id) && !config.hiddenModules.includes(m.id)),
    [config.bottomTabs, config.hiddenModules],
  )

  const moveIn = <T,>(list: T[], index: number, dir: -1 | 1): T[] => {
    const target = index + dir
    if (target < 0 || target >= list.length) return list
    const copy = [...list]
    ;[copy[index], copy[target]] = [copy[target], copy[index]]
    return copy
  }

  const moveBottom = (index: number, dir: -1 | 1) => {
    const id = config.bottomTabs[index]
    if (!id || id === 'settings') return
    const movable = config.bottomTabs.filter(x => x !== 'settings')
    const nextMovable = moveIn(movable, movable.indexOf(id), dir)
    if (nextMovable === movable) return
    update({ ...config, bottomTabs: [...nextMovable, 'settings'] })
  }

  const removeBottom = (id: ModuleId) => {
    if (id === 'settings') return
    update({ ...config, bottomTabs: config.bottomTabs.filter(x => x !== id) })
  }

  const addBottom = (id: string) => {
    if (!id || config.bottomTabs.length >= MAX_BOTTOM_TABS) return
    update({ ...config, bottomTabs: [...config.bottomTabs.filter(x => x !== 'settings'), id as ModuleId, 'settings'] })
  }

  const toggleHidden = (id: ModuleId) => {
    if (id === 'settings') return
    const hidden = config.hiddenModules.includes(id)
      ? config.hiddenModules.filter(x => x !== id)
      : [...config.hiddenModules, id]
    const bottomTabs = hidden.includes(id) ? config.bottomTabs.filter(x => x !== id) : config.bottomTabs
    if (!bottomTabs.includes('settings')) bottomTabs.push('settings')
    update({ ...config, hiddenModules: hidden, bottomTabs })
  }

  const moveSidebar = (id: ModuleId, dir: -1 | 1) => {
    const index = config.sidebarOrder.indexOf(id)
    if (index < 0) return
    update({ ...config, sidebarOrder: moveIn(config.sidebarOrder, index, dir) })
  }

  const patchAppearance = (patch: Partial<GeekConfig['appearance']>) => {
    update({ ...config, appearance: { ...config.appearance, ...patch } })
  }

  const pickImage = async (event: ChangeEvent<HTMLInputElement>, field: 'backgroundImage' | 'logoImage') => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      patchAppearance({ [field]: await readImageFile(file) })
      flash(field === 'backgroundImage' ? '背景图已换' : 'Logo 已换')
    } catch (error) {
      flash(error instanceof Error ? error.message : '图片读取失败')
    }
  }

  const onReset = () => {
    if (typeof window !== 'undefined' && !window.confirm('恢复默认导航与外观？自建小组件保留。')) return
    setConfig(saveGeekConfig(defaultGeekConfig()))
    setCssDraft('')
    flash('已恢复默认')
  }

  const sidebarModules = config.sidebarOrder.filter(id => MODULE_BY_ID[id]?.sidebar && id !== 'settings')

  return (
    <div className="geek-page" data-page="geek">
      <header className="geek-head">
        <button type="button" className="geek-back" onClick={onBack} aria-label="返回设置"><ChevronLeft size={20} /></button>
        <div className="geek-head-txt">
          <h1>极客定制</h1>
          <p>{note || '导航 · 外观 · 代码'}</p>
        </div>
        <button type="button" className="geek-reset" onClick={onReset}><RotateCcw size={14} />重置</button>
      </header>

      <div className="geek-tabs" role="tablist">
        <button type="button" className={tab === 'nav' ? 'is-on' : ''} onClick={() => setTab('nav')}>导航</button>
        <button type="button" className={tab === 'look' ? 'is-on' : ''} onClick={() => setTab('look')}>外观</button>
        <button type="button" className={tab === 'css' ? 'is-on' : ''} onClick={() => setTab('css')}>代码</button>
      </div>

      {tab === 'nav' ? (
        <>
          <section className="gk-block">
            <div className="gk-block-head">
              <h2>底部导航</h2>
              <span className="gk-count">{config.bottomTabs.length}/{MAX_BOTTOM_TABS}</span>
            </div>
            <div className="gk-rows">
              {config.bottomTabs.map((id, index) => {
                const mod = MODULE_BY_ID[id]
                const fixed = Boolean(mod.fixed)
                return (
                  <div className="gk-row" key={id}>
                    <span className="gk-row-label">{mod.bottomLabel || mod.label}</span>
                    {fixed ? <span className="gk-fixed">固定</span> : (
                      <div className="gk-ops">
                        <button type="button" disabled={index === 0} onClick={() => moveBottom(index, -1)} aria-label="上移"><ChevronUp size={17} /></button>
                        <button type="button" disabled={index >= config.bottomTabs.length - 2} onClick={() => moveBottom(index, 1)} aria-label="下移"><ChevronDown size={17} /></button>
                        <button type="button" onClick={() => removeBottom(id)} aria-label="移出底栏"><span className="gk-minus">−</span></button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            {config.bottomTabs.length < MAX_BOTTOM_TABS && bottomCandidates.length > 0 ? (
              <select className="gk-select" value="" aria-label="添加模块到底栏" onChange={e => addBottom(e.target.value)}>
                <option value="">＋ 添加模块</option>
                {bottomCandidates.map(mod => <option key={mod.id} value={mod.id}>{mod.bottomLabel || mod.label}</option>)}
              </select>
            ) : null}
          </section>

          <section className="gk-block">
            <div className="gk-block-head">
              <h2>侧栏</h2>
              <span className="gk-count">电脑端</span>
            </div>
            <div className="gk-rows gk-rows-cols">
              {sidebarModules.map((id, index) => {
                const mod = MODULE_BY_ID[id]
                const hidden = config.hiddenModules.includes(id)
                return (
                  <div className={`gk-row ${hidden ? 'is-off' : ''}`} key={id}>
                    <button type="button" className="gk-eye" onClick={() => toggleHidden(id)} aria-label={hidden ? `显示${mod.label}` : `隐藏${mod.label}`}>
                      {hidden ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                    <span className="gk-row-label">{mod.label}</span>
                    <div className="gk-ops">
                      <button type="button" disabled={index === 0} onClick={() => moveSidebar(id, -1)} aria-label="上移"><ChevronUp size={17} /></button>
                      <button type="button" disabled={index >= sidebarModules.length - 1} onClick={() => moveSidebar(id, 1)} aria-label="下移"><ChevronDown size={17} /></button>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        </>
      ) : null}

      {tab === 'look' ? (
        <>
          <section className="gk-block">
            <div className="gk-block-head"><h2>主题色</h2><span className="gk-count">{COLOR_PRESETS.find(c => c.value === config.appearance.accent)?.label || config.appearance.accent || '默认'}</span></div>
            <div className="gk-swatches">
              {COLOR_PRESETS.map(c => (
                <button
                  type="button" key={c.value || 'default'} className={`gk-swatch ${config.appearance.accent === c.value ? 'is-on' : ''}`}
                  style={{ background: c.swatch }} aria-label={c.label} title={c.label}
                  onClick={() => patchAppearance({ accent: c.value })}
                />
              ))}
              <label className="gk-custom-color">
                <input type="color" aria-label="自定义主题色" value={config.appearance.accent || '#3e8056'} onChange={e => patchAppearance({ accent: e.target.value })} />
                自定义
              </label>
            </div>
          </section>

          <section className="gk-block">
            <div className="gk-block-head"><h2>排版</h2></div>
            <label className="gk-slider">
              <span>字号</span>
              <input type="range" min="85" max="135" step="5" value={Math.round(config.appearance.fontScale * 100)} onChange={e => patchAppearance({ fontScale: Number(e.target.value) / 100 })} />
              <b>{Math.round(config.appearance.fontScale * 100)}%</b>
            </label>
            <label className="gk-slider">
              <span>圆角</span>
              <input type="range" min="50" max="200" step="10" value={Math.round(config.appearance.radiusScale * 100)} onChange={e => patchAppearance({ radiusScale: Number(e.target.value) / 100 })} />
              <b>{Math.round(config.appearance.radiusScale * 100)}%</b>
            </label>
            <label className="gk-slider">
              <span>Logo 圆角</span>
              <input type="range" min="0" max="60" step="1" value={config.appearance.logoRadius} onChange={e => patchAppearance({ logoRadius: Number(e.target.value) })} />
              <b>{config.appearance.logoRadius}px</b>
            </label>
          </section>

          <section className="gk-block">
            <div className="gk-block-head"><h2>图像</h2></div>
            <div className="gk-row">
              {config.appearance.backgroundImage ? <span className="gk-thumb" style={{ backgroundImage: `url("${config.appearance.backgroundImage}")` }} /> : <span className="gk-thumb is-empty" />}
              <span className="gk-row-label">背景图</span>
              <div className="gk-text-ops">
                <button type="button" onClick={() => bgInput.current?.click()}>{config.appearance.backgroundImage ? '更换' : '选择'}</button>
                {config.appearance.backgroundImage ? <button type="button" onClick={() => patchAppearance({ backgroundImage: '' })}>清除</button> : null}
              </div>
            </div>
            <div className="gk-row">
              {config.appearance.logoImage ? <img className="gk-thumb" src={config.appearance.logoImage} alt="" /> : <img className="gk-thumb" src="/app-icon.png" alt="" />}
              <span className="gk-row-label">App Logo</span>
              <div className="gk-text-ops">
                <button type="button" onClick={() => logoInput.current?.click()}>{config.appearance.logoImage ? '更换' : '选择'}</button>
                {config.appearance.logoImage ? <button type="button" onClick={() => patchAppearance({ logoImage: '' })}>恢复</button> : null}
              </div>
            </div>
            <input ref={bgInput} type="file" accept="image/*" hidden onChange={e => pickImage(e, 'backgroundImage')} />
            <input ref={logoInput} type="file" accept="image/*" hidden onChange={e => pickImage(e, 'logoImage')} />
          </section>
        </>
      ) : null}

      {tab === 'css' ? (
        <section className="gk-block">
          <div className="gk-block-head">
            <h2>自定义 CSS</h2>
            <div className="gk-text-ops">
              <button type="button" onClick={() => { setCssDraft(''); patchAppearance({ customCss: '' }); flash('CSS 已清空') }}>清空</button>
              <button type="button" className="is-strong" onClick={() => { patchAppearance({ customCss: cssDraft.slice(0, 20000) }); flash('CSS 已应用') }}>应用</button>
            </div>
          </div>
          <textarea
            className="gk-code"
            rows={12}
            spellCheck={false}
            placeholder=".page-content { padding-top: 20px; }"
            value={cssDraft}
            onChange={e => setCssDraft(e.target.value)}
          />
        </section>
      ) : null}
    </div>
  )
}