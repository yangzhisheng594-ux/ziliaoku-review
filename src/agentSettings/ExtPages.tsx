/** 4.3.0 MCP 服务器 / 技能 / 消息渠道 / 让 AI 用资料哭 四页。 */
import { useState } from 'react'
import { CHANNEL_META, SKILL_SECTIONS, skillTemplateBody, uniqueSkillCopyName, validateSkillDraft, type ChannelId, type McpServer, type Skill } from '../lib/agent/mikaSettings'
import { probeMcpServer } from '../lib/agent/mcpTest'
import { Banner, Group, InfoRow, SubPage, ToggleRow, useAgent } from './shared'

const MCP_CATEGORIES = ['全部', 'AI', '数据', '开发工具', '沟通', '效率', '设计与媒体', '云', '搜索与网页', '地图', '在本机运行']

// 4.4.3：以前只要 HTTP 200 就报「可用」；现在按 MCP initialize 协议真握手（JSON / SSE），并说明只测通、模型还不会调工具
function appVersion(): string {
  try { return typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev' } catch { return 'dev' }
}

async function testMcp(server: McpServer): Promise<{ ok: boolean; text: string }> {
  try {
    const r = await probeMcpServer(server, appVersion())
    return { ok: r.ok, text: r.text }
  } catch (e) {
    return { ok: false, text: `连接失败：${e instanceof Error ? e.message : String(e)}` }
  }
}

type McpDraft = {
  name: string; url: string; token: string; transport: McpServer['transport']; command: string
  oauth: boolean; allowLocalHttp: boolean; trustReadOnly: boolean; allowTools: string
  timeoutSec: string; previewLen: string; budget: string; headerName: string; headerValue: string
}

function emptyDraft(): McpDraft {
  return { name: '', url: '', token: '', transport: 'http', command: '', oauth: false, allowLocalHttp: false, trustReadOnly: false, allowTools: '', timeoutSec: '30', previewLen: '2000', budget: '', headerName: '', headerValue: '' }
}

export function McpPage({ onBack }: { onBack: () => void }) {
  const { s, mutate } = useAgent()
  const [draft, setDraft] = useState<McpDraft>(emptyDraft)
  const [msg, setMsg] = useState('')
  const [adding, setAdding] = useState(false)

  const patchServer = (id: string, fn: (server: McpServer) => McpServer) => {
    mutate(cur => ({ ...cur, mcpServers: cur.mcpServers.map(x => x.id === id ? fn(x) : x) }))
  }
  const runTest = async (server: McpServer) => {
    patchServer(server.id, x => ({ ...x, status: 'untested', statusText: '正在测试…' }))
    const res = await testMcp(server)
    patchServer(server.id, x => ({ ...x, status: res.ok ? 'ok' : 'fail', statusText: res.text }))
  }
  const saveAndTest = async () => {
    if (!draft.name.trim() || (draft.transport !== 'stdio' && !/^https?:\/\//i.test(draft.url.trim()))) {
      setMsg(draft.name.trim() ? '服务器地址要填 http:// 或 https:// 地址' : '请填写名称')
      return
    }
    const server: McpServer = {
      id: `mcp-${Date.now().toString(36)}`,
      name: draft.name.trim().slice(0, 60),
      url: draft.url.trim(),
      token: draft.token.trim(),
      transport: draft.transport,
      command: draft.command.trim(),
      oauth: draft.oauth,
      allowLocalHttp: draft.allowLocalHttp,
      trustReadOnly: draft.trustReadOnly,
      allowTools: draft.allowTools.trim(),
      timeoutSec: Math.max(1, Math.min(600, Number(draft.timeoutSec) || 30)),
      previewLen: Math.max(200, Math.min(20000, Number(draft.previewLen) || 2000)),
      budget: draft.budget.trim(),
      headers: draft.headerName.trim() ? [{ name: draft.headerName.trim(), value: draft.headerValue }] : [],
      status: 'untested',
      statusText: '正在测试…',
    }
    mutate(cur => ({ ...cur, mcpServers: [...cur.mcpServers, server] }))
    setDraft(emptyDraft())
    setAdding(false)
    setMsg('')
    await runTest(server)
  }

  return <SubPage title="MCP 服务器" section="mcp" onBack={onBack}>
    <Group>
      <InfoRow label="MCP 服务器" value={`${s.mcpServers.length} 个`} sub="添加外部 MCP 服务器并测试连通性；工具调用尚未接入模型。" />
      <InfoRow label="工具调用" value="未接入" sub="现在只能保存配置、测试握手；对话时模型还不会调用 MCP 工具。" />
      {s.mcpServers.map(server => <div className="np-card" key={server.id}>
        <div className="np-between">
          <div>
            <b>{server.name}</b>
            <small className="np-muted" style={{ display: 'block' }}>{server.url || server.command || '未填地址'} · {server.transport.toUpperCase()}</small>
          </div>
          <span className={`np-badge ${server.status === 'ok' ? 'risk-low' : server.status === 'fail' ? 'risk-high' : ''}`}>{server.statusText || '未测试'}</span>
        </div>
        <small className="np-muted" style={{ display: 'block', marginTop: 4 }}>
          {server.allowTools ? `允许的工具：${server.allowTools}` : '允许全部工具'} · 超时 {server.timeoutSec}s · 预览 {server.previewLen} · 预算 {server.budget || '未设'}
        </small>
        <div className="np-row" style={{ marginTop: 8 }}>
          <button type="button" className="np-btn is-primary" onClick={() => void runTest(server)}>立即测试</button>
          <button type="button" className="np-btn is-danger" onClick={() => mutate(cur => ({ ...cur, mcpServers: cur.mcpServers.filter(x => x.id !== server.id) }))}>删除</button>
        </div>
      </div>)}

      <div className="settings-row">
        <span className="settings-row-text"><b>添加 MCP 服务器</b><small>支持 HTTP / SSE / 本机进程</small></span>
        <button type="button" className="np-btn is-primary" onClick={() => setAdding(!adding)}>{adding ? '收起' : '添加'}</button>
      </div>
      {adding && <div className="settings-row settings-row-stack">
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: '1 1 130px' }} placeholder="名称" aria-label="MCP 名称" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
          <input className="np-input" style={{ flex: '2 1 200px' }} placeholder="服务器地址" aria-label="MCP 服务器地址" value={draft.url} onChange={e => setDraft({ ...draft, url: e.target.value })} />
        </div>
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: '1 1 180px' }} type="password" placeholder="访问令牌（可选）" aria-label="MCP 访问令牌" value={draft.token} onChange={e => setDraft({ ...draft, token: e.target.value })} />
          <select className="np-select" aria-label="MCP 传输方式" value={draft.transport} onChange={e => setDraft({ ...draft, transport: e.target.value as McpDraft['transport'] })}>
            <option value="http">HTTP</option>
            <option value="sse">SSE</option>
            <option value="stdio">本机进程</option>
          </select>
          <input className="np-input" style={{ flex: '2 1 180px' }} placeholder="标题: 值" aria-label="MCP 请求头名称" value={draft.headerName} onChange={e => setDraft({ ...draft, headerName: e.target.value })} />
          <input className="np-input" style={{ flex: '1 1 100px' }} placeholder="值" aria-label="MCP 请求头值" value={draft.headerValue} onChange={e => setDraft({ ...draft, headerValue: e.target.value })} />
        </div>
        {draft.transport === 'stdio' && <input className="np-input" placeholder="命令（可执行文件和参数；在运行环境里运行）" aria-label="MCP 命令" value={draft.command} onChange={e => setDraft({ ...draft, command: e.target.value })} />}
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <label className="np-label">连接超时（秒）<input className="np-input" style={{ width: 90 }} type="number" min={1} max={600} value={draft.timeoutSec} onChange={e => setDraft({ ...draft, timeoutSec: e.target.value })} /></label>
          <label className="np-label">结果预览长度<input className="np-input" style={{ width: 110 }} type="number" min={200} max={20000} value={draft.previewLen} onChange={e => setDraft({ ...draft, previewLen: e.target.value })} /></label>
          <label className="np-label">单次任务成本预算<input className="np-input" style={{ width: 120 }} placeholder="选填" value={draft.budget} onChange={e => setDraft({ ...draft, budget: e.target.value })} /></label>
        </div>
        <input className="np-input" placeholder="允许的工具（英文逗号分隔，留空为全部）" aria-label="MCP 允许的工具" value={draft.allowTools} onChange={e => setDraft({ ...draft, allowTools: e.target.value })} />
        <div className="agent-checks">
          <label><input type="checkbox" checked={draft.oauth} onChange={e => setDraft({ ...draft, oauth: e.target.checked })} />使用 OAuth 2.1 登录</label>
          <label><input type="checkbox" checked={draft.allowLocalHttp} onChange={e => setDraft({ ...draft, allowLocalHttp: e.target.checked })} />允许本机/局域网 HTTP</label>
          <label><input type="checkbox" checked={draft.trustReadOnly} onChange={e => setDraft({ ...draft, trustReadOnly: e.target.checked })} />信任服务端的只读注解</label>
        </div>
        <div className="np-row">
          <button type="button" className="np-btn is-primary" onClick={() => void saveAndTest()}>保存并测试</button>
          <button type="button" className="np-btn" onClick={() => setAdding(false)}>取消</button>
        </div>
      </div>}
    </Group>

    <Group>
      <InfoRow label="服务目录" sub={`${MCP_CATEGORIES.join(' / ')} · 暂需联网拉取，先支持自定义服务器`} />
    </Group>
    {msg && <Banner>{msg}</Banner>}
    {s.mcpServers.some(x => x.statusText) && <p className="np-muted">连接失败时先看地址、令牌和网络；浏览器里还受跨域限制。</p>}
  </SubPage>
}

const SKILL_SOURCE_LABEL: Record<Skill['source'], string> = { user: '按你的要求写下', imported: '导入的', learned: '资料哭学会的' }

export function SkillsPage({ onBack }: { onBack: () => void }) {
  const { s, mutate } = useAgent()
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [body, setBody] = useState(() => skillTemplateBody())
  const [source, setSource] = useState<'user' | 'imported'>('user')
  const [msg, setMsg] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editBody, setEditBody] = useState('')

  const save = () => {
    const n = name.trim()
    const err = validateSkillDraft(n, desc, body)
    if (err) { setMsg(err); return }
    if (s.skills.some(x => x.name === n)) { setMsg('和已有技能重名了，改个名字再试'); return }
    const skill: Skill = { id: `skill-${Date.now().toString(36)}`, name: n, description: desc.trim(), body, source, enabled: true, createdAt: Date.now() }
    mutate(cur => ({ ...cur, skills: [...cur.skills, skill] }))
    setName(''); setDesc(''); setBody(skillTemplateBody()); setMsg('技能已保存到本机')
  }

  return <SubPage title="技能" section="skills" onBack={onBack}>
    <Group>
      <InfoRow label="我的技能" value={`${s.skills.length} 个`} sub="启用后最多 3 条会写进 AI 的系统提示词；「学会的技能」后续版本接入" />
      {s.skills.map(skill => <div className="np-card" key={skill.id}>
        <div className="np-between">
          <div>
            <b>{skill.name}</b>
            {!skill.enabled && <span className="np-badge" style={{ marginLeft: 6 }}>已停用</span>}
            <small className="np-muted" style={{ display: 'block' }}>{skill.description} · {SKILL_SOURCE_LABEL[skill.source]}</small>
          </div>
          <div className="np-row">
            <button type="button" className="np-btn" aria-label={skill.enabled ? '停用技能' : '启用技能'} onClick={() => mutate(cur => ({ ...cur, skills: cur.skills.map(x => x.id === skill.id ? { ...x, enabled: !x.enabled } : x) }))}>{skill.enabled ? '停用' : '启用'}</button>
            <button type="button" className="np-btn is-danger" onClick={() => mutate(cur => ({ ...cur, skills: cur.skills.filter(x => x.id !== skill.id) }))}>删除</button>
          </div>
        </div>
        {editingId === skill.id
          ? <div style={{ marginTop: 8 }}>
            <textarea className="np-input" style={{ width: '100%', minHeight: 120 }} value={editBody} onChange={e => setEditBody(e.target.value)} />
            <div className="np-row" style={{ marginTop: 6 }}><small className="np-muted">{editBody.length} / 4000 字</small>
              <button type="button" className="np-btn is-primary" onClick={() => {
                const err = validateSkillDraft(skill.name, skill.description, editBody)
                if (err) { setMsg(err); return }
                mutate(cur => ({ ...cur, skills: cur.skills.map(x => x.id === skill.id ? { ...x, body: editBody } : x) }))
                setEditingId(null); setMsg('已保存')
              }}>保存</button>
              <button type="button" className="np-btn" onClick={() => setEditingId(null)}>取消</button>
            </div>
          </div>
          : <div className="np-row" style={{ marginTop: 8 }}>
            <button type="button" className="np-btn" onClick={() => { setEditingId(skill.id); setEditBody(skill.body) }}>编辑全文</button>
            <button type="button" className="np-btn" onClick={() => { setName(uniqueSkillCopyName(skill.name, s.skills.map(x => x.name))); setDesc(skill.description); setBody(skill.body); setSource('user') }}>复制一份改</button>
          </div>}
      </div>)}
    </Group>

    <Group title="导入技能 / 手写一条">
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>新技能</b><small>技能名只能用小写字母、数字和连字符；要有五节：{SKILL_SECTIONS.join(' / ')}；最多 4000 字</small></span>
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: '1 1 140px' }} placeholder="技能名，例如：exam-roundup" aria-label="技能名" value={name} onChange={e => setName(e.target.value)} />
          <input className="np-input" style={{ flex: '2 1 200px' }} placeholder="一句话描述（description）" aria-label="技能描述" value={desc} onChange={e => setDesc(e.target.value)} />
          <select className="np-select" aria-label="技能来源" value={source} onChange={e => setSource(e.target.value as 'user' | 'imported')}>
            <option value="user">手写一条</option>
            <option value="imported">导入技能</option>
          </select>
        </div>
        <textarea className="np-input" style={{ width: '100%', minHeight: 150 }} aria-label="技能全文" value={body} onChange={e => setBody(e.target.value)} />
        <div className="np-row">
          <small className="np-muted">{body.length} / 4000 字</small>
          <button type="button" className="np-btn is-primary" disabled={!name.trim() || !desc.trim()} onClick={save}>保存技能</button>
        </div>
      </div>
    </Group>
    {msg && <Banner>{msg}</Banner>}
  </SubPage>
}

export function ChannelsPage({ onBack }: { onBack: () => void }) {
  const { s, mutate } = useAgent()
  const [open, setOpen] = useState<ChannelId | null>(null)
  const [msg, setMsg] = useState('')

  return <SubPage title="消息渠道" section="channels" onBack={onBack}>
    <Group>
      <InfoRow label="消息渠道" value="未接入" sub="渠道网关尚未接入，暂时不能从微信 / Telegram / Discord / Slack 给资料哭发消息。" />
    </Group>
    {CHANNEL_META.map(meta => {
      const cfg = s.channels[meta.id]
      return <div className="np-card" key={meta.id}>
        <div className="np-between">
          <div>
            <b>{meta.name}</b>
            <small className="np-muted" style={{ display: 'block' }}>{meta.desc}</small>
          </div>
          <div className="np-row">
            <span className="np-badge">{cfg.token ? '未接入 · 已存令牌' : '未接入'}</span>
            <button type="button" className="np-btn" onClick={() => setOpen(open === meta.id ? null : meta.id)}>{open === meta.id ? '收起' : '配置'}</button>
          </div>
        </div>
        {open === meta.id && <div className="np-row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: 1, minWidth: 180 }} placeholder={meta.placeholder} aria-label={`${meta.name} 令牌`} value={cfg.token}
            onChange={e => mutate(cur => ({ ...cur, channels: { ...cur.channels, [meta.id]: { ...cur.channels[meta.id], note: '', token: e.target.value } } }))} />
          <button type="button" className="np-btn is-primary" disabled={!cfg.token.trim()} onClick={() => { setMsg(`${meta.name} 令牌已保存在本机（明文）；渠道网关尚未接入，不会建立连接`); setOpen(null) }}>保存</button>
        </div>}
      </div>
    })}
    {msg && <Banner>{msg}</Banner>}
    <p className="np-muted">令牌只保存在本机（明文），不会上传；渠道网关服务尚未接入，保存后不会连接也不会自动回复。</p>
  </SubPage>
}

export function ComputerAccessPage({ onBack }: { onBack: () => void }) {
  const { s, mutate } = useAgent()
  const [msg, setMsg] = useState('')
  const ca = s.computerAccess
  const copyConfig = async () => {
    const text = JSON.stringify({ mcpServers: { ziliaoku: { url: 'http://<这台手机的地址>:<端口>/mcp' } } }, null, 2)
    try {
      const bridge = (window as unknown as { ZlkClipboard?: { copy?: (v: string) => boolean } }).ZlkClipboard
      if (bridge?.copy?.(text)) { setMsg('已复制配置（网关端口待接入后生效）'); return }
      await navigator.clipboard.writeText(text)
      setMsg('已复制配置（网关端口待接入后生效）')
    } catch { setMsg('复制失败，请手动复制') }
  }
  return <SubPage title="让 AI 用资料哭" section="computerAccess" onBack={onBack}>
    <Group>
      <ToggleRow label="启用" sub="电脑上的 AI 通过 MCP 把事交给手机上的资料哭" checked={ca.enabled} onChange={v => mutate(cur => ({ ...cur, computerAccess: { ...cur.computerAccess, enabled: v } }))} />
      <InfoRow label="已接入的 AI" value={`${ca.ais.length} 个在用`} sub={ca.ais.length === 0 ? '还没有。在「接一个新的 AI」里接。' : undefined} />
      {ca.ais.map(ai => <div className="settings-row" key={ai.id}>
        <span className="settings-row-text"><b>{ai.name}</b></span>
        <button type="button" className="np-btn is-danger" onClick={() => mutate(cur => ({ ...cur, computerAccess: { ...cur.computerAccess, ais: cur.computerAccess.ais.filter(x => x.id !== ai.id) } }))}>移除</button>
      </div>)}
      <div className="settings-row">
        <span className="settings-row-text"><b>接一个新的 AI</b><small>把配置复制到电脑上的 MCP 客户端即可连接</small></span>
        <button type="button" className="np-btn" onClick={() => setMsg('本机 MCP 网关尚未接入，接入后可在这里接新的 AI')}>下一步</button>
      </div>
      <div className="settings-row">
        <span className="settings-row-text"><b>复制配置</b><small>给电脑上的 MCP 客户端用</small></span>
        <button type="button" className="np-btn" onClick={() => void copyConfig()}>复制</button>
      </div>
    </Group>
    <p className="np-muted">资料哭没有自己的服务器：对话只发给你设置的模型服务商。</p>
    {msg && <Banner>{msg}</Banner>}
  </SubPage>
}