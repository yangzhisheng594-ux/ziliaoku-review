import { describe, expect, it } from 'vitest'
import {
  defaultMikaSettings,
  normalizeMikaSettings,
  saveMikaSettings,
  loadMikaSettings,
  validateProxy,
  validateSkillDraft,
  skillTemplateBody,
  SKILL_SECTIONS,
  normalizeCapsuleMode,
  uniqueSkillCopyName,
  buildSkillsPrompt,
  usageAfterCall,
  type Skill,
} from './mikaSettings'

describe('normalizeMikaSettings', () => {
  it('空值回默认', () => {
    const n = normalizeMikaSettings(null)
    expect(n.capsule.idleOpacity).toBe(40)
    expect(n.capsule.entries).toEqual(['askScreen', 'talk', 'type', 'favorites'])
    expect(n.model.webSearch).toBe('off')
    expect(n.mcpServers).toEqual([])
    expect(n.skills).toEqual([])
    expect(n.phoneOps.pace).toBe('fast')
  })

  it('坏值回默认 / 夹取范围 / 拒绝非法图片', () => {
    const n = normalizeMikaSettings({
      model: { webSearch: 'bing', thinkingMain: 'max', responseSpeed: 'slow' },
      capsule: { mode: 'bad', idleOpacity: 999, cardSize: 'huge', entries: ['askScreen', 'askScreen', 'bad', 'type'] },
      appearance: { mode: 'neon', accent: 'red', bgImage: 'https://example.com/a.png', bgScrim: -5 },
      phoneOps: { pace: 'warp', perAppPace: [{ pkg: 'com.x', name: 'X', pace: 'warp' }, {}] },
      mcpServers: [{ name: '', url: '' }, { name: 'fs', transport: 'ws', timeoutSec: 9999 }],
      skills: [{ name: 'x', enabled: 'yes' }, { name: '' }],
    })
    expect(n.model.webSearch).toBe('off')
    expect(n.model.thinkingMain).toBe('default')
    expect(n.capsule.mode).toBe('always')
    expect(n.capsule.idleOpacity).toBe(100)
    expect(n.capsule.cardSize).toBe('normal')
    expect(n.capsule.entries).toEqual(['askScreen', 'type', 'talk', 'favorites'])
    expect(n.appearance.accent).toBe('default')
    expect(n.appearance.bgImage).toBeNull()
    expect(n.appearance.bgScrim).toBe(0)
    expect(n.phoneOps.pace).toBe('fast')
    expect(n.phoneOps.perAppPace).toEqual([{ pkg: 'com.x', name: 'X', pace: 'follow' }])
    expect(n.mcpServers).toHaveLength(1)
    expect(n.mcpServers[0].transport).toBe('http')
    expect(n.mcpServers[0].timeoutSec).toBe(600)
    expect(n.skills).toHaveLength(1)
    expect(n.skills[0].enabled).toBe(true)
  })
})

describe('validateSkillDraft', () => {
  it('名字只能小写字母数字连字符', () => {
    expect(validateSkillDraft('Bad Name', 'desc', skillTemplateBody())).toMatch(/小写字母/)
    expect(validateSkillDraft('', 'desc', skillTemplateBody())).toMatch(/小写字母/)
  })
  it('描述必填', () => {
    expect(validateSkillDraft('my-skill', '  ', skillTemplateBody())).toMatch(/描述/)
  })
  it('五段结构缺一不可', () => {
    for (const section of SKILL_SECTIONS) {
      const body = skillTemplateBody().replace(section, '')
      expect(validateSkillDraft('my-skill', 'desc', body)).toContain(section)
    }
    expect(validateSkillDraft('my-skill', 'desc', skillTemplateBody())).toBeNull()
  })
  it('最多 4000 字', () => {
    expect(validateSkillDraft('my-skill', 'desc', skillTemplateBody() + '啊'.repeat(4000))).toMatch(/4000/)
  })
})

describe('validateProxy', () => {
  it('留空 = 直连', () => {
    expect(validateProxy('')).toBeNull()
    expect(validateProxy('   ')).toBeNull()
  })
  it('合法协议与写法', () => {
    expect(validateProxy('http://127.0.0.1:7890')).toBeNull()
    expect(validateProxy('https://proxy.example.com')).toBeNull()
    expect(validateProxy('socks5://127.0.0.1:1080')).toBeNull()
    expect(validateProxy('socks5h://user:pass@127.0.0.1:1080')).toBeNull()
  })
  it('非法写法', () => {
    expect(validateProxy('127.0.0.1:7890')).toMatch(/http/)
    expect(validateProxy('ftp://x:1')).toMatch(/http/)
    expect(validateProxy('http://')).toMatch(/http/)
  })
})

describe('load / save', () => {
  it('存了能读回，坏 JSON 回默认', () => {
    const mem = new Map<string, string>()
    ;(globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => { mem.set(k, v) },
      },
    }
    const next = defaultMikaSettings()
    next.model.webSearch = 'brave'
    next.capsule.mode = 'always'
    next.capsule.idleOpacity = 40
    next.appearance.accent = 'teal'
    expect(saveMikaSettings(next)).toBe(true)
    const got = loadMikaSettings()
    expect(got.model.webSearch).toBe('brave')
    expect(got.capsule.mode).toBe('always')
    expect(got.capsule.idleOpacity).toBe(40)
    expect(got.appearance.accent).toBe('teal')
    window.localStorage.setItem('zlk.agent.mika.v1', '{not json')
    expect(loadMikaSettings().capsule.mode).toBe('always')
  })
})

describe('4.4.3 悬浮胶囊模式 / 技能 / 用量纯函数', () => {
  it('胶囊模式只有 off / always：旧 tasks 和其他值都归一成 always', () => {
    expect(normalizeCapsuleMode('off')).toBe('off')
    expect(normalizeCapsuleMode('always')).toBe('always')
    expect(normalizeCapsuleMode('tasks')).toBe('always')
    expect(normalizeCapsuleMode('bad')).toBe('always')
    expect(normalizeCapsuleMode(undefined)).toBe('always')
  })

  it('复制技能自动生成不重名的副本名', () => {
    expect(uniqueSkillCopyName('exam-roundup', ['exam-roundup'])).toBe('exam-roundup-copy')
    expect(uniqueSkillCopyName('exam-roundup', ['exam-roundup', 'exam-roundup-copy'])).toBe('exam-roundup-copy-2')
    expect(uniqueSkillCopyName('Bad Name!', [])).toBe('bad-name-copy')
  })

  it('技能提示词只收启用且有正文的，最多 3 条、每条正文最多 400 字', () => {
    const mk = (name: string, body: string, enabled = true): Skill => ({ id: name, name, description: '描述', body, source: 'user', enabled, createdAt: 1 })
    expect(buildSkillsPrompt([])).toBe('')
    expect(buildSkillsPrompt([mk('off-one', 'x', false)])).toBe('')
    const prompt = buildSkillsPrompt([mk('a', 'A'.repeat(500)), mk('b', 'B'), mk('c', 'C'), mk('d', 'D')])
    expect(prompt).toContain('【用户启用的技能（按需照做）】')
    expect(prompt).toContain('### a')
    expect(prompt).toContain('A'.repeat(400))
    expect(prompt).not.toContain('A'.repeat(401))
    expect(prompt).toContain('### c')
    expect(prompt).not.toContain('### d')
  })

  it('用量累加：次数 +1、Token 累加、负数按 0、封顶', () => {
    const start = { calls: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 }
    expect(usageAfterCall(start, { inputTokens: 120, outputTokens: 30, cachedTokens: 10 })).toEqual({ calls: 1, inputTokens: 120, outputTokens: 30, cachedTokens: 10 })
    expect(usageAfterCall({ calls: 5, inputTokens: 10, outputTokens: 10, cachedTokens: 10 }, { inputTokens: -3 })).toEqual({ calls: 6, inputTokens: 10, outputTokens: 10, cachedTokens: 10 })
    expect(usageAfterCall({ calls: 1e9, inputTokens: 1e9, outputTokens: 1e9, cachedTokens: 1e9 }, { inputTokens: 50 }).calls).toBe(1e9)
  })
})