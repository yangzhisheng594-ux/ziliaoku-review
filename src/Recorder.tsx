import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Captions, Check, Copy, Flag, Loader2, Mic, Minimize2, Pause, Play, RefreshCw, Sparkles, Square, Trash2, X } from 'lucide-react'
import {
  acceptAudio, DEFAULT_SPEAKER_NAMES, flushAsr, getEngineStatus, isSpeakerId, newSessionId, newTranscriptLine,
  resampleTo16k, resetAsr, SPEAKER_IDS, toPcm16,
  type AsrSegment, type EngineStatus, type SpeakerId, type TranscriptLine,
} from './lib/asrEngine'
import {
  cancelNativeAsr, hasNativeAsrBridge, nativeAsrAvailable, nativeAsrCanPause, nativeAsrEngineName,
  nativeAsrModelInstalled,
  nativeAsrHasModelDownloader, downloadNativeAsrModel, nativeAsrDownloadStatus, subscribeNativeModel,
  pauseNativeAsr, readNativeAudio, resumeNativeAsr, startNativeAsr, stopNativeAsr, subscribeNativeAsr, warmupNativeAsr, deleteNativeAudio,
  nativeCaptureReady, nativeCaptureSupported, requestNativeCapture,
  type NativeAsrEvent,
} from './lib/nativeAsr'
import { RecordReady, type ReadyStatus } from './components/RecordReady'
import { androidAsrPackage } from './lib/pkgManager'
import { ConfirmSheet } from './components/ConfirmSheet'
import { ClassAiPanel } from './components/ClassAiPanel'
import {
  deleteRecording as purgeRecording, deleteRecordingAudio, formatDuration, getAll, getRecordingAudio, newId, put, putRecording, remove,
  type Mark, type Recording, type RecordingDraft, type TranscriptEntry,
} from './lib/localStore'
import { parseTranscriptLines } from './lib/transcript'
import { PkgGate } from './components/PkgGate'
import { copyWithStamp, stripTimestamps } from './lib/recorderPrefs'
import { readText, writeText } from './lib/safeStorage'
import {
  overlayPermissionGranted, pushSubtitleLine, pushSubtitleState, requestOverlayPermission,
  setSubtitleVisible, subtitleSupported,
} from './lib/subtitleBridge'

/** 跑在哪种壳里：安卓原生包 / Windows 桌面包 / 浏览器预览。决定走本机引擎还是系统语音服务。 */
type Platform = 'android' | 'desktop' | 'web'

function detectPlatform(): Platform {
  if (typeof window === 'undefined') return 'web'
  // 浏览器里用 ?platform=android 强制走手机分支，Loop 的 UI 门禁靠它验证安卓形态
  const forced = new URLSearchParams(window.location.search).get('platform')
  if (forced === 'android' || forced === 'desktop') return forced
  if (!('__TAURI_INTERNALS__' in window)) return 'web'
  return /Android/i.test(navigator.userAgent) ? 'android' : 'desktop'
}

/** 流式模型不输出标点：长句补句号、疑问句补问号，文稿可读性明显提升。 */
function withTailPunctuation(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  if (/[。！？!?…；;]$/.test(trimmed)) return trimmed
  if (/(吗|呢|么|嘛)$/.test(trimmed)) return `${trimmed}？`
  return trimmed.length >= 10 ? `${trimmed}。` : trimmed
}

/**
 * 录音容器格式：优先 MP4/AAC——浏览器能拿到真实总时长，播放器才能拖进度、时间戳才能跳转；
 * WebView2 不支持时退回 WebM（能录能放，但浏览器读不到时长，会显示 0:00）。
 */
function pickAudioMime(): { mime: string; label: string } {
  if (typeof MediaRecorder === 'undefined') return { mime: '', label: '' }
  const candidates: [string, string][] = [
    ['audio/mp4;codecs=mp4a.40.2', 'MP4/AAC'],
    ['audio/mp4;codecs=opus', 'MP4/Opus'],
    ['audio/webm;codecs=opus', 'WebM/Opus'],
    ['audio/webm', 'WebM'],
  ]
  for (const [mime, label] of candidates) {
    try { if (MediaRecorder.isTypeSupported(mime)) return { mime, label } } catch { /* 不支持就试下一个 */ }
  }
  return { mime: '', label: '浏览器默认格式' }
}

/** 麦克风打不开时按真实错误名说清楚是什么限制，不甩 NotAllowedError，也不写教程。 */
export function describeMicError(error: unknown): string {
  const name = (error as { name?: string })?.name ?? ''
  const table: Record<string, string> = {
    NotAllowedError: '麦克风没被允许使用',
    SecurityError: '麦克风没被允许使用',
    NotFoundError: '没找到可用的麦克风',
    DevicesNotFoundError: '没找到可用的麦克风',
    NotReadableError: '麦克风被别的软件占着',
    TrackStartError: '这支麦克风启动不了',
    OverconstrainedError: '这支麦克风不支持录音',
    AbortError: '这次启动被打断了',
  }
  return table[name] ?? `麦克风打不开（${name || '未知原因'}）`
}

/** 权限类失败：这两种错误只代表「没给权限」，该走弹窗引导，不该当故障甩红字 */
export function isMicBlocked(error: unknown): boolean {
  const name = (error as { name?: string })?.name ?? ''
  return name === 'NotAllowedError' || name === 'SecurityError'
}

/** 文稿格式：[00:12] 说话人一：内容。没认出说话人时省略前缀。 */
export function renderTranscript(lines: TranscriptEntry[], names: Record<string, string>): string {
  return lines
    .map(line => `[${formatDuration(line.offsetMs)}]${line.speaker === 'unknown' ? '' : ` ${names[line.speaker] ?? line.speaker}：`}${line.text}`)
    .join('\n')
}

function loadSpeakerNames(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem('ziliaoku-speaker-names') ?? '{}')
    // localStorage 可能被旧版/手改写成数组、null 或嵌套对象：只认「字符串→字符串」的说话人键（B067）
    const clean: Record<string, string> = {}
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'string' && value.trim()) clean[key] = value.trim()
      }
    }
    return { ...DEFAULT_SPEAKER_NAMES, ...clean }
  } catch { return { ...DEFAULT_SPEAKER_NAMES } }
}

/** 相邻重复句判定用：去掉标点、空白、大小写差异，只差一个句号的重复也算重复（B065） */
function dedupeKey(text: string): string {
  return text.replace(/[\s，。、；：！？,.;:!?…—\-"'“”‘’（）()]/g, '').toLowerCase()
}

/** 草稿恢复的时长至少不能比最后一句的时间戳还短（B066） */
function draftDurationMs(elapsedMs: number, lines: { offsetMs?: number; endMs?: number }[]): number {
  let end = 0
  for (const line of lines) end = Math.max(end, line.endMs ?? 0, line.offsetMs ?? 0)
  return Math.max(elapsedMs || 0, end)
}

/** 录音场景：决定标题和时长上限。 */
type RecordMode = 'note' | 'meeting' | 'class' | 'device'
const RECORD_MODES: { id: RecordMode; title: string; desc: string; maxHours: number }[] = [
  { id: 'note', title: '语音速记', desc: '最长 2 小时', maxHours: 2 },
  { id: 'meeting', title: '多人会议', desc: '最长 5 小时', maxHours: 5 },
  { id: 'class', title: '课堂录音', desc: '最长 5 小时', maxHours: 5 },
  // 内录要系统授权：选「整个屏幕」或选中要录的那个 App；Android 10 以下没有
  { id: 'device', title: '手机内录', desc: '最长 5 小时', maxHours: 5 },
]
const MODE_LABEL: Record<RecordMode, string> = { note: '语音速记', meeting: '多人会议', class: '课堂录音', device: '手机内录' }
/**
 * 本机（安卓）模型是中文流式 zipformer 识别，**不带声纹**：它只能告诉你「说了什么」，不能告诉你「是谁说的」。
 * 以前按静音间隔 1→2→3→6 轮换编号，一个人连着说也会被标成「说话人二、说话人三」，纯属编造，已删掉。
 * 桌面端走 sidecar（带 CAM++ 声纹）时，说话人仍来自引擎的 speaker 字段。
 */
const ANDROID_SPEAKER_NOTE = '不分说话人，只按停顿分段'
/** 录音中每隔这么久落一次草稿：应用崩溃/断电后至少能找回到这里为止的文稿和音频。 */
const DRAFT_INTERVAL_MS = 20000

function loadMode(): RecordMode {
  try {
    const saved = readText('ziliaoku-record-mode')
    return RECORD_MODES.some(mode => mode.id === saved) ? (saved as RecordMode) : 'class'
  } catch { return 'class' }
}

export function Recorder({ initialOpenId, onInitialOpen, onDataChanged, active = true, onMinimize, onExpand, autoStartToken }: {
  initialOpenId?: string
  onInitialOpen?: () => void
  onDataChanged?: () => void
  /** 是否正停在录音页：1.8.2 起录音器常驻在 App 里，active=false 时整页隐藏，录音中缩成底部小条 */
  active?: boolean
  /** 录音中把整屏转写收成小条（退回进录音页之前的页面） */
  onMinimize?: () => void
  /** 点小条回到录音页 */
  onExpand?: () => void
  /** 外部一键录音（小组件 E01 / 深链 autoRecord=1）：token 变化时触发一次原 start()，不绕过麦克风/模型检查 */
  autoStartToken?: number
} = {}) {
  const [recordings, setRecordings] = useState<Recording[]>([])
  // 录音再多也只先渲染前 40 条；几百条一次性挂 DOM 会拖慢进页面和每次保存后的重绘
  const [listLimit, setListLimit] = useState(40)
  const [recording, setRecording] = useState(false)
  const [paused, setPaused] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  // 录音前检查：麦克风、电池、通知、语音模型在这一张卡里一次说完，不再挨个弹
  const [ready, setReady] = useState<ReadyStatus | null>(null)
  const readyAckRef = useRef(false)
  const [engine, setEngine] = useState<EngineStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(false)
  const [speakerNames, setSpeakerNames] = useState<Record<string, string>>(loadSpeakerNames)
  const [renaming, setRenaming] = useState<SpeakerId | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [lines, setLines] = useState<TranscriptLine[]>([])
  const [partial, setPartial] = useState('')
  const [markCount, setMarkCount] = useState(0)
  const [markLabel, setMarkLabel] = useState('')
  const [openId, setOpenId] = useState('')
  const [aiOpen, setAiOpen] = useState(false)
  const [draftTitle, setDraftTitle] = useState('')
  const [draftTranscript, setDraftTranscript] = useState('')
  const [audioDuration, setAudioDuration] = useState<number | null>(null)
  const [platform] = useState<Platform>(detectPlatform)
  const isAndroid = platform === 'android'
  const [mode, setMode] = useState<RecordMode>(loadMode)
  const transcriptEndRef = useRef<HTMLDivElement | null>(null)
  const [nativeState, setNativeState] = useState<'unknown' | 'ready' | 'missing' | 'listening' | 'unavailable' | 'denied'>('unknown')
  // 模型下载直接做在就绪清单行内；点下载后清单收起，下载在原生后台继续跑（B069）
  type ModelDlState = { phase: 'idle' | 'downloading' | 'error'; percent: number; message: string }
  const [modelDl, setModelDl] = useState<ModelDlState>({ phase: 'idle', percent: 0, message: '' })
  const modelDlRef = useRef<ModelDlState>({ phase: 'idle', percent: 0, message: '' })
  const updateModelDl = useCallback((next: ModelDlState) => {
    modelDlRef.current = next
    setModelDl(next)
  }, [])
  // 顶部/清单里的麦克风状态必须每次都从系统读，不能沿用旧内存态
  const [micPerm, setMicPerm] = useState<'ok' | 'denied' | 'unknown'>(() => {
    if (!isAndroid || typeof window === 'undefined') return 'unknown'
    const power = (window as { ZlkPower?: { recordPermission?: () => string } }).ZlkPower
    if (!power?.recordPermission) return 'unknown'
    return power.recordPermission() === '1' ? 'ok' : 'denied'
  })
  const [hint, setHint] = useState('')
  // 复制 / 保存这类一次性反馈走顶部浮条：底部会被 tabbar 和录音卡挡住
  const [toast, setToast] = useState('')
  const toastTimer = useRef(0)
  const showToast = (text: string) => {
    setToast(text)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 1800)
  }
  useEffect(() => () => window.clearTimeout(toastTimer.current), [])
  // 安卓系统语音服务可能被录音占用（小米/华为部分机型同时只允许一个采集源），
  // 连续两次音频类错误就把转写降级掉、保住录音文件，并明确提示，而不是让用户干等。
  const nativeAudioFailures = useRef(0)
  const audioOnlyRef = useRef(false)
  // 本机离线引擎自己录 m4a：停止后要等原生把文件封好再落库
  const [engineLabel, setEngineLabel] = useState('系统语音识别')
  // 本机模型加载状态：两百多 MB，手机上要好几秒；加载中录音已经在录，只是字还没出
  const [engineState, setEngineState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const [pkgGate, setPkgGate] = useState(false)
  const engineHintRef = useRef(false)
  const awaitNativeAudio = useRef(false)
  const nativeAudioTimer = useRef(0)
  // 本次原生会话是否真的开起来了。startNativeAsr() 只说明桥调用成功，
  // 权限校验在 Kotlin 侧异步做，没权限时它压根没 beginSession，停止时不该盲等音频。
  const nativeSessionRef = useRef(false)
  // 权限弹窗期间记住「用户本来是要开录的」，授权回来自动接上，不用让他再点一次
  const awaitingPermissionRef = useRef(false)
  // 落库失败时把这条录音留在内存里，重试保存用（A03）
  const pendingSaveRef = useRef<Recording | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const recordingsRef = useRef<Recording[]>([])
  /** 左滑删除：哪一行滑开了、滑了多远；拖动中要关掉过渡才跟手 */
  const [swipeId, setSwipeId] = useState('')
  const [swipeDx, setSwipeDx] = useState(0)
  const [swipeDragging, setSwipeDragging] = useState(false)
  /** 刚删掉的那条，底部撤销条用 */
  const [undoRecord, setUndoRecord] = useState<Recording | null>(null)
  const swipeStart = useRef<{ id: string; x: number; y: number; base: number; dragging: boolean } | null>(null)
  const swipeDxRef = useRef(0)
  /** 长按进多选：500ms 内没移动才算，移动了就交还给左滑/滚动 */
  const [selectMode, setSelectMode] = useState(false)
  /** 批量删除的确认弹层：原生 confirm 在 WebView 里太割裂 */
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const longPressRef = useRef<{ timer: number; id: string; x: number; y: number } | null>(null)
  const suppressClickRef = useRef(0)
  const undoTimer = useRef(0)
  // 删除后原生音频文件与 IndexedDB 里的音频都不立刻删：撤销窗口内用户点「撤销」，
  // 文件还在才能真的恢复；窗口过了（或又删了下一条、离开页面）才真正落盘删除。
  const pendingAudioDeleteRef = useRef('')
  const pendingAudioRecordRef = useRef('')
  useEffect(() => () => {
    window.clearTimeout(undoTimer.current)
    if (longPressRef.current) window.clearTimeout(longPressRef.current.timer)
  }, [])
  recordingsRef.current = recordings
  const saveRecordingRef = useRef<(blob?: Blob, pcmPath?: string) => void>(() => undefined)

  const flushPendingAudioDelete = useCallback(() => {
    const path = pendingAudioDeleteRef.current
    const recordId = pendingAudioRecordRef.current
    pendingAudioDeleteRef.current = ''
    pendingAudioRecordRef.current = ''
    if (path) deleteNativeAudio(path)
    if (recordId) void deleteRecordingAudio(recordId)
  }, [])

  useEffect(() => () => {
    window.clearTimeout(undoTimer.current)
    if (asrResetTimer.current) window.clearTimeout(asrResetTimer.current)
    flushPendingAudioDelete()
  }, [flushPendingAudioDelete])

  const recorderRef = useRef<MediaRecorder | null>(null)
  // AudioContext 建不起来时，recorder 已经 start 了；标记这一轮丢掉，
  // 否则 onstop 会往列表里塞一条空录音。
  const discardTakeRef = useRef(false)
  const asrResetTimer = useRef<number | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const audioContextRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const silentGainRef = useRef<GainNode | null>(null)
  const startedAt = useRef(0)
  /** 原生识别事件回调走 ref，订阅只挂一次（见下面 subscribeNativeAsr 的那个 effect） */
  const nativeEventHandlerRef = useRef<(event: NativeAsrEvent) => void>(() => {})
  const pausedAt = useRef(0)
  const pausedTotal = useRef(0)
  const marksRef = useRef<Mark[]>([])
  const linesRef = useRef<TranscriptLine[]>([])
  const speakerRef = useRef<SpeakerId | 'unknown'>('unknown')
  const speakerNamesRef = useRef(speakerNames)
  speakerNamesRef.current = speakerNames
  const elapsedRef = useRef(0)
  const recordingRef = useRef(false)
  const modeRef = useRef(mode)
  modeRef.current = mode
  const partialRef = useRef('')
  // 分片串行发送：旧实现每 42ms 就并发发一次 HTTP，服务端多线程乱序写同一个流，
  // 字词会被打乱——这是"识别糟糕"最主要的原因。这里改成攒 0.3s 一片、严格串行。
  const queueRef = useRef<Int16Array[]>([])
  const sendingRef = useRef(false)
  const lastPushAt = useRef(0)
  const sessionRef = useRef('')
  const pausedRef = useRef(false)
  const stoppingRef = useRef(false)
  // 已送去识别（或引擎没就绪时跳过）的采样数：除以 16000 就是录音时间轴（秒），暂停期间不增长
  const sentSamplesRef = useRef(0)
  // 引擎是否已确认能识别。没就绪时音频照常录，只是不送识别；就绪后从当前位置开始转写。
  const engineReadyRef = useRef(false)
  const mimeRef = useRef('')
  const draftTimerRef = useRef(0)
  // 达到时长上限只处理一次，避免 200ms 定时器反复触发保存
  const limitHandledRef = useRef(false)
  // 草稿写入节流：内容没变就不重抄；音频几十上百 MB，最多每分钟带一次
  const lastDraftSigRef = useRef('')
  const lastDraftAudioAtRef = useRef(0)
  const draftBlobRef = useRef<Blob | undefined>(undefined)
  const audioRef = useRef<HTMLAudioElement>(null)
  /* ── 逐句回放 ──
     播放时按当前时间点亮对应那一句，并且跟着往下滚。
     用户自己往上翻看前面的内容时不能被强行拽回去，所以滚轮一动就暂停跟随 4 秒。 */
  const [activeLine, setActiveLine] = useState(-1)
  const linesListRef = useRef<HTMLOListElement>(null)
  const followRef = useRef(true)
  const followTimer = useRef(0)
  // 程序滚动也会触发 scroll 事件，用时间戳把这两种区分开
  const programScrollAt = useRef(0)
  useEffect(() => () => window.clearTimeout(followTimer.current), [])
  // 实时字幕的跟随是另一块滚动区：用户往上翻历史时不能被新 partial 拽回底部。
  const liveFollowRef = useRef(true)
  const liveFollowTimer = useRef(0)
  const liveProgramScrollAt = useRef(0)
  useEffect(() => () => window.clearTimeout(liveFollowTimer.current), [])
  const [audioUrl, setAudioUrlState] = useState('')
  const audioUrlRef = useRef('')
  const blobUrlsRef = useRef<Set<string>>(new Set())
  const createTrackedUrl = useCallback((blob: Blob) => {
    const url = URL.createObjectURL(blob)
    blobUrlsRef.current.add(url)
    return url
  }, [])
  const setAudioUrl = useCallback((url: string) => {
    const old = audioUrlRef.current
    audioUrlRef.current = url
    setAudioUrlState(url)
    // 等新 src 挂到 <audio> 后再 revoke 旧的，避免切换瞬间播放器读到已释放的 URL。
    if (old && old !== url) window.setTimeout(() => { URL.revokeObjectURL(old); blobUrlsRef.current.delete(old) }, 1000)
  }, [])
  /* ── 悬浮字幕 ──
     默认关：不是每个教室都希望屏幕上多一块东西，第一次用由用户自己打开。
     开关状态记在本机，下次录音沿用；关掉时立刻收窗口，不等到录音结束。 */
  const [subtitleOn, setSubtitleOn] = useState(false)
  const subtitleOnRef = useRef(false)
  subtitleOnRef.current = subtitleOn
  const subtitleReady = subtitleSupported()
  // 安卓没有「显示在其他应用上层」授权时点不开，需要先跳设置页
  const overlayNeedsPermission = () => subtitleReady && !overlayPermissionGranted()
  // 原生悬浮窗被用户✕关掉时回传这里，把前端开关同步复位（录音不受影响）
  useEffect(() => {
    ;(window as unknown as { __zlkSubtitleClosed?: () => void }).__zlkSubtitleClosed = () => {
      subtitleOnRef.current = false
      setSubtitleOn(false)
    }
    return () => { delete (window as unknown as { __zlkSubtitleClosed?: () => void }).__zlkSubtitleClosed }
  }, [])

  const load = useCallback(async () => {
    const rows = await getAll<Recording>('recordings')
    setRecordings(rows.sort((a, b) => b.createdAt - a.createdAt))
  }, [])
  // StrictMode 会把 effect 跑两遍；两遍都读同一批草稿会各建一条正式录音，变成双份。
  // 只认本组件第一次挂载的那一遍。
  const recoveredDrafts = useRef(false)

  // 从「我的复习」点某条录音跳进来：直接展开那一条并滚到中间，别让用户自己再找一遍
  const onInitialOpenRef = useRef(onInitialOpen)
  onInitialOpenRef.current = onInitialOpen
  useEffect(() => {
    if (!initialOpenId) return
    const target = recordings.find(item => item.id === initialOpenId)
    if (!target) return
    // 从「我的复习」跳进来也要把标题/文稿/音频装进草稿，否则详情是空的，AI 整理拿不到文稿
    if (target.speakerNames && Object.keys(target.speakerNames).length) setSpeakerNames(target.speakerNames)
    setAiOpen(false)
    setOpenId(target.id)
    setDraftTitle(target.title)
    const names = target.speakerNames && Object.keys(target.speakerNames).length ? target.speakerNames : loadSpeakerNames()
    const fromLines = target.lines?.length ? renderTranscript(target.lines, names) : ''
    setDraftTranscript((fromLines || target.transcript || '').trim())
    setAudioDuration(null)
    void getRecordingAudio(target.id).catch(() => undefined).then(blob => setAudioUrl(blob ? createTrackedUrl(blob) : ''))
    const timer = window.setTimeout(() => {
      document.querySelector(`[data-rec-id="${initialOpenId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      // 滚到位后再通知父层清掉 id，避免父层立刻重渲染把这次滚动定时器清掉
      onInitialOpenRef.current?.()
    }, 150)
    return () => window.clearTimeout(timer)
  }, [initialOpenId, recordings, createTrackedUrl, setAudioUrl])

  /** 麦克风真实状态：checkSelfPermission + AppOps，系统隐私开关关了也按未允许算 */
  const readMicPermission = useCallback((): ReadyStatus['mic'] => {
    const power = (window as { ZlkPower?: { recordPermission?: () => string } }).ZlkPower
    if (!power?.recordPermission) return 'unknown'
    return power.recordPermission() === '1' ? 'ok' : 'denied'
  }, [])

  /** 当前这台机器还有哪些前置项没弄好：给检查清单用 */
  const readReady = useCallback((): ReadyStatus => {
    if (!isAndroid) return { mic: 'none', battery: 'none', notify: 'none', model: 'none' }
    const power = (window as {
      ZlkPower?: { recordPermission?: () => string; batteryIgnored?: () => string; notificationsEnabled?: () => string }
    }).ZlkPower
    return {
      mic: readMicPermission(),
      battery: power?.batteryIgnored ? (power.batteryIgnored() === '1' ? 'ok' : 'off') : 'unknown',
      notify: power?.notificationsEnabled ? (power.notificationsEnabled() === '1' ? 'ok' : 'off') : 'unknown',
      model: nativeAsrHasModelDownloader() ? (nativeAsrModelInstalled() ? 'ok' : 'missing') : 'none',
    }
  }, [isAndroid, readMicPermission])

  const refreshReady = useCallback(() => {
    const status = readReady()
    setMicPerm(status.mic === 'ok' ? 'ok' : status.mic === 'denied' ? 'denied' : 'unknown')
    setReady(current => current ? status : current)
  }, [readReady])
  const readyOpen = ready !== null

  // 清单开着时用户去系统里改设置，回来要自动打勾：切前台刷新一次，同时慢轮询兜底（B063）
  useEffect(() => {
    if (!readyOpen) return
    let disposed = false
    let timer = 0
    const onVisible = () => { if (document.visibilityState === 'visible') { refreshReady(); schedule(1200) } }
    const schedule = (delay: number) => {
      if (disposed) return
      window.clearTimeout(timer)
      timer = window.setTimeout(tick, delay)
    }
    const tick = () => {
      if (disposed) return
      if (document.visibilityState === 'visible') refreshReady()
      schedule(1200)
    }
    document.addEventListener('visibilitychange', onVisible)
    schedule(1200)
    return () => { disposed = true; document.removeEventListener('visibilitychange', onVisible); window.clearTimeout(timer) }
  }, [readyOpen, refreshReady])

  // 麦克风/通知权限结果回到页面立刻同步，避免清单里显示成旧状态（明明没允许却打勾）
  useEffect(() => {
    if (!isAndroid) return
    const sync = () => refreshReady()
    sync()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    const host = window as unknown as { __zlkPowerChanged?: () => void }
    const previous = host.__zlkPowerChanged
    host.__zlkPowerChanged = sync
    return () => {
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', sync)
      if (host.__zlkPowerChanged === sync) {
        if (previous) host.__zlkPowerChanged = previous
        else delete host.__zlkPowerChanged
      }
    }
  }, [isAndroid, refreshReady])

  const applyEngine = useCallback((status: EngineStatus | null) => {
    setEngine(status)
    engineReadyRef.current = Boolean(status && status.ok && status.asr)
  }, [])

  const refreshEngine = useCallback(async () => {
    setStatusLoading(true)
    try {
      applyEngine(await getEngineStatus())
    } catch {
      // 引擎 sidecar（385MB onefile）解压可能慢于应用启动，首次检测失败属正常，
      // 顶部状态会显示「引擎未就绪」，不占用错误提示栏。
      applyEngine(null)
    } finally { setStatusLoading(false) }
  }, [applyEngine])

  // B075：拆成 3 个独立 effect，录音列表加载 / 草稿恢复 / 桌面引擎探测互不重启
  useEffect(() => {
    void load().catch(e => setError(String(e)))
  }, [load])

  useEffect(() => {
    // 崩溃/断电留下的草稿一律直接补成正式录音，不再问「恢复还是丢弃」——录音本来就不该丢
    if (recoveredDrafts.current) return
    recoveredDrafts.current = true
    void getAll<RecordingDraft>('recorder-drafts')
      .then(async rows => {
        if (!rows.length) return
        const sorted = [...rows].sort((a, b) => b.savedAt - a.savedAt)
        let recovered = 0
        for (const item of sorted) {
          try {
            const stamp = new Date(item.startedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
            const record: Recording = {
              id: newId('rec'), title: `${MODE_LABEL[item.mode as RecordMode] ?? '录音'} ${stamp}`,
              createdAt: item.startedAt, durationMs: draftDurationMs(item.elapsedMs, item.lines), blob: item.blob, marks: item.marks,
              transcript: renderTranscript(item.lines, speakerNamesRef.current), lines: item.lines,
            }
            await putRecording(record)
            await remove('recorder-drafts', item.id)
            recovered += 1
          } catch { /* 单份失败不影响其它份，草稿留着下次再试 */ }
        }
        if (recovered) { await load(); setHint(`已自动找回 ${recovered} 条没存完的录音`) }
      })
      .catch(() => undefined)
  }, [load])

  useEffect(() => {
    // 安卓没有 sidecar，探测 127.0.0.1:39743 只会白等 60 秒
    if (isAndroid) return
    void refreshEngine()
    // sidecar 首次解压较慢，前 60 秒每 5 秒重试一次直到引擎就绪
    let tries = 0
    const timer = window.setInterval(() => {
      tries += 1
      if (tries > 12 || engineReadyRef.current) {
        window.clearInterval(timer)
        // 一分钟还没起来：只在页面里提示，不自动弹下载窗打断用户（B064）
        if (!engineReadyRef.current) setHint('引擎未就绪')
        return
      }
      void getEngineStatus().then(status => { if (status.ok && status.asr) applyEngine(status) }).catch(() => undefined)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [refreshEngine, applyEngine, isAndroid])
  useEffect(() => () => {
    for (const url of blobUrlsRef.current) URL.revokeObjectURL(url)
    blobUrlsRef.current.clear()
    audioUrlRef.current = ''
  }, [])

  // 提示条至少留 5 秒再收，避免一闪而过（B098）
  useEffect(() => {
    if (!hint) return
    const timer = window.setTimeout(() => setHint(''), 5000)
    return () => window.clearTimeout(timer)
  }, [hint])

  // 安卓模型下载：进度和结果直接回传到就绪清单/录音页；下载在原生线程里后台继续
  useEffect(() => {
    if (!isAndroid) return
    return subscribeNativeModel(event => {
      if (event.type !== 'model') return
      if (event.state === 'downloading') {
        const total = event.total || 0
        updateModelDl({ phase: 'downloading', percent: total ? Math.min(99, Math.round((event.received ?? 0) * 100 / total)) : 0, message: '' })
      } else if (event.state === 'ready') {
        updateModelDl({ phase: 'idle', percent: 0, message: '' })
        setNativeState(nativeAsrAvailable() ? 'ready' : 'missing')
        refreshReady()
        setHint('语音模型已就绪，可以开始录音')
        if (nativeAsrAvailable()) { try { warmupNativeAsr() } catch { /* 预热失败下次起录还会再试 */ } }
      } else if (event.state === 'failed') {
        const message = event.message || '下载失败'
        updateModelDl({ phase: 'error', percent: 0, message })
        setHint(`语音模型下载失败：${message}`)
        refreshReady()
      }
    })
  }, [isAndroid, refreshReady, updateModelDl])

  // 退页/切回前台时向原生查一次：后台下载还在跑就接着显示进度，不重复起线程
  useEffect(() => {
    if (!isAndroid) return
    const sync = () => {
      if (!nativeAsrHasModelDownloader()) return
      const status = nativeAsrDownloadStatus()
      if (status.downloading) {
        const percent = status.total ? Math.min(99, Math.round(status.received * 100 / status.total)) : modelDlRef.current.percent
        updateModelDl({ phase: 'downloading', percent, message: '' })
      } else if (status.installed && modelDlRef.current.phase === 'downloading') {
        updateModelDl({ phase: 'idle', percent: 0, message: '' })
        setNativeState(nativeAsrAvailable() ? 'ready' : 'missing')
        setHint('语音模型已就绪，可以开始录音')
        refreshReady()
      }
    }
    sync()
    const onVisible = () => { if (document.visibilityState === 'visible') sync() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [isAndroid, refreshReady, updateModelDl])

  const startModelDownload = useCallback(async () => {
    const nativeNow = nativeAsrDownloadStatus()
    if (nativeNow.downloading) {
      const percent = nativeNow.total ? Math.min(99, Math.round(nativeNow.received * 100 / nativeNow.total)) : modelDlRef.current.percent
      updateModelDl({ phase: 'downloading', percent, message: '' })
      return
    }
    if (modelDlRef.current.phase === 'downloading') return
    updateModelDl({ phase: 'downloading', percent: 0, message: '' })
    const entry = await androidAsrPackage()
    if (!entry) {
      const message = '模型清单没拉到，检查网络再试'
      updateModelDl({ phase: 'error', percent: 0, message })
      setHint(`语音模型下载失败：${message}`)
      return
    }
    if (nativeAsrModelInstalled()) {
      updateModelDl({ phase: 'idle', percent: 0, message: '' })
      setNativeState(nativeAsrAvailable() ? 'ready' : 'missing')
      refreshReady()
      return
    }
    if (!downloadNativeAsrModel(entry.urls, entry.size)) {
      const message = '这个安装包没有下载桥'
      updateModelDl({ phase: 'error', percent: 0, message })
      setHint(`语音模型下载失败：${message}`)
    }
  }, [refreshReady, updateModelDl])

  // 录音中引擎还没就绪：每 5 秒再探一次（最多 3 分钟），一就绪就从当前位置开始转写
  useEffect(() => {
    if (!recording || isAndroid || engineReadyRef.current) return
    let tries = 0
    const timer = window.setInterval(() => {
      tries += 1
      if (tries > 36 || engineReadyRef.current) { window.clearInterval(timer); return }
      void getEngineStatus().then(status => {
        if (status.ok && status.asr) {
          applyEngine(status)
          setHint('引擎已就绪')
        }
      }).catch(() => undefined)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [recording, isAndroid, applyEngine])

  /** 引擎定稿的句子上屏：时间戳取句首，点它能跳回这句话刚开始的位置。 */
  const appendSegments = useCallback((segments: AsrSegment[], fallbackStartSeconds: number) => {
    const added: TranscriptLine[] = []
    for (const item of segments) {
      const text = withTailPunctuation(item.text)
      if (!text.trim()) continue
      // 引擎偶尔会把同一句回吐两次，相邻完全重复的直接丢掉
      const previous = added[added.length - 1] ?? linesRef.current[linesRef.current.length - 1]
      if (previous && dedupeKey(previous.text) === dedupeKey(text)) continue
      const speaker = isSpeakerId(item.speaker) ? item.speaker : 'unknown'
      const offsetMs = Math.round((typeof item.start === 'number' && item.start >= 0 ? item.start : fallbackStartSeconds) * 1000)
      const endMs = typeof item.end === 'number' ? Math.round(item.end * 1000) : undefined
      added.push(newTranscriptLine(speaker, text, offsetMs, true, endMs))
    }
    if (!added.length) return
    linesRef.current = [...linesRef.current, ...added]
    setLines(linesRef.current)
  }, [])

  const setPartialText = useCallback((text: string) => {
    partialRef.current = text
    setPartial(text)
    if (!subtitleOnRef.current) return
    const last = linesRef.current[linesRef.current.length - 1]
    if (text) {
      void pushSubtitleLine({ prev: last?.text ?? '', text, done: false })
    } else if (last) {
      // 这一句刚定稿：把定稿原文留在悬浮窗上，等下一句起头再替换，避免每次定稿都闪一下空屏
      void pushSubtitleLine({ prev: '', text: last.text, done: true })
    }
  }, [])

  // 实时分片：攒约 0.3 秒（16k 下约 5000 点）送一次，串行发送保证顺序；识别结果立即上屏。
  const flushQueue = useCallback(() => {
    if (sendingRef.current) return
    const pending = queueRef.current
    if (!pending.length) return
    queueRef.current = []
    const total = pending.reduce((sum, item) => sum + item.length, 0)
    if (!total) return
    const merged = new Int16Array(total)
    let cursor = 0
    for (const item of pending) { merged.set(item, cursor); cursor += item.length }
    const t = sentSamplesRef.current / 16000
    sentSamplesRef.current += total
    // 引擎没就绪：音频照常录进文件，只是这一段不识别；时间轴继续走，之后的句子时间才对
    if (!engineReadyRef.current) return
    sendingRef.current = true
    void acceptAudio(merged, sessionRef.current, t).then(result => {
      appendSegments(result.text, t + total / 16000)
      setPartialText(result.partial || '')
    }).catch(() => {
      // 引擎中途没了：别卡住录音。标记未就绪，等它被重新拉起（看护进程只在主程序重启时才会拉）
      engineReadyRef.current = false
      setEngine(null)
      setHint('引擎中断了，音频还在录')
    }).finally(() => {
      sendingRef.current = false
      // 期间又攒了新分片，继续发（永远只有一条请求在飞）
      if (queueRef.current.length) flushQueue()
    })
  }, [appendSegments, setPartialText])

  /** 等队列里和在飞的请求都处理完（有超时），再往下走。 */
  const drainQueue = useCallback((timeoutMs: number) => new Promise<void>(resolve => {
    const started = Date.now()
    const tick = () => {
      flushQueue()
      if ((!sendingRef.current && !queueRef.current.length) || Date.now() - started > timeoutMs) { resolve(); return }
      window.setTimeout(tick, 40)
    }
    tick()
  }), [flushQueue])

  /** 把还含在嘴里的半句立刻定稿（暂停/结束时用）。引擎已经没了就把屏上的半句当定稿留下，不丢字。 */
  const finalizeTail = useCallback(async () => {
    if (!engineReadyRef.current) return
    const fallback = sentSamplesRef.current / 16000
    try {
      const tail = await flushAsr(sessionRef.current)
      appendSegments(tail.text, fallback)
      setPartialText('')
    } catch {
      const leftover = withTailPunctuation(partialRef.current)
      if (leftover) appendSegments([{ text: leftover, start: fallback }], fallback)
      setPartialText('')
    }
  }, [appendSegments, setPartialText])

  const pushAudio = useCallback((pcm: Int16Array) => {
    queueRef.current.push(pcm)
    // 引擎挂了/网络断时不能无界攒音频：超过约 36 秒的待发分片就丢最旧的，
    // 内存不涨，已录的音频文件本身不受影响。
    if (queueRef.current.length > 120) queueRef.current.splice(0, queueRef.current.length - 120)
    const now = Date.now()
    if (now - lastPushAt.current >= 300) { lastPushAt.current = now; flushQueue() }
  }, [flushQueue])

  /** 安卓：系统/本机识别回吐的整句上屏。没有声纹就不写说话人，宁可不标也不编。 */
  const appendTranscript = useCallback((text: string, offsetMs: number) => {
    const last = linesRef.current[linesRef.current.length - 1]
    if (last && last.text === text) return
    speakerRef.current = 'unknown'
    linesRef.current = [...linesRef.current, newTranscriptLine('unknown', text, offsetMs, true)]
    setLines(linesRef.current)
  }, [])

  /** 起录失败（没麦克风权限 / 麦克风打不开）：把录音态整个退回去。
   *  以前只塞一句提示就完事，recording 还是 true —— 界面一边喊「正在转写」一边计时空跑，
   *  点停止还要盲等 30 秒原生音频，最后存一条空录音。 */
  const abortStart = useCallback((message: string, isError = false) => {
    recordingRef.current = false
    stoppingRef.current = false
    pausedRef.current = false
    nativeSessionRef.current = false
    awaitNativeAudio.current = false
    window.clearTimeout(nativeAudioTimer.current)
    window.clearInterval(draftTimerRef.current)
    setRecording(false)
    setStopping(false)
    setPaused(false)
    setElapsed(0)
    elapsedRef.current = 0
    setPartialText('')
    if (isError) { setError(message); setHint('') } else { setHint(message); setError('') }
  }, [setPartialText])

  const handleNativeEvent = useCallback((event: NativeAsrEvent) => {
    if (event.type === 'partial') { setPartialText(event.text); return }
    if (event.type === 'engine') {
      setEngineState(event.state)
      if (event.state === 'loading') {
        engineHintRef.current = true
        if (recordingRef.current) setHint('本机识别模型加载中，声音已经在录')
      }
      // 只清自己放上去的那句，别把「已保存」之类的提示顺手擦掉
      if (event.state === 'ready' && engineHintRef.current) { engineHintRef.current = false; setHint('') }
      return
    }
    if (event.type === 'audio') {
      if (!awaitNativeAudio.current) return
      awaitNativeAudio.current = false
      window.clearTimeout(nativeAudioTimer.current)
      void readNativeAudio(event.path, event.size, event.mime)
        .then(blob => saveRecordingRef.current(blob, event.pcmPath))
        .catch(() => saveRecordingRef.current(undefined, event.pcmPath))
      return
    }
    if (event.type === 'final') {
      setPartialText('')
      const text = withTailPunctuation(event.text)
      if (text) appendTranscript(text, Math.max(0, Date.now() - startedAt.current - pausedTotal.current))
      nativeAudioFailures.current = 0
      return
    }
    if (event.type === 'state') {
      if (event.listening) setNativeState('listening')
      return
    }
    if (event.type === 'permission-needed') {
      // 原生此刻还没开麦，先把界面退回去，别让计时器空跑
      awaitingPermissionRef.current = true
      abortStart('需要麦克风权限，授权后自动开始')
      return
    }
    if (event.type === 'permission') {
      if (!event.granted) {
        awaitingPermissionRef.current = false
        setNativeState('denied')
        abortStart('没有麦克风权限，去系统设置打开', true)
        return
      }
      setNativeState('ready')
      if (awaitingPermissionRef.current) {
        awaitingPermissionRef.current = false
        void startRef.current()
      }
      return
    }
    if (event.type !== 'error') return
    // 安卓 SpeechRecognizer 错误码：NETWORK_TIMEOUT 1 / NETWORK 2 / AUDIO 3 / SERVER 4 / CLIENT 5 / NO_MATCH 6 / SPEECH_TIMEOUT 7
    if (event.code === 7 || event.code === 6) { setHint('没听到声音'); return }
    if (event.code === 1 || event.code === 2) { setHint('系统语音识别要联网，这轮只留文稿'); return }
    if (event.code === 20 || event.code === 21) { audioOnlyRef.current = true; setNativeState('unavailable'); setHint('本机识别没起来，这轮只存录音'); return }
    if (event.code === 22) { setError(modeRef.current === 'device' ? '内录打不开，可以换「课堂录音」用麦克风' : '麦克风打不开'); return }
    if (event.code === 24) { setError('还没拿到内录授权'); return }
    if (event.code === 25) { setHint('这个 App 禁止内录，换「课堂录音」'); return }
    if (event.code === 26) { setHint('系统收回了内录授权，本轮到此为止'); return }
    if (event.code === 27) {
      // 麦克风没给：给准确路径，不再弹第二个窗
      abortStart('', false)
      setError('麦克风未允许：设置 → 应用 → 资料哭 → 权限 → 麦克风')
      return
    }
    if (event.code === 3 || event.code === 5) {
      nativeAudioFailures.current += 1
      if (nativeAudioFailures.current >= 2) {
        audioOnlyRef.current = true
        setNativeState('unavailable')
        setHint('语音识别用不了，这轮只存录音')
        stopNativeAsr()
      }
      return
    }
    setError(event.message)
  }, [appendTranscript, setPartialText, abortStart])

  useEffect(() => { nativeEventHandlerRef.current = handleNativeEvent }, [handleNativeEvent])
  // 订阅必须与「模型到没到位」解耦：模型下完那一刻没有再挂一次订阅的话，后面识别结果一个字都收不到
  useEffect(() => {
    if (!isAndroid || !hasNativeAsrBridge()) return
    // 用 ref 转一层：回调每次渲染都在换新，直接依赖它会导致反复退订/重订，
    // 正好错过「最终结果」这类只发一次的事件
    const unsubscribe = subscribeNativeAsr(event => nativeEventHandlerRef.current(event))
    return () => { unsubscribe(); cancelNativeAsr() }
  }, [isAndroid])

  // 安卓：模型到没到位，只决定状态与预热，不拦订阅
  // 1.8.2 录音器常驻 App：没停在录音页时不做状态探测/预热，避免一启动就把模型读进内存
  useEffect(() => {
    if (!isAndroid || !active) return
    if (!hasNativeAsrBridge()) { setNativeState('missing'); return }
    // 1.0.100 空壳：模型没下时只把状态记成「缺」，等用户点「开始录音」再问要不要下，不提前弹窗
    if (nativeAsrHasModelDownloader() && !nativeAsrModelInstalled()) { setNativeState('missing'); return }
    if (!nativeAsrAvailable()) { setNativeState('missing'); return }
    setEngineLabel(nativeAsrEngineName())
    setNativeState('ready')
    // 进页面就把模型读进内存：之前要等点「开始」才加载，开头十几秒一个字都不出
    warmupNativeAsr()
  }, [isAndroid, active])

  // 离开录音页时把系统悬浮窗一起收掉，否则它会一直贴在桌面或别的应用上面
  useEffect(() => {
    return () => {
      if (subtitleOnRef.current) {
        subtitleOnRef.current = false
        void setSubtitleVisible(false)
      }
    }
  }, [])

  // 录音中按安卓返回键：不能直接把页面退掉，MediaRecorder 还在跑，录音会丢。
  // 1.8.2 起录音器常驻：在录音页按返回 = 整屏转写收成底部小条（录音继续），没接 onMinimize 才退回旧提示
  const minimizeRef = useRef(onMinimize)
  minimizeRef.current = onMinimize
  useEffect(() => {
    if (!recording) return
    const handler = (event: Event) => {
      event.preventDefault()
      if (minimizeRef.current) minimizeRef.current()
      else setHint('录音中，先点「结束」保存再离开')
    }
    window.addEventListener('library-back', handler)
    return () => window.removeEventListener('library-back', handler)
  }, [recording])

  useEffect(() => {
    if (!recording || paused) return
    const timer = window.setInterval(() => {
      elapsedRef.current = Date.now() - startedAt.current - pausedTotal.current
      setElapsed(elapsedRef.current)
      const limit = RECORD_MODES.find(item => item.id === modeRef.current)?.maxHours ?? 5
      if (elapsedRef.current >= limit * 3600_000 && !limitHandledRef.current) {
        // 落库失败时 recording 还是 true，不加闸门这个 200ms 定时器会每 200ms 重触发一次保存
        limitHandledRef.current = true
        setHint(`已达到本场景最长 ${limit} 小时，自动结束并保存`)
        stopRef.current()
      }
    }, 200)
    return () => window.clearInterval(timer)
  }, [recording, paused])

  // 录音中定期落草稿：正常结束时删掉；只有崩溃/断电/强杀它才会留下来
  useEffect(() => {
    if (!recording) return
    lastDraftSigRef.current = ''
    lastDraftAudioAtRef.current = 0
    draftBlobRef.current = undefined
    draftTimerRef.current = window.setInterval(() => {
      if (!recordingRef.current) return
      const chunks = chunksRef.current
      // 暂停期间内容不变，原来也照样每 20 秒把整份文稿重抄一遍
      const signature = [
        linesRef.current.map(line => `${line.offsetMs}:${line.text}`).join('\n'),
        marksRef.current.map(mark => `${mark.offsetMs}:${mark.label ?? ''}`).join(','),
        chunks.length,
        partialRef.current,
      ].join('|')
      if (signature === lastDraftSigRef.current) return
      lastDraftSigRef.current = signature
      // 文字每轮都存；音频整份重写会周期性卡顿，最多每分钟带一次（恢复提示已说明可能缺最后几十秒）
      const now = Date.now()
      if (chunks.length && now - lastDraftAudioAtRef.current >= 60000) {
        draftBlobRef.current = new Blob(chunks, { type: recorderRef.current?.mimeType || mimeRef.current || 'audio/webm' })
        lastDraftAudioAtRef.current = now
      }
      const entry: RecordingDraft = {
        id: `draft-${startedAt.current}`, mode: modeRef.current, startedAt: startedAt.current, elapsedMs: Math.max(0, elapsedRef.current), savedAt: now,
        marks: marksRef.current,
        lines: linesRef.current.map(line => ({ speaker: line.speaker, text: line.text, offsetMs: line.offsetMs, endMs: line.endMs })),
        blob: draftBlobRef.current,
      }
      void put('recorder-drafts', entry).catch(() => undefined)
    }, DRAFT_INTERVAL_MS)
    return () => window.clearInterval(draftTimerRef.current)
  }, [recording])

  // 新句子上屏后自动滚到底：用户看的是最新一句，不需要手动拖
  useEffect(() => {
    if (!recording || !liveFollowRef.current) return
    const box = transcriptEndRef.current
    if (box) {
      liveProgramScrollAt.current = Date.now()
      box.scrollTop = box.scrollHeight
    }
  }, [recording, lines, partial])

  const resetAfterSave = useCallback((record: Recording) => {
    linesRef.current = []; setLines([])
    marksRef.current = []; setMarkCount(0)
    setPartialText('')
    setElapsed(0); elapsedRef.current = 0
    recordingRef.current = false
    stoppingRef.current = false
    nativeSessionRef.current = false
    setStopping(false)
    setRecording(false)
    setPaused(false)
    setOpenId(record.id)
    setDraftTitle(record.title); setDraftTranscript(transcriptTextOf(record))
    // 详情里的播放器要立刻能放：以前这里没给 src，播放器一直是 0:00/0:00
    setAudioDuration(null)
    setAudioUrl(record.blob ? createTrackedUrl(record.blob) : '')
    setHint('已保存到录音记录')
    window.clearInterval(draftTimerRef.current)
    // 只删本次会话自己写的那份。上次崩溃留下的草稿 id 不同，得留着——下次启动会自动补成正式记录。
    const ownDraftId = `draft-${startedAt.current}`
    void remove('recorder-drafts', ownDraftId).catch(() => undefined)
    draftBlobRef.current = undefined
  }, [setPartialText, setAudioUrl, createTrackedUrl])

  /** 落库。只用 ref 里的数据，保证在录音开始时注册的 onstop 回调拿到的也是最新状态。 */
  const commitRecording = useCallback(async (record: Recording) => {
    try {
      await putRecording(record)
      pendingSaveRef.current = null
      setSaveFailed(false)
      setError('')
      await load()
      resetAfterSave(record)
      window.requestAnimationFrame(() => {
        document.querySelector('.recorder-item.active .recorder-detail')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      })
    } catch (e) {
      // 存不进去时不能把界面锁在「正在保存」：留住这条录音，允许原地重试（A03）
      pendingSaveRef.current = record
      stoppingRef.current = false
      setStopping(false)
      setSaveFailed(true)
      setError(`保存失败（${e instanceof Error ? e.message : '未知原因'}），点「重试保存」`)
    }
  }, [load, resetAfterSave])

  const saveRecording = useCallback((blob: Blob | undefined, pcmPath?: string) => {
    const now = Date.now()
    const lines = linesRef.current
    const names = speakerNamesRef.current
    const transcript = renderTranscript(lines, names)
    const stamp = new Date(now).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    const record: Recording = {
      id: newId('rec'), title: `${MODE_LABEL[modeRef.current]} ${stamp}`,
      createdAt: now, durationMs: Math.max(0, now - startedAt.current - pausedTotal.current),
      blob: blob && blob.size ? blob : undefined, marks: marksRef.current, transcript,
      lines: lines.map(line => ({ speaker: line.speaker, text: line.text, offsetMs: line.offsetMs, endMs: line.endMs })),
      speakerNames: Object.fromEntries(Object.entries(names).filter(([key]) => (SPEAKER_IDS as string[]).includes(key))),
      pcmPath: pcmPath || undefined,
    }
    void commitRecording(record)
  }, [commitRecording])
  saveRecordingRef.current = saveRecording

  /** 安卓：系统语音识别负责转写，MediaRecorder 尽力留一份音频；两者冲突时保录音。 */
  const startAndroid = async () => {
    setError(''); setHint('')
    // 模型还在后台下载：先别开录，明确告诉用户「正在下载中」
    if (!nativeAsrModelInstalled()) {
      const dl = nativeAsrDownloadStatus()
      if (dl.downloading || modelDlRef.current.phase === 'downloading') {
        const total = dl.total || 0
        const percent = modelDlRef.current.phase === 'downloading'
          ? modelDlRef.current.percent
          : total ? Math.min(99, Math.round(dl.received * 100 / total)) : 0
        if (dl.downloading && modelDlRef.current.phase !== 'downloading') {
          updateModelDl({ phase: 'downloading', percent, message: '' })
        }
        setHint(percent ? `正在下载中 ${percent}%` : '正在下载中…')
        return
      }
    }
    marksRef.current = []
    linesRef.current = []
    setMarkCount(0); setLines([]); setPartialText('')
    startedAt.current = Date.now()
    pausedTotal.current = 0
    elapsedRef.current = 0
    pausedRef.current = false
    nativeAudioFailures.current = 0
    audioOnlyRef.current = false
    setElapsed(0)
    speakerRef.current = 'unknown'
    if (!hasNativeAsrBridge()) { setError('手机版录音需要在安卓 App 内打开'); return }
    // 麦克风还没允许：别进原生流程（那会再弹系统框，用户看到的就是闪一下），直接告诉他在哪开
    const micPower = (window as { ZlkPower?: { recordPermission?: () => string } }).ZlkPower
    if (micPower?.recordPermission?.() === '0') {
      setError('麦克风未允许：设置 → 应用 → 资料哭 → 权限 → 麦克风')
      return
    }
    const wantSystem = mode === 'device'
    if (wantSystem && !nativeCaptureSupported()) {
      setError('这台手机不支持内录，得用 Android 10 以上')
      return
    }
    if (wantSystem && !nativeCaptureReady()) {
      setHint('要两个授权：屏幕录制 + 麦克风，两个都同意才能内录')
      if (!requestNativeCapture()) { setError('发起内录授权失败'); return }
      // 授权要经过「选应用 → 开始」两步，最多等 45 秒
      const deadline = Date.now() + 45000
      while (Date.now() < deadline && !nativeCaptureReady()) {
        await new Promise(resolve => setTimeout(resolve, 250))
      }
      if (!nativeCaptureReady()) { setError('没拿到内录授权，可以换「课堂录音」用麦克风'); return }
      setHint('')
    }
    if (!nativeAsrAvailable()) {
      audioOnlyRef.current = true
      setNativeState('missing')
      setHint('没下模型，只保存音频；停录后可下载')
    } else if (startNativeAsr(wantSystem)) {
      nativeSessionRef.current = true
      setNativeState('listening')
    } else {
      audioOnlyRef.current = true
      setHint('语音识别没起来，本轮只存录音')
    }
    recordingRef.current = true
    setRecording(true)
    setPaused(false)
    // 系统语音引擎已经在用麦克风，再开 MediaRecorder 必然抢不到——「麦克风被占用」就是这么来的。
    // 转写优先：有原生识别时不重复抢麦；只有没有识别服务时才退回纯音频录制。
    if (!audioOnlyRef.current) {
      // 本机离线引擎一边识别一边录 m4a；只有退回系统识别时才有「不保存音频」这个限制
      setHint(nativeAsrCanPause() ? '' : '系统语音识别这一轮不保存音频')
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { setHint('这台设备录不了音，只能留文稿'); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      chunksRef.current = []
      const recorder = new MediaRecorder(stream)
      recorder.ondataavailable = event => { if (event.data.size) chunksRef.current.push(event.data) }
      recorder.onstop = () => {
        const blob = chunksRef.current.length ? new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' }) : undefined
        saveRecording(blob)
      }
      recorder.start(1000)
      recorderRef.current = recorder
    } catch (cause) {
      // 纯录音路径连麦克风都拿不到：既没文稿也没音频，别留一条空录音在列表里
      if (isMicBlocked(cause)) { abortStart('', false); setError('麦克风未允许：设置 → 应用 → 资料哭 → 权限 → 麦克风') } else abortStart(describeMicError(cause), true)
    }
  }

  const start = async () => {
    limitHandledRef.current = false
    if (isAndroid && !nativeAsrModelInstalled()) {
      const dl = nativeAsrDownloadStatus()
      if (dl.downloading || modelDlRef.current.phase === 'downloading') {
        const total = dl.total || 0
        const percent = modelDlRef.current.phase === 'downloading'
          ? modelDlRef.current.percent
          : total ? Math.min(99, Math.round(dl.received * 100 / total)) : 0
        if (dl.downloading && modelDlRef.current.phase !== 'downloading') {
          updateModelDl({ phase: 'downloading', percent, message: '' })
        }
        setError('')
        setHint(percent ? `正在下载中 ${percent}%` : '正在下载中…')
        return
      }
    }
    // 安卓第一次点：模型/麦克风没弄好先把清单说清；电池和通知只提醒，不拦开始录音
    if (isAndroid && !readyAckRef.current) {
      const status = readReady()
      const needs = status.mic !== 'ok' || status.model === 'missing'
      if (needs) { setReady(status); return }
      readyAckRef.current = true
    }
    if (isAndroid) { await startAndroid(); return }
    await startDesktop()
  }
  const startRef = useRef(start)
  startRef.current = start
  const recordingStateRef = useRef(recording)
  useEffect(() => { recordingStateRef.current = recording }, [recording])
  const lastAutoStartTokenRef = useRef(0)
  useEffect(() => {
    if (!autoStartToken || autoStartToken === lastAutoStartTokenRef.current) return
    lastAutoStartTokenRef.current = autoStartToken
    if (!recordingStateRef.current) void startRef.current()
  }, [autoStartToken])

  async function startDesktop() {
    setError(''); setHint('')
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('当前环境不支持录音'); return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (cause) {
      if (isMicBlocked(cause)) { setError('麦克风没开：Windows 设置 → 隐私 → 麦克风'); return }
      setError(describeMicError(cause))
      return
    }
    try {
      streamRef.current = stream
      chunksRef.current = []
      marksRef.current = []
      linesRef.current = []
      discardTakeRef.current = false
      setMarkCount(0); setLines([]); setPartialText('')
      const picked = pickAudioMime()
      mimeRef.current = picked.mime
      const recorder = picked.mime ? new MediaRecorder(stream, { mimeType: picked.mime }) : new MediaRecorder(stream)
      recorder.ondataavailable = event => { if (event.data.size) chunksRef.current.push(event.data) }
      recorder.onerror = () => setError('这条录音可能不完整')
      recorder.onstop = () => {
        if (discardTakeRef.current) { discardTakeRef.current = false; return }
        const blob = chunksRef.current.length ? new Blob(chunksRef.current, { type: recorder.mimeType || picked.mime || 'audio/webm' }) : undefined
        saveRecording(blob)
        // 释放引擎里这次会话的流；稍等一下让最后一批结果先回来
        const finishedSession = sessionRef.current
        if (asrResetTimer.current) window.clearTimeout(asrResetTimer.current)
        asrResetTimer.current = window.setTimeout(() => {
          asrResetTimer.current = null
          void resetAsr(finishedSession).catch(() => undefined)
        }, 1500)
      }
      recorder.start(1000)
      recorderRef.current = recorder

      const context = new AudioContext({ sampleRate: 16000, latencyHint: 'interactive' })
      await context.resume()
      // 让浏览器/WebView 内部完成 48k→16k 的高质量重采样；拿不到 16k 才走本地兜底重采样
      const sessionRate = context.sampleRate
      audioContextRef.current = context
      const source = context.createMediaStreamSource(stream)
      sourceRef.current = source
      // bufferSize 必须是 256~16384 之间的 2 的幂；1600 会被 WebView2 抛 IndexSizeError
      const processor = context.createScriptProcessor(2048, 1, 1)
      processorRef.current = processor
      processor.onaudioprocess = event => {
        if (pausedRef.current || stoppingRef.current) return
        const frame = event.inputBuffer.getChannelData(0)
        // 不做前端静音门限：实测同一带噪音频，直喂引擎字错率 4.35%，加门限反而 10%（叠字）；
        // 纯噪声/纯静音喂引擎 45 秒零幻觉，门限没有存在的必要
        const pcm = sessionRate === 16000 ? toPcm16(frame) : resampleTo16k(frame, sessionRate)
        pushAudio(pcm)
      }
      // 经静音 gain 连输出：ScriptProcessor 必须有下游才会触发 onaudioprocess，
      // 但直连 destination 会把麦克风声音回放出来造成啸叫。
      const silent = context.createGain()
      silent.gain.value = 0
      silentGainRef.current = silent
      source.connect(processor)
      processor.connect(silent)
      silent.connect(context.destination)

      startedAt.current = Date.now()
      pausedTotal.current = 0
      elapsedRef.current = 0
      speakerRef.current = 'unknown'
      queueRef.current = []
      sendingRef.current = false
      lastPushAt.current = 0
      sentSamplesRef.current = 0
      sessionRef.current = newSessionId()
      pausedRef.current = false
      stoppingRef.current = false
      recordingRef.current = true
      setElapsed(0)
      setRecording(true)
      setPaused(false)
      if (!engineReadyRef.current) setHint('引擎还没就绪，先录音频')
    } catch (cause) {
      // 走到这里时 recorder 可能已经 start 了：先把这一轮标成丢弃再停，
      // 不然 onstop 会拿一堆空 chunk 存一条幽灵录音进列表。
      discardTakeRef.current = true
      try { recorderRef.current?.stop() } catch { /* 已经停了就算了 */ }
      recorderRef.current = null
      stopAudioGraph()
      stream.getTracks().forEach(track => track.stop())
      streamRef.current = null
      recordingRef.current = false
      setRecording(false)
      setError(`录音启动失败：${String(cause)}`)
    }
  }

  const stopAudioGraph = () => {
    processorRef.current?.disconnect()
    sourceRef.current?.disconnect()
    silentGainRef.current?.disconnect()
    silentGainRef.current = null
    void audioContextRef.current?.close()
    processorRef.current = null
    sourceRef.current = null
    audioContextRef.current = null
  }

  /* 悬浮字幕开关。安卓首次要授权「显示在其他应用上层」，没授权就先跳系统设置页，
     回来再点一次即可；桌面直接开第二个置顶窗口，不需要任何授权。 */
  const toggleSubtitle = async () => {
    if (!subtitleReady) {
      setHint(isAndroid ? '这台手机不支持系统级悬浮窗' : '当前环境不支持悬浮字幕')
      return
    }
    if (!subtitleOn) {
      // 没在录就不建悬浮窗：空着一条「未在录音」贴在别人脸上，是纯打扰
      if (!recordingRef.current) {
        setHint('先点开始录音，再开字幕')
        return
      }
      if (overlayNeedsPermission()) {
        requestOverlayPermission()
        setHint('去设置里允许「显示在其他应用上层」，回来再点一次「字幕」')
        return
      }
      const opened = await setSubtitleVisible(true)
      if (!opened) {
        setHint('悬浮字幕没打开，录音不受影响')
        return
      }
      setSubtitleOn(true)
      subtitleOnRef.current = true
      void pushSubtitleState({ recording: recordingRef.current, engineReady: engineReadyRef.current || nativeState === 'listening' })
      // 已经说了半句才打开：立刻把当前进度补上，不用等下一句
      const last = linesRef.current[linesRef.current.length - 1]
      if (last || partialRef.current) {
        void pushSubtitleLine({
          prev: '',
          text: partialRef.current || last?.text || '',
          done: !partialRef.current,
        })
      }
      return
    }
    setSubtitleOn(false)
    subtitleOnRef.current = false
    void setSubtitleVisible(false)
  }

  const pause = () => {
    if (stoppingRef.current) return
    if (isAndroid) {
      if (paused) {
        if (!audioOnlyRef.current) {
          if (nativeAsrCanPause()) { resumeNativeAsr() } else { startNativeAsr() }
          setNativeState('listening')
        }
        recorderRef.current?.resume()
        pausedRef.current = false
        pausedTotal.current += Date.now() - pausedAt.current
        setPaused(false)
      } else {
        if (nativeAsrCanPause()) { pauseNativeAsr() } else { stopNativeAsr() }
        setNativeState('ready')
        recorderRef.current?.pause()
        pausedRef.current = true
        pausedAt.current = Date.now()
        setPaused(true)
      }
      return
    }
    const recorder = recorderRef.current
    if (!recorder) return
    if (paused) {
      recorder.resume()
      pausedRef.current = false
      pausedTotal.current += Date.now() - pausedAt.current
      lastPushAt.current = 0
      setPaused(false)
      return
    }
    // 先停采集，再把嘴里的半句立刻定稿：否则恢复后同一条流被静音打断，会出现"生产者者"这种叠字，
    // 而且暂停前最后一句要等到恢复后才出来
    pausedRef.current = true
    recorder.pause()
    pausedAt.current = Date.now()
    setPaused(true)
    void drainQueue(1500).then(finalizeTail).catch(() => undefined)
  }

  const stop = () => {
    if (stoppingRef.current) return
    // 停录就把字幕顺手收掉，别让「未在录音」继续贴在屏幕上
    if (subtitleOnRef.current) {
      setSubtitleOn(false)
      subtitleOnRef.current = false
      void setSubtitleVisible(false)
    }
    // 上一次没存进去：这一下就是重试保存，不再新起一条把音频丢掉（A03）
    if (pendingSaveRef.current) { void commitRecording(pendingSaveRef.current); return }
    if (isAndroid) {
      const recorder = recorderRef.current
      // 本机离线引擎：原生封好 m4a 后推 audio 事件，这里等它，别把录音丢了。
      // 必须确认本次原生会话真开起来了（nativeSessionRef），否则权限被拒时会在「正在保存」干等 30 秒。
      if (!recorder && !audioOnlyRef.current && nativeSessionRef.current && nativeAsrCanPause()) {
        stoppingRef.current = true
        setStopping(true)
        setHint('正在保存音频…')
        awaitNativeAudio.current = true
        window.clearTimeout(nativeAudioTimer.current)
        nativeAudioTimer.current = window.setTimeout(() => {
          if (!awaitNativeAudio.current) return
          awaitNativeAudio.current = false
          setHint('音频没封好，这条只留了文稿')
          saveRecording(undefined)
        }, 30000)
        stopNativeAsr()
        setNativeState('ready')
        setPartialText('')
        return
      }
      stopNativeAsr()
      setNativeState('ready')
      // 有音频轨时由 onstop 落库；纯转写模式没有 recorder，必须在这里直接保存文稿
      if (recorder) { try { recorder.stop() } catch { saveRecording(undefined) } }
      else saveRecording(undefined)
      streamRef.current?.getTracks().forEach(track => track.stop())
      recorderRef.current = null
      streamRef.current = null
      setPartialText('')
      return
    }
    const recorder = recorderRef.current
    stoppingRef.current = true
    pausedRef.current = true
    setStopping(true)
    setPartialText('')
    const finish = () => {
      try { if (recorder && recorder.state !== 'inactive') recorder.stop() } catch { saveRecording(undefined) }
      streamRef.current?.getTracks().forEach(track => track.stop())
      stopAudioGraph()
      recorderRef.current = null
      streamRef.current = null
    }
    if (!recorder) { finish(); return }
    // 结束时不再等 1.5 秒静音：把在飞的分片送完，直接让引擎把最后半句吐出来，再封文件
    void drainQueue(3000).then(finalizeTail).catch(() => undefined).finally(finish)
  }
  const stopRef = useRef(stop)
  stopRef.current = stop

  // 录音途中切页/父组件卸载：必须停录、落库、释放麦克风。
  // 以前只清 timer，麦克风指示灯一直亮、系统显示还在录，这段录音却既不保存也不停。
  useEffect(() => () => {
    try { if (recordingRef.current) stopRef.current() } catch { /* 已卸载，忽略 */ }
    try { if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop() } catch { /* 已停止 */ }
    streamRef.current?.getTracks().forEach(track => track.stop())
    stopAudioGraph()
    void audioContextRef.current?.close().catch(() => undefined)
  }, [])

  /** 一条录音的完整文稿：优先用逐句行拼，lines 为空才退回 transcript。
   *  以前只读 transcript，老记录/只存了 lines 的记录会拿到空串，编辑框和复制都是空的。 */
  const transcriptTextOf = (record: Recording) => {
    const names = record.speakerNames ?? speakerNames
    const fromLines = record.lines?.length ? renderTranscript(record.lines, names) : ''
    return (fromLines || record.transcript || '').trim()
  }

  const open = async (record: Recording) => {
    // 这条录音自己的说话人名优先，别让上一门课改的名字串进来
    if (record.speakerNames && Object.keys(record.speakerNames).length) setSpeakerNames(record.speakerNames)
    setAiOpen(false)
    setOpenId(record.id); setDraftTitle(record.title); setDraftTranscript(transcriptTextOf(record))
    setAudioDuration(null)
    // 列表里已经没有 blob 了，播放时再按 id 取这一条的音频
    const blob = record.blob ?? await getRecordingAudio(record.id).catch(() => undefined)
    setAudioUrl(blob ? createTrackedUrl(blob) : '')
  }

  /** 一键复制整份文稿。WebView 里 navigator.clipboard 常常没有，退回 execCommand。
   *  连点会重复弹提示，1 秒内只认第一次。 */
  const copyLockRef = useRef(0)
  const copyTranscript = async (record: Recording) => {
    const now = Date.now()
    if (now - copyLockRef.current < 1000) return
    copyLockRef.current = now
    const raw = transcriptTextOf(record)
    // 设置里可以选带不带 [00:12] 时间戳，默认只复制正文
    const text = (copyWithStamp() ? raw : stripTimestamps(raw)).trim()
    if (!text) { showToast('这条还没有文稿'); return }

    const bridge = (window as unknown as {
      ZlkClipboard?: { copy?: (value: string) => boolean; read?: () => string }
    }).ZlkClipboard

    // 1) 先走原生剪贴板，写完立刻读回来核对——写没写进去以读回来为准，不信返回值
    if (bridge?.copy) {
      try {
        if (bridge.copy(text) && (!bridge.read || bridge.read() === text)) {
          showToast(`已复制 ${text.length} 字`)
          return
        }
      } catch {
        // 落到下面的兜底
      }
    }

    // 2) execCommand：必须在点击手势里同步跑，所以放在 await 之前
    let fallbackOk = false
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.left = '-9999px'
      area.style.top = '0'
      document.body.appendChild(area)
      area.focus()
      area.select()
      area.setSelectionRange(0, text.length)
      fallbackOk = document.execCommand('copy')
      document.body.removeChild(area)
    } catch {
      fallbackOk = false
    }

    if (!fallbackOk) {
      // 3) 最后试浏览器剪贴板
      try {
        await navigator.clipboard.writeText(text)
        fallbackOk = true
      } catch {
        fallbackOk = false
      }
    }

    if (fallbackOk) showToast(`已复制 ${text.length} 字`)
    else showToast('复制被系统拦了：长按下面文稿里的文字，手动全选复制')
  }

  const saveMeta = async () => {
    const current = recordings.find(item => item.id === openId)
    if (!current) return
    // 文稿改过字就按新文本重建行：光存 transcript 不改 lines，提纲还会用旧文字（A09）。
    const edited = draftTranscript !== renderTranscript(current.lines ?? [], speakerNames)
    const reparsed = edited ? parseTranscriptLines(draftTranscript) : []
    const lines = reparsed.length ? reparsed : current.lines
    try {
      await putRecording({ ...current, title: draftTitle.trim() || current.title, transcript: draftTranscript, lines, speakerNames })
      await load()
      showToast('文稿已保存')
    } catch {
      // 配额满/存储不可写时以前静默，用户以为存了，切走就丢
      showToast('保存失败：手机存储空间可能满了')
    }
  }

  /* ───── 左滑删除 + 撤销 ─────
     点垃圾桶不再弹系统框：它只展开红色删除区，真正删除要再点一次红区，底部给 10 秒撤销。 */
  const resetSwipe = () => { setSwipeId(''); setSwipeDx(0); setSwipeDragging(false); swipeDxRef.current = 0 }

  const cancelLongPress = () => {
    if (longPressRef.current) {
      window.clearTimeout(longPressRef.current.timer)
      longPressRef.current = null
    }
  }

  const enterSelectMode = (id: string) => {
    cancelLongPress()
    swipeStart.current = null
    resetSwipe()
    setOpenId('')
    setSelectMode(true)
    setSelectedIds([id])
    suppressClickRef.current = Date.now() + 350
    try { navigator.vibrate?.(12) } catch { /* 不支持震动就算了 */ }
  }

  const toggleSelected = (id: string) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  const exitSelectMode = () => {
    cancelLongPress()
    setSelectMode(false)
    setSelectedIds([])
  }

  const visibleRecordings = recordings.slice(0, listLimit)
  // 从「我的复习」直接点进来的是老录音时，它可能在 40 条之外；补进来，别让用户打开后看不到自己点的那条
  if (openId && !visibleRecordings.some(record => record.id === openId)) {
    const opened = recordings.find(record => record.id === openId)
    if (opened) visibleRecordings.push(opened)
  }

  const allRecordingsSelected = recordings.length > 0 && selectedIds.length === recordings.length
  const toggleSelectAll = () => {
    setSelectedIds(allRecordingsSelected ? [] : recordings.map(r => r.id))
  }

  const deleteSelected = () => {
    const targets = recordings.filter(record => selectedIds.includes(record.id))
    if (!targets.length) return
    // 以前用 window.confirm：安卓 WebView 上顶着「127.0.0.1 说…」，和全站弹层完全两个世界
    window.clearTimeout(undoTimer.current)
    setUndoRecord(null)
    flushPendingAudioDelete()
    void Promise.all(targets.map(record => purgeRecording(record.id))).then(() => {
      targets.forEach(record => deleteNativeAudio(record.pcmPath))
      setSelectMode(false)
      setSelectedIds([])
      setConfirmBulkDelete(false)
      void load()
      showToast(`已删除 ${targets.length} 条录音`)
    }).catch(error => {
      setError(`删除失败：${error instanceof Error ? error.message : String(error)}`)
    })
  }

  const deleteRecording = (record: Recording) => {
    resetSwipe()
    if (openId === record.id) setOpenId('')
    // 上一条还在撤销窗口里就被新删除顶掉：它已经没有撤销机会了，先把它那份音频删掉
    window.clearTimeout(undoTimer.current)
    setUndoRecord(null)
    flushPendingAudioDelete()
    void remove('recordings', record.id).then(() => {
      void load()
      setUndoRecord(record)
      pendingAudioDeleteRef.current = record.pcmPath ?? ''
      pendingAudioRecordRef.current = record.id
      window.clearTimeout(undoTimer.current)
      undoTimer.current = window.setTimeout(() => {
        flushPendingAudioDelete()
        setUndoRecord(null)
      }, 10000)
    }).catch(error => {
      setError(`删除失败：${error instanceof Error ? error.message : String(error)}`)
    })
  }

  const undoDelete = () => {
    const record = undoRecord
    if (!record) return
    window.clearTimeout(undoTimer.current)
    // 音频文件还留着，撤销才有意义；这里只取消「等会儿删」的计划
    pendingAudioDeleteRef.current = ''
    pendingAudioRecordRef.current = ''
    setUndoRecord(null)
    void putRecording(record).then(() => load()).catch(error => setError(`恢复失败：${error instanceof Error ? error.message : String(error)}`))
  }

  const onSwipeDown = (event: ReactPointerEvent<HTMLDivElement>, id: string) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (selectMode) return
    if (swipeId && swipeId !== id) resetSwipe()
    cancelLongPress()
    swipeStart.current = { id, x: event.clientX, y: event.clientY, base: swipeId === id ? -92 : 0, dragging: false }
    const timer = window.setTimeout(() => {
      if (!longPressRef.current || longPressRef.current.id !== id) return
      enterSelectMode(id)
    }, 520)
    longPressRef.current = { timer, id, x: event.clientX, y: event.clientY }
  }

  const onSwipeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = longPressRef.current
    if (press && (Math.abs(event.clientX - press.x) > 8 || Math.abs(event.clientY - press.y) > 8)) cancelLongPress()
    if (selectMode) return
    const start = swipeStart.current
    if (!start) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!start.dragging) {
      if (Math.abs(dx) < 8) return
      // 竖向意图更明显就交还给列表滚动，别抢手势
      if (Math.abs(dy) > Math.abs(dx)) { swipeStart.current = null; return }
      start.dragging = true
      setSwipeDragging(true)
      setSwipeId(start.id)
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    const next = Math.max(-130, Math.min(0, start.base + dx))
    swipeDxRef.current = next
    setSwipeDx(next)
    setSwipeId(start.id)
  }

  const onSwipeUp = () => {
    cancelLongPress()
    const start = swipeStart.current
    swipeStart.current = null
    if (!start || !start.dragging) { setSwipeDragging(false); return }
    const open = swipeDxRef.current < -46
    setSwipeDragging(false)
    setSwipeDx(open ? -92 : 0)
    swipeDxRef.current = open ? -92 : 0
    if (!open) setSwipeId('')
  }

  const jump = (offsetMs: number) => {
    const audio = audioRef.current
    if (!audio) return
    audio.currentTime = offsetMs / 1000
    void audio.play().catch(() => undefined)
    followRef.current = true
    window.clearTimeout(followTimer.current)
  }

  /** 播放进度 → 当前说到第几句。录音时那段 34 帧回填的缓冲不在时间轴上，所以只用 offsetMs 比较。 */
  const syncActiveLine = (lines: TranscriptEntry[] | undefined, ms: number) => {
    if (!lines?.length) return -1
    let index = -1
    for (let position = 0; position < lines.length; position += 1) {
      if (lines[position].offsetMs <= ms + 60) index = position
      else break
    }
    return index
  }

  const onAudioTime = () => {
    const audio = audioRef.current
    if (!audio) return
    const record = recordings.find(item => item.id === openId)
    const index = syncActiveLine(record?.lines, audio.currentTime * 1000)
    setActiveLine(index)
    if (!followRef.current || index < 0) return
    const node = linesListRef.current?.children[index] as HTMLElement | undefined
    if (!node) return
    // 只在真的跑出可视区才滚：每句都滚会让整块内容一直在动，看不进去
    const box = linesListRef.current
    if (!box) return
    const top = node.offsetTop
    const bottom = top + node.offsetHeight
    if (top < box.scrollTop || bottom > box.scrollTop + box.clientHeight) {
      programScrollAt.current = Date.now()
      box.scrollTo({ top: Math.max(0, top - box.clientHeight / 2 + node.offsetHeight / 2), behavior: 'smooth' })
    }
  }

  const onLinesScroll = () => {
    if (Date.now() - programScrollAt.current < 600) return
    followRef.current = false
    window.clearTimeout(followTimer.current)
    // 看完前面的想继续跟着听，4 秒不动就自动接回来
    followTimer.current = window.setTimeout(() => { followRef.current = true }, 4000)
  }

  const onLiveScroll = () => {
    if (Date.now() - liveProgramScrollAt.current < 600) return
    liveFollowRef.current = false
    window.clearTimeout(liveFollowTimer.current)
    liveFollowTimer.current = window.setTimeout(() => { liveFollowRef.current = true }, 4000)
  }

  // 换了一条录音：高亮和跟随都归零，否则会拿上一条的句子位置去点亮这一条
  useEffect(() => {
    setActiveLine(-1)
    followRef.current = true
    programScrollAt.current = 0
  }, [openId])

  const startRename = (speaker: SpeakerId) => { setRenaming(speaker); setRenameValue(speakerNames[speaker] ?? '') }
  const commitRename = () => {
    if (renaming) {
      const next = { ...speakerNames, [renaming]: renameValue.trim() || speakerNames[renaming] }
      setSpeakerNames(next)
      // 全局那份只当「新录音的默认名」；正在看的这条必须落到自己身上，否则会串到别的课
      writeText('ziliaoku-speaker-names', JSON.stringify(next))
      const current = recordingsRef.current.find(item => item.id === openId)
      if (current) void put('recordings', { ...current, speakerNames: next }).then(() => load()).catch(() => undefined)
    }
    setRenaming(null)
  }

  const addMark = () => {
    const offset = Math.max(0, Date.now() - startedAt.current - pausedTotal.current)
    marksRef.current = [...marksRef.current, { id: newId('mark'), offsetMs: offset, label: markLabel.trim() || `重点 ${marksRef.current.length + 1}` }]
    setMarkCount(marksRef.current.length)
    setMarkLabel('')
  }

  const speakerLabel = (speaker: SpeakerId | 'unknown') => (speaker === 'unknown' ? '' : speakerNames[speaker] ?? speaker)

  /* ───── 录音中：整屏就是转写（挂到 body 上，不受资料库布局约束，盖住侧栏和顶栏） ───── */
  // 安卓右上角的引擎徽标：没引擎写「只能录音」，模型还在读就如实写加载中
  const modelDownloading = isAndroid && modelDl.phase === 'downloading'
  const modelDlLabel = modelDownloading ? `正在下载中${modelDl.percent ? ` ${modelDl.percent}%` : ''}` : ''
  const androidEngineText = micPerm === 'denied'
    ? '没有麦克风权限'
    : modelDownloading
      ? modelDlLabel
      : nativeState === 'denied'
        ? '没有麦克风权限'
        : nativeState === 'missing' || nativeState === 'unavailable'
          ? '只能录音'
          : engineState === 'loading' ? '本机识别加载中' : engineLabel
  // 计时器拆位渲染：秒位换 key 会重新挂载，触发一次极轻的上滑进场；冒号单独做呼吸。
  const timerSecTotal = Math.floor(elapsed / 1000)
  const timerHour = Math.floor(timerSecTotal / 3600)
  const timerMin = Math.floor((timerSecTotal % 3600) / 60)
  const timerSec = timerSecTotal % 60
  const pad2 = (value: number) => String(value).padStart(2, '0')
  const liveView = recording && active ? createPortal(<section className="recorder-page is-live" data-mime={mimeRef.current}>
    <header className="live-head">
      <div className="live-head-main">
        <span className={`recorder-dot live${paused ? ' paused' : ''}`} />
        <div>
          <h1>{stopping ? '正在保存' : paused ? '已暂停' : '正在转写'}</h1>
        </div>
      </div>
      <div className="live-head-right">
        <strong className={`live-timer${paused ? ' is-paused' : ''}`} aria-label={formatDuration(elapsed)}>
          {timerHour > 0 && <><span className="tm-part">{pad2(timerHour)}</span><span className="tm-colon">:</span></>}
          <span className="tm-part">{pad2(timerMin)}</span>
          <span className="tm-colon">:</span>
          <span className="tm-sec" key={timerSec}>{pad2(timerSec)}</span>
        </strong>
        {onMinimize && <button type="button" className="live-minimize" data-rec-minimize aria-label="收起录音，后台继续转写" onClick={onMinimize}><Minimize2 size={16} /><span>收起</span></button>}
      </div>
    </header>
    {hint && <p role="status" className="recorder-hint live-hint">{hint}</p>}
    {error && <p role="alert" className="rain-error">{error}</p>}

    {/* 开了悬浮字幕后主界面照常出字：两边看同一份转写，不要再把下面藏起来 */}
    {/* 读屏只播报最新一句；以前 aria-live 放在整个转写流上，每个 partial 都重念全篇 */}
    <div className="visually-hidden" aria-live="polite">{partial || lines[lines.length - 1]?.text || ''}</div>
    <div className="live-transcript" ref={transcriptEndRef} onScroll={onLiveScroll}>
      <div className="live-flow">
        {(() => {
          // 标记按时间插进转写流：光靠按钮上的「标记 N」看不出标在哪一段，
          // 边录边回看时完全分不清上下句。这里把每面小旗钉在它发生的那一句前面。
          const nodes: ReactNode[] = []
          const marks = marksRef.current
          let cursor = 0
          const insertMarksUntil = (limitMs: number) => {
            while (cursor < marks.length && marks[cursor].offsetMs <= limitMs) {
              const mark = marks[cursor]
              nodes.push(<div className="live-mark" key={mark.id}><Flag size={13} /><span>{mark.label}</span><small>{formatDuration(mark.offsetMs)}</small></div>)
              cursor += 1
            }
          }
          for (const line of lines) {
            insertMarksUntil(line.offsetMs)
            const speaker = line.speaker
            nodes.push(<div className={`live-line${speaker === 'unknown' ? '' : ` spk-${speaker.replace('spk-', '')}`}`} key={line.id}>
              {speaker !== 'unknown' && (renaming === speaker
                ? <input className="spk-rename" value={renameValue} maxLength={30} aria-label="说话人改名" onChange={e => setRenameValue(e.target.value)} onBlur={commitRename}
                  onKeyDown={e => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenaming(null) }} />
                : <button type="button" className="live-spk" title="给这个说话人改名" onClick={() => startRename(speaker)}>{speakerLabel(speaker)}</button>)}
              <span>{line.text}</span>
            </div>)
          }
          insertMarksUntil(Number.MAX_SAFE_INTEGER)
          if (partial) nodes.push(<div className="live-line is-partial" key="__partial"><span>{partial}…</span></div>)
          if (!lines.length && !partial) nodes.push(<div className="live-empty" key="__empty"><b>{isAndroid ? (engineState === 'loading' ? '模型加载中，声音已经在录' : '等待说话') : engineReadyRef.current ? '等待说话' : '引擎启动中'}</b></div>)
          return nodes
        })()}
      </div>
    </div>

    <footer className="live-bar">
      <div className="live-tools">
        <button type="button" className="live-tool" onClick={addMark} disabled={paused || stopping}><Flag size={18} /><span>{markCount ? `标记 ${markCount}` : '标记'}</span></button>
        {subtitleReady && <button type="button" className={`live-tool${subtitleOn ? ' is-on' : ''}`} onClick={() => void toggleSubtitle()} disabled={stopping} aria-pressed={subtitleOn} title={subtitleOn ? '关闭悬浮字幕（录音继续）' : '在其他应用上层显示实时字幕'}><Captions size={18} /><span>{subtitleOn ? '字幕开' : '字幕'}</span></button>}
      </div>
      <button type="button" className="live-main" onClick={pause} disabled={stopping || saveFailed} aria-label={paused ? '继续录音' : '暂停录音'}>{paused ? <Play size={26} /> : <Pause size={26} />}</button>
      {saveFailed
        ? <button type="button" className="live-tool live-stop" onClick={() => { if (pendingSaveRef.current) void commitRecording(pendingSaveRef.current) }}><RefreshCw size={18} /><span>重试保存</span></button>
        : <button type="button" className="live-tool live-stop" onClick={stop} disabled={stopping}><Square size={18} /><span>{stopping ? '保存中' : '结束'}</span></button>}
    </footer>
  </section>, document.body) : null

  /* ───── 录音中但人已经切到别的页面：底部悬浮小条（点开回录音页 / 暂停 / 结束） ───── */
  const miniView = recording && !active ? createPortal(<div className="rec-mini" data-rec-mini role="region" aria-label="录音进行中">
    <button type="button" className="rec-mini-main" data-rec-mini-open onClick={() => onExpand?.()}>
      <span className={`recorder-dot live${paused ? ' paused' : ''}`} />
      <span className="rec-mini-text">
        <b>{stopping ? '正在保存' : saveFailed ? '保存失败' : paused ? '已暂停' : '正在转写'}</b>
        <span className="rec-mini-time">{formatDuration(elapsed)}</span>
      </span>
    </button>
    {saveFailed
      ? <button type="button" className="rec-mini-btn rec-mini-retry" onClick={() => { if (pendingSaveRef.current) void commitRecording(pendingSaveRef.current) }}><RefreshCw size={16} /><span>重试保存</span></button>
      : <>
        <button type="button" className="rec-mini-btn" data-rec-mini-pause aria-label={paused ? '继续录音' : '暂停录音'} disabled={stopping} onClick={pause}>{paused ? <Play size={17} /> : <Pause size={17} />}</button>
        <button type="button" className="rec-mini-btn is-stop" data-rec-mini-stop aria-label="结束并保存录音" disabled={stopping} onClick={stop}><Square size={16} /></button>
      </>}
  </div>, document.body) : null

  // 在小条上点「结束」后整屏转写界面对用户已经不可见：给 2.6 秒「已保存」反馈，别让人以为点没了
  const [miniNote, setMiniNote] = useState('')
  const wasRecordingRef = useRef(recording)
  useEffect(() => {
    const was = wasRecordingRef.current
    wasRecordingRef.current = recording
    if (!was || recording || active) return
    setMiniNote('已保存到录音记录')
    const timer = window.setTimeout(() => setMiniNote(''), 2600)
    return () => window.clearTimeout(timer)
  }, [recording, active])
  const miniNoteView = !active && miniNote ? createPortal(<div className="rec-mini-note" role="status">{miniNote}</div>, document.body) : null

  const engineReady = Boolean(engine && engine.ok && engine.asr && engine.speaker && engine.ocr)

  // 录音状态一变就同步给悬浮窗：字幕窗口只负责显示，不自己判断录没在录
  useEffect(() => {
    if (!subtitleOn) return
    void pushSubtitleState({
      recording,
      engineReady: engineReady || engineReadyRef.current || nativeState === 'listening',
    })
  }, [subtitleOn, recording, paused, engineReady, nativeState])

  return <>
    {liveView}
    {miniView}
    {miniNoteView}
    {active && <section className="recorder-page" data-rec-page hidden={recording}>
      <header className="recorder-head">
        <div><h1>录音</h1></div>
        {/* 引擎没装好时不挂一枚灰胶囊在标题旁边，那句话放到下面的模式卡说明里 */}
        {isAndroid ? (androidEngineText === '只能录音' ? null : <span className={`recorder-privacy${!modelDownloading && micPerm !== 'denied' && (nativeState === 'ready' || nativeState === 'listening') ? ' ready' : ''}`}>
          <Mic size={14} />{androidEngineText}
        </span>) : <button type="button" className={`recorder-privacy${engineReady ? ' ready' : ''}`} onClick={() => { if (!engineReady && !statusLoading) setPkgGate(true); else void refreshEngine() }} disabled={statusLoading} title={engine?.instance ? '本地引擎已连接' : '重新检测本地引擎'}>
          <RefreshCw size={14} />{statusLoading ? '检测中' : engineReady ? '本地引擎就绪' : engine?.asr ? '引擎部分就绪' : '引擎未就绪'}
        </button>}
      </header>

      {error && <p role="alert" className="rain-error">{error}</p>}
      {ready && <RecordReady
        status={ready}
        modelDl={modelDl}
        onAllowMic={() => {
          const power = (window as { ZlkPower?: { requestRecordPermission?: () => string; openAppSettings?: () => void } }).ZlkPower
          // 只拉起系统授权框；别在弹框同时立刻跳设置页（以前会把授权框盖掉）
          const granted = power?.requestRecordPermission?.()
          if (granted === '1') { refreshReady(); return }
          // 系统框关掉后原生会回调 __zlkPowerChanged；再补两次兜底刷新，绝不提前打勾
          window.setTimeout(refreshReady, 600)
          window.setTimeout(refreshReady, 1600)
        }}
        onBattery={() => { (window as { ZlkPower?: { requestIgnoreBattery?: () => void } }).ZlkPower?.requestIgnoreBattery?.(); refreshReady() }}
        onNotify={() => { (window as { ZlkPower?: { requestNotifications?: () => void } }).ZlkPower?.requestNotifications?.(); refreshReady() }}
        onModel={() => {
          // 点下载后收起清单，下载在原生线程后台继续；回录音页会一直显示下载进度
          setReady(null)
          setError('')
          setHint('语音模型开始后台下载')
          void startModelDownload()
        }}
        onStart={() => {
          readyAckRef.current = true
          setReady(null)
          window.setTimeout(() => void startRef.current(), 0)
        }}
        onClose={() => setReady(null)}
      />}
      {confirmBulkDelete && <ConfirmSheet
        title={`删除选中的 ${selectedIds.length} 条录音？`}
        body="删除后不能撤销，录音文件会一起清掉。"
        confirmText="删除"
        onConfirm={deleteSelected}
        onClose={() => setConfirmBulkDelete(false)}
      />}
      {hint && <p role="status" className="recorder-hint">{hint}</p>}

      <div className="mode-grid" role="radiogroup" aria-label="录音场景">
        {RECORD_MODES.map(item => <button type="button" key={item.id} role="radio" aria-checked={mode === item.id} className={`mode-card${mode === item.id ? ' active' : ''}`} onClick={() => { setMode(item.id); writeText('ziliaoku-record-mode', item.id) }}>
          <b>{item.title}</b><small>{item.desc}</small>
          {mode === item.id && <span className="mode-check"><Check size={14} /></span>}
        </button>)}
      </div>

      <button type="button" className="live-start" onClick={() => void start()}>
        {modelDownloading ? <Loader2 size={24} className="is-spin" /> : <Mic size={24} />}
        <span>{modelDownloading ? modelDlLabel : '开始录音'}</span>
      </button>

      <div className={`recorder-list${selectMode ? ' is-selecting' : ''}`}>
        <div className="recorder-subhead">
          {selectMode ? <>
            <b>已选 {selectedIds.length} 项</b>
            <div className="recorder-select-tools">
              <button type="button" onClick={toggleSelectAll}>{allRecordingsSelected ? '取消全选' : '全选'}</button>
              <button type="button" className="danger" disabled={!selectedIds.length} onClick={() => setConfirmBulkDelete(true)}>删除</button>
              <button type="button" onClick={exitSelectMode}>取消</button>
            </div>
          </> : <><b>录音记录</b><small>{recordings.length} 条</small></>}
        </div>
        {recordings.length ? visibleRecordings.map(record => {
          const selected = selectedIds.includes(record.id)
          return <div
            className={`recorder-swipe${swipeId === record.id && swipeDragging ? ' is-dragging' : ''}${swipeId === record.id && swipeDx !== 0 ? ' is-open' : ''}${selected ? ' is-selected' : ''}`}
            key={record.id}
            onPointerDown={event => onSwipeDown(event, record.id)}
            onPointerMove={onSwipeMove}
            onPointerUp={onSwipeUp}
            onPointerCancel={onSwipeUp}
            onClickCapture={event => {
              if (Date.now() < suppressClickRef.current) { event.preventDefault(); event.stopPropagation(); return }
              if (selectMode) { event.preventDefault(); event.stopPropagation(); toggleSelected(record.id) }
            }}
          >
          {!selectMode && <div className="recorder-swipe-actions"><button type="button" className="recorder-swipe-delete" onClick={() => deleteRecording(record)}><Trash2 size={18} /><span>删除</span></button></div>}
          <article className={`recorder-item${openId === record.id ? ' active' : ''}`} data-rec-id={record.id} style={{ transform: !selectMode && swipeId === record.id ? `translateX(${swipeDx}px)` : 'translateX(0)' }}>
          {selectMode && <span className={`recorder-select-check${selected ? ' is-on' : ''}`}>{selected && <Check size={13} />}</span>}
          <button type="button" className="recorder-item-main" onClick={() => { if (swipeId === record.id) { resetSwipe(); return } void open(record) }}><span className="recorder-item-icon"><Mic size={17} /></span><span><b>{record.title}</b><small>{new Date(record.createdAt).toLocaleString('zh-CN')} · {formatDuration(record.durationMs)} · {record.marks.length} 个标记{(record.hasAudio || record.blob) ? '' : ' · 无音频'}</small></span></button>
          {!selectMode && <button type="button" className="icon-button" aria-label="删除录音" title="删除录音" onClick={() => { if (swipeId === record.id) { resetSwipe(); return } setSwipeId(record.id); setSwipeDx(-92); swipeDxRef.current = -92 }}><Trash2 size={16} /></button>}
          {openId === record.id && <div className="recorder-detail">
            {(record.hasAudio || record.blob) ? <>
              <audio ref={audioRef} src={audioUrl} controls preload="metadata" onTimeUpdate={onAudioTime} onLoadedMetadata={() => setAudioDuration(audioRef.current?.duration ?? null)} />
              {audioDuration !== null && !Number.isFinite(audioDuration) && <p className="recorder-audio-note">音频时长读不出，时间戳跳转可能不准</p>}
            </> : <p className="recorder-audio-note">只有文稿，没有音频</p>}
            <label className="field-label">标题<input value={draftTitle} maxLength={80} onChange={e => setDraftTitle(e.target.value)} /></label>
            {record.lines?.length ? <>
              <div className="field-label">文稿（点时间戳跳到音频对应位置）
                {isAndroid && <small className="recorder-note">{ANDROID_SPEAKER_NOTE}</small>}
                <ol className="recorder-lines" ref={linesListRef} onScroll={onLinesScroll}>{record.lines.map((line, index) => <li key={`${line.offsetMs}-${line.text.slice(0, 12)}-${index}`} className={index === activeLine ? 'is-active' : ''}>
                  <button type="button" className="recorder-stamp" onClick={() => jump(line.offsetMs)} disabled={!(record.hasAudio || record.blob)}>{formatDuration(line.offsetMs)}</button>
                  <span>{line.speaker !== 'unknown' ? `${record.speakerNames?.[line.speaker] ?? speakerNames[line.speaker] ?? line.speaker}：` : ''}{line.text}</span>
                </li>)}</ol>
              </div>
              <details className="recorder-edit"><summary>编辑文稿文字</summary>
                <textarea value={draftTranscript} maxLength={50000} aria-label="录音文稿" onChange={e => setDraftTranscript(e.target.value)} rows={6} />
              </details>
            </> : <label className="field-label">转写文稿（可修改）<textarea value={draftTranscript} maxLength={50000} aria-label="录音文稿" onChange={e => setDraftTranscript(e.target.value)} rows={5} /></label>}
            {record.marks.length > 0 && <div className="recorder-detail-marks">{record.marks.map(mark => <button type="button" key={mark.id} onClick={() => jump(mark.offsetMs)}>{formatDuration(mark.offsetMs)} · {mark.label}</button>)}</div>}
            <div className="modal-footer"><span>音频与文稿仅存本机</span><button type="button" className="button button-secondary" onClick={() => void copyTranscript(record)}><Copy size={15} />复制文稿</button><button type="button" className="button button-secondary" disabled={!draftTranscript.trim()} onClick={() => setAiOpen(true)}><Sparkles size={15} />AI 整理</button><button type="button" className="button button-primary" onClick={() => void saveMeta()}><Check size={15} />保存</button><button type="button" className="button button-secondary" onClick={() => setOpenId('')}><X size={15} />收起</button></div>
          </div>}
          {aiOpen && openId === record.id && <ClassAiPanel
            record={{ ...record, title: draftTitle.trim() || record.title }}
            transcript={draftTranscript}
            onClose={() => setAiOpen(false)}
            onSaved={updated => {
              setRecordings(prev => prev.map(item => item.id === updated.id ? { ...item, title: updated.title, classAi: updated.classAi } : item))
              onDataChanged?.()
              showToast('已存到笔记')
            }}
          />}
        </article></div>}) : <div className="community-empty">还没有录音</div>}
        {recordings.length > visibleRecordings.length && <button className="button button-secondary recorder-load-more" type="button" onClick={() => setListLimit(count => count + 40)}>加载更多（还有 {recordings.length - visibleRecordings.length} 条）</button>}
      </div>
      {pkgGate && !isAndroid && <PkgGate pkg="asr" onClose={() => setPkgGate(false)} onDone={() => { setPkgGate(false); void refreshEngine() }} />}
      {toast && <div className="recorder-toast" role="status">{toast}</div>}
      {undoRecord && <div className="recorder-undo"><div role="status"><span>已删除「{undoRecord.title}」</span><button type="button" onClick={undoDelete}>撤销</button></div></div>}
    </section>}
  </>
}
