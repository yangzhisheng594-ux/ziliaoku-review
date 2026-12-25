/** 4.3.0 手机操作页 / 权限页 / 高级页（扩展 + 网络代理 + 开发者选项）。 */
import { useEffect, useState } from 'react'
import { getNativePhoneBridge, type PhoneApp } from '../lib/agent/phoneControl'
import { validateProxy } from '../lib/agent/mikaSettings'
import { floatBallCanDraw } from '../lib/floatingBall'
import { Banner, Group, InfoRow, SubPage, ToggleRow, useAgent } from './shared'

type PermSnapshot = { notif: boolean; batteryOk: boolean; a11y: boolean; floatOk: boolean; exactAlarm: boolean; notifListener: boolean }

type ZlkPowerBridge = {
  notificationsEnabled?: () => string
  batteryIgnored?: () => string
  exactAlarmAllowed?: () => string
  notificationListenerEnabled?: () => string
  openExactAlarmSettings?: () => void
  openAppSettings?: () => void
}

function readPermSnapshot(): PermSnapshot {
  const w = window as unknown as {
    ZlkPower?: ZlkPowerBridge
    ZlkPhone?: { isAccessibilityEnabled?: () => string }
  }
  let notif = false, batteryOk = false, a11y = false, exactAlarm = false, notifListener = false
  try { notif = w.ZlkPower?.notificationsEnabled?.() === '1' } catch { /* 非安卓无桥 */ }
  try { batteryOk = w.ZlkPower?.batteryIgnored?.() === '1' } catch { /* 非安卓无桥 */ }
  try { exactAlarm = w.ZlkPower?.exactAlarmAllowed?.() === '1' } catch { /* 旧包或非安卓 */ }
  try { notifListener = w.ZlkPower?.notificationListenerEnabled?.() === '1' } catch { /* 旧包或非安卓 */ }
  try { a11y = w.ZlkPhone?.isAccessibilityEnabled?.() === '1' } catch { /* 旧包或非安卓 */ }
  let floatOk = false
  try { floatOk = floatBallCanDraw() } catch { /* 非安卓 */ }
  return { notif, batteryOk, a11y, floatOk, exactAlarm, notifListener }
}

export function PermissionsPage({ onBack }: { onBack: () => void }) {
  const [perm, setPerm] = useState<PermSnapshot>(() => readPermSnapshot())
  const [msg, setMsg] = useState('')

  useEffect(() => {
    const w = window as unknown as { __zlkPowerChanged?: unknown }
    const prev = typeof w.__zlkPowerChanged === 'function' ? w.__zlkPowerChanged : null
    const refresh = () => setPerm(readPermSnapshot())
    w.__zlkPowerChanged = refresh
    window.addEventListener('focus', refresh)
    // 4.4.3：安卓 WebView 从系统设置页返回常只发 visibilitychange，不补监听回来状态永远不刷新
    document.addEventListener('visibilitychange', refresh)
    return () => {
      if (w.__zlkPowerChanged !== prev) w.__zlkPowerChanged = prev
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  const missing = [!perm.a11y, !perm.notif, !perm.batteryOk, !perm.floatOk].filter(Boolean).length

  const openA11y = () => {
    const bridge = window as unknown as { ZlkPhone?: { openAccessibilitySettings?: () => void } }
    try { bridge.ZlkPhone?.openAccessibilitySettings?.(); setMsg('已打开系统无障碍设置，选「资料哭 手机操控」开启') } catch { setMsg('请到系统设置 → 无障碍 → 资料哭 手机操控 开启') }
  }
  const openNotif = () => {
    const bridge = window as unknown as { ZlkPower?: { requestNotifications?: () => void } }
    try { bridge.ZlkPower?.requestNotifications?.() } catch { /* 非安卓 */ }
    setMsg('已请求通知权限（若弹系统框请点允许）')
  }
  const openBattery = () => {
    const bridge = window as unknown as { ZlkPower?: { requestIgnoreBattery?: () => void } }
    try { bridge.ZlkPower?.requestIgnoreBattery?.() } catch { /* 非安卓 */ }
    setMsg('已打开系统「忽略电池优化」授权')
  }
  // 4.4.3：精确闹钟在系统「特殊应用权限 › 闹钟和提醒」里，不在应用详情页；调专用 Intent 并读真实状态
  const openExactAlarm = () => {
    const bridge = window as unknown as { ZlkPower?: ZlkPowerBridge }
    try { bridge.ZlkPower?.openExactAlarmSettings?.() } catch { /* 非安卓 */ }
    setMsg('已打开系统「闹钟和提醒」设置，允许资料哭后返回')
  }

  return <SubPage title="权限" section="permissions" onBack={onBack}>
    <div className={`settings-group`}>
      <div className="settings-row">
        <span className="settings-row-text">
          <b>{missing === 0 ? '全部已开启' : `${missing} 项需要处理`}</b>
          <small>资料哭干活要一直开着的系统权限；写「没用到」的不算缺，打开那个功能时再开。</small>
        </span>
      </div>
    </div>

    <Group title="资料哭干活要用">
      <div className="settings-row">
        <span className="settings-row-text"><b>无障碍服务</b><small>看屏幕、点按，操作这台手机</small></span>
        <span className="settings-row-value">{perm.a11y ? '已开启' : '未开启'}</span>
        {!perm.a11y && <button type="button" className="np-btn" onClick={openA11y}>去开启</button>}
      </div>
      <div className="settings-row">
        <span className="settings-row-text"><b>通知</b><small>显示任务进度和结果</small></span>
        <span className="settings-row-value">{perm.notif ? '已开启' : '未开启'}</span>
        {!perm.notif && <button type="button" className="np-btn" onClick={openNotif}>去开启</button>}
      </div>
      <div className="settings-row">
        <span className="settings-row-text"><b>电池不受限制</b><small>熄屏后接着干活</small></span>
        <span className="settings-row-value">{perm.batteryOk ? '已开启' : '未开启'}</span>
        {!perm.batteryOk && <button type="button" className="np-btn" onClick={openBattery}>去开启</button>}
      </div>
      <div className="settings-row">
        <span className="settings-row-text"><b>悬浮窗</b><small>悬浮胶囊显示在别的 App 上面</small></span>
        <span className="settings-row-value">{perm.floatOk ? '已开启' : '未开启'}</span>
        {!perm.floatOk && <button type="button" className="np-btn" onClick={() => { const b = window as unknown as { ZlkFloatBall?: { requestPermission?: () => void } }; try { b.ZlkFloatBall?.requestPermission?.() } catch { /* 非安卓 */ }; setMsg('已打开悬浮窗授权页') }}>去开启</button>}
      </div>
    </Group>

    <Group title="功能用到时">
      <div className="settings-row">
        <span className="settings-row-text"><b>精确闹钟</b><small>定时任务准时开始（系统「闹钟和提醒」权限）</small></span>
        <span className="settings-row-value">{perm.exactAlarm ? '已开启' : '未开启'}</span>
        {!perm.exactAlarm && <button type="button" className="np-btn" onClick={openExactAlarm}>去开启</button>}
      </div>
      <InfoRow label="通知使用权" sub="资料哭还没有接入通知监听服务，暂不需要开（开了也不会读取通知内容）" value="未接入" />
      <InfoRow label="电话" sub="AI 电话接打电话" value="没用到" />
      <InfoRow label="通讯录" sub="AI 电话认出来电是谁" value="没用到" />
    </Group>
    {msg && <Banner>{msg}</Banner>}
  </SubPage>
}

export function PhoneOpsPage({ onBack }: { onBack: () => void }) {
  const { s, mutate } = useAgent()
  const [apps, setApps] = useState<PhoneApp[]>([])
  const [query, setQuery] = useState('')
  const [check, setCheck] = useState('')
  const [perm, setPerm] = useState<PermSnapshot>(() => readPermSnapshot())
  const p = s.phoneOps

  useEffect(() => {
    const bridge = getNativePhoneBridge()
    if (!bridge?.listApps) return
    try {
      const parsed = JSON.parse(bridge.listApps()) as { ok?: boolean; apps?: PhoneApp[] }
      // 4.4.3：不再截断前 60 个，列表里能搜到并设置全部 App
      if (parsed.ok && Array.isArray(parsed.apps)) setApps(parsed.apps)
    } catch { /* 桥异常留空 */ }
  }, [])

  const runCheck = () => {
    const bridgeOk = !!getNativePhoneBridge()
    const snap = readPermSnapshot()
    setPerm(snap)
    setCheck(`手机操控桥：${bridgeOk ? '可用' : '不可用（非安卓或旧包）'} · 无障碍：${snap.a11y ? '已开启' : '未开启'}`)
  }
  const disabled = p.disabledApps
  const toggleDisabled = (pkg: string) => {
    mutate(cur => {
      const has = cur.phoneOps.disabledApps.includes(pkg)
      return { ...cur, phoneOps: { ...cur.phoneOps, disabledApps: has ? cur.phoneOps.disabledApps.filter(x => x !== pkg) : [...cur.phoneOps.disabledApps, pkg] } }
    })
  }
  const showApps = apps.length > 0 ? apps : p.perAppPace.map(e => ({ pkg: e.pkg, name: e.name }))
  const q = query.trim().toLowerCase()
  const filtered = q ? showApps.filter(a => a.name.toLowerCase().includes(q) || a.pkg.toLowerCase().includes(q)) : showApps

  return <SubPage title="手机操作" section="phoneOps" onBack={onBack}>
    <div className="settings-group">
      <div className="settings-row">
        <span className="settings-row-text">
          <b>手机操作：{perm.a11y && getNativePhoneBridge() ? '可用' : '需要处理'}</b>
          <small>看屏幕、点按、滑动、打开 App 靠系统无障碍服务；在系统设置 → 无障碍 → 资料哭 手机操控 里开启。</small>
        </span>
      </div>
    </div>

    <Group title="连接方式">
      <InfoRow label="当前连接" sub="使用系统无障碍服务直接操作本机，不需要电脑" value={getNativePhoneBridge() ? '内置桥可用' : '非安卓设备'} />
      <div className="settings-row">
        <span className="settings-row-text"><b>兼容性自检</b><small>{check || '检查手机操控桥与无障碍状态'}</small></span>
        <button type="button" className="np-btn" onClick={runCheck}>开始自检</button>
      </div>
      <InfoRow label="无线调试 / Shizuku" sub="尚未接入：目前不通过无线调试或 Shizuku 连接" value="未接入" />
    </Group>

    <Group title="做事时">
      <InfoRow label="自动跳过开屏广告" sub="未接入：不会自动点跳过" value="未接入" />
      <InfoRow label="口袋自动黑屏" sub="未接入：不会自动黑屏或锁屏" value="未接入" />
      <InfoRow label="自主模式" sub="未接入：不会自动替你付款、打电话、卸载或清空 App" value="未接入" />
      <InfoRow label="操作节奏 / 按应用设置" sub="未接入：点按速度目前固定，设置不改变执行" value="未接入" />
    </Group>

    <Group title="应用访问与文件夹">
      <details className="agent-details">
        <summary>应用访问 · 已禁用 {disabled.length} 个（仅记录，尚未拦截）</summary>
        {showApps.length === 0
          ? <p className="np-muted" style={{ padding: '0 16px 10px', margin: 0 }}>安卓上会列出可访问的 App。</p>
          : <>
            <div style={{ padding: '0 16px 8px' }}>
              <input className="np-input" style={{ width: '100%' }} placeholder="搜索 App" aria-label="搜索 App" value={query} onChange={e => setQuery(e.target.value)} />
            </div>
            <div className="agent-app-list">
              {filtered.map(app => <label key={app.pkg} className="agent-app-item">
                <input type="checkbox" checked={!disabled.includes(app.pkg)} onChange={() => toggleDisabled(app.pkg)} />
                <span>{app.name}</span>
                {disabled.includes(app.pkg) && <small>已禁用</small>}
              </label>)}
              {filtered.length === 0 && <p className="np-muted" style={{ padding: '0 16px 10px', margin: 0 }}>没有匹配的 App</p>}
            </div>
          </>}
      </details>
      <InfoRow label="文件夹访问" sub="未接入：还没有接安卓文件夹选择器，不能授权文件夹" value="未接入" />
    </Group>
  </SubPage>
}


export function AdvancedPage({ onBack }: { onBack: () => void }) {
  const { s, mutate } = useAgent()
  const a = s.advanced
  const [proxyText, setProxyText] = useState(a.proxy)
  const [proxyMsg, setProxyMsg] = useState('')
  const [envKey, setEnvKey] = useState('')
  const [envVal, setEnvVal] = useState('')
  const [devOpen, setDevOpen] = useState('')

  const saveProxy = () => {
    const err = validateProxy(proxyText)
    if (err) { setProxyMsg(err); return }
    mutate(cur => ({ ...cur, advanced: { ...cur.advanced, proxy: proxyText.trim() } }))
    setProxyMsg(proxyText.trim() ? '已保存（仅本机记录，模型请求暂未走代理）' : '已留空')
  }
  const addEnv = () => {
    if (!envKey.trim()) return
    mutate(cur => ({ ...cur, advanced: { ...cur.advanced, envVars: [...cur.advanced.envVars, { id: `env-${Date.now().toString(36)}`, key: envKey.trim(), value: envVal }] } }))
    setEnvKey(''); setEnvVal('')
  }

  return <SubPage title="高级" section="advanced" onBack={onBack}>
    <Group title="扩展">
      <InfoRow label="插件" value="未接入" sub="目前没有本机插件包，也还不能安装插件" />
      <InfoRow label="运行环境" value="未接入" sub="资料哭目前没有内置脚本运行环境，不会处理文件或跑脚本" />
      <InfoRow label="允许脚本联网 / 清理工作区 / 重置运行环境 / Root 命令" value="未接入" sub="没有运行环境，这几项都还没有生效，先不摆开关" />
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>环境变量</b><small>{a.envVars.length} 个 · 仅保存在本机，暂无脚本或插件读取</small></span>
        {a.envVars.map(e => <div key={e.id} className="agent-env-row">
          <code>{e.key}</code><span>{e.value}</span>
          <button type="button" className="np-btn is-danger" onClick={() => mutate(cur => ({ ...cur, advanced: { ...cur.advanced, envVars: cur.advanced.envVars.filter(x => x.id !== e.id) } }))}>删除</button>
        </div>)}
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: '1 1 120px' }} placeholder="变量名" aria-label="环境变量名" value={envKey} onChange={e => setEnvKey(e.target.value)} />
          <input className="np-input" style={{ flex: '1 1 140px' }} placeholder="变量值" aria-label="环境变量值" value={envVal} onChange={e => setEnvVal(e.target.value)} />
          <button type="button" className="np-btn is-primary" disabled={!envKey.trim()} onClick={addEnv}>添加</button>
        </div>
      </div>
    </Group>

    <Group title="其他">
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>网络代理</b><small>仅保存在本机，模型请求暂未走代理</small></span>
        <div className="np-row" style={{ flexWrap: 'wrap' }}>
          <input className="np-input" style={{ flex: 1, minWidth: 180 }} placeholder="http://主机:端口 或 socks5://" aria-label="网络代理" value={proxyText} onChange={e => setProxyText(e.target.value)} />
          <button type="button" className="np-btn is-primary" onClick={saveProxy}>保存</button>
        </div>
        {proxyMsg && <small className="agent-opt-hint">{proxyMsg}</small>}
      </div>
      <ToggleRow label="开发者选项" sub="打开后显示主动诊断、读取通知诊断、运行统计" checked={a.developer} onChange={v => mutate(cur => ({ ...cur, advanced: { ...cur.advanced, developer: v } }))} />
      {a.developer && <>
        <div className="settings-row">
          <span className="settings-row-text"><b>主动诊断</b><small>{devOpen === 'proactive' ? '提醒卡 ' + s.notifications.recent.length + ' 条 · 已选 App ' + s.notifications.apps.length + ' 个' : '看主动能力的当前状态'}</small></span>
          <button type="button" className="np-btn" onClick={() => setDevOpen(devOpen === 'proactive' ? '' : 'proactive')}>查看</button>
        </div>
        <div className="settings-row">
          <span className="settings-row-text"><b>读取通知诊断</b><small>{devOpen === 'notify' ? '今日收到 ' + s.notifications.recent.length + ' 条通知' : '看通知读取的当前状态'}</small></span>
          <button type="button" className="np-btn" onClick={() => setDevOpen(devOpen === 'notify' ? '' : 'notify')}>查看</button>
        </div>
        <InfoRow label="运行统计" value={`${s.usage.calls} 次调用`} sub={`输入 ${s.usage.inputTokens} · 输出 ${s.usage.outputTokens}`} />
      </>}
    </Group>
  </SubPage>
}