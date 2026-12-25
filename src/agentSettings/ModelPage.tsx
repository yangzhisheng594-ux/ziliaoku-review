/** 4.3.0 模型页：主模型 + 服务商 + Token 用量 + 用途分工 + 高级设置（模型怎么跑）。4.4.3：未接入的项诚实标注，不再摆假开关。 */
import { useState } from 'react'
import { LOCAL_GATEWAY_MODELS } from '../lib/agent/localGateway'
import { applyLocalModelPreset } from '../lib/agent/qwenPreset'
import { PAIR_CODE_LENGTH, pairGatewayDevice } from '../lib/agent/gatewayPair'
import { readClassAiConfig, writeClassAiConfig } from '../lib/classAi'
import { loadAgentSettings, saveAgentSettings } from '../lib/agent/localAgentData'
import { Group, InfoRow, SubPage, useAgent } from './shared'

export function ModelPage({ onBack }: { onBack: () => void }) {
  const { s, mutate } = useAgent()
  const [agentSettings, setAgentSettings] = useState(() => loadAgentSettings())
  const [modelCfg, setModelCfg] = useState(() => readClassAiConfig())
  const [msg, setMsg] = useState('')
  const [pairCode, setPairCode] = useState('')
  const [pairBusy, setPairBusy] = useState(false)
  const [pairMsg, setPairMsg] = useState('')
  const [prov, setProv] = useState({ name: '', url: '', apiKey: '', note: '' })

  const modelLabel = LOCAL_GATEWAY_MODELS.find(item => item.id === modelCfg.model)?.label ?? (modelCfg.model.trim() || '未设置')
  const modelSummary = agentSettings.modelMode === 'cloud' ? '云端中转' : modelLabel

  const pickModel = (modelId: string) => {
    const cfg = applyLocalModelPreset(modelId)
    setModelCfg(cfg)
    const next = { ...agentSettings, modelMode: 'direct' as const }
    setAgentSettings(next)
    saveAgentSettings(next)
    setMsg('已切换主模型')
  }
  const saveModelForm = () => {
    const saved = writeClassAiConfig({ endpoint: modelCfg.endpoint.trim(), model: modelCfg.model.trim(), apiKey: modelCfg.apiKey.trim() })
    setModelCfg(saved)
    const next = { ...agentSettings, modelMode: 'direct' as const }
    setAgentSettings(next)
    saveAgentSettings(next)
    setMsg('已保存')
  }
  // 4.4.27：设备配对 —— 输电脑面板生成的 8 位配对码，换一个设备令牌存本机；以后换令牌不用重装 App
  const pairNow = async () => {
    if (pairBusy) return
    setPairBusy(true)
    setPairMsg('')
    try {
      const res = await pairGatewayDevice(pairCode)
      setModelCfg(readClassAiConfig())
      setPairCode('')
      const next = { ...agentSettings, modelMode: 'direct' as const }
      setAgentSettings(next)
      saveAgentSettings(next)
      setPairMsg(`配对成功：拿到了新令牌（尾号 ${res.tail}），之前的令牌可以在电脑面板吊销`)
    } catch (error) {
      setPairMsg(error instanceof Error ? error.message : '配对失败，去电脑面板重新生成配对码')
    } finally {
      setPairBusy(false)
    }
  }
  const addProvider = () => {
    if (!prov.name.trim() && !prov.url.trim()) return
    mutate(cur => ({
      ...cur,
      model: {
        ...cur.model,
        providers: [...cur.model.providers, {
          id: `prov-${Date.now().toString(36)}`, name: prov.name.trim() || '未命名', url: prov.url.trim(),
          apiKey: prov.apiKey.trim(), note: prov.note.trim(),
        }],
      },
    }))
    setProv({ name: '', url: '', apiKey: '', note: '' })
  }

  const u = s.usage
  const usageKnown = u.calls > 0 || u.inputTokens > 0 || u.outputTokens > 0 || u.cachedTokens > 0

  return <SubPage title="模型" section="model" onBack={onBack}>
    <Group title="主模型">
      <div className="settings-row settings-row-stack">
        <div className="np-row" style={{ marginBottom: 2 }}>
          {LOCAL_GATEWAY_MODELS.map(item => (
            <button type="button" key={item.id} className={`np-tab ${modelCfg.model === item.id ? 'is-active' : ''}`} onClick={() => pickModel(item.id)}>{item.label}</button>
          ))}
          <select className="np-select" aria-label="模型来源" value={agentSettings.modelMode} onChange={e => {
            const next = { ...agentSettings, modelMode: e.target.value as 'direct' | 'cloud' }
            setAgentSettings(next)
            saveAgentSettings(next)
          }}>
            <option value="direct">本机模型</option>
            <option value="cloud">云端中转</option>
          </select>
        </div>
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: '2 1 220px', minWidth: 180 }} placeholder="接口地址" aria-label="模型接口地址" value={modelCfg.endpoint} onChange={e => setModelCfg({ ...modelCfg, endpoint: e.target.value })} />
          <input className="np-input" style={{ flex: '1 1 160px', minWidth: 140 }} placeholder="模型" aria-label="模型名称" value={modelCfg.model} onChange={e => setModelCfg({ ...modelCfg, model: e.target.value })} />
          <input className="np-input" style={{ flex: '1 1 180px', minWidth: 160 }} type="password" placeholder="API Key（明文存在本机）" aria-label="模型 API Key" value={modelCfg.apiKey} onChange={e => setModelCfg({ ...modelCfg, apiKey: e.target.value })} />
          <button type="button" className="np-btn is-primary" disabled={!modelCfg.endpoint.trim() || !modelCfg.model.trim()} onClick={saveModelForm}>保存</button>
        </div>
        <small className="agent-opt-hint">API Key 明文保存在本机，不会上传，也不会进备份包。</small>
        {msg && <div className="np-banner is-info" style={{ margin: 0 }}>{msg}</div>}
      </div>
    </Group>

    <Group title="设备配对">
      <div className="settings-row settings-row-stack">
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input
            className="np-input"
            style={{ flex: '1 1 170px', minWidth: 150, letterSpacing: 2 }}
            placeholder={`电脑面板生成的 ${PAIR_CODE_LENGTH} 位配对码`}
            aria-label="设备配对码"
            value={pairCode}
            maxLength={PAIR_CODE_LENGTH + 2}
            onChange={e => setPairCode(e.target.value.toUpperCase())}
          />
          <button
            type="button"
            className="np-btn is-primary"
            disabled={pairBusy || pairCode.replace(/[^A-Za-z0-9]/g, '').length < PAIR_CODE_LENGTH}
            onClick={() => void pairNow()}
          >{pairBusy ? '配对中…' : '配对并换令牌'}</button>
        </div>
        <small className="agent-opt-hint">
          {modelCfg.apiKey.trim() ? `当前令牌尾号 ${modelCfg.apiKey.trim().slice(-4)}；` : '还没拿到令牌；'}
          在电脑打开面板（7777）→「手机令牌」点「生成配对码」，把 8 位码填到这里换令牌；以后换令牌不用重装 App。
        </small>
        {pairMsg && <div className="np-banner is-info" style={{ margin: 0 }}>{pairMsg}</div>}
      </div>
    </Group>

    <Group title="服务商">
      <InfoRow label="已保存" value={`${s.model.providers.length} 家`} sub="只在本机存档；主模型请求仍只走上方接口地址 / 模型 / Key" />
      {s.model.providers.map(p => <div className="settings-row" key={p.id}>
        <span className="settings-row-text"><b>{p.name}</b><small>{p.url || '未填地址'}{p.note ? ` · ${p.note}` : ''}</small></span>
        <button type="button" className="np-btn is-danger" onClick={() => mutate(cur => ({ ...cur, model: { ...cur.model, providers: cur.model.providers.filter(x => x.id !== p.id) } }))}>删除</button>
      </div>)}
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>添加服务商</b></span>
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: '1 1 120px' }} placeholder="名称" aria-label="服务商名称" value={prov.name} onChange={e => setProv({ ...prov, name: e.target.value })} />
          <input className="np-input" style={{ flex: '2 1 190px' }} placeholder="地址，例如 http://machine.local:11434/v1" aria-label="服务商地址" value={prov.url} onChange={e => setProv({ ...prov, url: e.target.value })} />
        </div>
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: '1 1 150px' }} type="password" placeholder="API Key（明文存在本机）" aria-label="服务商 API Key" value={prov.apiKey} onChange={e => setProv({ ...prov, apiKey: e.target.value })} />
          <input className="np-input" style={{ flex: '1 1 120px' }} placeholder="账号备注（选填）" aria-label="账号备注" value={prov.note} onChange={e => setProv({ ...prov, note: e.target.value })} />
          <button type="button" className="np-btn is-primary" disabled={!prov.name.trim() && !prov.url.trim()} onClick={addProvider}>添加</button>
        </div>
      </div>
    </Group>

    <Group title="Token 用量">
      <div className="settings-row settings-row-stack">
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <span className="settings-tag">总用量 {u.calls} 次调用</span>
          <span className="settings-tag">输入 {u.inputTokens}</span>
          <span className="settings-tag">输出 {u.outputTokens}</span>
          <span className="settings-tag">缓存命中 {u.cachedTokens}</span>
        </div>
        <p className="np-muted" style={{ margin: 0 }}>{usageKnown ? '从 4.4.3 起累计；服务商没返回用量的调用只计次数。' : '还没有用量 · 从 4.4.3 起，每次调用模型后这里会记下用量。'}</p>
        <small className="agent-opt-hint">数字以服务商返回的为准，只存在这台手机上，不进备份。</small>
      </div>
    </Group>

    <Group title="用途">
      <InfoRow label="主模型" value={modelSummary} sub="思考和办事（真正使用）" />
      <InfoRow label="轻量模型 / 看图模型 / 主模型能看图" value="未接入" sub="只保存过设置，目前所有事都走主模型" />
      <InfoRow label="图片 / 视频 / 声音模型" value="未接入" sub="只保存设置，资料哭不会生图、生成视频或朗读" />
      <InfoRow label="语音输入 / 朗读回答 / 通话方式 / 响应速度" value="未接入" sub="只保存设置，不改变实际行为" />
    </Group>

    <Group title="上网">
      <InfoRow label="网页搜索" value="未接入" sub="只保存过设置，对话时不会上网搜索" />
    </Group>

    <Group title="高级设置（模型怎么跑）">
      <InfoRow label="思考强度 / 上下文与压缩 / 备用模型 / 决策模型 / 模型组" value="未接入" sub="只保存在本机，不改变模型请求；主模型失败不会自动换备用" />
    </Group>
  </SubPage>
}