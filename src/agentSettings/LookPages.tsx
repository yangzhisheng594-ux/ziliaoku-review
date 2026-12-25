/** 4.3.0 语言与外观 / 备份与数据 / 关于资料哭 三页。 */
import { useRef, useState } from 'react'
import { askConfirm } from '../lib/uiConfirm'
import { nativeBuildInfo } from '../lib/buildInfo'
import { UpdatePanel } from '../UpdatePanel'
import { applyZlkpack, backupFileName, createZlkpack, saveZlkpack, validateZlkpack } from '../lib/zlkpack'
import { RELEASE_NOTES } from '../data/releaseNotes'
import { ACCENTS, readImageFile } from '../lib/agent/mikaAppearance'
import type { AccentId, AppearanceMode, BgBlur } from '../lib/agent/mikaSettings'
import { syncAvatarToNative } from '../lib/floatingBall'
import { Banner, ChipsRow, Group, InfoRow, NavRow, SelectRow, SubPage, ToggleRow, useAgent } from './shared'

const REPO_URL = 'https://github.com/yangzhisheng594-ux/ziliaoku'

function openUrl(url: string): boolean {
  const bridge = (window as unknown as { ZlkOpenLink?: { open?: (u: string) => boolean } }).ZlkOpenLink
  try { if (bridge?.open?.(url)) return true } catch { /* 非安卓 */ }
  try { window.open(url, '_blank', 'noopener'); return true } catch { return false }
}

const APPEARANCE_OPTIONS: { value: AppearanceMode; label: string; hint: string }[] = [
  { value: 'system', label: '跟随系统', hint: '不接管资料哭主题，沿用「设置 → 外观主题」里选的主题' },
  { value: 'light', label: '一直浅色', hint: '手机是深色也保持浅色' },
  { value: 'dark', label: '一直深色', hint: '切到资料哭的夜间主题' },
]
const BLUR_OPTIONS: { value: BgBlur; label: string }[] = [
  { value: 'off', label: '不模糊' },
  { value: 'light', label: '轻微' },
  { value: 'strong', label: '较强' },
]
const POSITION_OPTIONS = [
  { value: 'center', label: '居中' },
  { value: 'top', label: '顶部' },
  { value: 'bottom', label: '底部' },
]
const LANGUAGE_OPTIONS = [
  { value: 'system', label: '跟随系统' },
  { value: 'zh-CN', label: '简体中文' },
]

export function AppearancePage({ onBack }: { onBack: () => void }) {
  const { s, mutate } = useAgent()
  const a = s.appearance
  const [msg, setMsg] = useState('')
  const bgInput = useRef<HTMLInputElement>(null)
  const logoInput = useRef<HTMLInputElement>(null)

  const pick = async (file: File | undefined, kind: 'bgImage' | 'logo') => {
    const res = await readImageFile(file)
    if ('error' in res) { setMsg(res.error); return }
    mutate(cur => ({ ...cur, appearance: { ...cur.appearance, [kind]: res.dataUrl } }))
    // 4.4.3：Logo 同步给安卓原生悬浮胶囊（以前只改设置页里的值，原生一直用默认沙僧图）
    if (kind === 'logo') syncAvatarToNative(res.dataUrl)
    setMsg(kind === 'bgImage' ? '已换背景图片' : '已换 Logo（悬浮胶囊同步换图）')
  }

  return <SubPage title="语言与外观" section="appearance" onBack={onBack}>
    <Group>
      <ChipsRow label="外观" options={APPEARANCE_OPTIONS} value={a.mode} onChange={v => mutate(cur => ({ ...cur, appearance: { ...cur.appearance, mode: v } }))} />
    </Group>

    <Group title="强调色">
      <div className="settings-row settings-row-stack">
        <div className="settings-chips" role="group" aria-label="强调色">
          {ACCENTS.map(acc => <button
            key={acc.id} type="button" aria-pressed={a.accent === acc.id}
            className={`settings-chip agent-accent-chip${a.accent === acc.id ? ' active' : ''}`}
            onClick={() => mutate(cur => ({ ...cur, appearance: { ...cur.appearance, accent: acc.id as AccentId } }))}
          >
            <i style={{ background: acc.color || 'var(--wr-accent)' }} aria-hidden="true" />
            {acc.label}
          </button>)}
        </div>
        <small className="agent-opt-hint">{ACCENTS.find(x => x.id === a.accent)?.label} · 改的是资料哭全局强调色</small>
      </div>
    </Group>

    <Group title="图片">
      <input ref={bgInput} className="visually-hidden" type="file" accept="image/*" aria-label="选择背景图片" onChange={e => { void pick(e.target.files?.[0], 'bgImage'); e.currentTarget.value = '' }} />
      <div className="settings-row">
        <span className="settings-row-text"><b>背景图片</b><small>{a.bgImage ? '已设置 · 只作用在个人 Agent 设置页' : '未设置'}</small></span>
        <button type="button" className="np-btn" onClick={() => bgInput.current?.click()}>换一张</button>
      </div>
      {a.bgImage && <div className="settings-row">
        <span className="settings-row-text"><b>换回纯色背景</b></span>
        <button type="button" className="np-btn" onClick={() => mutate(cur => ({ ...cur, appearance: { ...cur.appearance, bgImage: null } }))}>换回</button>
      </div>}
      {a.bgImage && <>
        <div className="settings-row settings-row-stack">
          <span className="settings-row-text"><b>遮罩浓度</b><small>{a.bgScrim}%</small></span>
          <input type="range" min={0} max={80} step={5} aria-label="遮罩浓度" value={a.bgScrim} onChange={e => mutate(cur => ({ ...cur, appearance: { ...cur.appearance, bgScrim: Number(e.target.value) } }))} />
        </div>
        <SelectRow label="图片位置" value={a.bgPosition} onChange={v => mutate(cur => ({ ...cur, appearance: { ...cur.appearance, bgPosition: v as 'center' | 'top' | 'bottom' } }))} options={POSITION_OPTIONS} />
        <ChipsRow label="模糊" options={BLUR_OPTIONS} value={a.bgBlur} onChange={v => mutate(cur => ({ ...cur, appearance: { ...cur.appearance, bgBlur: v } }))} />
        <ToggleRow label="强调色跟随图片" sub="用图上的主色代替上面选的强调色；图上没有明显颜色时照旧" checked={a.bgAccentFollow} onChange={v => mutate(cur => ({ ...cur, appearance: { ...cur.appearance, bgAccentFollow: v } }))} />
      </>}

      <input ref={logoInput} className="visually-hidden" type="file" accept="image/*" aria-label="选择 Logo" onChange={e => { void pick(e.target.files?.[0], 'logo'); e.currentTarget.value = '' }} />
      <div className="settings-row">
        <span className="settings-row-text"><b>Logo</b><small>悬浮胶囊和 App 里的 logo 会换成这张图，桌面图标不变。</small></span>
        {a.logo && <img src={a.logo} alt="Logo 预览" className="agent-logo-preview" />}
        <button type="button" className="np-btn" onClick={() => logoInput.current?.click()}>换一张</button>
      </div>
      {a.logo && <div className="settings-row">
        <span className="settings-row-text"><b>恢复默认 Logo</b></span>
        <button type="button" className="np-btn" onClick={() => { mutate(cur => ({ ...cur, appearance: { ...cur.appearance, logo: null } })); syncAvatarToNative(null) }}>恢复</button>
      </div>}
    </Group>

    <Group>
      <SelectRow label="语言" sub="界面目前只有简体中文；选「跟随系统」或「简体中文」效果相同" value={a.language === 'zh-CN' ? 'zh-CN' : 'system'} onChange={v => mutate(cur => ({ ...cur, appearance: { ...cur.appearance, language: v } }))} options={LANGUAGE_OPTIONS} />
    </Group>
    {msg && <Banner>{msg}</Banner>}
  </SubPage>
}

export function BackupPage({ onBack }: { onBack: () => void }) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [critical, setCritical] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const exportBackup = async () => {
    if (busy) return
    setBusy(true); setCritical(false); setStatus('正在打包本地数据…')
    try {
      const { blob } = await createZlkpack(__APP_VERSION__, progress => {
        setStatus(`${progress.phase}${progress.total > 1 ? ` ${progress.done + 1}/${progress.total}` : ''}`)
      })
      const name = backupFileName()
      await saveZlkpack(blob, name)
      setStatus(`已导出 ${name}（${(blob.size / 1024 / 1024).toFixed(1)} MB）`)
    } catch (error) {
      setStatus(`导出失败：${error instanceof Error ? error.message : String(error)}`)
    } finally { setBusy(false) }
  }

  const importFile = async (file: File | undefined) => {
    if (!file || busy) return
    if (!(await askConfirm('从备份恢复？', '备份内容会替换这台设备上的现有数据；当前数据会被替换，请先确认已经导出过需要的备份。', '全部替换'))) return
    setBusy(true); setCritical(false); setStatus('正在校验备份包…')
    try {
      const contents = await validateZlkpack(file)
      setStatus('校验通过，正在写入…')
      await applyZlkpack(contents)
      setStatus('恢复完成，正在重新载入…')
      window.setTimeout(() => window.location.reload(), 600)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const isCritical = message.includes('回滚未完成')
      setCritical(isCritical)
      setStatus(isCritical ? `恢复严重异常：${message}。请不要再导入其它备份，先重试同一文件。` : `恢复失败：${message}`)
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return <SubPage title="备份与数据" section="backup" onBack={onBack}>
    <Group>
      <p className="np-muted" style={{ margin: 0, padding: '0 16px 8px' }}>备份包不加密、不含 API 密钥和各类令牌；卸载前请先导出。</p>
      <div className="settings-row">
        <span className="settings-row-text"><b>导出备份</b><small>不加密，不含 API 密钥、MCP/渠道令牌和个人 Agent 设置</small></span>
        <button type="button" className="np-btn is-primary" disabled={busy} onClick={() => void exportBackup()}>{busy ? '处理中…' : '导出'}</button>
      </div>
      <input ref={inputRef} className="visually-hidden" type="file" accept=".zlkpack,application/zip,application/octet-stream" aria-label="选择 .zlkpack 备份文件" onChange={e => void importFile(e.target.files?.[0])} />
      <div className="settings-row">
        <span className="settings-row-text"><b>导入备份</b><small>会用备份里的内容替换这台设备上的现有数据</small></span>
        <button type="button" className="np-btn" disabled={busy} onClick={() => inputRef.current?.click()}>导入</button>
      </div>
      {status && <div className={`settings-row${critical ? ' backup-critical' : ''}`}><span className="settings-row-text"><span className="settings-note" role={critical ? 'alert' : 'status'}>{status}</span></span></div>}
    </Group>

    <Group title="包含哪些内容">
      <InfoRow label="会备份" sub="资料库文档、封面、书架、笔记；课表、考试、待办、成绩、学习统计、洗衣、浴室、座位预约、考研、地图收藏等学习记录；账本、快递；主动提醒、个人 Agent 聊天记录与通用设置、小组件布局。" />
      <InfoRow label="不包含" sub="API 密钥、MCP 访问令牌与请求头、消息渠道令牌；个人 Agent 设置（外观与 Logo、模型服务商、技能、悬浮胶囊、定时任务）；无线调试配对、无障碍与权限开关、悬浮胶囊开关、沙箱工作区、语音包。恢复后需要重新填密钥和开权限。" />
    </Group>
  </SubPage>
}

export function AboutPage({ onBack }: { onBack: () => void }) {
  const { s } = useAgent()
  const [showUpdate, setShowUpdate] = useState(false)
  const [showNotes, setShowNotes] = useState(false)
  const [msg, setMsg] = useState('')
  const build = nativeBuildInfo()
  const version = build ? build.versionName : (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '')
  const versions = Object.keys(RELEASE_NOTES).slice(0, 6)

  const copyDiag = async () => {
    const text = [
      `资料哭 ${version}`,
      `build: ${build ? `${build.versionName}` : 'web'}`,
      `UA: ${navigator.userAgent}`,
      `设置状态: 模型=${s.model.webSearch} 悬浮胶囊=${s.capsule.mode} MCP=${s.mcpServers.length} 技能=${s.skills.length} 记忆通道=${s.notifications.apps.length}`,
      '不包含 API Key、聊天内容和屏幕内容',
    ].join('\n')
    try {
      const bridge = (window as unknown as { ZlkClipboard?: { copy?: (v: string) => boolean } }).ZlkClipboard
      if (bridge?.copy?.(text)) { setMsg('已复制诊断信息'); return }
      await navigator.clipboard.writeText(text)
      setMsg('已复制诊断信息')
    } catch { setMsg('复制失败') }
  }

  return <SubPage title="关于资料哭" section="about" onBack={onBack}>
    <Group>
      <InfoRow label="资料哭" sub="你手机上的学习资料库与私人助理，替你把事办成" value={`版本 ${version}`} />
      <NavRow label="检查更新" onClick={() => setShowUpdate(true)} />
      <NavRow label="更新记录" value={showNotes ? '收起' : `${versions.length} 个版本`} onClick={() => setShowNotes(!showNotes)} />
      {showNotes && versions.map(v => <div key={v} className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>v{v}</b>{(RELEASE_NOTES[v] || []).map((line, i) => <small key={i}>{line}</small>)}</span>
      </div>)}
    </Group>

    <Group title="反馈问题">
      <NavRow label="去 GitHub 提问题" sub="报 Bug、提需求，能跟踪进度" onClick={() => { if (!openUrl(`${REPO_URL}/issues`)) setMsg('没有能打开链接的浏览器') }} />
      <NavRow label="开源仓库" sub="yangzhisheng594-ux/ziliaoku" onClick={() => { if (!openUrl(REPO_URL)) setMsg('没有能打开链接的浏览器') }} />
      <NavRow label="使用说明" sub="遇到问题先看仓库说明" onClick={() => { if (!openUrl(`${REPO_URL}#readme`)) setMsg('没有能打开链接的浏览器') }} />
    </Group>

    <Group title="联系作者">
      <InfoRow label="微信公众号" value="狮山优校通" sub="加微信时请备注来意" />
      <NavRow label="复制诊断信息" sub="版本、机型和设置状态，复制后发给作者；不包含 API Key、聊天内容和屏幕内容" onClick={() => void copyDiag()} />
    </Group>

    <Group title="开源许可">
      <InfoRow label="开源组件" sub="Tauri、React、lucide 等，遵循各自开源许可证。" />
      <InfoRow label="没有自己的服务器" sub="你的话只发给你设置的模型服务商" />
    </Group>
    {msg && <Banner>{msg}</Banner>}
    {showUpdate && <UpdatePanel onClose={() => setShowUpdate(false)} />}
  </SubPage>
}