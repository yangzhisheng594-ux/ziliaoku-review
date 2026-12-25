/** 4.3.0：个人 Agent 设置各页共用的小组件（行/开关/胶囊/下拉/输入，全是 Settings.css 现有样式）。 */
import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { MikaSettings } from '../lib/agent/mikaSettings'

export type AgentCtxValue = {
  s: MikaSettings
  mutate: (fn: (cur: MikaSettings) => MikaSettings) => void
}

export const AgentCtx = createContext<AgentCtxValue | null>(null)

export function useAgent(): AgentCtxValue {
  const ctx = useContext(AgentCtx)
  if (!ctx) throw new Error('AgentCtx 未提供')
  return ctx
}

export function SubPage({ title, onBack, section, children }: { title: string; onBack: () => void; section: string; children: ReactNode }) {
  return <section className="settings-page" data-page="agent" data-agent-section={section}>
    <header className="settings-head">
      <button type="button" className="settings-back" aria-label="返回个人 Agent" onClick={onBack}><ChevronLeft size={22} /></button>
      <h1>{title}</h1>
    </header>
    {children}
  </section>
}

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return <div className="settings-group">
    {title && <p className="settings-title">{title}</p>}
    {children}
  </div>
}

export function NavRow({ label, value, sub, icon, onClick, rowAttr }: {
  label: string; value?: ReactNode; sub?: ReactNode; icon?: ReactNode; onClick: () => void; rowAttr?: string
}) {
  return <button type="button" className="settings-row settings-row-button" data-agent-row={rowAttr} onClick={onClick}>
    {icon}
    <span className="settings-row-text"><b>{label}</b>{sub && <small>{sub}</small>}</span>
    {value !== undefined && <span className="settings-row-value">{value}</span>}
    <ChevronRight size={17} className="settings-row-end" aria-hidden="true" />
  </button>
}

export function InfoRow({ label, value, sub }: { label: string; value?: ReactNode; sub?: ReactNode }) {
  // 4.3.1 去丑：标题 + 右侧值一行，说明文字另起一行占满宽度（不再被右侧的值挤成窄列断行）
  return <div className="settings-row settings-row-stack agent-info-row">
    <div className="agent-info-line">
      <span className="settings-row-text"><b>{label}</b></span>
      {value !== undefined && <span className="settings-row-value">{value}</span>}
    </div>
    {sub && <small className="agent-info-sub">{sub}</small>}
  </div>
}

export function ToggleRow({ label, sub, checked, onChange, ariaLabel }: {
  label: string; sub?: ReactNode; checked: boolean; onChange: (next: boolean) => void; ariaLabel?: string
}) {
  return <div className="settings-row">
    <span className="settings-row-text"><b>{label}</b>{sub && <small>{sub}</small>}</span>
    <button
      type="button" role="switch" aria-checked={checked} aria-label={ariaLabel ?? label}
      className={`settings-switch${checked ? ' on' : ''}`}
      onClick={() => onChange(!checked)}
    />
  </div>
}

export type ChipOption<T extends string> = { value: T; label: string; hint?: string }

export function ChipsRow<T extends string>({ label, sub, options, value, onChange }: {
  label: string; sub?: ReactNode; options: ChipOption<T>[]; value: T; onChange: (next: T) => void
}) {
  const current = options.find(o => o.value === value)
  return <div className="settings-row settings-row-stack">
    <span className="settings-row-text"><b>{label}</b>{sub && <small>{sub}</small>}</span>
    <div className="settings-chips" role="group" aria-label={label}>
      {options.map(o => <button
        key={o.value} type="button" aria-pressed={value === o.value}
        className={`settings-chip${value === o.value ? ' active' : ''}`}
        onClick={() => onChange(o.value)}
      >{o.label}</button>)}
    </div>
    {current?.hint && <small className="agent-opt-hint">{current.hint}</small>}
  </div>
}

export function SelectRow({ label, sub, value, onChange, options, ariaLabel }: {
  label: string; sub?: ReactNode; value: string; onChange: (next: string) => void
  options: { value: string; label: string }[]; ariaLabel?: string
}) {
  const has = options.some(o => o.value === value)
  return <div className="settings-row settings-row-stack">
    <span className="settings-row-text"><b>{label}</b>{sub && <small>{sub}</small>}</span>
    <select className="np-select settings-select-block" aria-label={ariaLabel ?? label} value={value} onChange={e => onChange(e.target.value)}>
      {!has && <option value={value}>{value || '未设置'}</option>}
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  </div>
}

/** 4.4.4：Mika 同款单选行（标题 + 副标题 + 右侧单选圈）。 */
export function RadioRow({ label, sub, selected, onClick, rowAttr }: {
  label: string; sub?: ReactNode; selected: boolean; onClick: () => void; rowAttr?: string
}) {
  return <button type="button" role="radio" aria-checked={selected} className="settings-row settings-row-button settings-radio-row" data-agent-row={rowAttr} onClick={onClick}>
    <span className="settings-row-text"><b>{label}</b>{sub && <small>{sub}</small>}</span>
    <span className={`settings-radio${selected ? ' on' : ''}`} aria-hidden="true" />
  </button>
}

/** 4.4.4：Mika 同款档位滑杆（标题 + 右侧当前档 + 一根 range）。 */
export function StepSlider({ label, options, value, onChange }: {
  label: string; options: { value: string; label: string }[]; value: string; onChange: (next: string) => void
}) {
  const index = Math.max(0, options.findIndex(o => o.value === value))
  const current = options[index]
  return <div className="settings-row settings-row-stack">
    <div className="agent-info-line">
      <span className="settings-row-text"><b>{label}</b></span>
      <span className="settings-row-value">{current?.label ?? ''}</span>
    </div>
    <input
      type="range" className="settings-step-range" min={0} max={Math.max(0, options.length - 1)} step={1}
      value={index} aria-label={label} aria-valuetext={current?.label}
      onChange={e => { const next = options[Number(e.target.value)]; if (next) onChange(next.value) }}
    />
  </div>
}

export function Banner({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <div className={`np-banner${tone === 'warn' ? ' is-warn' : ' is-info'}`} style={{ marginTop: 8, marginBottom: 8 }}>{children}</div>
}

export function TestId({ id, children }: { id: string; children: ReactNode }) {
  return <div data-agent-test={id}>{children}</div>
}