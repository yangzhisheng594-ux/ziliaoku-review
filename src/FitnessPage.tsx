import { useEffect, useMemo, useState } from 'react'
import { Activity, RotateCcw, Save, Trash2 } from 'lucide-react'
import {
  defaultCustomTable, evaluateFitness, formatFitnessTime, METRIC_LABELS, parseFitnessTime,
  STANDARD_OPTIONS, validateFitnessTable, type CustomFitnessTables, type FitnessInput,
  type FitnessSex, type FitnessStandardId,
} from './lib/fitness'
import {
  deleteFitnessRecord, loadCustomFitnessTables, loadFitnessRecords, resetCustomFitnessTable,
  saveCustomFitnessTable, saveFitnessRecord, type FitnessRecord,
} from './lib/fitnessStore'
import { askConfirm } from './lib/uiConfirm'
import './FitnessPage.css'

type FormState = {
  heightCm: string; weightKg: string; vitalCapacity: string; sprint50: string;
  sitReach: string; standingJump: string; strength: string; endurance: string;
}

const EMPTY_FORM: FormState = {
  heightCm: '', weightKg: '', vitalCapacity: '', sprint50: '', sitReach: '',
  standingJump: '', strength: '', endurance: '',
}

const DRAFT_KEY = 'fitness-draft-v1'
type FitnessDraft = { sex: FitnessSex; standardId: FitnessStandardId; form: FormState }

function loadDraft(): FitnessDraft {
  const fallback: FitnessDraft = { sex: 'male', standardId: 'gb2014_lower', form: { ...EMPTY_FORM } }
  try {
    if (typeof localStorage === 'undefined') return fallback
    const raw = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null') as Partial<FitnessDraft> | null
    if (!raw || typeof raw !== 'object') return fallback
    const sex: FitnessSex = raw.sex === 'female' ? 'female' : 'male'
    const standardId: FitnessStandardId = raw.standardId === 'gb2014_upper' || raw.standardId === 'custom' || raw.standardId === 'gb2014_lower' ? raw.standardId : 'gb2014_lower'
    const form = { ...EMPTY_FORM }
    if (raw.form && typeof raw.form === 'object') {
      for (const key of Object.keys(EMPTY_FORM) as (keyof FormState)[]) {
        if (typeof raw.form[key] === 'string') form[key] = raw.form[key]
      }
    }
    return { sex, standardId, form }
  } catch {
    return fallback
  }
}

const PLACEHOLDERS: FormState = {
  heightCm: '175', weightKg: '70', vitalCapacity: '4300', sprint50: '7.1',
  sitReach: '17.7', standingJump: '248', strength: '15', endurance: "3'42\" 或 3:42",
}

function standardName(id: FitnessStandardId): string {
  return STANDARD_OPTIONS.find(option => option.id === id)?.name ?? '自定义标准表'
}

function parseInput(form: FormState): { input?: Omit<FitnessInput, 'sex' | 'standardId'>; error?: string } {
  const keys: (keyof FormState)[] = ['heightCm', 'weightKg', 'vitalCapacity', 'sprint50', 'sitReach', 'standingJump', 'strength', 'endurance']
  if (keys.some(key => !form[key].trim())) return { error: '把身高体重和 6 项成绩都填完，才能算总分' }
  const heightCm = Number(form.heightCm)
  const weightKg = Number(form.weightKg)
  const vitalCapacity = Number(form.vitalCapacity)
  const sprint50 = Number(form.sprint50)
  const sitReach = Number(form.sitReach)
  const standingJump = Number(form.standingJump)
  const strength = Number(form.strength)
  const enduranceSec = parseFitnessTime(form.endurance)
  if (![heightCm, weightKg, vitalCapacity, sprint50, sitReach, standingJump, strength].every(Number.isFinite)) {
    return { error: '成绩里有不是数字的内容，检查一下' }
  }
  if (heightCm < 80 || heightCm > 250) return { error: '身高应在 80–250 cm' }
  if (weightKg < 20 || weightKg > 300) return { error: '体重应在 20–300 kg' }
  if (vitalCapacity <= 0 || vitalCapacity > 12000) return { error: '肺活量应在 1–12000 ml' }
  if (sprint50 <= 0 || sprint50 > 30) return { error: '50 米跑应在 1–30 秒' }
  if (sitReach < -50 || sitReach > 60) return { error: '坐位体前屈应在 -50–60 cm' }
  if (standingJump <= 0 || standingJump > 500) return { error: '立定跳远应在 1–500 cm' }
  if (strength < 0 || strength > 200) return { error: '引体/仰卧起坐次数应在 0–200' }
  if (enduranceSec === null) return { error: "耐力跑时间格式不对，写成 3'42\" 或 3:42" }
  if (enduranceSec < 90 || enduranceSec > 3600) return { error: '耐力跑时间应在 1:30–60:00' }
  return { input: { heightCm, weightKg, vitalCapacity, sprint50, sitReach, standingJump, strength, enduranceSec } }
}

export function FitnessPage() {
  const [initialDraft] = useState(loadDraft)
  const [sex, setSex] = useState<FitnessSex>(initialDraft.sex)
  const [standardId, setStandardId] = useState<FitnessStandardId>(initialDraft.standardId)
  const [form, setForm] = useState<FormState>(initialDraft.form)
  const [customTables, setCustomTables] = useState<Partial<CustomFitnessTables>>({})
  const [customText, setCustomText] = useState(() => JSON.stringify(defaultCustomTable('male'), null, 2))
  const [customError, setCustomError] = useState('')
  const [history, setHistory] = useState<FitnessRecord[]>([])
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(DRAFT_KEY, JSON.stringify({ sex, standardId, form } satisfies FitnessDraft))
    } catch { /* 草稿写失败不影响计算 */ }
  }, [sex, standardId, form])

  useEffect(() => {
    let live = true
    void Promise.all([loadCustomFitnessTables(), loadFitnessRecords()]).then(([tables, records]) => {
      if (!live) return
      setCustomTables(tables)
      setHistory(records)
      if (tables.male) setCustomText(JSON.stringify(tables.male, null, 2))
    }).catch(() => { if (live) setError('读取体测记录失败') })
    return () => { live = false }
  }, [])

  useEffect(() => {
    setCustomText(JSON.stringify(customTables[sex] ?? defaultCustomTable(sex), null, 2))
    setCustomError('')
  }, [sex, customTables])

  const parsed = useMemo(() => parseInput(form), [form])
  const result = useMemo(() => {
    if (!parsed.input) return null
    try {
      return evaluateFitness({ ...parsed.input, sex, standardId }, standardId === 'custom' ? customTables : undefined)
    } catch (reason) {
      return reason instanceof Error ? null : null
    }
  }, [parsed.input, sex, standardId, customTables])

  const update = (key: keyof FormState, value: string) => {
    setForm(prev => ({ ...prev, [key]: value }))
    setError('')
  }

  const saveCustom = async () => {
    setCustomError('')
    let raw: unknown
    try {
      raw = JSON.parse(customText)
    } catch {
      setCustomError('JSON 格式有误，请检查逗号、引号和括号是否配对')
      return
    }
    try {
      const table = validateFitnessTable(raw)
      const next = await saveCustomFitnessTable(sex, table)
      setCustomTables(next)
      setMessage('自定义评分表已保存')
      window.setTimeout(() => setMessage(''), 2500)
    } catch (reason) {
      setCustomError(reason instanceof Error ? reason.message : '自定义评分表保存失败')
    }
  }

  const resetCustom = async () => {
    if (!(await askConfirm('恢复默认评分表', `会删除${sex === 'male' ? '男生' : '女生'}的自定义评分表并恢复国标默认值，确定吗？`))) return
    try {
      const next = await resetCustomFitnessTable(sex)
      setCustomTables(next)
      setCustomText(JSON.stringify(defaultCustomTable(sex), null, 2))
      setCustomError('')
    } catch {
      setCustomError('恢复默认评分表失败，请重试')
    }
  }

  const saveRecord = async () => {
    if (saving || !parsed.input || !result) return
    setSaving(true)
    setError('')
    const record: FitnessRecord = {
      id: `fit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now(),
      sex,
      standardId,
      input: parsed.input,
      total: result.total,
      grade: result.grade,
      bonus: result.bonus,
      items: result.items,
    }
    try {
      await saveFitnessRecord(record)
      setHistory(await loadFitnessRecords())
      setMessage('已保存这次体测成绩')
      window.setTimeout(() => setMessage(''), 2500)
    } catch {
      setError('保存体测记录失败')
    } finally {
      setSaving(false)
    }
  }

  const removeRecord = async (record: FitnessRecord) => {
    if (!(await askConfirm('删除体测记录', '这条成绩删掉后不能恢复。'))) return
    setError('')
    try {
      await deleteFitnessRecord(record.id)
      setHistory(await loadFitnessRecords())
      setMessage('已删除体测记录')
    } catch {
      setError('删除体测记录失败，记录还在，请重试')
    }
  }

  const strengthLabel = sex === 'male' ? '引体向上（次）' : '1 分钟仰卧起坐（次）'
  const enduranceLabel = sex === 'male' ? '1000 米跑（分:秒）' : '800 米跑（分:秒）'

  return <section className="fitness-page">
    <div className="fitness-head">
      <div>
        <h1><Activity size={20} />体测计算</h1>
        <p>按《国家学生体质健康标准》算单项分、加权总分与等级；支持自定义评分表，记录只存本机。</p>
      </div>
      <div className="fitness-segmented" role="tablist" aria-label="性别">
        <button type="button" role="tab" aria-selected={sex === 'male'} className={sex === 'male' ? 'is-active' : ''} onClick={() => setSex('male')}>男生</button>
        <button type="button" role="tab" aria-selected={sex === 'female'} className={sex === 'female' ? 'is-active' : ''} onClick={() => setSex('female')}>女生</button>
      </div>
    </div>

    {(message || error) && <div className={`fitness-notice${error ? ' is-error' : ''}`} role="status">{error || message}</div>}

    <div className="fitness-layout">
      <div className="fitness-card fitness-form-card">
        <div className="fitness-card-title">
          <b>选择标准</b>
          <select value={standardId} aria-label="体测标准" onChange={event => setStandardId(event.target.value as FitnessStandardId)}>
            {STANDARD_OPTIONS.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </div>
        <div className="fitness-input-grid">
          <label>身高（cm）<input inputMode="decimal" maxLength={8} value={form.heightCm} placeholder={PLACEHOLDERS.heightCm} onChange={event => update('heightCm', event.target.value)} /></label>
          <label>体重（kg）<input inputMode="decimal" maxLength={8} value={form.weightKg} placeholder={PLACEHOLDERS.weightKg} onChange={event => update('weightKg', event.target.value)} /></label>
          <label>肺活量（ml）<input inputMode="numeric" maxLength={8} value={form.vitalCapacity} placeholder={PLACEHOLDERS.vitalCapacity} onChange={event => update('vitalCapacity', event.target.value)} /></label>
          <label>50 米跑（秒）<input inputMode="decimal" maxLength={8} value={form.sprint50} placeholder={PLACEHOLDERS.sprint50} onChange={event => update('sprint50', event.target.value)} /></label>
          <label>坐位体前屈（cm）<input inputMode="text" maxLength={8} value={form.sitReach} placeholder="-3.5 或 17.7，可为负" onChange={event => update('sitReach', event.target.value)} /></label>
          <label>立定跳远（cm）<input inputMode="numeric" maxLength={8} value={form.standingJump} placeholder={PLACEHOLDERS.standingJump} onChange={event => update('standingJump', event.target.value)} /></label>
          <label>{strengthLabel}<input inputMode="numeric" maxLength={8} value={form.strength} placeholder={PLACEHOLDERS.strength} onChange={event => update('strength', event.target.value)} /></label>
          <label>{enduranceLabel}<input maxLength={12} value={form.endurance} placeholder={PLACEHOLDERS.endurance} onChange={event => update('endurance', event.target.value)} /></label>
        </div>

        {standardId === 'custom' && <div className="fitness-custom">
          <div className="fitness-custom-head">
            <b>自定义评分表 · {sex === 'male' ? '男生' : '女生'}</b>
            <div className="fitness-custom-actions">
              <button type="button" className="button" onClick={() => { setCustomText(JSON.stringify(customTables[sex] ?? defaultCustomTable(sex), null, 2)); setCustomError('') }}><RotateCcw size={14} />还原当前</button>
              <button type="button" className="button" onClick={() => void resetCustom()}>恢复默认表</button>
              <button type="button" className="button button-primary" onClick={() => void saveCustom()}><Save size={14} />保存标准表</button>
            </div>
          </div>
          <p className="fitness-hint">rows 每行 score 0–100 加各项阈值（肺活量/跳远/引体或仰卧起坐越大越好；50 米/耐力跑越小越好，50 米填秒数，耐力跑用 3'20" 这类时间字符串；坐位体前屈可为负）；strength 是力量项目次数。自定义表不加官方加分，权重固定按国家标准。</p>
          <textarea spellCheck={false} value={customText} aria-label="自定义评分表 JSON" onChange={event => setCustomText(event.target.value)} />
          {customError && <p className="fitness-error-line" role="alert">{customError}</p>}
        </div>}
      </div>

      <div className="fitness-result-card">
        {result && parsed.input ? <>
          <div className="fitness-total">
            <div>
              <span>加权总分</span>
              <strong>{result.total.toFixed(1)}</strong>
              <small>单项加权 {result.standardScore.toFixed(1)}{result.bonus > 0 ? ` + 加分 ${result.bonus}` : ''}</small>
            </div>
            <span className={`fitness-grade${result.grade === '不及格' ? ' is-fail' : result.grade === '优秀' ? ' is-top' : ''}`}>{result.grade}</span>
          </div>
          <div className="fitness-bmi">BMI {result.bmi.toFixed(2)} · {result.bmiLabel}</div>
          <div className="fitness-items">
            {result.items.map(item => <div key={item.metric} className="fitness-item">
              <div>
                <b>{METRIC_LABELS[item.metric]}</b>
                <small>{item.value}</small>
              </div>
              <div className="fitness-item-score">
                <strong>{item.score}</strong>
                <small>权重 {item.weight}% · {item.weighted.toFixed(1)} 分</small>
              </div>
            </div>)}
          </div>
          <div className="fitness-result-actions">
            <button type="button" className="button button-primary fitness-save" disabled={saving} onClick={() => void saveRecord()}><Save size={15} />{saving ? '保存中…' : '保存这次成绩'}</button>
            <button type="button" className="button" onClick={() => setForm(EMPTY_FORM)}>清空重填</button>
          </div>
          <p className="fitness-hint">标准：{standardName(standardId)} · 耐力 {formatFitnessTime(parsed.input.enduranceSec)}。等级：优秀 ≥90，良好 80–89.9，及格 60–79.9，不及格 &lt;60。</p>
        </> : <div className="fitness-placeholder">
          <Activity size={30} strokeWidth={1.4} />
          <b>填完左边 8 项，右边实时出分</b>
          <small>{parsed.error ?? '结果只存本机，不上传。'}</small>
        </div>}
      </div>
    </div>

    <div className="fitness-card fitness-history-card">
      <div className="fitness-history-head">
        <b>体测记录</b>
        <small>{history.length ? `共 ${history.length} 条，仅本机保存` : '还没有保存过成绩'}</small>
      </div>
      {history.map(record => <div key={record.id} className="fitness-history-row">
        <div>
          <b>{record.total.toFixed(1)} 分 · {record.grade}</b>
          <small>{new Date(record.createdAt).toLocaleString('zh-CN')} · {record.sex === 'male' ? '男生' : '女生'} · {standardName(record.standardId)}</small>
        </div>
        <button type="button" className="button fitness-delete" aria-label="删除这条体测记录" onClick={() => void removeRecord(record)}><Trash2 size={15} /></button>
      </div>)}
    </div>
  </section>
}