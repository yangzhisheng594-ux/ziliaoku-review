import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { askConfirm } from './lib/uiConfirm'
import { copyWithStamp, setCopyWithStamp } from './lib/recorderPrefs'
import { useCoverPreload, setCoverPreloadEnabled } from './lib/coverPrefs'
import {
  ERASER_SIZE_OPTIONS, RECORD_MODE_OPTIONS,
  clearReadingSeconds, eraserSize, fillsContent, recordMode,
  setEraserSize, setFillsContent, setRecordMode, totalReadingSeconds,
  type EraserSize, type RecordModeId,
} from './lib/appPrefs'
import { formatGroups } from './lib/readerFormats'
import { nativeBuildInfo } from './lib/buildInfo'
import { UpdatePanel } from './UpdatePanel'
import GeekCustomizePage from './GeekCustomizePage'
import { PrivacyBody, GuideBody } from './PrivacyPage'
import { DiagnosticsFold } from './DiagnosticsFold'
import { applyZlkpack, backupFileName, createZlkpack, saveZlkpack, validateZlkpack } from './lib/zlkpack'
import { applyTheme, readStoredTheme, THEMES, type ThemeId } from './lib/theme'
import {
  floatBallCanDraw, isAndroidUA, isNativeFloatBallSupported, isTauriEnv,
  loadFloatingBallSettings, requestFloatBallPermission, saveFloatingBallSettings,
  setDesktopFloatBallWindow, startNativeFloatBall, stopNativeFloatBall, syncCapsuleConfigToNative,
} from './lib/floatingBall'
import { loadMikaSettings, saveMikaSettings } from './lib/agent/mikaSettings'
import './Privacy.css'
import './Settings.css'

/**
 * 设置页：只放「用户会主动想改」的东西。
 * 每个开关都对应一个真在用的键（appPrefs / recorderPrefs），不做装饰性选项。
 *
 * 1.0.90 起：隐私政策 / 使用说明 / 诊断日志三个板块都在本页折叠展开，不再跳独立页；
 * 版本号只在页面最底部出现一次。
 */
export function SettingsPage({
  onBack, onNavigate, trashCount, onDataRestored,
}: {
  onBack: () => void
  onNavigate: (page: 'trash' | 'privacy' | 'widgets') => void
  trashCount: number
  onDataRestored?: () => void | Promise<void>
}) {
  const [showGeek, setShowGeek] = useState(false)
  const [fill, setFill] = useState(fillsContent)
  const [size, setSize] = useState<EraserSize>(eraserSize)
  const [mode, setMode] = useState<RecordModeId>(recordMode)
  const [stamp, setStamp] = useState(copyWithStamp)
  const [seconds, setSeconds] = useState(totalReadingSeconds)
  const [showFormats, setShowFormats] = useState(false)
  const [showUpdate, setShowUpdate] = useState(false)
  const [showLegal, setShowLegal] = useState(false)
  const [toast, setToast] = useState('')
  const build = nativeBuildInfo()
  const groups = formatGroups()
  const preloadCovers = useCoverPreload()
  const [backupBusy, setBackupBusy] = useState(false)
  const [backupStatus, setBackupStatus] = useState('')
  const [backupCritical, setBackupCritical] = useState(false)
  const [theme, setThemeState] = useState<ThemeId>(readStoredTheme)
  const [floatEnabled, setFloatEnabled] = useState(() => loadMikaSettings().capsule.mode !== 'off')
  const backupInput = useRef<HTMLInputElement>(null)

  const chooseTheme = (next: ThemeId) => {
    applyTheme(next)
    setThemeState(next)
  }

  const toggleFloatingBall = async () => {
    const enabled = !floatEnabled
    // 4.4.3：和「个人 Agent › 悬浮胶囊 › 显示方式」用同一个开关，不再各存各的
    const mika = loadMikaSettings()
    const nextMika = { ...mika, capsule: { ...mika.capsule, mode: (enabled ? 'always' : 'off') as 'always' | 'off' } }
    saveMikaSettings(nextMika)
    syncCapsuleConfigToNative(nextMika.capsule)
    const settings = saveFloatingBallSettings({ ...loadFloatingBallSettings(), enabled })
    setFloatEnabled(enabled)
    if (isNativeFloatBallSupported()) {
      if (!enabled) stopNativeFloatBall()
      else if (floatBallCanDraw()) startNativeFloatBall(settings.style)
      else requestFloatBallPermission()
      return
    }
    if (isTauriEnv() && !isAndroidUA()) {
      const ok = await setDesktopFloatBallWindow(enabled)
      if (!ok) setToast('悬浮窗打开失败，请重试')
    }
  }

  const exportBackup = async () => {
    if (backupBusy) return
    setBackupBusy(true)
    setBackupCritical(false)
    setBackupStatus('正在打包本地数据…')
    try {
      const { blob } = await createZlkpack(__APP_VERSION__, progress => {
        setBackupStatus(`${progress.phase}${progress.total > 1 ? ` ${progress.done + 1}/${progress.total}` : ''}`)
      })
      const name = backupFileName()
      await saveZlkpack(blob, name)
      setBackupStatus(`已导出 ${name}（${(blob.size / 1024 / 1024).toFixed(1)} MB）`)
    } catch (error) {
      setBackupStatus(`导出失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBackupBusy(false)
    }
  }

  const importBackupFile = async (file: File | undefined) => {
    if (!file || backupBusy) return
    if (!(await askConfirm('从备份恢复？', '备份里的资料、笔记、书架、录音和刷题记录会覆盖当前本地数据；当前数据会被替换，请先确认已经导出过需要的备份。', '覆盖并恢复'))) return
    setBackupBusy(true)
    setBackupCritical(false)
    setBackupStatus('正在校验备份包…')
    try {
      const contents = await validateZlkpack(file)
      setBackupStatus('校验通过，正在写入…')
      await applyZlkpack(contents)
      await onDataRestored?.()
      setBackupStatus(`恢复完成：${contents.library.documents.length} 份资料、${contents.library.notes.length} 条笔记`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const critical = message.includes('回滚未完成')
      setBackupCritical(critical)
      setBackupStatus(critical
        ? `恢复严重异常：${message}。请先不要再导入其它备份，点下方「导入备份」重试同一文件，失败就在「隐私与政策 → 诊断日志」导出日志反馈。`
        : `恢复失败：${message}`)
    } finally {
      setBackupBusy(false)
      if (backupInput.current) backupInput.current.value = ''
    }
  }

  // 安卓实体返回键：二级页先回设置页，设置页再退出，不会一路退到桌面
  useEffect(() => {
    const back = (event: Event) => {
      event.preventDefault()
      if (showGeek) setShowGeek(false)
      else if (showLegal) setShowLegal(false)
      else onBack()
    }
    window.addEventListener('library-back', back)
    return () => window.removeEventListener('library-back', back)
  }, [onBack, showGeek, showLegal])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 1800)
    return () => window.clearTimeout(timer)
  }, [toast])

  const minutes = Math.floor(seconds / 60)

  if (showGeek) return <GeekCustomizePage onBack={() => setShowGeek(false)} />
  if (showLegal) return <LegalPage onBack={() => setShowLegal(false)} />

  return <section className="settings-page">
    <header className="settings-head">
      <button type="button" className="settings-back" aria-label="返回" onClick={onBack}><ChevronLeft size={22} /></button>
      <h1>设置</h1>
    </header>

    <div className="settings-group">
      <p className="settings-title">通用</p>
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>外观主题</b></span>
        <div className="settings-chips" role="group" aria-label="外观主题">
          {THEMES.map(option => <button
            key={option.id} type="button" aria-pressed={theme === option.id}
            className={`settings-chip settings-theme-chip${theme === option.id ? ' active' : ''}`}
            onClick={() => chooseTheme(option.id)}
          >
            <i className="settings-theme-swatch" style={{ background: option.color }} aria-hidden="true" />
            {option.label}
          </button>)}
        </div>
      </div>
      <div className="settings-row">
        <span className="settings-row-text"><b>悬浮球</b></span>
        <button
          type="button" role="switch" aria-checked={floatEnabled} aria-label="悬浮球"
          className={`settings-switch${floatEnabled ? ' on' : ''}`}
          onClick={() => void toggleFloatingBall()}
        />
      </div>
      <button type="button" className="settings-row settings-row-button" onClick={() => setShowGeek(true)}>
        <span className="settings-row-text"><b>极客定制</b></span>
        <ChevronRight size={17} className="settings-row-end" />
      </button>
    </div>

    <div className="settings-group">
      <p className="settings-title">阅读</p>
      <div className="settings-row">
        <span className="settings-row-text"><b>PDF 满屏显示</b></span>
        <button
          type="button" role="switch" aria-checked={fill} aria-label="PDF 内容填满"
          className={`settings-switch${fill ? ' on' : ''}`}
          onClick={() => { const next = !fill; setFill(next); setFillsContent(next) }}
        />
      </div>
      <div className="settings-row">
        <span className="settings-row-text"><b>提前加载封面</b></span>
        <button
          type="button" role="switch" aria-checked={preloadCovers} aria-label="预加载封面"
          className={`settings-switch${preloadCovers ? ' on' : ''}`}
          onClick={() => setCoverPreloadEnabled(!preloadCovers)}
        />
      </div>
    </div>

    <div className="settings-group">
      <p className="settings-title">批注</p>
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>橡皮大小</b></span>
        <div className="settings-chips" role="radiogroup" aria-label="橡皮大小">
          {ERASER_SIZE_OPTIONS.map(option => <button
            key={option.id} type="button" role="radio" aria-checked={size === option.id}
            className={`settings-chip${size === option.id ? ' active' : ''}`}
            onClick={() => { setSize(option.id); setEraserSize(option.id) }}
          >{option.label}</button>)}
        </div>
      </div>
    </div>

    <div className="settings-group">
      <p className="settings-title">录音</p>
      <div className="settings-row settings-row-stack">
        <span className="settings-row-text"><b>录音模式</b></span>
        <div className="settings-chips" role="radiogroup" aria-label="默认录音模式">
          {RECORD_MODE_OPTIONS.map(option => <button
            key={option.id} type="button" role="radio" aria-checked={mode === option.id}
            className={`settings-chip${mode === option.id ? ' active' : ''}`}
            onClick={() => { setMode(option.id); setRecordMode(option.id) }}
          >{option.label}</button>)}
        </div>
      </div>
      <div className="settings-row">
        <span className="settings-row-text"><b>复制带时间戳</b></span>
        <button
          type="button" role="switch" aria-checked={stamp} aria-label="复制文稿带时间戳"
          className={`settings-switch${stamp ? ' on' : ''}`}
          onClick={() => { const next = !stamp; setStamp(next); setCopyWithStamp(next) }}
        />
      </div>
    </div>

    <div className="settings-group">
      <p className="settings-title">存储与数据</p>
      <div className="settings-row">
        <span className="settings-row-text"><b>阅读时长</b></span>
        <span className="settings-tag">{minutes >= 1 ? `${minutes} 分钟` : seconds > 0 ? `${seconds} 秒` : '未开始'}</span>
        <button
          type="button" className="settings-text-button"
          onClick={async () => { if (!(await askConfirm('清空阅读时长', '只清统计，书架、笔记、批注都不受影响。', '清空'))) return; clearReadingSeconds(); setSeconds(0) }}
        >清空</button>
      </div>
      <button type="button" className="settings-row settings-row-button" onClick={() => onNavigate('trash')}>
        <span className="settings-row-text"><b>最近删除</b></span>
        <span className="settings-tag">{trashCount ? `${trashCount} 份` : '空'}</span>
        <ChevronRight size={17} className="settings-row-end" />
      </button>
      <input
        ref={backupInput}
        className="visually-hidden"
        type="file"
        accept=".zlkpack,application/zip,application/octet-stream"
        aria-label="选择 .zlkpack 备份文件"
        onChange={event => void importBackupFile(event.target.files?.[0])}
      />
      <button type="button" className="settings-row settings-row-button" disabled={backupBusy} onClick={() => void exportBackup()}>
        <span className="settings-row-text"><b>导出备份</b></span>
        <ChevronRight size={17} className="settings-row-end" />
      </button>
      <button type="button" className="settings-row settings-row-button" disabled={backupBusy} onClick={() => backupInput.current?.click()}>
        <span className="settings-row-text"><b>从备份恢复</b></span>
        <ChevronRight size={17} className="settings-row-end" />
      </button>
      {backupStatus && <div className={`settings-row${backupCritical ? ' backup-critical' : ''}`}><span className="settings-row-text"><span className="settings-note" role={backupCritical ? 'alert' : 'status'}>{backupStatus}</span></span></div>}
    </div>

    <div className="settings-group">
      <p className="settings-title">关于</p>
      <button type="button" className="settings-row settings-row-button" onClick={() => setShowUpdate(true)}>
        <span className="settings-row-text"><b>检查更新</b></span>
        <ChevronRight size={17} className="settings-row-end" />
      </button>
      <button type="button" className="settings-row settings-row-button" onClick={() => setShowFormats(value => !value)} aria-expanded={showFormats}>
        <span className="settings-row-text"><b>支持的格式</b></span>
        <ChevronRight size={17} className={`settings-row-end${showFormats ? ' open' : ''}`} />
      </button>
      {showFormats && <div className="settings-formats">
        {groups.map(group => <div className="settings-format-group" key={group.id}>
          <p><b>{group.title}</b></p>
          <div className="settings-chips settings-chips-wrap">
            {group.items.map(ext => <span className="settings-ext" key={ext}>{ext}</span>)}
          </div>
        </div>)}
      </div>}
      <button type="button" className="settings-row settings-row-button" onClick={() => setShowLegal(true)}>
        <span className="settings-row-text"><b>隐私与政策</b><span className="settings-note">隐私政策 · 使用说明 · 诊断日志</span></span>
        <ChevronRight size={17} className="settings-row-end" />
      </button>
      <p className="settings-foot">资料哭 v{build ? build.versionName : __APP_VERSION__}</p>
    </div>

    {toast && <div className="msg-toast">{toast}</div>}
    {showUpdate && <UpdatePanel onClose={() => setShowUpdate(false)} />}
  </section>
}

/** 隐私与政策：设置页的二级页，顶部三段横着切，正文直接铺开。 */
function LegalPage({ onBack }: { onBack: () => void }) {
  const [tab, setTab] = useState<'privacy' | 'guide' | 'diag'>('privacy')
  return <section className="settings-page legal-page">
    <header className="settings-head">
      <button type="button" className="settings-back" aria-label="返回" onClick={onBack}><ChevronLeft size={22} /></button>
      <h1>隐私与政策</h1>
    </header>
    <div className="legal-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === 'privacy'} onClick={() => setTab('privacy')}>隐私政策</button>
      <button type="button" role="tab" aria-selected={tab === 'guide'} onClick={() => setTab('guide')}>使用说明</button>
      <button type="button" role="tab" aria-selected={tab === 'diag'} onClick={() => setTab('diag')}>诊断日志</button>
    </div>
    <div className="legal-body">
      {tab === 'privacy' && <PrivacyBody />}
      {tab === 'guide' && <GuideBody />}
      {tab === 'diag' && <DiagnosticsFold />}
    </div>
  </section>
}