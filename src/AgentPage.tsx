import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BellRing, BookOpen, ChevronRight, CircleDot, Database, Globe, Info, Link2, MessagesSquare, Radar,
  Search, Shield, SlidersHorizontal, Smartphone, Sparkles, UserRound, Wrench,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { readClassAiConfig } from './lib/classAi'
import { LOCAL_GATEWAY_MODELS } from './lib/agent/localGateway'
import { floatBallCanDraw, loadFloatingBallSettings, syncCapsuleConfigToNative } from './lib/floatingBall'
import './FloatingBall.css'
import { getSharedMemoryStore, loadAgentPersona, loadProactiveState } from './lib/agent/localAgentData'
import { applyMikaAppearance, averageColor, accentById } from './lib/agent/mikaAppearance'
import { loadMikaSettings, saveMikaSettings, type MikaSettings } from './lib/agent/mikaSettings'
import { getNativePhoneBridge } from './lib/agent/phoneControl'
import { normalizeAgentPersona } from './lib/agent/persona'
import './nextPages.css'
import './Settings.css'
import { AgentCtx } from './agentSettings/shared'
import { ModelPage } from './agentSettings/ModelPage'
import { MemoryPage, PersonaPage } from './agentSettings/PeoplePages'
import { CapsuleEntriesPage, CapsulePage, NotifyPage } from './agentSettings/NotifyCapsulePages'
import { AdvancedPage, PermissionsPage, PhoneOpsPage } from './agentSettings/SystemPages'
import { ChannelsPage, ComputerAccessPage, McpPage, SkillsPage } from './agentSettings/ExtPages'
import { AboutPage, AppearancePage, BackupPage } from './agentSettings/LookPages'

// 4.3.0：个人 Agent 页按 Mika「设置」整棵树补全——首页 15 行 Mika 同款 + 资料哭自己的 Deadline 雷达；
// 每行点进二级页（‹ 返回）；顶部搜索设置；缺权限时顶部给状态汇总。聊天仍只在悬浮球里。
type AgentSection =
  | 'model' | 'phoneOps' | 'permissions' | 'notify' | 'mcp' | 'skills' | 'channels' | 'computerAccess'
  | 'persona' | 'memory' | 'capsule' | 'capsuleEntries' | 'appearance' | 'backup' | 'advanced' | 'about'

const PERSONA_LABEL: Record<string, string> = { default: '默认', crisp: '干练', warm: '友好', playful: '活泼' }
const CAPSULE_LABEL: Record<string, string> = { off: '已关闭', always: '一直显示' }
const APPEARANCE_LABEL: Record<string, string> = { system: '跟随系统', light: '一直浅色', dark: '一直深色' }

const SEARCH_INDEX: { section: AgentSection; title: string; where: string; keywords: string }[] = [
  { section: 'model', title: '模型', where: '模型', keywords: '主模型 接口地址 API Key 模型来源 本机 云端' },
  { section: 'model', title: '服务商', where: '模型', keywords: '添加服务商 账号备注 API Key 名称 地址' },
  { section: 'model', title: 'Token 用量', where: '模型', keywords: '用量 趋势 输入 输出 缓存命中 调用' },
  { section: 'model', title: '轻量模型', where: '模型 › 用途', keywords: '判断 记东西 小事 用途' },
  { section: 'model', title: '看图模型', where: '模型 › 用途', keywords: '截图 读屏 能看图' },
  { section: 'model', title: '图片模型 / 视频模型 / 声音模型', where: '模型 › 用途', keywords: '生成 图片 视频 声音' },
  { section: 'model', title: '语音输入 / 朗读回答 / 通话方式', where: '模型 › 用途', keywords: '语音 朗读 TTS 通话 听 想 说 实时' },
  { section: 'model', title: '网页搜索', where: '模型 › 上网', keywords: '上网 搜索 You.com Brave Google SearXNG' },
  { section: 'model', title: '响应速度', where: '模型 › 用途', keywords: 'Fast Ultrafast 默认' },
  { section: 'model', title: '思考强度 / 上下文与压缩', where: '模型 › 高级设置', keywords: '轻量 主模型 压缩 上下文' },
  { section: 'model', title: '备用模型 / 模型组 / 决策模型', where: '模型 › 高级设置', keywords: '出错时换谁 策略 成员 优先级' },
  { section: 'phoneOps', title: '手机操作', where: '手机操作', keywords: '无障碍 兼容性自检 自动跳过开屏广告 自主模式 操作节奏 按应用设置 应用访问 文件夹访问 无线调试 Shizuku' },
  { section: 'permissions', title: '权限', where: '权限', keywords: '无障碍服务 通知 电池不受限制 精确闹钟 通知使用权 电话 通讯录 悬浮窗' },
  { section: 'notify', title: '读取通知', where: '读取通知', keywords: '读哪些 App 最近的通知 今日统计 主动跟进 提醒卡 免打扰 后台提醒' },
  { section: 'mcp', title: 'MCP 服务器', where: 'MCP 服务器', keywords: '添加服务器 令牌 OAuth SSE 本机进程 白名单 超时 预览 预算 请求头 服务目录' },
  { section: 'skills', title: '技能', where: '技能', keywords: '导入技能 手写一条 我的技能 停用 编辑全文' },
  { section: 'channels', title: '消息渠道', where: '消息渠道', keywords: '微信 Telegram Discord Slack' },
  { section: 'computerAccess', title: '让 AI 用资料哭', where: '让 AI 用资料哭', keywords: '已接入的 AI 复制配置 MCP 客户端' },
  { section: 'persona', title: '人格', where: '人格', keywords: '称呼 基础风格和语气 表情符号 回答篇幅 进度说明 指令 温度' },
  { section: 'memory', title: '记忆', where: '记忆', keywords: '搜索 手写一条 改一改 置顶 关于你 偏好 做法' },
  { section: 'capsule', title: '悬浮胶囊', where: '悬浮胶囊', keywords: '关闭 一直显示 点开胶囊后的入口 样子 静置不透明度 卡片大小 贴边自动隐藏 全屏时隐藏 快捷设置 磁贴' },
  { section: 'capsuleEntries', title: '点开胶囊后的入口', where: '悬浮胶囊 › 点开胶囊后的入口', keywords: '固定四个 自动出现 隐藏 问这一屏 说话 打字 常用任务 新对话 教资料哭 打开资料哭 长按说话' },
  { section: 'appearance', title: '语言与外观', where: '语言与外观', keywords: '外观 跟随系统 一直浅色 一直深色 强调色 背景图片 遮罩浓度 模糊 Logo 语言' },
  { section: 'backup', title: '备份与数据', where: '备份与数据', keywords: '导出备份 导入备份 包含哪些内容' },
  { section: 'advanced', title: '高级', where: '高级', keywords: '插件 运行环境 Root 环境变量 开发者选项 主动诊断 读取通知诊断 运行统计' },
  { section: 'advanced', title: '网络代理', where: '高级', keywords: '代理 http https socks5 socks5h 直连 主机 端口 用户 密码' },
  { section: 'about', title: '关于资料哭', where: '关于资料哭', keywords: '检查更新 更新记录 反馈问题 开源仓库 使用说明 复制诊断信息 开源许可' },
]

function summarizeModel(): string {
  const st = loadAgentSettingsSafe()
  if (st.modelMode === 'cloud') return '云端中转'
  const cfg = readClassAiConfig()
  return LOCAL_GATEWAY_MODELS.find(item => item.id === cfg.model)?.label ?? (cfg.model.trim() || '未设置')
}
function loadAgentSettingsSafe(): { modelMode: 'direct' | 'cloud' } {
  try {
    const raw = window.localStorage.getItem('zlk.agent.settings.v1')
    const parsed = raw ? JSON.parse(raw) : null
    return { modelMode: parsed?.modelMode === 'cloud' ? 'cloud' : 'direct' }
  } catch { return { modelMode: 'direct' } }
}
function summarizePersona(): string {
  const p = normalizeAgentPersona(loadAgentPersona())
  return PERSONA_LABEL[p.base] ?? '默认'
}
function summarizeCapsule(s: MikaSettings): string {
  return CAPSULE_LABEL[s.capsule.mode] ?? '已关闭'
}
function summarizeAppearance(s: MikaSettings): string {
  const a = s.appearance
  const base = APPEARANCE_LABEL[a.mode] ?? '跟随系统'
  if (a.accent !== 'default') return `${base} · ${accentById(a.accent).label}`
  return base
}

type PermLite = { a11y: boolean; notif: boolean; batteryOk: boolean; floatOk: boolean }
function readPermLite(): PermLite {
  const w = window as unknown as {
    ZlkPower?: { notificationsEnabled?: () => string; batteryIgnored?: () => string }
    ZlkPhone?: { isAccessibilityEnabled?: () => string }
  }
  let notif = false, batteryOk = false, a11y = false, floatOk = false
  try { notif = w.ZlkPower?.notificationsEnabled?.() === '1' } catch { /* 非安卓 */ }
  try { batteryOk = w.ZlkPower?.batteryIgnored?.() === '1' } catch { /* 非安卓 */ }
  try { a11y = w.ZlkPhone?.isAccessibilityEnabled?.() === '1' } catch { /* 旧包 */ }
  try { floatOk = floatBallCanDraw() } catch { /* 非安卓 */ }
  return { a11y, notif, batteryOk, floatOk }
}

export function AgentPage({ onNavigate }: { onNavigate: (page: string) => void }) {
  const [section, setSection] = useState<AgentSection | null>(null)
  const [settings, setSettings] = useState<MikaSettings>(() => {
    const loaded = loadMikaSettings()
    // 4.2.2–4.4.2 的悬浮球开关迁移成「悬浮胶囊 = 一直显示」（旧版的默认 off 并不代表用户关过）
    if (loaded.capsule.mode === 'off' && loadFloatingBallSettings().enabled) {
      const next = { ...loaded, capsule: { ...loaded.capsule, mode: 'always' as const } }
      saveMikaSettings(next)
      return next
    }
    return loaded
  })
  const mutate = useCallback((fn: (cur: MikaSettings) => MikaSettings) => {
    setSettings(cur => {
      const next = fn(cur)
      saveMikaSettings(next)
      // 4.4.3：任何页面改了胶囊/外观相关设置都立刻同步给安卓原生
      syncCapsuleConfigToNative(next.capsule)
      return next
    })
  }, [])

  const [query, setQuery] = useState('')
  const [perm, setPerm] = useState<PermLite>(() => readPermLite())
  const [modelSummary, setModelSummary] = useState(() => summarizeModel())
  const [personaSummary, setPersonaSummary] = useState(() => summarizePersona())
  const [memoryCount, setMemoryCount] = useState(0)
  const [notifyOn, setNotifyOn] = useState(() => loadProactiveState().settings.enabled)

  const refreshHub = useCallback(() => {
    setPerm(readPermLite())
    setModelSummary(summarizeModel())
    setPersonaSummary(summarizePersona())
    setNotifyOn(loadProactiveState().settings.enabled)
    void getSharedMemoryStore().reloadIfNeeded().then(() => setMemoryCount(getSharedMemoryStore().list().length)).catch(() => undefined)
  }, [])

  useEffect(() => {
    refreshHub()
    const w = window as unknown as { __zlkPowerChanged?: unknown }
    const prev = typeof w.__zlkPowerChanged === 'function' ? w.__zlkPowerChanged : null
    const onFocus = () => refreshHub()
    w.__zlkPowerChanged = onFocus
    window.addEventListener('focus', onFocus)
    return () => {
      if (w.__zlkPowerChanged !== prev) w.__zlkPowerChanged = prev
      window.removeEventListener('focus', onFocus)
    }
  }, [refreshHub])

  // 外观生效：强调色 / 外观三态 / 强调色跟随图片
  useEffect(() => {
    applyMikaAppearance(settings.appearance)
    let cancelled = false
    if (settings.appearance.bgAccentFollow && settings.appearance.bgImage) {
      void averageColor(settings.appearance.bgImage).then(hex => {
        if (cancelled || !hex) return
        const style = document.documentElement.style
        style.setProperty('--wr-accent', hex)
        style.setProperty('--accent', hex)
      })
    }
    return () => { cancelled = true }
  }, [settings.appearance])

  // 安卓实体返回键：二级设置页先回列表，列表再交给 App 返回上一页
  useEffect(() => {
    const back = (event: Event) => {
      if (!section) return
      event.preventDefault()
      if (section === 'capsuleEntries') { setSection('capsule'); return }
      setSection(null)
      refreshHub()
    }
    window.addEventListener('library-back', back)
    return () => window.removeEventListener('library-back', back)
  }, [section, refreshHub])

  const goBack = () => { setSection(null); refreshHub() }
  const backFromCapsuleEntries = () => setSection('capsule')
  const open = (target: AgentSection) => { setQuery(''); setSection(target) }

  const q = query.trim().toLowerCase()
  const results = useMemo(() => {
    if (!q) return []
    return SEARCH_INDEX.filter(e => `${e.title} ${e.where} ${e.keywords}`.toLowerCase().includes(q)).slice(0, 30)
  }, [q])

  const missingPerms = [!perm.a11y, !perm.notif, !perm.batteryOk, !perm.floatOk].filter(Boolean).length

  const ctx = { s: settings, mutate }

  const sub = (() => {
    switch (section) {
      case 'model': return <ModelPage onBack={goBack} />
      case 'phoneOps': return <PhoneOpsPage onBack={goBack} />
      case 'permissions': return <PermissionsPage onBack={goBack} />
      case 'notify': return <NotifyPage onBack={goBack} />
      case 'mcp': return <McpPage onBack={goBack} />
      case 'skills': return <SkillsPage onBack={goBack} />
      case 'channels': return <ChannelsPage onBack={goBack} />
      case 'computerAccess': return <ComputerAccessPage onBack={goBack} />
      case 'persona': return <PersonaPage onBack={goBack} />
      case 'memory': return <MemoryPage onBack={goBack} />
      case 'capsule': return <CapsulePage onBack={goBack} onOpenEntries={() => setSection('capsuleEntries')} />
      case 'capsuleEntries': return <CapsuleEntriesPage onBack={backFromCapsuleEntries} />
      case 'appearance': return <AppearancePage onBack={goBack} />
      case 'backup': return <BackupPage onBack={goBack} />
      case 'advanced': return <AdvancedPage onBack={goBack} />
      case 'about': return <AboutPage onBack={goBack} />
      default: return null
    }
  })()

  const a = settings.appearance
  const blurPx = a.bgBlur === 'strong' ? 10 : a.bgBlur === 'light' ? 4 : 0
  const appVersion = (() => { try { return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '' } catch { return '' } })()

  return <AgentCtx.Provider value={ctx}>
    {a.bgImage && <div className="agent-skin" aria-hidden="true" style={{ backgroundImage: `url(${a.bgImage})`, backgroundPosition: a.bgPosition, filter: blurPx ? `blur(${blurPx}px)` : undefined }} />}
    {a.bgImage && <div className="agent-skin-scrim" aria-hidden="true" style={{ background: `rgba(255,255,255,${(a.bgScrim / 100).toFixed(2)})` }} />}
    <div className="agent-skin-content">
      {section ? sub : <section className="settings-page" data-page="agent">
        <header className="settings-head">
          {a.logo && <img src={a.logo} alt="" className="agent-logo" />}
          <h1>Personal Agent</h1>
        </header>

        <div className="agent-search">
          <Search size={16} aria-hidden="true" />
          <input className="settings-input" placeholder="搜索设置" aria-label="搜索设置" value={query} onChange={e => setQuery(e.target.value)} />
        </div>

        {q ? <div className="settings-group" data-agent-search-results="1">
          {results.length === 0 && <div className="settings-row"><span className="settings-row-text"><b>没有匹配的设置项</b></span></div>}
          {results.map(r => <button key={`${r.section}-${r.title}`} type="button" className="settings-row settings-row-button" onClick={() => open(r.section)}>
            <span className="settings-row-text"><b>{r.title}</b><small>{r.where}</small></span>
            <ChevronRight size={17} className="settings-row-end" aria-hidden="true" />
          </button>)}
        </div> : <>
          {missingPerms > 0 && <div className="settings-group">
            <button type="button" className="settings-row settings-row-button" data-agent-row="perm-summary" onClick={() => open('permissions')}>
              <Shield size={19} className="settings-row-icon" aria-hidden="true" />
              <span className="settings-row-text"><b>权限未全开</b><small>{[!perm.a11y && '无障碍服务', !perm.notif && '通知', !perm.batteryOk && '电池不受限制', !perm.floatOk && '悬浮窗'].filter(Boolean).join('、')}</small></span>
              <span className="settings-row-value">去处理</span>
              <ChevronRight size={17} className="settings-row-end" aria-hidden="true" />
            </button>
          </div>}

          <div className="settings-group">
            <HubRow id="model" icon={<Sparkles size={19} className="settings-row-icon" aria-hidden="true" />} label="模型" value={modelSummary} onClick={() => open('model')} />
          </div>

          <div className="settings-group">
            <HubRow id="phoneOps" icon={<Smartphone size={19} className="settings-row-icon" aria-hidden="true" />} label="手机操作" value={perm.a11y && getNativePhoneBridge() ? '可用' : '需要处理'} onClick={() => open('phoneOps')} />
            <HubRow id="permissions" icon={<Shield size={19} className="settings-row-icon" aria-hidden="true" />} label="权限" value={missingPerms === 0 ? '全部已开启' : `${missingPerms} 项未开启`} onClick={() => open('permissions')} />
            <HubRow id="notify" icon={<BellRing size={19} className="settings-row-icon" aria-hidden="true" />} label="读取通知" value={notifyOn ? '已开启' : '已关闭'} onClick={() => open('notify')} />
            <HubRow id="mcp" icon={<Link2 size={19} className="settings-row-icon" aria-hidden="true" />} label="MCP 服务器" value={`${settings.mcpServers.length} 个`} onClick={() => open('mcp')} />
            <HubRow id="skills" icon={<Wrench size={19} className="settings-row-icon" aria-hidden="true" />} label="技能" value={`${settings.skills.length} 个`} onClick={() => open('skills')} />
          </div>

          <div className="settings-group">
            <HubRow id="channels" icon={<MessagesSquare size={19} className="settings-row-icon" aria-hidden="true" />} label="消息渠道" value="未接入" onClick={() => open('channels')} />
            <HubRow id="computerAccess" icon={<Link2 size={19} className="settings-row-icon" aria-hidden="true" />} label="让 AI 用资料哭" value={settings.computerAccess.enabled ? '已开启' : '已关闭'} onClick={() => open('computerAccess')} />
          </div>

          <div className="settings-group">
            <HubRow id="persona" icon={<UserRound size={19} className="settings-row-icon" aria-hidden="true" />} label="人格" value={personaSummary} onClick={() => open('persona')} />
            <HubRow id="memory" icon={<BookOpen size={19} className="settings-row-icon" aria-hidden="true" />} label="记忆" value={`${memoryCount} 条`} onClick={() => open('memory')} />
          </div>

          <div className="settings-group">
            <HubRow id="capsule" icon={<CircleDot size={19} className="settings-row-icon" aria-hidden="true" />} label="悬浮胶囊" value={summarizeCapsule(settings)} onClick={() => open('capsule')} />
            <HubRow id="appearance" icon={<Globe size={19} className="settings-row-icon" aria-hidden="true" />} label="语言与外观" value={summarizeAppearance(settings)} onClick={() => open('appearance')} />
          </div>

          <div className="settings-group">
            <HubRow id="backup" icon={<Database size={19} className="settings-row-icon" aria-hidden="true" />} label="备份与数据" onClick={() => open('backup')} />
            <HubRow id="advanced" icon={<SlidersHorizontal size={19} className="settings-row-icon" aria-hidden="true" />} label="高级" onClick={() => open('advanced')} />
          </div>

          <div className="settings-group">
            <HubRow id="about" icon={<Info size={19} className="settings-row-icon" aria-hidden="true" />} label="关于资料哭" value={`v${appVersion}`} onClick={() => open('about')} />
          </div>

          <div className="settings-group">
            <HubRow id="radar" icon={<Radar size={19} className="settings-row-icon" aria-hidden="true" />} label="Deadline 雷达" onClick={() => onNavigate('radar')} />
          </div>
        </>}
      </section>}
    </div>
  </AgentCtx.Provider>
}

function HubRow({ id, icon, label, value, sub, onClick }: { id: string; icon: ReactNode; label: string; value?: string; sub?: string; onClick: () => void }) {
  return <button type="button" className="settings-row settings-row-button" data-agent-row={id} onClick={onClick}>
    {icon}
    <span className="settings-row-text"><b>{label}</b>{sub && <small>{sub}</small>}</span>
    {value !== undefined && <span className="settings-row-value">{value}</span>}
    <ChevronRight size={17} className="settings-row-end" aria-hidden="true" />
  </button>
}