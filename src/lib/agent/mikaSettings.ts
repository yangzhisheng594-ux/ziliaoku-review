/**
 * 4.3.0：把 Mika「设置」里除已有五项外的其余页面细项全部落到本机设置树。
 * 只做一件事：类型 + 默认值 + localStorage 读写 + 纯归一化/校验函数（可单测）。
 * 页面在 src/agentSettings/*，入口在 src/AgentPage.tsx。
 */

export const MIKA_SETTINGS_KEY = 'zlk.agent.mika.v1'

/** 4.4.3：显示方式只留 Mika 真实行为的两态；旧版「有任务时显示(tasks)」从未实现，统一按一直显示处理。 */
export type CapsuleMode = 'off' | 'always'
export function normalizeCapsuleMode(raw: unknown): CapsuleMode {
  if (raw === 'off') return 'off'
  return 'always'
}
export type CardSize = 'small' | 'normal' | 'large' | 'xlarge'
export type CapsuleEntryId = 'askScreen' | 'talk' | 'type' | 'favorites' | 'newChat' | 'teach' | 'openApp'
/** 4.4.0：对照 Mika CapsuleLauncher，悬浮胶囊扇形入口（固定四格 + 隐藏）。 */
export const CAPSULE_ENTRY_IDS = ['askScreen', 'talk', 'type', 'favorites', 'newChat', 'teach', 'openApp'] as const
export const CAPSULE_ENTRY_LABELS: Record<CapsuleEntryId, string> = {
  askScreen: '问这一屏',
  talk: '说话',
  type: '打字',
  favorites: '常用任务',
  newChat: '新对话',
  teach: '教资料哭',
  openApp: '打开资料哭',
}
export const DEFAULT_CAPSULE_ENTRIES: CapsuleEntryId[] = ['askScreen', 'talk', 'type', 'favorites']
export type AppearanceMode = 'system' | 'light' | 'dark'
export type AccentId = 'default' | 'blue' | 'indigo' | 'purple' | 'pink' | 'teal' | 'graphite'
export type BgBlur = 'off' | 'light' | 'strong'
export type OpPace = 'fast' | 'standard' | 'human'
export type ChannelId = 'wechat' | 'telegram' | 'discord' | 'slack'
export type ThinkingLevel = 'default' | 'off' | 'low' | 'medium' | 'high'
export type ResponseSpeed = 'default' | 'fast' | 'ultrafast'
export type WebSearchProvider = 'off' | 'youcom' | 'brave' | 'google' | 'searxng'
export type ModelGroupStrategy = 'failover' | 'cheapest' | 'fastest' | 'roundRobin' | 'sticky'

export type ModelGroup = { id: string; name: string; strategy: ModelGroupStrategy; members: string[] }
export type ProviderProfile = { id: string; name: string; url: string; apiKey: string; note: string }
export type McpHeader = { name: string; value: string }
export type McpServer = {
  id: string
  name: string
  url: string
  token: string
  transport: 'http' | 'sse' | 'stdio'
  command: string
  oauth: boolean
  allowLocalHttp: boolean
  trustReadOnly: boolean
  allowTools: string
  timeoutSec: number
  previewLen: number
  budget: string
  headers: McpHeader[]
  status: 'untested' | 'ok' | 'fail'
  statusText: string
}
export type SkillSection = typeof SKILL_SECTIONS[number]
export const SKILL_SECTIONS = ['入口', '步骤', '容易出错的地方', '怎样算办成', '什么时候停下交给用户'] as const
export type Skill = {
  id: string
  name: string
  description: string
  body: string
  source: 'user' | 'imported' | 'learned'
  enabled: boolean
  createdAt: number
  lastUsedAt?: number
}
export type ChannelConfig = { token: string; note: string }
export type ConnectedAi = { id: string; name: string; addedAt: number }
export type EnvVar = { id: string; key: string; value: string }
export type AppPaceEntry = { pkg: string; name: string; pace: OpPace | 'follow' }
export type RecentNotice = { id: string; app: string; text: string; at: number }

export type MikaSettings = {
  model: {
    light: string
    vision: string
    image: string
    video: string
    voice: string
    stt: 'phone' | 'provider'
    tts: 'system' | 'provider'
    callMode: 'standard' | 'realtime'
    webSearch: WebSearchProvider
    webSearchKey: string
    canSeeImages: boolean
    responseSpeed: ResponseSpeed
    thinkingMain: ThinkingLevel
    thinkingLight: ThinkingLevel
    contextMain: 'default' | 'tight' | 'off'
    contextLight: 'default' | 'tight' | 'off'
    fallback: string
    decisionModel: boolean
    modelGroups: ModelGroup[]
    providers: ProviderProfile[]
  }
  capsule: {
    mode: CapsuleMode
    idleOpacity: number
    cardSize: CardSize
    hideAtEdge: boolean
    hideFullscreen: boolean
    tileEnabled: boolean
    entries: CapsuleEntryId[]
    holdToTalk: boolean
    defaultAssistant: boolean
  }
  appearance: {
    mode: AppearanceMode
    accent: AccentId
    bgImage: string | null
    bgScrim: number
    bgPosition: 'center' | 'top' | 'bottom'
    bgBlur: BgBlur
    bgAccentFollow: boolean
    logo: string | null
    language: string
  }
  phoneOps: {
    splashSkip: boolean
    pocketBlackout: boolean
    autonomous: boolean
    pace: OpPace
    perAppPace: AppPaceEntry[]
    disabledApps: string[]
    folderGrant: boolean
  }
  notifications: { apps: string[]; recent: RecentNotice[] }
  mcpServers: McpServer[]
  skills: Skill[]
  channels: Record<ChannelId, ChannelConfig>
  computerAccess: { enabled: boolean; ais: ConnectedAi[] }
  advanced: {
    proxy: string
    scriptNetwork: boolean
    envVars: EnvVar[]
    developer: boolean
    plugins: { id: string; name: string }[]
    rootCommands: boolean
    sandboxPrepared: boolean
    sandboxUsageKb: number
  }
  usage: { calls: number; inputTokens: number; outputTokens: number; cachedTokens: number }
}

export const CHANNEL_META: { id: ChannelId; name: string; desc: string; placeholder: string }[] = [
  { id: 'wechat', name: '微信', desc: '通过微信私聊控制资料哭', placeholder: '微信渠道地址 / 令牌' },
  { id: 'telegram', name: 'Telegram', desc: '通过个人 Telegram 机器人私聊控制资料哭', placeholder: 'Bot Token' },
  { id: 'discord', name: 'Discord', desc: '通过自己的机器人私聊指挥资料哭', placeholder: 'Bot Token' },
  { id: 'slack', name: 'Slack', desc: '通过 Socket Mode 在 Slack 私聊中指挥资料哭', placeholder: 'Bot Token / App Token' },
]

export function defaultMikaSettings(): MikaSettings {
  return {
    model: {
      light: '',
      vision: '',
      image: '',
      video: '',
      voice: '',
      stt: 'phone',
      tts: 'system',
      callMode: 'standard',
      webSearch: 'off',
      webSearchKey: '',
      canSeeImages: false,
      responseSpeed: 'default',
      thinkingMain: 'default',
      thinkingLight: 'default',
      contextMain: 'default',
      contextLight: 'default',
      fallback: '',
      decisionModel: false,
      modelGroups: [],
      providers: [],
    },
    capsule: {
      // 4.4.3：对齐 Mika CapsuleMode.DEFAULT = Always
      mode: 'always',
      idleOpacity: 40,
      cardSize: 'normal',
      hideAtEdge: true,
      hideFullscreen: false,
      tileEnabled: false,
      entries: [...DEFAULT_CAPSULE_ENTRIES],
      holdToTalk: true,
      defaultAssistant: false,
    },
    appearance: {
      mode: 'system',
      accent: 'default',
      bgImage: null,
      bgScrim: 30,
      bgPosition: 'center',
      bgBlur: 'off',
      bgAccentFollow: false,
      logo: null,
      language: 'system',
    },
    phoneOps: {
      splashSkip: false,
      pocketBlackout: false,
      autonomous: false,
      pace: 'fast',
      perAppPace: [],
      disabledApps: [],
      folderGrant: false,
    },
    notifications: { apps: [], recent: [] },
    mcpServers: [],
    skills: [],
    channels: {
      wechat: { token: '', note: '' },
      telegram: { token: '', note: '' },
      discord: { token: '', note: '' },
      slack: { token: '', note: '' },
    },
    computerAccess: { enabled: false, ais: [] },
    advanced: {
      proxy: '',
      scriptNetwork: false,
      envVars: [],
      developer: false,
      plugins: [],
      rootCommands: false,
      sandboxPrepared: false,
      sandboxUsageKb: 0,
    },
    usage: { calls: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
  }
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {})
const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback)
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)
const num = (v: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : fallback)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const strList = (v: unknown): string[] => list(v).filter((x): x is string => typeof x === 'string')
const image = (v: unknown): string | null => (typeof v === 'string' && v.startsWith('data:image/') ? v : null)

/** 固定四格：去重、只留合法入口、不足四个用默认入口补齐（对应 Mika DEFAULT_CAPSULE_ENTRIES）。 */
export function normalizeCapsuleEntries(raw: unknown): CapsuleEntryId[] {
  const allowed = CAPSULE_ENTRY_IDS as readonly string[]
  const picked: CapsuleEntryId[] = []
  for (const item of strList(raw)) {
    if (allowed.includes(item) && !picked.includes(item as CapsuleEntryId)) picked.push(item as CapsuleEntryId)
    if (picked.length === 4) break
  }
  for (const fallback of DEFAULT_CAPSULE_ENTRIES) {
    if (picked.length >= 4) break
    if (!picked.includes(fallback)) picked.push(fallback)
  }
  return picked.slice(0, 4)
}

/** 把 localStorage 里读出来的任意值收成完整 MikaSettings；坏字段回默认，不抛异常。 */
export function normalizeMikaSettings(raw: unknown): MikaSettings {
  const d = defaultMikaSettings()
  const r = obj(raw)
  const m = obj(r.model)
  const c = obj(r.capsule)
  const a = obj(r.appearance)
  const p = obj(r.phoneOps)
  const n = obj(r.notifications)
  const ca = obj(r.computerAccess)
  const ad = obj(r.advanced)
  const ch = obj(r.channels)
  const us = obj(r.usage)

  const channel = (id: ChannelId): ChannelConfig => {
    const c0 = obj(ch[id])
    return { token: str(c0.token, d.channels[id].token), note: str(c0.note, d.channels[id].note) }
  }

  return {
    model: {
      light: str(m.light, d.model.light),
      vision: str(m.vision, d.model.vision),
      image: str(m.image, d.model.image),
      video: str(m.video, d.model.video),
      voice: str(m.voice, d.model.voice),
      stt: oneOf(m.stt, ['phone', 'provider'] as const, d.model.stt),
      tts: oneOf(m.tts, ['system', 'provider'] as const, d.model.tts),
      callMode: oneOf(m.callMode, ['standard', 'realtime'] as const, d.model.callMode),
      webSearch: oneOf(m.webSearch, ['off', 'youcom', 'brave', 'google', 'searxng'] as const, d.model.webSearch),
      webSearchKey: str(m.webSearchKey, ''),
      canSeeImages: bool(m.canSeeImages, false),
      responseSpeed: oneOf(m.responseSpeed, ['default', 'fast', 'ultrafast'] as const, d.model.responseSpeed),
      thinkingMain: oneOf(m.thinkingMain, ['default', 'off', 'low', 'medium', 'high'] as const, d.model.thinkingMain),
      thinkingLight: oneOf(m.thinkingLight, ['default', 'off', 'low', 'medium', 'high'] as const, d.model.thinkingLight),
      contextMain: oneOf(m.contextMain, ['default', 'tight', 'off'] as const, d.model.contextMain),
      contextLight: oneOf(m.contextLight, ['default', 'tight', 'off'] as const, d.model.contextLight),
      fallback: str(m.fallback, ''),
      decisionModel: bool(m.decisionModel, false),
      modelGroups: list(m.modelGroups).map(g => {
        const g0 = obj(g)
        return {
          id: str(g0.id, `group-${Math.random().toString(36).slice(2, 8)}`),
          name: str(g0.name, '未命名组').slice(0, 40),
          strategy: oneOf(g0.strategy, ['failover', 'cheapest', 'fastest', 'roundRobin', 'sticky'] as const, 'failover'),
          members: strList(g0.members),
        }
      }),
      providers: list(m.providers).map(p0 => {
        const x = obj(p0)
        return { id: str(x.id, ''), name: str(x.name, ''), url: str(x.url, ''), apiKey: str(x.apiKey, ''), note: str(x.note, '') }
      }).filter(x => x.name.trim() || x.url.trim()),
    },
    capsule: {
      mode: normalizeCapsuleMode(c.mode),
      idleOpacity: num(c.idleOpacity, d.capsule.idleOpacity, 10, 100),
      cardSize: oneOf(c.cardSize, ['small', 'normal', 'large', 'xlarge'] as const, d.capsule.cardSize),
      hideAtEdge: bool(c.hideAtEdge, d.capsule.hideAtEdge),
      hideFullscreen: bool(c.hideFullscreen, d.capsule.hideFullscreen),
      tileEnabled: bool(c.tileEnabled, d.capsule.tileEnabled),
      entries: normalizeCapsuleEntries(c.entries),
      holdToTalk: bool(c.holdToTalk, d.capsule.holdToTalk),
      defaultAssistant: bool(c.defaultAssistant, d.capsule.defaultAssistant),
    },
    appearance: {
      mode: oneOf(a.mode, ['system', 'light', 'dark'] as const, d.appearance.mode),
      accent: oneOf(a.accent, ['default', 'blue', 'indigo', 'purple', 'pink', 'teal', 'graphite'] as const, d.appearance.accent),
      bgImage: image(a.bgImage),
      bgScrim: num(a.bgScrim, d.appearance.bgScrim, 0, 80),
      bgPosition: oneOf(a.bgPosition, ['center', 'top', 'bottom'] as const, d.appearance.bgPosition),
      bgBlur: oneOf(a.bgBlur, ['off', 'light', 'strong'] as const, d.appearance.bgBlur),
      bgAccentFollow: bool(a.bgAccentFollow, d.appearance.bgAccentFollow),
      logo: image(a.logo),
      language: oneOf(a.language, ['system', 'zh-CN'] as const, d.appearance.language),
    },
    phoneOps: {
      splashSkip: bool(p.splashSkip, d.phoneOps.splashSkip),
      pocketBlackout: bool(p.pocketBlackout, d.phoneOps.pocketBlackout),
      autonomous: bool(p.autonomous, d.phoneOps.autonomous),
      pace: oneOf(p.pace, ['fast', 'standard', 'human'] as const, d.phoneOps.pace),
      perAppPace: list(p.perAppPace).map(e => {
        const x = obj(e)
        return {
          pkg: str(x.pkg, ''),
          name: str(x.name, ''),
          pace: oneOf(x.pace, ['follow', 'fast', 'standard', 'human'] as const, 'follow'),
        }
      }).filter(e => e.pkg || e.name),
      disabledApps: strList(p.disabledApps),
      folderGrant: bool(p.folderGrant, d.phoneOps.folderGrant),
    },
    notifications: {
      apps: strList(n.apps),
      recent: list(n.recent).map(x0 => {
        const x = obj(x0)
        return { id: str(x.id, ''), app: str(x.app, ''), text: str(x.text, ''), at: typeof x.at === 'number' ? x.at : 0 }
      }).filter(x => x.id),
    },
    mcpServers: list(r.mcpServers).map(x0 => {
      const x = obj(x0)
      return {
        id: str(x.id, `mcp-${Math.random().toString(36).slice(2, 8)}`),
        name: str(x.name, '未命名服务器').slice(0, 60),
        url: str(x.url, ''),
        token: str(x.token, ''),
        transport: oneOf(x.transport, ['http', 'sse', 'stdio'] as const, 'http'),
        command: str(x.command, ''),
        oauth: bool(x.oauth, false),
        allowLocalHttp: bool(x.allowLocalHttp, false),
        trustReadOnly: bool(x.trustReadOnly, false),
        allowTools: str(x.allowTools, ''),
        timeoutSec: num(x.timeoutSec, 30, 1, 600),
        previewLen: num(x.previewLen, 2000, 200, 20000),
        budget: str(x.budget, ''),
        headers: list(x.headers).map(h0 => {
          const h = obj(h0)
          return { name: str(h.name, ''), value: str(h.value, '') }
        }).filter(h => h.name || h.value),
        status: oneOf(x.status, ['untested', 'ok', 'fail'] as const, 'untested'),
        statusText: str(x.statusText, ''),
      }
    }).filter(x => x.name.trim() || x.url.trim()),
    skills: list(r.skills).map(x0 => {
      const x = obj(x0)
      return {
        id: str(x.id, `skill-${Math.random().toString(36).slice(2, 8)}`),
        name: str(x.name, ''),
        description: str(x.description, ''),
        body: str(x.body, ''),
        source: oneOf(x.source, ['user', 'imported', 'learned'] as const, 'user'),
        enabled: bool(x.enabled, true),
        createdAt: typeof x.createdAt === 'number' ? x.createdAt : Date.now(),
        lastUsedAt: typeof x.lastUsedAt === 'number' ? x.lastUsedAt : undefined,
      }
    }).filter(x => x.name),
    channels: {
      wechat: channel('wechat'),
      telegram: channel('telegram'),
      discord: channel('discord'),
      slack: channel('slack'),
    },
    computerAccess: {
      enabled: bool(ca.enabled, false),
      ais: list(ca.ais).map(x0 => {
        const x = obj(x0)
        return { id: str(x.id, ''), name: str(x.name, ''), addedAt: typeof x.addedAt === 'number' ? x.addedAt : Date.now() }
      }).filter(x => x.name),
    },
    advanced: {
      proxy: str(ad.proxy, ''),
      scriptNetwork: bool(ad.scriptNetwork, false),
      envVars: list(ad.envVars).map(x0 => {
        const x = obj(x0)
        return { id: str(x.id, ''), key: str(x.key, ''), value: str(x.value, '') }
      }).filter(x => x.key),
      developer: bool(ad.developer, false),
      plugins: list(ad.plugins).map(x0 => {
        const x = obj(x0)
        return { id: str(x.id, ''), name: str(x.name, '') }
      }).filter(x => x.name),
      rootCommands: bool(ad.rootCommands, false),
      sandboxPrepared: bool(ad.sandboxPrepared, false),
      sandboxUsageKb: num(ad.sandboxUsageKb, 0, 0, 10_000_000),
    },
    usage: {
      calls: num(us.calls, 0, 0, 1_000_000_000),
      inputTokens: num(us.inputTokens, 0, 0, 1_000_000_000),
      outputTokens: num(us.outputTokens, 0, 0, 1_000_000_000),
      cachedTokens: num(us.cachedTokens, 0, 0, 1_000_000_000),
    },
  }
}

export function loadMikaSettings(): MikaSettings {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(MIKA_SETTINGS_KEY) : null
    return normalizeMikaSettings(raw ? JSON.parse(raw) : null)
  } catch {
    return defaultMikaSettings()
  }
}

export function saveMikaSettings(next: MikaSettings): boolean {
  let ok = false
  try {
    window.localStorage.setItem(MIKA_SETTINGS_KEY, JSON.stringify(next))
    ok = true
  } catch {
    ok = false
  }
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('zlk-capsule-changed'))
    }
  } catch { /* 无 DOM 的测试环境忽略 */ }
  return ok
}

/** 技能校验：照 Mika 的规则（小写字母数字连字符名、必填描述、五段结构、最多 4000 字）。 */
export function validateSkillDraft(name: string, description: string, body: string): string | null {
  if (!/^[a-z0-9-]+$/.test(name)) return '技能名只能用小写字母、数字和连字符'
  if (!description.trim()) return '要写一句描述（description）'
  if (body.length > 4000) return '技能太长了，最多 4000 字'
  for (const section of SKILL_SECTIONS) {
    if (!body.includes(section)) return `技能里要有「${section}」这一节`
  }
  return null
}

/** 网络代理校验：留空 = 直连；允许 http/https/socks5/socks5h，主机前可带「用户:密码@」。 */
export function validateProxy(value: string): string | null {
  const v = value.trim()
  if (!v) return null
  if (!/^(https?|socks5h?):\/\/[^\s/]+(:\d+)?(\/.*)?$/i.test(v)) {
    return '写成 http://主机:端口 的样子（也可以是 socks5、socks5h、https），主机前面可以带「用户:密码@」。'
  }
  return null
}

/** 预置技能模板：五段齐全，用户改完直接过校验。 */
export function skillTemplateBody(): string {
  return SKILL_SECTIONS.map(section => `## ${section}\n`).join('\n')
}

/** 4.4.3「复制一份改」：自动生成不重名的副本名（必须仍满足小写字母数字连字符）。 */
export function uniqueSkillCopyName(base: string, existing: string[]): string {
  const safe = (base || 'skill').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'skill'
  const taken = new Set(existing)
  let name = `${safe}-copy`
  let n = 2
  while (taken.has(name)) {
    name = `${safe}-copy-${n}`
    n += 1
  }
  return name.slice(0, 60)
}

/** 4.4.3：把启用的技能写进系统提示词（最多 3 条、每条正文最多 400 字），没启用返回空串。 */
export function buildSkillsPrompt(skills: Skill[]): string {
  const enabled = (skills || []).filter(s => s && s.enabled && s.name && s.body)
  if (enabled.length === 0) return ''
  const blocks = enabled.slice(0, 3).map(s => {
    const desc = s.description ? `（${s.description.slice(0, 80)}）` : ''
    const body = s.body.length > 400 ? `${s.body.slice(0, 400)}…` : s.body
    return `### ${s.name}${desc}\n${body}`
  })
  return `【用户启用的技能（按需照做）】\n${blocks.join('\n\n')}`
}

/** 4.4.3：模型调用成功后累加 Token 用量（纯函数，便于单测）。 */
export function usageAfterCall(cur: MikaSettings['usage'], delta: { inputTokens?: number; outputTokens?: number; cachedTokens?: number }): MikaSettings['usage'] {
  const n = (v: number | undefined) => Math.max(0, Math.round(Number.isFinite(v) ? Number(v) : 0))
  return {
    calls: Math.min(1_000_000_000, cur.calls + 1),
    inputTokens: Math.min(1_000_000_000, cur.inputTokens + n(delta.inputTokens)),
    outputTokens: Math.min(1_000_000_000, cur.outputTokens + n(delta.outputTokens)),
    cachedTokens: Math.min(1_000_000_000, cur.cachedTokens + n(delta.cachedTokens)),
  }
}