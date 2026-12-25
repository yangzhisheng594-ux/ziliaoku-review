/** 4.3.0 人格页 + 记忆页（人格照 Mika 五段选项加说明；记忆加搜索/改一改/字数上限/来源）。 */
import { useEffect, useRef, useState } from 'react'
import { Plus, Star, Trash2, Undo2 } from 'lucide-react'
import { getSharedMemoryStore, isMemoryInferenceAllowed, loadAgentPersona, saveAgentPersona, setMemoryInferenceAllowed } from '../lib/agent/localAgentData'
import { syncAgentPersonaToNative } from '../lib/floatingBall'
import {
  buildAgentPersonaLayer, cleanPersonaNickname, DEFAULT_AGENT_PERSONA, formatTemperature, normalizeAgentPersona,
  PERSONA_MAX_NICKNAME, type AgentPersona, type PersonaBase, type PersonaLevel,
} from '../lib/agent/persona'
import type { MemoryItem, MemoryKind } from '../lib/agent/memoryStore'
import { Banner, ChipsRow, Group, SubPage } from './shared'

const PERSONA_BASE_OPTIONS: { value: PersonaBase; label: string; hint: string }[] = [
  { value: 'default', label: '默认', hint: '资料哭平常的说话方式' },
  { value: 'crisp', label: '干练', hint: '先说结果，句子短，不客套' },
  { value: 'warm', label: '友好', hint: '像熟人一样自然，不过分热络' },
  { value: 'playful', label: '活泼', hint: '轻松一点，可以带点俏皮' },
]
const PERSONA_EMOJI_OPTIONS: { value: PersonaLevel; label: string; hint: string }[] = [
  { value: 'less', label: '少一点', hint: '少用表情符号' },
  { value: 'default', label: '默认', hint: '不多不少' },
  { value: 'more', label: '多一点', hint: '可以多用一点表情符号' },
]
const PERSONA_LENGTH_OPTIONS: { value: PersonaLevel; label: string; hint: string }[] = [
  { value: 'less', label: '更短', hint: '事情办完后的回答写得更短' },
  { value: 'default', label: '默认', hint: '事情办完后的回答保持默认长度' },
  { value: 'more', label: '更详细', hint: '事情办完后的回答写得更详细' },
]
const PERSONA_PROGRESS_OPTIONS: { value: PersonaLevel; label: string; hint: string }[] = [
  { value: 'less', label: '简短', hint: '办事时每一步旁边那句话写简短' },
  { value: 'default', label: '默认', hint: '办事时每一步旁边那句话保持默认' },
  { value: 'more', label: '详细', hint: '办事时每一步旁边那句话写详细' },
]
const PERSONA_TEMPERATURE_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: '默认（不传）' },
  { value: 0, label: '0.0 最稳' },
  { value: 0.2, label: '0.2' },
  { value: 0.4, label: '0.4' },
  { value: 0.6, label: '0.6' },
  { value: 0.8, label: '0.8' },
  { value: 1.0, label: '1.0' },
  { value: 1.2, label: '1.2' },
  { value: 1.5, label: '1.5 最发散' },
]

export function PersonaPage({ onBack }: { onBack: () => void }) {
  const [persona, setPersona] = useState<AgentPersona>(() => loadAgentPersona())
  const personaRef = useRef(persona)
  const [personaMsg, setPersonaMsg] = useState('')
  const commitPersona = (patch: Partial<AgentPersona>) => {
    // 用 ref 合并：同一拍里连点两个选项时闭包里的 persona 还是旧值，会互相覆盖
    const next = normalizeAgentPersona({ ...personaRef.current, ...patch })
    personaRef.current = next
    setPersona(next)
    saveAgentPersona(next)
    syncAgentPersonaToNative(buildAgentPersonaLayer(next), next.temperature)
    setPersonaMsg('已保存，从下一条消息起生效')
  }
  const normalized = normalizeAgentPersona(persona)
  const d = DEFAULT_AGENT_PERSONA
  const adjusted = normalized.base !== d.base || normalized.emoji !== d.emoji || normalized.length !== d.length
    || normalized.progress !== d.progress || normalized.nickname !== d.nickname || normalized.instruction !== d.instruction

  return <SubPage title="人格" section="persona" onBack={onBack}>
    <Group>
      <div className="np-between" style={{ padding: '12px 16px 4px', gap: 8 }}>
        <span className="np-muted" style={{ margin: 0 }}>只改资料哭怎么说话，从下一条消息起生效；同样带到悬浮球。</span>
        <div className="np-row" style={{ gap: 6 }}>
          {adjusted && <span className="np-badge risk-medium">已调整</span>}
          <button type="button" className="np-btn" onClick={() => commitPersona(DEFAULT_AGENT_PERSONA)}>恢复默认</button>
        </div>
      </div>
      <ChipsRow label="基础风格和语气" options={PERSONA_BASE_OPTIONS} value={persona.base} onChange={v => commitPersona({ base: v })} />
      <ChipsRow label="表情符号" options={PERSONA_EMOJI_OPTIONS} value={persona.emoji} onChange={v => commitPersona({ emoji: v })} />
      <ChipsRow label="回答篇幅" sub="事情办完后的回答写多长。" options={PERSONA_LENGTH_OPTIONS} value={persona.length} onChange={v => commitPersona({ length: v })} />
      <ChipsRow label="进度说明" sub="办事时每一步旁边那句话写多少。" options={PERSONA_PROGRESS_OPTIONS} value={persona.progress} onChange={v => commitPersona({ progress: v })} />
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>称呼</b><small>资料哭提到自己时用的名字，留空就是默认；App 的名字不变。最多 {PERSONA_MAX_NICKNAME} 个字，只能用文字、数字和空格。</small></span>
        <input className="np-input" maxLength={PERSONA_MAX_NICKNAME} placeholder="称呼（默认 资料哭）" aria-label="助理称呼" value={persona.nickname}
          onChange={e => setPersona({ ...persona, nickname: e.target.value })}
          onBlur={e => commitPersona({ nickname: cleanPersonaNickname(e.currentTarget.value) })} />
      </div>
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>指令</b><small>语气、长度、措辞、格式…… · {persona.instruction.length} / 4000 字</small></span>
        <textarea className="np-input" style={{ width: '100%', minHeight: 74, resize: 'vertical' }} maxLength={4000}
          placeholder="指令：语气、长度、措辞、格式……例如「回答先给结论，最多三点」" aria-label="人格指令"
          value={persona.instruction} onChange={e => setPersona({ ...persona, instruction: e.target.value })}
          onBlur={e => commitPersona({ instruction: e.currentTarget.value })} />
      </div>
      <div className="settings-row">
        <span className="settings-row-text"><b>温度</b><small>默认不传；想更短更稳可选 0.2–0.4</small></span>
        <select className="np-select settings-select" aria-label="温度" value={persona.temperature == null ? 'default' : String(persona.temperature)}
          onChange={e => commitPersona({ temperature: e.target.value === 'default' ? null : Number(e.target.value) })}>
          {PERSONA_TEMPERATURE_OPTIONS.map(o => <option key={o.label} value={o.value == null ? 'default' : String(o.value)}>{o.label}</option>)}
          {persona.temperature != null && !PERSONA_TEMPERATURE_OPTIONS.some(o => o.value === persona.temperature) && <option value={String(persona.temperature)}>{formatTemperature(persona.temperature)}</option>}
        </select>
      </div>
    </Group>
    {personaMsg && <Banner>{personaMsg}</Banner>}
  </SubPage>
}

const KIND_LABEL: Record<MemoryKind, string> = { fact: '关于你', preference: '偏好', procedure: '做法' }
const MEMORY_MAX = 200

function sourceLabel(m: MemoryItem): string {
  if (m.source.type === 'user_said') return '你说的'
  if (m.source.type === 'manual') return '你手写的'
  return '资料哭归纳'
}

export function MemoryPage({ onBack }: { onBack: () => void }) {
  const storeRef = useRef<ReturnType<typeof getSharedMemoryStore> | null>(null)
  if (!storeRef.current) storeRef.current = getSharedMemoryStore()
  const memoryStore = storeRef.current
  const [memories, setMemories] = useState<MemoryItem[]>([])
  const [search, setSearch] = useState('')
  const [manualMem, setManualMem] = useState('')
  const [manualKind, setManualKind] = useState<MemoryKind>('preference')
  const [undoToken, setUndoToken] = useState<string | null>(null)
  const [inferenceOn, setInferenceOn] = useState(() => isMemoryInferenceAllowed())
  const [msg, setMsg] = useState('')
  const [editId, setEditId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')

  useEffect(() => {
    void memoryStore.reloadIfNeeded().then(() => setMemories(memoryStore.list()))
    return memoryStore.onChange(() => setMemories(memoryStore.list()))
  }, [memoryStore])

  const q = search.trim().toLowerCase()
  const shown = q
    ? memories.filter(m => m.content.toLowerCase().includes(q) || m.keywords.some(k => k.toLowerCase().includes(q)))
    : memories

  return <SubPage title="记忆" section="memory" onBack={onBack}>
    <Group>
      <p className="np-muted" style={{ margin: 0, padding: '12px 16px 4px' }}>密码、身份证、银行卡、API Key 不会被记住。</p>
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>手写一条</b><small>一条记忆要写 1 到 {MEMORY_MAX} 个字 · {manualMem.length} / {MEMORY_MAX} 字</small></span>
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: 1, minWidth: 200 }} maxLength={MEMORY_MAX} placeholder="例如：我专业课容易忘，偏好用表格背名词解释" value={manualMem} onChange={e => setManualMem(e.target.value)} />
          <select className="np-select" aria-label="记忆分类" value={manualKind} onChange={e => setManualKind(e.target.value as MemoryKind)}>
            <option value="fact">关于你</option>
            <option value="preference">偏好</option>
            <option value="procedure">做法</option>
          </select>
          <button type="button" className="np-btn is-primary" disabled={!manualMem.trim() || manualMem.length > MEMORY_MAX} onClick={() => {
            void memoryStore.add({ kind: manualKind, content: manualMem.trim(), source: { type: 'manual', atMs: Date.now() }, userAsked: true })
              .then(() => { setManualMem(''); setMsg('已保存到长期记忆') })
              .catch(err => setMsg(err instanceof Error ? err.message : String(err)))
          }}><Plus size={14} />保存</button>
        </div>
      </div>
      <div className="settings-row">
        <span className="settings-row-text"><b>搜索</b></span>
        <input className="np-input settings-select" style={{ maxWidth: 200 }} placeholder="搜索记忆" aria-label="搜索记忆" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <div className="settings-row">
        <span className="settings-row-text"><b>允许自动推断记忆</b><small>资料哭可以从对话里归纳你的事（Mika 一直开着，没有开关）</small></span>
        <button type="button" role="switch" aria-checked={inferenceOn} aria-label="允许自动推断记忆" className={`settings-switch${inferenceOn ? ' on' : ''}`}
          onClick={() => { setInferenceOn(!inferenceOn); setMemoryInferenceAllowed(!inferenceOn) }} />
      </div>
      {msg && <Banner>{msg}</Banner>}
    </Group>

    {undoToken && <div className="np-banner is-warn np-between"><span>刚才删除了一条记忆</span><button type="button" className="np-btn" onClick={() => { void memoryStore.undo(undoToken).then(ok => { setMsg(ok ? '已撤销删除' : '原位置已有新内容，撤销未执行以免覆盖'); setUndoToken(null) }) }}><Undo2 size={14} />撤销删除</button></div>}

    {shown.length === 0 && <p className="np-muted">{q ? '没有找到' : '还没有记住的事'}</p>}
    {shown.map(m => <div key={m.id} className="np-card">
      <div className="np-between">
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <span className="np-badge">{KIND_LABEL[m.kind] || m.kind}</span>
          {m.pinned && <span className="np-badge risk-medium">已置顶</span>}
          <small className="np-muted">来源：{sourceLabel(m)}{m.useCount > 0 ? ` · 参考过 ${m.useCount} 次` : ''}</small>
        </div>
        <div className="np-row">
          <button type="button" className="np-btn" aria-label="置顶记忆" onClick={() => { void memoryStore.setPinned(m.id, !m.pinned) }}><Star size={14} color={m.pinned ? 'var(--c-b45309)' : undefined} fill={m.pinned ? 'var(--c-b45309)' : 'none'} /></button>
          <button type="button" className="np-btn" onClick={() => { setEditId(m.id); setEditText(m.content) }}>改一改</button>
          <button type="button" className="np-btn is-danger" aria-label="删除记忆" onClick={() => { void memoryStore.forget(m.id).then(({ undoToken: t }) => { setUndoToken(t); setMemories(memoryStore.list()) }) }}><Trash2 size={14} /></button>
        </div>
      </div>
      {editId === m.id
        ? <div>
          <textarea className="np-input" style={{ width: '100%', minHeight: 62 }} maxLength={MEMORY_MAX} value={editText} onChange={e => setEditText(e.target.value)} />
          <div className="np-row" style={{ marginTop: 6, alignItems: 'center' }}>
            <small className="np-muted">{editText.length} / {MEMORY_MAX} 字</small>
            <button type="button" className="np-btn is-primary" disabled={!editText.trim() || editText.length > MEMORY_MAX} onClick={() => {
              void memoryStore.update(m.id, { content: editText.trim() }, true).then(() => { setEditId(null); setMsg('已保存修改') }).catch(err => setMsg(err instanceof Error ? err.message : String(err)))
            }}>保存</button>
            <button type="button" className="np-btn" onClick={() => setEditId(null)}>取消</button>
          </div>
        </div>
        : <>
          <p style={{ marginBottom: 4 }}>{m.content}</p>
          {m.source.quote && m.source.quote !== m.content && <small className="np-muted">原话：「{m.source.quote}」</small>}
        </>}
    </div>)}
  </SubPage>
}