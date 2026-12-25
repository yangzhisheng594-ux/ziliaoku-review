/** 4.3.0 读取通知页（原主动跟进 + 读哪些 App / 最近的通知 / 今日统计）+ 悬浮胶囊页（模式/样子/入口/数字助理）。 */
import { useEffect, useRef, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { buildToolContext, collectRadarNow, getSharedMemoryStore, loadProactiveState, saveProactiveState } from '../lib/agent/localAgentData'
import { evaluateProactive, rescheduleDueTodosToTomorrow, unreadNoticeCount } from '../lib/agent/proactive'
import { isNativeProactiveSupported, readNativeProactiveStatus, syncNativeProactive, type NativeProactiveStatus } from '../lib/agent/nativeProactive'
import { getNativePhoneBridge } from '../lib/agent/phoneControl'
import { loadTodos, saveTodos } from '../lib/tools'
import { loadBlocks, loadTerm, weekOf, runsInWeek } from '../lib/timetable'
import { applyFloatingBallSettings, floatBallCanDraw, isNativeFloatBallSupported, loadFloatingBallSettings, readNativeFloatBallStatus, requestFloatBallPermission, setNativeTileEnabled, syncCapsuleConfigToNative } from '../lib/floatingBall'
import { CAPSULE_ENTRY_IDS, CAPSULE_ENTRY_LABELS, type CapsuleEntryId, type CapsuleMode } from '../lib/agent/mikaSettings'
import type { PhoneApp } from '../lib/agent/phoneControl'
import { Banner, Group, InfoRow, NavRow, RadioRow, SelectRow, StepSlider, SubPage, ToggleRow, useAgent } from './shared'

const COMM_APPS = ['com.tencent.mm', 'com.tencent.mobileqq', 'com.tencent.tim', 'com.android.mms', 'com.samsung.android.messaging', 'com.android.contacts', 'com.ss.android.ugc.aweme', 'com.xingin.xhs']

function readPowerState(): { notif: boolean; batteryOk: boolean } {
  const w = window as unknown as { ZlkPower?: { notificationsEnabled?: () => string; batteryIgnored?: () => string } }
  let notif = false, batteryOk = false
  try { notif = w.ZlkPower?.notificationsEnabled?.() === '1' } catch { /* 非安卓无桥 */ }
  try { batteryOk = w.ZlkPower?.batteryIgnored?.() === '1' } catch { /* 非安卓无桥 */ }
  return { notif, batteryOk }
}

function ymdStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const sameDay = (a: number, b: number) => ymdStr(new Date(a)) === ymdStr(new Date(b))

export function NotifyPage({ onBack }: { onBack: () => void }) {
  const { s, mutate } = useAgent()
  const [proactiveState, setProactiveState] = useState(() => loadProactiveState())
  const [noticeText, setNoticeText] = useState('')
  const [nativeBgStatus, setNativeBgStatus] = useState<NativeProactiveStatus | null>(() => readNativeProactiveStatus())
  const [powerState, setPowerState] = useState(() => readPowerState())
  const [phoneApps, setPhoneApps] = useState<PhoneApp[]>([])
  const [appSearch, setAppSearch] = useState('')
  const autoPickedRef = useRef(false)

  useEffect(() => {
    const bridge = getNativePhoneBridge()
    if (!bridge?.listApps) return
    try {
      const parsed = JSON.parse(bridge.listApps()) as { ok?: boolean; apps?: PhoneApp[] }
      if (parsed.ok && Array.isArray(parsed.apps)) setPhoneApps(parsed.apps)
    } catch { /* 桥返回异常时留空 */ }
  }, [])

  useEffect(() => {
    if (autoPickedRef.current || phoneApps.length === 0 || s.notifications.apps.length > 0) return
    autoPickedRef.current = true
    const picked = phoneApps.filter(a => COMM_APPS.includes(a.pkg)).map(a => a.pkg).slice(0, 8)
    if (picked.length) mutate(cur => ({ ...cur, notifications: { ...cur.notifications, apps: picked } }))
  }, [phoneApps, s.notifications.apps.length, mutate])

  useEffect(() => {
    const w = window as unknown as { __zlkPowerChanged?: unknown }
    const prev = typeof w.__zlkPowerChanged === 'function' ? w.__zlkPowerChanged : null
    const refresh = () => { setPowerState(readPowerState()); setNativeBgStatus(readNativeProactiveStatus()) }
    w.__zlkPowerChanged = refresh
    window.addEventListener('focus', refresh)
    return () => {
      if (w.__zlkPowerChanged !== prev) w.__zlkPowerChanged = prev
      window.removeEventListener('focus', refresh)
    }
  }, [])

  const syncNativeTimerRef = useRef<number | null>(null)
  const saveProactive = (next: typeof proactiveState) => { setProactiveState(next); saveProactiveState(next) }
  const persistProactiveSettings = (patch: Partial<typeof proactiveState.settings>) => {
    const next = { ...proactiveState, settings: { ...proactiveState.settings, ...patch } }
    saveProactive(next)
    if (syncNativeTimerRef.current) window.clearTimeout(syncNativeTimerRef.current)
    syncNativeTimerRef.current = window.setTimeout(() => { void syncNativeProactive().then(() => setNativeBgStatus(readNativeProactiveStatus())) }, 450)
  }
  const toggleProactiveEnabled = (checked: boolean) => {
    saveProactive({ ...proactiveState, settings: { ...proactiveState.settings, enabled: checked } })
    void syncNativeProactive().then(() => { setPowerState(readPowerState()); setNativeBgStatus(readNativeProactiveStatus()) })
  }
  const enableNativeBackground = async () => {
    if (!proactiveState.settings.enabled) saveProactive({ ...proactiveState, settings: { ...proactiveState.settings, enabled: true } })
    const ok = await syncNativeProactive()
    setPowerState(readPowerState())
    setNativeBgStatus(readNativeProactiveStatus())
    setNoticeText(ok ? '已同步到系统后台闹钟（约每 15 分钟系统自醒检查一次，杀后台也能弹通知）' : '未检测到原生后台提醒桥（需在安卓 APP 内使用）')
  }
  const runProactiveNow = async (manual: boolean) => {
    const radar = await collectRadarNow()
    const blocks = loadBlocks()
    const term = loadTerm()
    const now = new Date()
    const jsWeek = now.getDay() === 0 ? 7 : now.getDay()
    const tomorrowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const tomorrowWeekday = tomorrowDate.getDay() === 0 ? 7 : tomorrowDate.getDay()
    const todayCourses = blocks.filter(b => b.weekday === jsWeek && runsInWeek(b, weekOf(term, now))).sort((a, b) => a.startSlot - b.startSlot)
    const tomorrowCoursesCount = blocks.filter(b => b.weekday === tomorrowWeekday && runsInWeek(b, weekOf(term, tomorrowDate))).length
    const unfinished = loadTodos().filter(t => !t.done && (!t.due || t.due <= ymdStr(now))).map(t => ({ id: t.id, title: t.title }))
    const dueNow = await buildToolContext(getSharedMemoryStore()).reviews.dueCount().catch(() => 0)
    const evalRes = evaluateProactive({
      now, settings: proactiveState.settings, radar, todayCourses, tomorrowCoursesCount,
      reviewDueCount: dueNow, unfinishedTodayTodos: unfinished, notices: proactiveState.notices, manual,
    })
    if (evalRes.fresh.length) {
      saveProactive({ ...proactiveState, notices: [...evalRes.fresh, ...proactiveState.notices].slice(0, 120) })
      setNoticeText(`新生成了 ${evalRes.fresh.length} 张提醒卡`)
      void syncNativeProactive().then(() => { setPowerState(readPowerState()); setNativeBgStatus(readNativeProactiveStatus()) })
    } else {
      setNoticeText(evalRes.skippedBy || '暂无新提醒（今日同类已推过或都在冷却期）')
    }
  }
  const rescheduleUnfinished = () => {
    const { next, movedIds } = rescheduleDueTodosToTomorrow(loadTodos(), new Date())
    if (movedIds.length) saveTodos(next)
    setNoticeText(movedIds.length ? `已把 ${movedIds.length} 条未完成待办改期到明天` : '没有需要改期的未完成待办')
    void collectRadarNow()
  }

  const selected = s.notifications.apps
  const toggleApp = (pkg: string) => {
    mutate(cur => {
      const has = cur.notifications.apps.includes(pkg)
      return { ...cur, notifications: { ...cur.notifications, apps: has ? cur.notifications.apps.filter(x => x !== pkg) : [...cur.notifications.apps, pkg] } }
    })
  }
  const shownApps = phoneApps.filter(a => !appSearch.trim() || a.name.toLowerCase().includes(appSearch.trim().toLowerCase()))
  const now = Date.now()
  const todayRecent = s.notifications.recent.filter(r => sameDay(r.at, now))
  const unread = unreadNoticeCount(proactiveState.notices)

  return <SubPage title="读取通知" section="notify" onBack={onBack}>
    <Group>
      <div className="settings-row">
        <span className="settings-row-text">
          <b>读取通知</b>
          <small>归纳通知里值得提醒的事；现在是「主动跟进」的一部分。{unread ? ` · ${unread} 条未读提醒` : ''}</small>
        </span>
        <button type="button" role="switch" aria-checked={proactiveState.settings.enabled} aria-label="开启读取通知" className={`settings-switch${proactiveState.settings.enabled ? ' on' : ''}`} onClick={() => toggleProactiveEnabled(!proactiveState.settings.enabled)} />
      </div>
      {!powerState.notif && <div className="settings-row">
        <span className="settings-row-text"><b>还没有读取通知的权限</b><small>监听：资料哭 · 今天收到 {todayRecent.length} 条通知</small></span>
        <button type="button" className="np-btn is-primary" onClick={() => {
          const w = window as unknown as { ZlkPower?: { requestNotifications?: () => void; openAppSettings?: () => void } }
          try { w.ZlkPower?.requestNotifications?.() } catch { /* 非安卓 */ }
          setNoticeText('已请求通知权限（若弹系统框请点允许）；通知使用权请到系统设置 → 通知使用权 里开启资料哭')
        }}>授权</button>
      </div>}
    </Group>

    <Group>
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>读哪些 App</b><small>已选 {selected.length} 个 · 打开时先选好了常发消息的 App，可以改。通知文字会发给你选的模型；原文加密存在手机上，最多 2 天。</small></span>
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: 1, minWidth: 150 }} placeholder="搜索 App" aria-label="搜索 App" value={appSearch} onChange={e => setAppSearch(e.target.value)} />
          <button type="button" className="np-btn" onClick={() => mutate(cur => ({ ...cur, notifications: { ...cur.notifications, apps: [] } }))}>全部取消</button>
        </div>
        {phoneApps.length === 0
          ? <small className="agent-opt-hint">安卓上会列出可读的 App；浏览器里没有 App 列表。</small>
          : <div className="agent-app-list">
            {shownApps.map(app => <label key={app.pkg} className="agent-app-item">
              <input type="checkbox" checked={selected.includes(app.pkg)} onChange={() => toggleApp(app.pkg)} />
              <span>{app.name}</span>
              {selected.includes(app.pkg) && <small>在读</small>}
            </label>)}
            {shownApps.length === 0 && <small className="agent-opt-hint">没有找到</small>}
          </div>}
        {phoneApps.length > 0 && shownApps.length > 0 && <small className="agent-opt-hint">其他 App · {phoneApps.length - selected.length}</small>}
      </div>
      <InfoRow label="最近的通知" value={`${s.notifications.recent.length} 条`} sub={s.notifications.recent.length === 0 ? '还没有' : s.notifications.recent.slice(0, 2).map(r => `${r.app}：${r.text}`).join(' / ')} />
      <InfoRow label="今日统计" value={`收到 ${todayRecent.length} / 筛后 ${todayRecent.filter(r => r.text.trim()).length}`} />
    </Group>

    <Group title="主动跟进">
      <div className="settings-row settings-row-stack">
        <p className="np-muted" style={{ margin: 0 }}>早报、临期截止、晚间跟进。</p>
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <label className="np-label">免打扰开始<input type="time" className="np-input" value={proactiveState.settings.quietStart} onChange={e => persistProactiveSettings({ quietStart: e.target.value })} /></label>
          <label className="np-label">免打扰结束<input type="time" className="np-input" value={proactiveState.settings.quietEnd} onChange={e => persistProactiveSettings({ quietEnd: e.target.value })} /></label>
          <label className="np-label">每天最多提醒条数<input type="number" min={1} max={20} className="np-input" value={proactiveState.settings.dailyBudget} onChange={e => persistProactiveSettings({ dailyBudget: Number(e.target.value) || 5 })} /></label>
          <label className="np-label">同主题冷却（分钟）<input type="number" min={15} max={1440} className="np-input" value={proactiveState.settings.cooldownMinutes} onChange={e => persistProactiveSettings({ cooldownMinutes: Number(e.target.value) || 240 })} /></label>
        </div>
        <div className="np-row" style={{ marginTop: 10 }}>
          <button type="button" className="np-btn is-primary" onClick={() => void runProactiveNow(true)}>立即生成一次提醒/早报</button>
          <button type="button" className="np-btn" onClick={() => void runProactiveNow(false)}>按当前策略试跑一次</button>
        </div>
        {noticeText && <div className="np-banner is-info" style={{ margin: 0 }}>{noticeText}</div>}
      </div>
    </Group>

    <Group title="后台提醒">
      <div className="settings-row settings-row-stack">
        <p className="np-muted" style={{ margin: 0 }}>系统闹钟巡检，息屏也能收到。</p>
        <div className="np-banner">
          后台提醒：{isNativeProactiveSupported() ? '可用' : '仅新版安卓可用'}
          {nativeBgStatus && <> · 今日已发 {nativeBgStatus.dayCount} 条</>}
          {' · '}通知权限：{powerState.notif ? '已允许' : '未允许'}
          {' · '}电池白名单：{powerState.batteryOk ? '已加白' : '未加白'}
        </div>
        <div className="np-row" style={{ marginTop: 10 }}>
          <button type="button" className="np-btn is-primary" onClick={() => void enableNativeBackground()}>开启并立即同步后台提醒</button>
          <button type="button" className="np-btn" onClick={() => {
            const w = window as unknown as { ZlkPower?: { requestNotifications?: () => void } }
            try { w.ZlkPower?.requestNotifications?.() } catch { /* 非安卓 */ }
            setNoticeText('已请求通知权限（若弹系统框请点允许）')
          }}>申请通知权限</button>
          <button type="button" className="np-btn" onClick={() => {
            const w = window as unknown as { ZlkPower?: { requestIgnoreBattery?: () => void } }
            try { w.ZlkPower?.requestIgnoreBattery?.() } catch { /* 非安卓 */ }
            setNoticeText('已打开系统「忽略电池优化」授权，允许后国产 ROM 后台更稳')
          }}>允许后台运行（电池白名单）</button>
          <button type="button" className="np-btn" onClick={() => {
            const w = window as unknown as { ZlkProactive?: { runOnce?: () => number } }
            let n = -1
            try { n = w.ZlkProactive?.runOnce?.() ?? -1 } catch { n = -1 }
            setPowerState(readPowerState())
            setNoticeText(n > 0 ? `已发出 ${n} 条系统通知（看通知栏）` : '本次没发出通知：请确认后台开关已开、不在免打扰时段、今日预算未满且候选已到提醒时间')
          }}>按规则立即检查一次</button>
        </div>
      </div>
    </Group>

    <div className="np-between" style={{ marginBottom: 8 }}>
      <b>提醒卡（{proactiveState.notices.length}）</b>
      <button type="button" className="np-btn" onClick={() => saveProactive({ ...proactiveState, notices: proactiveState.notices.map(n => ({ ...n, read: true })) })}>全部标为已读</button>
    </div>
    {proactiveState.notices.length === 0 && <p className="np-muted">还没有提醒卡。</p>}
    {proactiveState.notices.map(n => (
      <div key={n.id} className="np-card" style={{ borderLeftWidth: 4, borderLeftColor: n.read ? undefined : 'var(--wr-accent, #2e7be9)' }}>
        <div className="np-between">
          <h3 style={{ margin: 0 }}>{!n.read && <span className="np-badge risk-high" style={{ marginRight: 6 }}>新</span>}{n.title}</h3>
          <small className="np-muted">{new Date(n.createdAt).toLocaleString('zh-CN')}</small>
        </div>
        <p style={{ whiteSpace: 'pre-wrap', marginBottom: 8 }}>{n.body}</p>
        <div className="np-row">
          {n.kind === 'evening_followup' && <button type="button" className="np-btn is-primary" onClick={rescheduleUnfinished}><CheckCircle2 size={14} />把今天没做完的改期到明天</button>}
          {!n.read && <button type="button" className="np-btn" onClick={() => saveProactive({ ...proactiveState, notices: proactiveState.notices.map(x => x.id === n.id ? { ...x, read: true } : x) })}>标为已读</button>}
        </div>
      </div>
    ))}
  </SubPage>
}

// 4.4.4：悬浮胶囊设置页照 Mika CapsuleSettingsScreen 收缩——三段：显示方式（单选行）→ 点开胶囊后的入口 → 样子（不透明度/卡片大小/三个开关）；
// 「长按胶囊直接说话」挪回入口页（Mika 的 CapsuleEntriesScreen 位置）。
const CAPSULE_MODE_OPTIONS: { value: CapsuleMode; label: string; sub: string }[] = [
  { value: 'off', label: '关闭', sub: '只用通知' },
  { value: 'always', label: '一直显示', sub: '没有任务时也留一颗资料哭图标' },
]
const ENTRY_PICKER_IDS = CAPSULE_ENTRY_IDS.filter(id => id !== 'teach')
const CARD_SIZE_OPTIONS = [
  { value: 'small', label: '小' },
  { value: 'normal', label: '标准' },
  { value: 'large', label: '大' },
  { value: 'xlarge', label: '特大' },
]
const IDLE_OPACITY_OPTIONS = Array.from({ length: 19 }, (_, i) => {
  const n = 10 + i * 5
  return { value: String(n), label: `${n}%` }
})

export function CapsulePage({ onBack, onOpenEntries }: { onBack: () => void; onOpenEntries: () => void }) {
  const { s, mutate } = useAgent()
  const [floatMsg, setFloatMsg] = useState('')
  const [, setFloatStatus] = useState(() => readNativeFloatBallStatus())
  const [powerState, setPowerState] = useState(readPowerState)
  const c = s.capsule

  // 4.4.3：不再在挂载时读原生再 mutate（会和下面的写入 effect 同帧用旧值互相覆盖）；启动时 main.tsx 已经把原生状态合并进本地
  // 静置不透明度/贴边隐藏/卡片大小/入口/长按说话 改完立刻同步给安卓原生悬浮窗
  useEffect(() => { syncCapsuleConfigToNative(s.capsule) }, [s.capsule])

  const setMode = async (mode: CapsuleMode) => {
    mutate(cur => ({ ...cur, capsule: { ...cur.capsule, mode } }))
    const res = await applyFloatingBallSettings({ ...loadFloatingBallSettings(), enabled: mode !== 'off' })
    setFloatStatus(readNativeFloatBallStatus())
    setFloatMsg(res.message)
  }

  // 4.4.3：快捷设置磁贴不再只是本地布尔值，真正启用/停用原生 CapsuleTileService 组件
  const toggleTile = (v: boolean) => {
    mutate(cur => ({ ...cur, capsule: { ...cur.capsule, tileEnabled: v } }))
    const ok = setNativeTileEnabled(v)
    setFloatMsg(v ? (ok ? '已启用快捷设置磁贴：在系统快捷设置里添加「资料哭胶囊」' : '设置失败：当前安装包不支持快捷设置磁贴') : '已从快捷设置停用磁贴')
  }

  return <SubPage title="悬浮胶囊" section="capsule" onBack={onBack}>
    <Group>
      {CAPSULE_MODE_OPTIONS.map(m => <RadioRow
        key={m.value}
        label={m.label}
        sub={m.sub}
        selected={c.mode === m.value}
        onClick={() => { if (c.mode !== m.value) void setMode(m.value) }}
      />)}
    </Group>

    {c.mode !== 'off' && <>
      <Group>
        <NavRow label="点开胶囊后的入口" rowAttr="capsule-entries" onClick={onOpenEntries} />
      </Group>

      <p className="settings-title">样子</p>
      <Group>
        <StepSlider
          label="静置不透明度"
          options={IDLE_OPACITY_OPTIONS}
          value={String(c.idleOpacity)}
          onChange={v => mutate(cur => ({ ...cur, capsule: { ...cur.capsule, idleOpacity: Number(v) } }))}
        />
        <StepSlider
          label="卡片大小"
          options={CARD_SIZE_OPTIONS}
          value={c.cardSize}
          onChange={v => mutate(cur => ({ ...cur, capsule: { ...cur.capsule, cardSize: v as typeof cur.capsule.cardSize } }))}
        />
      </Group>

      <Group>
        <ToggleRow label="贴边自动隐藏" checked={c.hideAtEdge} onChange={v => mutate(cur => ({ ...cur, capsule: { ...cur.capsule, hideAtEdge: v } }))} />
        <ToggleRow label="全屏时隐藏胶囊" checked={c.hideFullscreen} onChange={v => mutate(cur => ({ ...cur, capsule: { ...cur.capsule, hideFullscreen: v } }))} />
        <ToggleRow label="允许添加到快捷设置" checked={c.tileEnabled} onChange={toggleTile} />
      </Group>
    </>}

    {isNativeFloatBallSupported() && !floatBallCanDraw() && <div className="settings-group">
      <div className="settings-row">
        <span className="settings-row-text"><b>悬浮窗权限未授权</b><small>不授权的话胶囊不会显示</small></span>
        <button type="button" className="np-btn is-primary" onClick={() => { requestFloatBallPermission(); setFloatMsg('已打开授权页，允许后回来再试') }}>去授权</button>
      </div>
    </div>}

    {isNativeFloatBallSupported() && <div className="settings-group">
      <div className="settings-row">
        <span className="settings-row-text">
          <b>后台保活{powerState.batteryOk ? '：已允许后台运行' : ''}</b>
          <small>在最近任务里下拉锁定资料哭卡片；划卡后胶囊 1 秒左右自动拉起，但「一键清理」强停后要等重开资料哭才会补回上一轮答案</small>
        </span>
        <button type="button" className="np-btn" onClick={() => {
          const w = window as unknown as { ZlkPower?: { requestIgnoreBattery?: () => void } }
          try { w.ZlkPower?.requestIgnoreBattery?.() } catch { /* 非安卓 */ }
          setPowerState(readPowerState())
          setFloatMsg('已打开系统「忽略电池优化」授权，允许后台运行后划卡更难杀掉胶囊')
        }}>允许后台运行</button>
        <button type="button" className="np-btn" onClick={() => {
          const w = window as unknown as { ZlkPower?: { openAppSettings?: () => void } }
          try { w.ZlkPower?.openAppSettings?.() } catch { /* 非安卓 */ }
          setFloatMsg('已打开资料哭的应用设置：把「自启动」和「耗电管理 → 允许完全后台行为」打开')
        }}>自启动设置</button>
      </div>
    </div>}

    <p className="agent-settings-footnote">保持后台运行：有的手机会关掉后台的 App；胶囊不见了，请在系统设置里允许资料哭后台运行、自启动。</p>
    {floatMsg && <Banner>{floatMsg}</Banner>}
  </SubPage>
}

/** 4.4.0：点开胶囊后的入口（对照 Mika CapsuleEntriesScreen）——固定四格可换入口，隐藏固定在扇形最下面。 */
export function CapsuleEntriesPage({ onBack }: { onBack: () => void }) {
  const { s, mutate } = useAgent()
  const c = s.capsule
  useEffect(() => { syncCapsuleConfigToNative(s.capsule) }, [s.capsule])

  const setSlot = (slot: number, next: CapsuleEntryId) => {
    mutate(cur => {
      const entries = [...cur.capsule.entries]
      const old = entries[slot]
      const dup = entries.indexOf(next)
      // 换入口时撞到已在别的格子里的入口：两个格子对调，保证四个入口不重复
      if (dup >= 0 && dup !== slot) entries[dup] = old
      entries[slot] = next
      return { ...cur, capsule: { ...cur.capsule, entries } }
    })
  }

  return <SubPage title="点开胶囊后的入口" section="capsuleEntries" onBack={onBack}>
    <p className="settings-title">固定四个</p>
    <Group>
      {c.entries.map((id, slot) => <SelectRow
        key={`slot-${slot}`}
        label={`第 ${slot + 1} 格`}
        value={id}
        options={ENTRY_PICKER_IDS.map(x => ({ value: x, label: CAPSULE_ENTRY_LABELS[x] }))}
        onChange={v => setSlot(slot, v as CapsuleEntryId)}
      />)}
    </Group>
    <p className="agent-settings-footnote">第 1 格到第 4 格按扇形从上往下排；两格选了同一个入口会自动对调。隐藏固定在扇形最下面。「问这一屏」截屏要开无障碍服务，「说话」要麦克风权限。</p>

    <Group>
      <ToggleRow
        label="长按胶囊直接说话"
        sub="按住胶囊说话，松开自动发出；关掉后扇形里的「说话」照常能用"
        checked={c.holdToTalk}
        onChange={v => mutate(cur => ({ ...cur, capsule: { ...cur.capsule, holdToTalk: v } }))}
      />
    </Group>
  </SubPage>
}