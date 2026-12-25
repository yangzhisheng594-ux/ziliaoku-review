import { useCallback, useEffect, useMemo, useState } from 'react'
import { Cloud, Download, Heart, MessageSquare, RefreshCw, Send, ShieldCheck, Trash2, Upload, UserRound } from 'lucide-react'
import {
  cloudClient, readCloudSettings, writeCloudSettings, readCloudToken,
  type CloudComment, type CloudFileItem, type CloudPost, type CloudSettings, type CloudUser, type UnlockOrder,
} from './lib/cloud/cloudClient'
import { runCloudSyncNow, readSyncMeta } from './lib/cloud/cloudSyncRunner'
import { saveBlobFile } from './lib/saveTextFile'
import { setMeta, getMeta } from './lib/localStore'
import { yuketang } from './services/yuketang'
import './nextPages.css'

type UnlockMineData = Awaited<ReturnType<typeof cloudClient.unlockMine>>

function yuan(cents: number): string { return `¥${(cents / 100).toFixed(2)}` }

export function CloudHubPage({ onNavigate }: { onNavigate: (page: string) => void }) {
  const [tab, setTab] = useState<'overview' | 'community' | 'drive' | 'extras'>('overview')
  const [settings, setSettings] = useState<CloudSettings>(() => readCloudSettings())
  const [baseUrlInput, setBaseUrlInput] = useState(settings.baseUrl)
  const [health, setHealth] = useState<{ ok: boolean; modelConfigured: boolean; voiceprintConfigured: boolean } | null>(null)
  const [cloudState, setCloudState] = useState('未测试连接（本机离线功能不受影响，100% 可用）')
  const [user, setUser] = useState<CloudUser | null>(null)
  const [authTick, setAuthTick] = useState(0)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [nickname, setNickname] = useState('')

  const [syncing, setSyncing] = useState(false)
  const [syncReport, setSyncReport] = useState<string>('')
  const [quota, setQuota] = useState<{ configured: boolean; modelName: string; dailyTokenLimit: number; dailyRequestLimit: number; usedTokens: number; usedRequests: number } | null>(null)

  const [posts, setPosts] = useState<CloudPost[]>([])
  const [postsLoading, setPostsLoading] = useState(false)
  const [hasMorePosts, setHasMorePosts] = useState(false)
  const [kindFilter, setKindFilter] = useState<string>('')
  const [query, setQuery] = useState('')
  const [detailPost, setDetailPost] = useState<CloudPost | null>(null)
  const [comments, setComments] = useState<CloudComment[]>([])
  const [commentText, setCommentText] = useState('')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [voucherNo, setVoucherNo] = useState('')
  const [unlockMsg, setUnlockMsg] = useState('')
  const [unlockMine, setUnlockMine] = useState<UnlockMineData | null>(null)

  const [pubTitle, setPubTitle] = useState('')
  const [pubBody, setPubBody] = useState('')
  const [pubSummary, setPubSummary] = useState('')
  const [pubKind, setPubKind] = useState<'note' | 'material' | 'exam'>('note')
  const [pubPriceYuan, setPubPriceYuan] = useState('0')
  const [pubCourse, setPubCourse] = useState('')
  const [pubFileId, setPubFileId] = useState('')
  const [showPublish, setShowPublish] = useState(false)

  const [adminKey, setAdminKey] = useState('')
  const [adminOrders, setAdminOrders] = useState<UnlockOrder[]>([])
  const [adminMsg, setAdminMsg] = useState('')
  const [refundReason, setRefundReason] = useState<Record<string, string>>({})

  const [files, setFiles] = useState<CloudFileItem[]>([])
  const [fileMsg, setFileMsg] = useState('')
  const [uploadingFile, setUploadingFile] = useState(false)

  const [yuketangMsg, setYuketangMsg] = useState('')
  const [yuketangData, setYuketangData] = useState<Record<string, unknown> | null>(null)
  const [yuketangUpdatedAt, setYuketangUpdatedAt] = useState<number>(0)
  const [yuketangManualJson, setYuketangManualJson] = useState('')

  const isLoggedIn = (authTick >= 0 && Boolean(readCloudToken()))

  const refreshMe = useCallback(async () => {
    if (!readCloudToken()) { setUser(null); setAuthTick(t => t + 1); return }
    try { const res = await cloudClient.me(); setUser(res.user); setAuthTick(t => t + 1) } catch { setUser(null); setAuthTick(t => t + 1) }
  }, [])

  // 登录/注册成功后的统一收尾：清密码框、刷新账号态与模型额度（登录与注册分支此前不一致）
  const afterAuth = (u: CloudUser, message: string) => {
    setUser(u)
    setPassword('')
    setNickname('')
    setAuthTick(t => t + 1)
    setCloudState(message)
    void refreshMe()
    void cloudClient.modelQuota().then(setQuota).catch(() => {})
  }
  const doLogin = () => cloudClient.login(username, password)
    .then(r => afterAuth(r.user, '登录成功'))
    .catch((err: unknown) => setCloudState(err instanceof Error ? err.message : String(err)))
  const doRegister = () => cloudClient.register(username, password, nickname || undefined)
    .then(r => afterAuth(r.user, '注册成功并已登录'))
    .catch((err: unknown) => setCloudState(err instanceof Error ? err.message : String(err)))

  useEffect(() => { void refreshMe() }, [refreshMe])

  useEffect(() => {
    const onAuthChange = () => { setAuthTick(t => t + 1); void refreshMe() }
    window.addEventListener('zlk-cloud-auth-changed', onAuthChange)
    return () => window.removeEventListener('zlk-cloud-auth-changed', onAuthChange)
  }, [refreshMe])

  const saveBaseUrl = () => {
    const next = { ...settings, baseUrl: baseUrlInput.trim() }
    writeCloudSettings(next)
    setSettings(next)
    setCloudState('服务器地址已保存，可点击「测试连接」。')
  }

  const applyAndTest = async (url: string) => {
    const clean = url.trim().replace(/\/+$/, '')
    setBaseUrlInput(clean)
    const next = { ...settings, baseUrl: clean }
    writeCloudSettings(next)
    setSettings(next)
    setCloudState('正在测试连接…')
    try {
      const h = await cloudClient.health()
      setHealth(h)
      setCloudState(`连接成功 ✅（模型中转：${h.modelConfigured ? '已配置免费模型' : '未配置'}；声纹中转：${h.voiceprintConfigured ? '已配置' : '未配置·走手机本机声纹'}）`)
      void refreshMe()
      void cloudClient.modelQuota().then(setQuota).catch(() => {})
    } catch (err) {
      setHealth(null)
      setCloudState(`云端未连接：${err instanceof Error ? err.message : String(err)}（本地离线功能 100% 可用）`)
    }
  }

  const testHealth = () => applyAndTest(baseUrlInput)

  const doSync = async () => {
    setSyncing(true)
    setSyncReport('同步中…')
    try {
      const report = await runCloudSyncNow()
      setSyncReport(`同步完成：推送 ${report.pushed} 条，应用远端更新 ${report.appliedRemote} 条、远端删除 ${report.appliedTombstones} 条（含本地同步删除 ${report.deletedLocalNotes} 篇笔记），本地较新保留 ${report.localKept} 条，游标推进至 ${new Date(report.cursor).toLocaleTimeString('zh-CN')}${report.rejectedPushCount ? `；⚠️ ${report.rejectedPushCount} 条因超限/格式被服务端拒收，已保留重试` : ''}${report.noteWriteFailures ? `，${report.noteWriteFailures} 条笔记写回失败` : ''}`)
    } catch (err) {
      setSyncReport(`同步未完成：${err instanceof Error ? err.message : String(err)}（已保留本地未推送标记，下次重试不会丢）`)
    } finally {
      setSyncing(false)
    }
  }

  const [debouncedQuery, setDebouncedQuery] = useState('')
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query), 350)
    return () => window.clearTimeout(t)
  }, [query])

  const loadPosts = useCallback(async (append = false, offset = 0) => {
    if (!append) setPostsLoading(true)
    try {
      const res = await cloudClient.listPosts({ kind: kindFilter || undefined, q: debouncedQuery.trim() || undefined, limit: 30, offset })
      setPosts(prev => append ? [...prev, ...res.posts.filter(p => !prev.some(x => x.id === p.id))] : res.posts)
      setHasMorePosts(res.posts.length >= 30)
    } catch (err) {
      setUnlockMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setPostsLoading(false)
    }
  }, [kindFilter, debouncedQuery])

  useEffect(() => { if (tab === 'community') void loadPosts() }, [tab, loadPosts])

  const openPost = async (id: string) => {
    try {
      const res = await cloudClient.getPost(id)
      setDetailPost(res.post)
      setUnlockMsg('')
      const c = await cloudClient.listComments(id)
      setComments(c.comments)
    } catch (err) { setUnlockMsg(err instanceof Error ? err.message : String(err)) }
  }

  const refreshUnlockMine = async () => {
    try { setUnlockMine(await cloudClient.unlockMine()) } catch { /* 未登录 */ }
  }

  const doUploadFile = async (file: File) => {
    if (file.size <= 0) { setFileMsg('不能上传空文件（0 字节）'); return '' }
    if (file.size > 50 * 1024 * 1024) { setFileMsg(`「${file.name}」超过单文件 50 MB 上限，请压缩后再传`); return '' }
    setUploadingFile(true)
    setFileMsg(`正在上传「${file.name}」（${(file.size / 1024 / 1024).toFixed(2)} MB）…`)
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('读取文件失败'))
        reader.readAsDataURL(file)
      })
      const base64 = dataUrl.split(',')[1] || ''
      const res = await cloudClient.uploadFile({ name: file.name, dataBase64: base64, mime: file.type || undefined })
      setFileMsg(`上传完成：${res.file.name}${res.deduplicated ? '（命中哈希秒传）' : ''}。帖子发布时可直接关联文件 ID：${res.file.id}`)
      setPubFileId(res.file.id)
      const list = await cloudClient.listFiles()
      setFiles(list.files)
      return res.file.id
    } catch (err) {
      setFileMsg(`上传失败：${err instanceof Error ? err.message : String(err)}`)
      return ''
    } finally { setUploadingFile(false) }
  }

  const saveFileBytes = async (f: CloudFileItem, base64: string) => {
    const bin = atob(base64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const blob = new Blob([bytes], { type: f.mime || 'application/octet-stream' })
    const how = await saveBlobFile(f.name, blob)
    setFileMsg(how === 'export' ? `已导出 ${f.name}：可在系统「打开方式 / 分享」里保存到文件管理或直接用 WPS 打开` : how === 'download' ? `已开始下载 ${f.name}` : `导出 ${f.name} 未完成，请重试`)
  }

  const doDownloadFile = async (f: CloudFileItem) => {
    try {
      const res = await cloudClient.downloadFile(f.id)
      await saveFileBytes(res.file || f, res.dataBase64)
    } catch (err) { setFileMsg(`下载失败：${err instanceof Error ? err.message : String(err)}`) }
  }

  const pushYuketangToCloud = async () => {
    setYuketangMsg('正在从电脑本机雨课堂助手拉取课程与作业/课件目录…')
    try {
      const st = await yuketang.status()
      if (st.state !== 'connected') {
        setYuketangMsg(`电脑本机雨课堂助手未连接（当前状态：${st.state}）。请先在电脑端「雨课堂」面板扫码登录后再上报；或粘贴 JSON 上报。`)
        return
      }
      const c = await yuketang.courses(false)
      const courses = (c.courses || []).slice(0, 30)
      const lessonsByCourse: Record<string, unknown> = {}
      for (const course of courses.slice(0, 20)) {
        const lessons = await yuketang.lessons(course.classroom_id).catch(() => ({ lessons: [] }))
        lessonsByCourse[course.classroom_id] = lessons.lessons || []
      }
      const res = await cloudClient.yuketangPush({ source: 'pc-yuketang', capturedAt: Date.now(), courses, lessonsByCourse })
      setYuketangMsg(`上报成功：${courses.length} 门课程已同步到云端（服务器自动剥离敏感字段 ${res.strippedSensitiveFields} 个；Cookie 绝不上云）。手机端打开本页点「从云端拉取」即可离线查看。`)
    } catch (err) { setYuketangMsg(`上报失败：${err instanceof Error ? err.message : String(err)}`) }
  }

  const pullYuketangFromCloud = async () => {
    try {
      const res = await cloudClient.yuketangPull()
      if (!res.payload) { setYuketangMsg('云端还没有雨课堂快照（请先在电脑端上报一次）'); return }
      setYuketangData(res.payload)
      setYuketangUpdatedAt(res.updatedAt)
      await setMeta('yuketang-cloud-cache', { payload: res.payload, updatedAt: res.updatedAt, cachedAt: Date.now() }).catch(() => {})
      setYuketangMsg(`拉取成功！数据更新时间：${new Date(res.updatedAt).toLocaleString('zh-CN')}（已缓存到本机）`)
    } catch (err) { setYuketangMsg(`拉取失败：${err instanceof Error ? err.message : String(err)}`) }
  }

  useEffect(() => {
    if (tab === 'extras') {
      void getMeta<{ payload?: Record<string, unknown>; updatedAt?: number } | null>('yuketang-cloud-cache', null).then(cached => {
        if (cached?.payload && !yuketangData) { setYuketangData(cached.payload); setYuketangUpdatedAt(cached.updatedAt || 0) }
      })
    }
  }, [tab, yuketangData])

  const syncMetaNow = useMemo(() => readSyncMeta(), [syncReport])

  return (
    <section className="np-page" data-page="cloud">
      <div className="np-head">
        <div>
          <h1><Cloud size={22} />2.0 云端中心</h1>
          <p>账号、多设备云同步、课程笔记/真题社区、人工转账付费解锁（对账/退款留痕）、个人云盘、雨课堂云中转与模型中转。云端不可用时本地功能完全不受影响。</p>
        </div>
      </div>
      <div className="np-tabs">
        <button type="button" className={`np-tab ${tab === 'overview' ? 'is-active' : ''}`} onClick={() => setTab('overview')}>账号与同步</button>
        <button type="button" className={`np-tab ${tab === 'community' ? 'is-active' : ''}`} onClick={() => setTab('community')}>社区 · 真题 · 付费笔记</button>
        <button type="button" className={`np-tab ${tab === 'drive' ? 'is-active' : ''}`} onClick={() => setTab('drive')}>云盘</button>
        <button type="button" className={`np-tab ${tab === 'extras' ? 'is-active' : ''}`} onClick={() => setTab('extras')}>雨课堂中转 · 模型中转</button>
      </div>

      {tab === 'overview' && (
        <div>
          <div className="np-card">
            <h3>云端服务器连接（已部署在你的 Windows 主力电脑）</h3>
            <p className="np-muted" style={{ marginTop: 0 }}>这台电脑上的云端服务已在后台常驻（数据在 <code>D:\zlk-server-data</code>，开机自动启动，模型中转走本机免费本地模型）。Windows/浏览器端点第一个按钮，手机 APP 与电脑连同一 Wi-Fi 时点第二个，然后保存并登录。</p>
            <div className="np-row" style={{ marginBottom: 8 }}>
              <button type="button" className="np-btn is-primary" onClick={() => void applyAndTest('http://127.0.0.1:39760')}>一键填入并连接本机地址 127.0.0.1</button>
              <button type="button" className="np-btn is-primary" onClick={() => void applyAndTest('http://192.168.1.101:39760')}>一键填入并连接手机局域网地址（同 Wi-Fi）</button>
            </div>
            <div className="np-row">
              <input className="np-input" style={{ flex: 1, minWidth: 240 }} placeholder="https://你的域名 或 http://IP:39760" value={baseUrlInput} onChange={e => setBaseUrlInput(e.target.value)} />
              <button type="button" className="np-btn" onClick={saveBaseUrl}>保存地址</button>
              <button type="button" className="np-btn is-primary" onClick={() => void testHealth()}>测试连接</button>
            </div>
            <div className={`np-banner ${health ? 'is-info' : ''}`} style={{ marginTop: 10, marginBottom: 0 }}>{cloudState}</div>
          </div>

          <div className="np-card">
            <h3><UserRound size={16} style={{ verticalAlign: -3, marginRight: 5 }} />账号（{user ? `已登录：${user.nickname || user.username}` : '未登录'}）</h3>
            {user ? (
              <button type="button" className="np-btn" onClick={() => { void cloudClient.logout().then(() => { setUser(null); setCloudState('已退出登录') }) }}>退出登录</button>
            ) : (
              <>
                <div className="np-row">
                  <input className="np-input" placeholder="用户名（3-24位字母数字下划线）" value={username} onChange={e => setUsername(e.target.value)} />
                  <input type="password" className="np-input" placeholder="密码（6–128 位）" value={password} onChange={e => setPassword(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && username.trim() && password) void doLogin() }} />
                  <input className="np-input" placeholder="昵称（注册可选）" value={nickname} onChange={e => setNickname(e.target.value)} />
                </div>
                <div className="np-row" style={{ marginTop: 10 }}>
                  <button type="button" className="np-btn is-primary" onClick={() => void doLogin()}>登录</button>
                  <button type="button" className="np-btn" onClick={() => void doRegister()}>注册新账号</button>
                </div>
              </>
            )}
          </div>

          <div className="np-card">
            <div className="np-between">
              <div>
                <h3 style={{ marginBottom: 4 }}>多设备云同步（待办 / 考试 / 账单 / 自定义截止 / 笔记）</h3>
                <p className="np-muted" style={{ margin: 0 }}>冲突策略为最后写入胜（LWW）+ 删除墓碑，已做幂等去回声处理。资料库 PDF 原文件体积大，走下方「云盘」按需上传下载，不强塞自动同步。</p>
              </div>
              <button type="button" className="np-btn is-primary" disabled={syncing || !isLoggedIn} onClick={() => void doSync()}><RefreshCw size={14} className={syncing ? 'spin' : ''} />{syncing ? '同步中…' : '立即同步'}</button>
            </div>
            {!isLoggedIn && <p className="np-muted">需先登录云端账号。</p>}
            {syncReport && <div className="np-banner is-info" style={{ marginTop: 10, marginBottom: 0 }}>{syncReport}</div>}
            <p className="np-muted" style={{ marginBottom: 0 }}>上次同步游标：{syncMetaNow.cursor ? new Date(syncMetaNow.cursor).toLocaleString('zh-CN') : '从未同步'}</p>
          </div>

          {quota && (
            <div className="np-card">
              <h3>模型中转额度（今日）</h3>
              <p className="np-muted">模型：{quota.modelName || '未配置'} · 请求 {quota.usedRequests}/{quota.dailyRequestLimit} 次 · Token 已用 {quota.usedTokens}/{quota.dailyTokenLimit}</p>
            </div>
          )}
        </div>
      )}

      {tab === 'community' && (
        <div>
          <div className="np-card">
            <div className="np-row" style={{ marginBottom: 10 }}>
              {[['', '全部'], ['note', '笔记'], ['exam', '真题'], ['material', '资料']].map(([k, label]) => (
                <button type="button" key={k} className={`np-tab ${kindFilter === k ? 'is-active' : ''}`} onClick={() => setKindFilter(k)}>{label}</button>
              ))}
              <input className="np-input" placeholder="搜标题 / 摘要 / 课程" value={query} onChange={e => setQuery(e.target.value)} />
              <button type="button" className="np-btn" disabled={postsLoading} onClick={() => void loadPosts()}>{postsLoading ? '搜索中…' : '搜索'}</button>
              <button type="button" className="np-btn is-primary" disabled={!isLoggedIn} onClick={() => setShowPublish(s => !s)}>+ 发帖分享</button>
            </div>

            {showPublish && (
              <div className="np-stack" style={{ borderTop: '1px solid var(--wr-line, #ececec)', paddingTop: 10 }}>
                <div className="np-row">
                  <input className="np-input" style={{ flex: 2 }} placeholder="帖子标题" value={pubTitle} onChange={e => setPubTitle(e.target.value)} />
                  <select className="np-select" value={pubKind} onChange={e => setPubKind(e.target.value as typeof pubKind)}>
                    <option value="note">笔记</option><option value="exam">真题</option><option value="material">资料</option>
                  </select>
                  <input className="np-input" style={{ width: 130 }} placeholder="课程名" value={pubCourse} onChange={e => setPubCourse(e.target.value)} />
                </div>
                <textarea className="np-textarea" placeholder="正文内容（付费帖未解锁者看不到正文，只看试读摘要）" value={pubBody} onChange={e => setPubBody(e.target.value)} />
                <div className="np-row">
                  <input className="np-input" placeholder="试读摘要（付费时展示给买家看，勿填正文核心答案）" style={{ flex: 2 }} value={pubSummary} onChange={e => setPubSummary(e.target.value)} />
                  <input className="np-input" type="number" step="0.01" min="0" style={{ width: 130 }} placeholder="价格（元，0免费）" value={pubPriceYuan} onChange={e => setPubPriceYuan(e.target.value)} />
                </div>
                <div className="np-row">
                  <label className="np-btn">选择本地文件上传并挂到帖子<input type="file" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) void doUploadFile(f); e.target.value = '' }} /></label>
                  {pubFileId && <span className="np-badge risk-low">已关联文件 {pubFileId.slice(0, 12)}…</span>}
                  <button type="button" className="np-btn is-primary" disabled={!pubTitle.trim() || !pubBody.trim()} onClick={() => {
                    const cents = Number(pubPriceYuan ? Number(pubPriceYuan) * 100 : 0)
                    if (!Number.isFinite(cents) || cents < 0) { setUnlockMsg('价格不合法，请输入不小于 0 的数字（元）'); return }
                    if (uploadingFile) { setUnlockMsg('附件还在上传中，等附件传完再发布'); return }
                    const priceCentsVal = Math.round(cents)
                    cloudClient.createPost({ title: pubTitle.trim(), body: pubBody.trim(), summary: pubSummary || undefined, kind: pubKind, priceCents: priceCentsVal, course: pubCourse || undefined, fileId: pubFileId || undefined })
                      .then(() => { setPubTitle(''); setPubBody(''); setPubSummary(''); setPubPriceYuan(''); setPubFileId(''); setShowPublish(false); setUnlockMsg('发布成功 ✅'); void loadPosts() })
                      .catch(err => setUnlockMsg(err.message))
                  }}>发布</button>
                </div>
              </div>
            )}
            {!isLoggedIn && <p className="np-muted">浏览帖子无需登录（部分互动需登录）；点上方「账号与同步」登录后可发帖、评论、购买解锁。</p>}
          </div>

          {unlockMsg && <div className="np-banner is-warn">{unlockMsg}</div>}

          {detailPost && (
            <div className="np-card" style={{ borderColor: 'var(--wr-accent, #2e7be9)' }}>
              <div className="np-between">
                <h3>{detailPost.title}</h3>
                <button type="button" className="np-btn" onClick={() => setDetailPost(null)}>收起详情</button>
              </div>
              <div className="np-row" style={{ marginBottom: 8 }}>
                <span className="np-badge">{detailPost.course || '综合'}</span>
                <span className="np-muted">作者：{detailPost.authorName} · 点赞 {detailPost.likes}</span>
                {detailPost.priceCents > 0 && <span className="np-badge risk-medium">{yuan(detailPost.priceCents)}</span>}
              </div>
              {detailPost.locked ? (
                <div className="np-card" style={{ background: 'var(--wr-surface, #f7f7f8)' }}>
                  <p><b>试读摘要：</b>{detailPost.summary}</p>
                  {detailPost.orderStatus === 'pending'
                    ? <div className="np-banner is-info">你已提交解锁单（待人工核账）。管理员确认到账后这里自动解锁正文与附件；若长时间未核账请联系卖家/作者。</div>
                    : (
                      <div className="np-stack">
                        {(detailPost.orderStatus === 'rejected' || detailPost.orderStatus === 'refunded') && (
                          <div className="np-banner is-warn">上一次解锁申请已被{detailPost.orderStatus === 'rejected' ? '驳回（凭证未核实通过）' : '退款收回权限'}，请核对转账单号后重新提交新的有效凭证。</div>
                        )}
                        <p className="np-muted" style={{ margin: 0 }}>付费笔记走人工转账核对：请加作者/群收款码转账 <b>{yuan(detailPost.priceCents)}</b>，然后把转账单号填下面。管理员确认到账后立即解锁正文与附件，支持人工退款与完整账本留痕。</p>
                          <div className="np-row">
                            <input className="np-input" style={{ flex: 1 }} placeholder="转账单号 / 流水号后几位（同一单号防重复刷单）" value={voucherNo} onChange={e => setVoucherNo(e.target.value)} />
                            <button type="button" className="np-btn is-primary" disabled={!voucherNo.trim() || !isLoggedIn} onClick={() => {
                              cloudClient.createUnlockOrder(detailPost.id, voucherNo.trim()).then(res => {
                                setUnlockMsg(res.voucherWarning ? '已提交（提示：该转账单号曾被使用，请管理员重点核对）' : '解锁申请已提交，等待管理员对账确认')
                                void openPost(detailPost.id)
                              }).catch(err => setUnlockMsg(err.message))
                            }}>提交转账单号解锁</button>
                          </div>
                        </div>
                      )}
                </div>
              ) : (
                <div style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.7 }}>{detailPost.body || detailPost.summary}</div>
              )}

              {detailPost.fileId && !detailPost.locked && (
                <div className="np-row" style={{ marginTop: 10 }}>
                  <button type="button" className="np-btn" onClick={() => {
                    cloudClient.downloadFile(detailPost.fileId!).then(res => saveFileBytes(res.file, res.dataBase64)).catch(err => setUnlockMsg(err.message))
                  }}><Download size={14} />下载帖子附件</button>
                  <button type="button" className="np-btn is-primary" onClick={() => {
                    // 2.5 衔接：把解锁后的云端资料存进本机笔记库
                    void import('./lib/storage').then(async ({ putNote }) => {
                      const id = `note-cloud-${detailPost!.id}`
                      await putNote({ id, title: detailPost!.title, content: detailPost!.body || detailPost!.summary, updatedAt: Date.now(), documentId: null, anchor: null })
                      setUnlockMsg('已保存到本机「笔记」，离线可看！')
                    })
                  }}>存到本机笔记库</button>
                </div>
              )}

              <div className="np-row" style={{ marginTop: 12 }}>
                <button type="button" className="np-btn" onClick={() => { void cloudClient.togglePostLike(detailPost.id).then(() => { void openPost(detailPost.id); void loadPosts() }).catch(err => setUnlockMsg(err.message)) }}><Heart size={14} />点赞 ({detailPost.likes})</button>
                {detailPost.isOwner && <button type="button" className="np-btn is-danger" onClick={() => { void cloudClient.deletePost(detailPost.id).then(() => { setDetailPost(null); void loadPosts() }) }}><Trash2 size={14} />删除我的帖子</button>}
              </div>

              <div style={{ marginTop: 12 }}>
                <h3><MessageSquare size={15} style={{ verticalAlign: -2, marginRight: 4 }} />评论区（{comments.length}）</h3>
                <div className="np-row">
                  <input className="np-input" style={{ flex: 1 }} placeholder={replyTo ? `回复 @${comments.find(c => c.id === replyTo)?.authorName || '同学'}…` : (isLoggedIn ? '友善交流…' : '登录后可发表评论')} value={commentText} onChange={e => setCommentText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && commentText.trim() && isLoggedIn) cloudClient.createComment(detailPost.id, commentText.trim(), replyTo || undefined).then(() => { setCommentText(''); setReplyTo(null); void openPost(detailPost.id) }).catch(err => setUnlockMsg(err.message)) }} />
                  {replyTo && <button type="button" className="np-btn" onClick={() => setReplyTo(null)}>取消回复</button>}
                  <button type="button" className="np-btn is-primary" disabled={!commentText.trim() || !isLoggedIn} onClick={() => {
                    cloudClient.createComment(detailPost.id, commentText.trim(), replyTo || undefined).then(() => { setCommentText(''); setReplyTo(null); void openPost(detailPost.id) }).catch(err => setUnlockMsg(err.message))
                  }}><Send size={13} />发评论</button>
                </div>
                {comments.length === 0 && <p className="np-muted">还没有评论，来抢个沙发。</p>}
                {comments.map(c => {
                  const parent = c.parentId ? comments.find(p => p.id === c.parentId) : undefined
                  return (
                  <div key={c.id} className={`np-comment ${c.parentId ? 'is-reply' : ''}`}>
                    {parent && <small className="np-muted">回复 @{parent.authorName}：{parent.text.slice(0, 50)}{parent.text.length > 50 ? '…' : ''}</small>}
                    <div className="np-between">
                      <span><b>{c.authorName}</b> <small className="np-muted">{new Date(c.createdAt).toLocaleDateString('zh-CN')}</small></span>
                      <div className="np-row">
                        <button type="button" className="np-btn" style={{ minHeight: 26, padding: '2px 8px', fontSize: 12 }} onClick={() => { void cloudClient.toggleCommentLike(c.id).then(() => openPost(detailPost.id)) }}>👍 {c.likes}</button>
                        <button type="button" className="np-btn" style={{ minHeight: 26, padding: '2px 8px', fontSize: 12 }} onClick={() => setReplyTo(c.id)}>回复</button>
                        {user?.id === c.authorId && <button type="button" className="np-btn is-danger" style={{ minHeight: 26, padding: '2px 8px', fontSize: 12 }} onClick={() => { void cloudClient.deleteComment(c.id).then(() => openPost(detailPost.id)) }}>删</button>}
                      </div>
                    </div>
                    <p style={{ margin: '4px 0 0' }}>{c.text}</p>
                  </div>
                  )
                })}
              </div>
            </div>
          )}

          <div className="np-stack">
            {posts.length === 0 && <p className="np-muted">{postsLoading ? '正在加载社区帖子…' : '暂无帖子（或云端未连接）。连接云端后可发布第一条笔记/真题。'}</p>}
            {posts.map(p => (
              <div key={p.id} className="np-card">
                <div className="np-between">
                  <div className="np-row">
                    <span className="np-badge">{p.kind === 'note' ? '笔记' : p.kind === 'exam' ? '真题' : '资料'}</span>
                    <b style={{ fontSize: 15 }}>{p.title}</b>
                    {p.priceCents > 0 ? <span className={`np-badge ${p.unlocked ? 'risk-low' : 'risk-medium'}`}>{p.unlocked ? '已解锁' : yuan(p.priceCents)}</span> : <span className="np-badge risk-low">免费</span>}
                  </div>
                  <small className="np-muted">{p.authorName} · ❤ {p.likes}</small>
                </div>
                <p className="np-muted" style={{ margin: '8px 0' }}>{p.summary || (p.locked ? '付费内容，购买后可见正文' : '')}</p>
                <div className="np-row">
                  <button type="button" className="np-btn" onClick={() => void openPost(p.id)}>{detailPost?.id === p.id ? '刷新详情' : '查看详情与评论'}</button>
                  {p.course && <span className="np-badge">{p.course}</span>}
                </div>
              </div>
            ))}
            {hasMorePosts && <div style={{ textAlign: 'center' }}><button type="button" className="np-btn" disabled={postsLoading} onClick={() => void loadPosts(true, posts.length)}>{postsLoading ? '加载中…' : '加载更多帖子 ↓'}</button></div>}
          </div>

          <div className="np-card" style={{ marginTop: 16 }}>
            <div className="np-between">
              <h3 style={{ margin: 0 }}>我的解锁与账本</h3>
              <button type="button" className="np-btn" disabled={!isLoggedIn} onClick={() => void refreshUnlockMine()}>查询余额与订单</button>
            </div>
            {unlockMine && (
              <div style={{ marginTop: 10 }}>
                <p>我的云端余额：<b>{yuan(unlockMine.balanceCents)}</b>（购买 {unlockMine.bought.length} 笔 / 售出 {unlockMine.sold.length} 笔）</p>
                {unlockMine.bought.length > 0 && (
                  <div style={{ marginBottom: 8 }}>
                    <b style={{ fontSize: 13 }}>我的购买申请：</b>
                    {unlockMine.bought.slice(0, 6).map(o => (
                      <div key={o.id} className="np-muted" style={{ fontSize: 12.5 }}>
                        · {new Date(o.createdAt).toLocaleDateString('zh-CN')} · 单号 {o.voucherNo} · {yuan(o.amountCents)} · {o.status === 'pending' ? '待人工核账' : o.status === 'confirmed' ? '已解锁 ✅' : o.status === 'rejected' ? '已驳回 ❌' : '已退款'}
                        {o.refundReason && (o.status === 'rejected' || o.status === 'refunded') ? `（原因：${o.refundReason}）` : ''}
                      </div>
                    ))}
                  </div>
                )}
                {unlockMine.ledger.slice(0, 8).map(l => {
                  const reasonLabel = l.reason === 'refund_reversal' || l.reason === 'refund' ? ' [退款冲正]' : l.reason === 'unlock_income' ? ' [解锁入账]' : l.reason === 'unlock_spend' ? ' [购买支出]' : ''
                  return <div key={l.id} className="np-muted">· {new Date(l.createdAt).toLocaleString('zh-CN')} 变动 {l.deltaCents >= 0 ? '+' : ''}{yuan(l.deltaCents)}（余额 {yuan(l.balanceAfterCents)}）{reasonLabel}</div>
                })}
              </div>
            )}

            <details style={{ marginTop: 14 }}>
              <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}><ShieldCheck size={14} style={{ verticalAlign: -2, marginRight: 4 }} />作者/管理员人工对账与退款台（临时密钥仅存在本次页面内存，不落盘）</summary>
              <div className="np-row" style={{ marginTop: 10 }}>
                <input type="password" className="np-input" style={{ flex: 1 }} placeholder="输入服务端 ZLK_ADMIN_KEY" value={adminKey} onChange={e => setAdminKey(e.target.value)} />
                <button type="button" className="np-btn is-primary" disabled={!adminKey.trim()} onClick={() => {
                  cloudClient.adminOrders(adminKey).then(r => setAdminOrders(r.orders)).catch(err => { setAdminMsg(err.message) })
                }}>拉取全部订单</button>
              </div>
              {adminMsg && <div className="np-banner is-warn" style={{ marginTop: 10 }}>{adminMsg}</div>}
              {adminOrders.length === 0 && adminKey && <p className="np-muted">点击「拉取全部订单」查看，或在当前筛选无订单。</p>}
              {adminOrders.map(o => {
                const statusLabel = o.status === 'pending' ? '待核账' : o.status === 'confirmed' ? '已确认解锁' : o.status === 'refunded' ? '已退款' : o.status === 'rejected' ? '已驳回' : o.status
                return (
                <div key={o.id} className="np-comment">
                  <div className="np-between">
                    <span>订单 {o.id.slice(0, 12)}… · {yuan(o.amountCents)} · 单号 <b>{o.voucherNo}</b> · 状态：<b>{statusLabel}</b></span>
                    <div className="np-row">
                      {o.status === 'pending' && <button type="button" className="np-btn is-primary" onClick={() => {
                        cloudClient.adminConfirmUnlock(o.id, adminKey).then(r => {
                          setAdminMsg(r.idempotent ? '该单之前已确认过（幂等跳过，未重复加钱）' : '已确认到账，买家已解锁 ✅')
                          return cloudClient.adminOrders(adminKey)
                        }).then(r => setAdminOrders(r.orders)).catch(err => setAdminMsg(err.message))
                      }}>确认到账并解锁</button>}
                      {o.status === 'pending' && (
                        <button type="button" className="np-btn" onClick={() => {
                          const reason = refundReason[o.id] || '凭证核对未通过'
                          cloudClient.adminRejectOrder(o.id, reason, adminKey).then(r => {
                            setAdminMsg(r.idempotent ? '该单之前已驳回（幂等跳过）' : `已驳回该申请（原因：${reason}），买家可重新提交凭证`)
                            return cloudClient.adminOrders(adminKey)
                          }).then(r => setAdminOrders(r.orders)).catch(err => setAdminMsg(err.message))
                        }}>驳回申请</button>
                      )}
                      {o.status === 'confirmed' && (
                        <button type="button" className="np-btn is-danger" onClick={() => {
                          const reason = refundReason[o.id] || '管理员人工退款'
                          cloudClient.adminRefund(o.id, reason, adminKey).then(r => {
                            setAdminMsg(r.idempotent ? '该单之前已退款过（幂等跳过，未重复退钱）' : '退款完成，已做反向冲正并收回解锁权限')
                            return cloudClient.adminOrders(adminKey)
                          }).then(r => setAdminOrders(r.orders)).catch(err => setAdminMsg(err.message))
                        }}>退款</button>
                      )}
                    </div>
                  </div>
                  <input className="np-input" style={{ width: '100%', marginTop: 6, minHeight: 30 }} placeholder="驳回 / 退款原因（可选，买家可见）" value={refundReason[o.id] || ''} onChange={e => setRefundReason({ ...refundReason, [o.id]: e.target.value })} />
                </div>
              )
              })}
            </details>
          </div>
        </div>
      )}

      {tab === 'drive' && (
        <div className="np-card">
          <div className="np-between">
            <h3>个人云盘（服务端哈希去重）</h3>
            <div className="np-row">
              <label className={`np-btn is-primary ${!isLoggedIn || uploadingFile ? 'disabled' : ''}`}>
                <Upload size={14} />{uploadingFile ? '上传中…' : '上传文件到云盘'}
                <input type="file" style={{ display: 'none' }} disabled={!isLoggedIn || uploadingFile} onChange={e => { const f = e.target.files?.[0]; if (f) void doUploadFile(f); e.target.value = '' }} />
              </label>
              <button type="button" className="np-btn" disabled={!isLoggedIn} onClick={() => { void cloudClient.listFiles().then(r => setFiles(r.files)).catch(err => setFileMsg(err.message)) }}><RefreshCw size={14} />刷新列表</button>
            </div>
          </div>
          {fileMsg && <div className="np-banner is-info">{fileMsg}</div>}
          {files.map(f => (
            <div key={f.id} className="np-comment np-between">
              <div>
                <b>{f.name}</b>
                <div className="np-muted">{(f.size / 1024).toFixed(1)} KB · SHA256 {f.sha256.slice(0, 12)}…</div>
              </div>
              <button type="button" className="np-btn" onClick={() => void doDownloadFile(f)}><Download size={14} />下载</button>
            </div>
          ))}
          {!files.length && <p className="np-muted">登录云端后点击「刷新列表」查看你的云盘文件。</p>}
        </div>
      )}

      {tab === 'extras' && (
        <div>
          <div className="np-card">
            <h3>雨课堂云中转（电脑在线拉取 → 云端缓存 → 手机随时离线看）</h3>
            <p className="np-muted" style={{ marginTop: 0 }}>雨课堂抓取依赖电脑本机运行的 Python sidecar（127.0.0.1:39742），手机本身跑不了 sidecar。所以中转方式是：电脑在线时把课程/课时目录快照推上云（服务端强制剥离 Cookie/token 字段），手机端拉云端快照并缓存到本机。</p>
            <div className="np-row">
              <button type="button" className="np-btn is-primary" onClick={() => void pushYuketangToCloud()}>电脑端：拉本机雨课堂并上报云端</button>
              <button type="button" className="np-btn" onClick={() => void pullYuketangFromCloud()}>从云端拉取最新快照</button>
            </div>
            <div className="np-row" style={{ marginTop: 10 }}>
              <textarea className="np-textarea" placeholder="或者手动粘贴雨课堂 JSON 快照后点右侧按钮上报（例如其他电脑导出的课程数据）" value={yuketangManualJson} onChange={e => setYuketangManualJson(e.target.value)} />
              <button type="button" className="np-btn" disabled={!yuketangManualJson.trim()} onClick={() => {
                try {
                  const parsed = JSON.parse(yuketangManualJson)
                  cloudClient.yuketangPush(parsed).then(r => setYuketangMsg(`手动快照已上报（剥离敏感字段 ${r.strippedSensitiveFields} 个）`)).catch(err => setYuketangMsg(err.message))
                } catch { setYuketangMsg('粘贴的内容不是合法 JSON') }
              }}>上报粘贴 JSON</button>
            </div>
            {yuketangMsg && <div className="np-banner is-info" style={{ marginTop: 10 }}>{yuketangMsg}</div>}
            {yuketangData && (
              <div style={{ marginTop: 10 }}>
                <p className="np-muted">云端快照时间：{yuketangUpdatedAt ? new Date(yuketangUpdatedAt).toLocaleString('zh-CN') : '未知'}</p>
                {Array.isArray((yuketangData as { courses?: unknown[] }).courses) && (
                  <div className="np-stack">
                    {((yuketangData as { courses: Record<string, unknown>[] }).courses).slice(0, 30).map((c, i) => (
                      <div key={i} className="np-comment"><b>{String(c.course_name || c.name || '未命名课程')}</b> <small className="np-muted">（{Array.isArray((yuketangData as { lessonsByCourse?: Record<string, unknown[]> }).lessonsByCourse?.[String(c.classroom_id)]) ? ((yuketangData as { lessonsByCourse?: Record<string, unknown[]> }).lessonsByCourse?.[String(c.classroom_id)]?.length) || 0 : 0} 课时）</small></div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="np-card">
            <h3>模型中转站</h3>
            <p className="np-muted">API Key 只放在云端服务器环境变量里，客户端拿账号 Token 调用中转接口，不会泄露平台 Key。到「Personal Agent」页面右上角切换模型来源为「云端中转」即可使用。额度查询与限制由服务端按日统计。</p>
            <button type="button" className="np-btn" onClick={() => { void cloudClient.modelQuota().then(q => { setQuota(q); setCloudState(`中转额度已刷新：已用 ${q.usedTokens}/${q.dailyTokenLimit} Token`) }).catch(err => setCloudState(`查询额度失败：${err.message}`)) }}>查询中转额度</button>
            {quota && <p className="np-muted" style={{ marginTop: 8 }}>当前已用 {quota.usedTokens} / {quota.dailyTokenLimit} Token（{quota.modelName || '未配置模型'}）</p>}
            {cloudState && <p className="np-muted">{cloudState}</p>}
          </div>

          <div className="np-card">
            <h3>2.0 声纹与语音能力</h3>
            <p className="np-muted">本机离线声纹模型下载与 PCM 分轨在「雷达 · 课醒 · 声纹」页的「声纹说话人」标签里；云端声纹中转接口也已内置，未配置时如实提示。</p>
            <button type="button" className="np-btn" onClick={() => onNavigate('radar')}>前往声纹设置 ›</button>
          </div>
        </div>
      )}
    </section>
  )
}
