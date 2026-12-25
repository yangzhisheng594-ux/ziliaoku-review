import { useEffect, useState } from 'react'
import { Clock, Check, BookOpen, NotebookPen, Library, History, ChevronLeft, ChevronRight, Trash2, Repeat2, Settings as SettingsIcon, Mail, MessageCircle, Package, Compass, ListChecks, Armchair, Map as MapIcon, Bot, Radar, Cloud, Grid2x2 } from 'lucide-react'
import type { DocumentRecord } from './lib/storage'
import { nativeBuildInfo, clearWebCache } from './lib/buildInfo'
import { unreadCount } from './lib/messages'
import { myCommentEntries } from './lib/paperComments'
import { readJson, removeKey } from './lib/safeStorage'
import { MessageCenter } from './MessageCenter'
import { MedalPage } from './MedalPage'
import { SettingsPage } from './SettingsPage'
import { MyCommentsPage } from './MyCommentsPage'
import { ProfileEditPage } from './ProfileEditPage'
import { displayName, loadProfile, saveProfile, type UserProfile } from './lib/userProfile'
import { loadGeekConfig } from './lib/geek/customization'
export function ProfilePage({ documents, noteCount, shelfCount, trashCount, onNavigate, onOpen, onDataRestored }: { documents: DocumentRecord[]; noteCount:number; shelfCount:number; trashCount:number; onNavigate:(page:'notes'|'shelf'|'trash'|'review'|'privacy'|'pickup'|'campus'|'tools'|'life'|'map'|'agent'|'radar'|'cloud'|'widgets')=>void; onOpen:(doc:DocumentRecord)=>void; onDataRestored?:()=>void|Promise<void> }) {
  const hidden = loadGeekConfig().hiddenModules
  const show = (id: string) => !hidden.includes(id as never)
  const [filter,setFilter] = useState<'reading'|'finished'|'history'|'time'|null>(null)
  // 设置页挂在「我」里面：不放 App 路由，返回键逻辑更简单，也不会和底部导航抢状态
  const [showSettings,setShowSettings] = useState(false)
  const [showProfileEdit,setShowProfileEdit] = useState(false)
  // 资料只在本机：进页读一次，改完立刻落盘，返回不会丢
  const [profile,setProfile] = useState<UserProfile>(() => loadProfile())
  const [showMessages,setShowMessages] = useState(false)
  const [showMedals,setShowMedals] = useState(false)
  const [showMyComments,setShowMyComments] = useState(false)
  const [commentCount,setCommentCount] = useState(() => myCommentEntries().length)
  useEffect(() => {
    const back = (event: Event) => {
      if (filter) { event.preventDefault(); setFilter(null); return }
      if (showMyComments) { event.preventDefault(); setShowMyComments(false); setCommentCount(myCommentEntries().length) }
    }
    window.addEventListener('library-back', back)
    return () => window.removeEventListener('library-back', back)
  }, [filter, showMyComments])
  const build = nativeBuildInfo()
  const mailUnread = unreadCount()
  // 存储被写坏（版本回滚、配额写一半、老版本改了结构）时，裸 JSON.parse 会在这里抛，
  // 整页 React 树直接卸载 = 点「我」白屏。所以这里必须兜住，读不出来就当没读过。
  const readSeconds = (key: string): Record<string, number> => {
    const parsed = readJson<unknown>(key, null)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, number> : {}
  }
  const seconds = readSeconds('reading-seconds')
  const byDoc = readSeconds('reading-seconds-by-doc')
  const total = Object.values(seconds).reduce((a,b)=> a + (typeof b === 'number' && Number.isFinite(b) ? b : 0), 0)
  const readDocs = documents.filter(d => (byDoc[d.id] || 0) > 0 || d.lastReadAt).sort((a,b)=>(byDoc[b.id]||0)-(byDoc[a.id]||0))
  const reading = documents.filter(d=>d.lastReadAt && d.progress<100)
  const finished = documents.filter(d=>d.progress>=100)
  const history = documents.filter(d=>d.lastReadAt).sort((a,b)=>(b.lastReadAt||0)-(a.lastReadAt||0))
  if(showMessages) return <MessageCenter onBack={()=>setShowMessages(false)} />
  if(showMedals) return <MedalPage onBack={()=>setShowMedals(false)} />
  if(showMyComments) return <MyCommentsPage onBack={()=>{ setShowMyComments(false); setCommentCount(myCommentEntries().length) }} />
  if(showSettings) return <SettingsPage onBack={()=>setShowSettings(false)} onNavigate={next=>{ setShowSettings(false); onNavigate(next) }} trashCount={trashCount} onDataRestored={onDataRestored} />
  if(showProfileEdit) return <ProfileEditPage profile={profile} onChange={next=>{ setProfile(next); saveProfile(next) }} onBack={()=>setShowProfileEdit(false)} />
  const filterDocs = filter === 'reading' ? reading : filter === 'finished' ? finished : history
  if(filter) return <section><button type="button" className="back-link" onClick={()=>setFilter(null)}><ChevronLeft />返回</button><h2>{{reading:'在读',finished:'读完',history:'浏览记录',time:'阅读时长'}[filter]}</h2>{filter==='time' ? (readDocs.length ? <div className="reading-time-list">{readDocs.map(d => {
    const sec = Math.max(0, Math.round(byDoc[d.id] || 0))
    const mins = Math.floor(sec / 60)
    const label = mins >= 1 ? `${mins} 分钟` : sec > 0 ? `${sec} 秒` : '还没计时'
    return <button type="button" className="reading-time-row" key={d.id} onClick={()=>onOpen(d)}>
      <span className="reading-time-icon"><BookOpen size={18} /></span>
      <span className="reading-time-main"><b>{d.name.replace(/\.[^.]+$/, '')}</b><small>{label} · 已读 {Math.round(d.progress||0)}%</small></span>
      <ChevronRight size={17} />
    </button>
  })}</div> : <p className="reading-time-empty">还没有阅读记录</p>) : (filterDocs.length ? filterDocs.map(d=><button type="button" className="profile-document" key={d.id} onClick={()=>onOpen(d)}><BookOpen size={20}/>{d.name}</button>) : <p className="reading-time-empty">这里还空着，去书架挑一本读起来</p>)}</section>
  return <section className="personal-page weread-me">
    <header className="me-header">
      <button type="button" className="me-avatar-btn" aria-label="编辑我的资料" onClick={()=>setShowProfileEdit(true)}>
        <img src={profile.avatar || '/app-icon.png'} alt=""/>
      </button>
      <div className="me-name-row">
        <button type="button" className="me-name-btn" onClick={()=>setShowProfileEdit(true)}><h1>{displayName(profile)}</h1></button>
        {/* 勋章入口：照微信读书那颗胶囊做——灰描边跑道 + 灰圆里一颗白星 + 数量 */}
        <button type="button" className="me-medal" aria-label="我的勋章" onClick={()=>setShowMedals(true)}>
          <span className="me-medal-star">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.4l2.95 5.98 6.6.96-4.78 4.66 1.13 6.58L12 17.48 6.1 20.58l1.13-6.58L2.45 9.34l6.6-.96z"/></svg>
          </span>
          <span className="me-medal-count">1</span>
        </button>
      </div>
      <div className="me-header-actions">
        <button type="button" className="me-gear me-mail" aria-label="通知与私信" onClick={()=>setShowMessages(true)}>
          <Mail size={21} />
          {mailUnread > 0 && <span className="me-mail-dot">{mailUnread > 99 ? '99+' : mailUnread}</span>}
        </button>
        <button type="button" className="me-gear" aria-label="设置" onClick={()=>setShowSettings(true)}><SettingsIcon size={21} /></button>
      </div>
    </header>
    <div className="me-group me-duo">
      <button type="button" onClick={()=>setFilter('time')}><span className="personal-symbol orange"><Clock/></span><span className="me-duo-text"><b>阅读时长</b><small>{Math.floor(total/60)} 分钟</small></span></button>
      <button type="button" onClick={()=>setFilter('reading')}><span className="personal-symbol green"><BookOpen/></span><span className="me-duo-text"><b>在读</b><small>{reading.length} 本</small></span></button>
    </div>
    <div className="me-group me-list">
      <button type="button" onClick={()=>setFilter('finished')}><span className="personal-symbol coral"><Check/></span><span className="me-list-text"><b>读完</b><small>{finished.length} 本</small></span><ChevronRight size={18}/></button>
      {show('notes') && <button type="button" onClick={()=>onNavigate('notes')}><span className="personal-symbol pink"><NotebookPen/></span><span className="me-list-text"><b>笔记</b><small>{noteCount} 条</small></span><ChevronRight size={18}/></button>}
      <button type="button" onClick={()=>setShowMyComments(true)}><span className="personal-symbol blue"><MessageCircle/></span><span className="me-list-text"><b>我的留言</b><small>{commentCount ? `${commentCount} 条` : '还没留过'}</small></span><ChevronRight size={18}/></button>
    </div>
    {show('review') && <div className="me-group me-review">
      <div className="me-review-head"><b>复习进度</b><small>{documents.length ? Math.round(documents.reduce((sum,d)=>sum+(d.progress||0),0)/documents.length) : 0}%</small></div>
      <div className="me-review-track"><i style={{ width: `${documents.length ? documents.reduce((sum,d)=>sum+(d.progress||0),0)/documents.length : 0}%` }} /></div>
      <button type="button" className="me-review-go" onClick={()=>onNavigate('review')}><Repeat2 size={16}/><span>我的复习</span><ChevronRight size={17}/></button>
    </div>}
    {(show('pickup') || show('campus')) && <div className="me-group me-duo">
      {show('pickup') && <button type="button" onClick={()=>onNavigate('pickup')}><span className="personal-symbol blue"><Package/></span><span className="me-duo-text"><b>取件码</b><small>身份码 / 待取快递</small></span></button>}
      {show('campus') && <button type="button" onClick={()=>onNavigate('campus')}><span className="personal-symbol teal"><Compass/></span><span className="me-duo-text"><b>校园服务</b><small>网课 · 考试 · 馆藏 · 攻略</small></span></button>}
    </div>}
    {(show('agent') || show('radar') || show('cloud') || show('widgets')) && <div className="me-group me-list">
      {show('agent') && <button type="button" onClick={()=>onNavigate('agent')}><span className="personal-symbol blue"><Bot/></span><span className="me-list-text"><b>个人 Agent</b><small>对话办事 · 长期记忆 · 主动跟进提醒</small></span><ChevronRight size={18}/></button>}
      {show('radar') && <button type="button" onClick={()=>onNavigate('radar')}><span className="personal-symbol orange"><Radar/></span><span className="me-list-text"><b>Deadline 雷达与课醒</b><small>口头作业提醒 · PDF 重点页 · 声纹分轨</small></span><ChevronRight size={18}/></button>}
      {show('cloud') && <button type="button" onClick={()=>onNavigate('cloud')}><span className="personal-symbol teal"><Cloud/></span><span className="me-list-text"><b>云端中心</b><small>账号同步 · 真题笔记社区 · 云盘 · 雨课堂中转</small></span><ChevronRight size={18}/></button>}
      {show('widgets') && <button type="button" onClick={()=>onNavigate('widgets')}><span className="personal-symbol green"><Grid2x2/></span><span className="me-list-text"><b>桌面小组件</b><small>组件预览与固定</small></span><ChevronRight size={18}/></button>}
    </div>}
    {(show('tools') || show('life') || show('map')) && <div className="me-group me-list">
      {show('tools') && <button type="button" onClick={()=>onNavigate('tools')}><span className="personal-symbol orange"><ListChecks/></span><span className="me-list-text"><b>学习工具</b><small>待办 · 加权绩点 · 学习计时</small></span><ChevronRight size={18}/></button>}
      {show('life') && <button type="button" onClick={()=>onNavigate('life')}><span className="personal-symbol blue"><Armchair/></span><span className="me-list-text"><b>校园生活</b><small>空教室 · 洗衣 · 浴室 · 座位预约 · 考研</small></span><ChevronRight size={18}/></button>}
      {show('map') && <button type="button" onClick={()=>onNavigate('map')}><span className="personal-symbol teal"><MapIcon/></span><span className="me-list-text"><b>校园地图</b><small>2D · 3D · 像素三种视图</small></span><ChevronRight size={18}/></button>}
    </div>}
    <div className="me-group me-duo">
      {show('shelf') && <button type="button" onClick={()=>onNavigate('shelf')}><span className="personal-symbol teal"><Library/></span><span className="me-duo-text"><b>书架</b><small>{shelfCount} 个书架</small></span></button>}
      <button type="button" onClick={()=>setFilter('history')}><span className="personal-symbol blue"><History/></span><span className="me-duo-text"><b>浏览记录</b><small>{history.length} 本</small></span></button>
    </div>
    <div className="me-group me-list">
      {show('trash') && <button type="button" onClick={()=>onNavigate('trash')}><span className="personal-symbol grey"><Trash2/></span><span className="me-list-text"><b>最近删除</b><small>{trashCount ? `${trashCount} 份` : ''}</small></span><ChevronRight size={18}/></button>}
    </div>
    {build && build.versionName !== __APP_VERSION__ && (
      <button type="button"
        className="button button-primary"
        onClick={() => {
          removeKey(`zlk-cache-reset-${build.versionName}-${__APP_VERSION__}`)
          clearWebCache()
        }}
      >
        清除旧缓存并重启界面
      </button>
    )}
  </section>
}



