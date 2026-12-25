/**
 * 4.0 悬浮球 Agent 窗口（桌面 Tauri 独立球窗 + 对话窗 / 浏览器 ?window=floatball 预览）。
 *
 * 和主窗口同源，localStorage / IndexedDB / SQLite 全部共用：
 * 所以这里跑的不是阉割版聊天，而是完整 runAgentTurn —— 19 个工具、审批门、长期记忆、模型配置全部复用。
 * 两套皮肤：
 * - mika：Mika 式白底圆形 logo 球，点开成白底圆角卡片
 * - pocket：同款白底圆形 logo 球 + 在线绿点
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, Send, Square, X } from 'lucide-react'
import { cancelGatewayCall, fetchTurnRecord, readClassAiConfig } from './lib/classAi'
import { ApprovalGate, type ApprovalDecision, type ApprovalRequest } from './lib/agent/approvalGate'
import { toAgentError } from './lib/agent/agentError'
import { runAgentTurn, tryLocalShortcut } from './lib/agent/agentLoop'
import { createModelRequester, type ModelRequestFn } from './lib/agent/modelClient'
import { errorDetail, trace } from './lib/agent/zlkTrace'
import { isLocalGatewayEndpoint } from './lib/agent/localGateway'
import { clearPendingTurn, interpretTurnRecord, loadPendingTurn, newTurnId, recoverTurnResult, savePendingTurn } from './lib/agent/turnRecovery'
import { getSharedMemoryStore, loadAgentSettings, loadAgentPersona, buildToolContext } from './lib/agent/localAgentData'
import { buildAgentPersonaLayer } from './lib/agent/persona'
import { readCloudSettings, readCloudToken } from './lib/cloud/cloudClient'
import { trimHistoryKeepingPairs, type ChatMessage } from './lib/agent/contextCompactor'
import { parseLocalCommand } from './lib/agent/localCommand'
import {
  FLOATBALL_PENDING_QUERY_KEY, FLOATBALL_SYSTEM_PROMPT, FLOAT_BALL_CHANGE_EVENT, isAndroidUA, isFailedReplyText, isTauriEnv,
  loadFloatingBallSettings, normalizeFloatingBallStyle, readNativeFloatHistoryJson, sanitizeFloatingReply, takeFloatBallPendingQuery,
  writeNativeFloatHistoryJson, waitStageText, type FloatingBallSettings, type FloatingBallStyle,
} from './lib/floatingBall'
import { buildSkillsPrompt, loadMikaSettings } from './lib/agent/mikaSettings'
import { currentWindowLabel } from './lib/subtitleBridge'
import { MarkdownText } from './components/MarkdownText'

/** 4.4.25：assistant 消息的结构化状态（ChatGPT 审查项：complete | failed | cancelled）；旧记录没有 status，按文案兜底。 */
export type FloatMsgStatus = 'complete' | 'failed' | 'cancelled'
/** 4.4.25：这条回复从哪来（本地快捷 / 本机网关电脑上的模型 / 云端中转 / 其它自填模型）。 */
export type FloatMsgSource = 'local' | 'gateway' | 'cloud' | 'model'

type FloatMsg = {
  id: string
  role: 'user' | 'assistant'
  text: string
  status?: FloatMsgStatus
  source?: FloatMsgSource
  /** status=failed 时的结构化错误类型（AgentError.kind），界面按它区分原因 */
  errorKind?: string
  /** 这一轮在电脑端网关的存档 id（失败气泡 / 排查用） */
  turnId?: string
  tools?: { name: string; ok: boolean }[]
}

/** 失败/取消的 assistant 气泡不能进模型历史，否则模型会照着复读（之前手机就是这么把「没连上」学坏的）。 */
function isFailedFloatMsg(m: FloatMsg): boolean {
  if (m.role !== 'assistant') return false
  if (m.status) return m.status !== 'complete'
  return isFailedReplyText(m.text)
}

const FLOAT_CHAT_KEY = 'zlk.floatball.chat.v1'
const FLOAT_HISTORY_KEY = 'zlk.floatball.history.v1'
const FLOAT_SIZE_KEY = 'zlk.floatball.size.v2'
const FLOAT_CHAT_MAX = 60

type PanelSize = { w: number; h: number }
const DEFAULT_PANEL_SIZE: PanelSize = { w: 322, h: 520 }
const PANEL_MIN_W = 280
const PANEL_MIN_H = 320
const PANEL_MAX_W = 640
const PANEL_MAX_H = 820

function clampPanelSize(w: number, h: number, nativeWindow: boolean): PanelSize {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const maxW = nativeWindow ? PANEL_MAX_W : Math.min(PANEL_MAX_W, Math.max(PANEL_MIN_W, vw - 24))
  const maxH = nativeWindow ? PANEL_MAX_H : Math.min(PANEL_MAX_H, Math.max(PANEL_MIN_H, vh - 48))
  return {
    w: Math.round(Math.min(maxW, Math.max(PANEL_MIN_W, Number.isFinite(w) ? w : DEFAULT_PANEL_SIZE.w))),
    h: Math.round(Math.min(maxH, Math.max(PANEL_MIN_H, Number.isFinite(h) ? h : DEFAULT_PANEL_SIZE.h))),
  }
}

function loadPanelSize(nativeWindow: boolean): PanelSize {
  try {
    const raw = localStorage.getItem(FLOAT_SIZE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PanelSize>
      if (typeof parsed.w === 'number' && typeof parsed.h === 'number') return clampPanelSize(parsed.w, parsed.h, nativeWindow)
    }
  } catch { /* ignore */ }
  return clampPanelSize(DEFAULT_PANEL_SIZE.w, DEFAULT_PANEL_SIZE.h, nativeWindow)
}

function savePanelSize(size: PanelSize) {
  try { localStorage.setItem(FLOAT_SIZE_KEY, JSON.stringify(size)) } catch { /* ignore */ }
}

function normalizeFloatMsgs(arr: unknown): FloatMsg[] {
  if (!Array.isArray(arr)) return []
  return arr
    .filter(item => item && typeof item === 'object'
      && ((item as FloatMsg).role === 'user' || (item as FloatMsg).role === 'assistant')
      && typeof (item as FloatMsg).text === 'string')
    .map((item, index) => {
      const row = item as FloatMsg
      const status = row.status === 'complete' || row.status === 'failed' || row.status === 'cancelled' ? row.status : undefined
      const source = row.source === 'local' || row.source === 'gateway' || row.source === 'cloud' || row.source === 'model' ? row.source : undefined
      const tools = Array.isArray(row.tools)
        ? row.tools.filter(t => t && typeof t === 'object' && typeof t.name === 'string').map(t => ({ name: t.name, ok: Boolean(t.ok) }))
        : undefined
      return {
        id: typeof row.id === 'string' && row.id ? row.id : `m-${Date.now()}-${index}`,
        role: row.role,
        text: row.text,
        ...(status ? { status } : {}),
        ...(source ? { source } : {}),
        ...(typeof row.errorKind === 'string' && row.errorKind ? { errorKind: row.errorKind } : {}),
        ...(typeof row.turnId === 'string' && row.turnId ? { turnId: row.turnId } : {}),
        ...(tools && tools.length ? { tools } : {}),
      }
    })
    .slice(-FLOAT_CHAT_MAX)
}

function loadFloatMsgs(): FloatMsg[] {
  try {
    const raw = localStorage.getItem(FLOAT_CHAT_KEY)
    const local = raw ? normalizeFloatMsgs(JSON.parse(raw)) : []
    const nativeRaw = readNativeFloatHistoryJson()
    const native = nativeRaw ? normalizeFloatMsgs(JSON.parse(nativeRaw)) : []
    // 原生悬浮球里可能聊过更多内容：谁的消息多就用谁，避免旧的本地记录盖掉新记录
    if (native.length > local.length) {
      localStorage.setItem(FLOAT_CHAT_KEY, JSON.stringify(native))
      return native
    }
    return local
  } catch { return [] }
}

function loadFloatHistory(): ChatMessage[] {
  try {
    const msgs = loadFloatMsgs()
    if (msgs.length) {
      // 界面上的失败提示气泡不能进模型历史，否则模型会照着复读（之前手机就是这么把「没连上」学坏的）
      const hist = trimHistoryKeepingPairs(msgs.filter(m => !isFailedFloatMsg(m)).map(m => ({ role: m.role, content: m.text })), 24)
      localStorage.setItem(FLOAT_HISTORY_KEY, JSON.stringify(hist))
      return hist
    }
    const raw = localStorage.getItem(FLOAT_HISTORY_KEY)
    if (raw) {
      const arr = JSON.parse(raw) as ChatMessage[]
      if (Array.isArray(arr) && arr.length) {
        return trimHistoryKeepingPairs(arr.filter(m => m.role === 'user' || !isFailedReplyText(m.content)), 24)
      }
    }
    return []
  } catch { return [] }
}

async function invokeDesktop<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!isTauriEnv() || isAndroidUA()) return null
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return await invoke<T>(cmd, args)
  } catch {
    return null
  }
}

const QUICK_ASKS = ['今天有什么课？', '截止雷达', '未完成待办']

// 嵌入态卡片基准位置（与 FloatingBall.css `.fb-root.fb-embedded` 的 right/bottom 断点保持一致：≤680px 用 12/78，否则 16/22）。
// 用 offsetWidth/offsetHeight 而不是 getBoundingClientRect：后者带 translate 位移，连续事件里 DOM 还没重排时会算漂。
function embeddedAnchorBase(width: number, height: number): { left: number; top: number } {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const mobile = vw <= 680
  return { left: vw - (mobile ? 12 : 16) - width, top: vh - (mobile ? 78 : 22) - height }
}

export function FloatingBallWindow({ initialStyle, embedded = false }: {
  initialStyle?: FloatingBallStyle
  /** 主窗口内的球：安卓/浏览器启动即见；桌面则使用独立原生窗口。 */
  embedded?: boolean
}) {
  const nativeLabel = !embedded && isTauriEnv() && !isAndroidUA() ? currentWindowLabel() : ''
  const nativeBall = nativeLabel === 'floatball'
  const nativePanel = nativeLabel === 'floatpanel'
  const [style, setStyle] = useState<FloatingBallStyle>(() => normalizeFloatingBallStyle(initialStyle ?? loadFloatingBallSettings().style))
  const [embeddedOffset, setEmbeddedOffset] = useState({ x: 0, y: 0 })
  const embeddedOffsetRef = useRef(embeddedOffset)
  const moveEmbeddedOffset = useCallback((next: { x: number; y: number }) => {
    embeddedOffsetRef.current = next
    setEmbeddedOffset(next)
  }, [])
  const [expanded, setExpanded] = useState(nativePanel)
  // 4.4.3：悬浮球用用户在「语言与外观」里换的 Logo，没换就用默认沙僧头像
  const [logoUrl] = useState(() => { try { return loadMikaSettings().appearance.logo || '/float-avatar.png' } catch { return '/float-avatar.png' } })
  const [panelSize, setPanelSize] = useState<PanelSize>(() => loadPanelSize(nativePanel))
  const panelSizeRef = useRef(panelSize)
  const panelRef = useRef<HTMLElement | null>(null)
  const [msgs, setMsgs] = useState<FloatMsg[]>(() => loadFloatMsgs())
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  // 等待期按秒计时：配合 waitStageText 报出已等秒数和当前阶段，别让人对着转圈干等
  const [waitSec, setWaitSec] = useState(0)
  useEffect(() => {
    setWaitSec(0)
    if (!busy) return
    const timer = window.setInterval(() => setWaitSec(sec => sec + 1), 1000)
    return () => window.clearInterval(timer)
  }, [busy])
  const [pending, setPending] = useState<ApprovalRequest | null>(null)
  const [notice, setNotice] = useState('')
  // 4.4.26：失败气泡上「重新取结果」的进行中气泡 id（防连点，同一时间只取一个）
  const [retryingId, setRetryingId] = useState('')
  // 4.4.23 P0-2：按 agentLoop 事件报当前阶段（正在查课表 / 等你确认 / 正在整理答案），不再只按秒数猜
  const [stage, setStage] = useState('')
  // P3 真流式：模型边吐字边显示（跟屏幕刷新同步，每帧追加），结束后用最终整段替换
  const [streamText, setStreamText] = useState('')
  const streamBufRef = useRef('')
  const streamFlushRef = useRef<number | null>(null)
  /** 4.4.18：当前这一轮的 callId 与「首帧是否已上屏」，只在本地日志用。 */
  const lastCallIdRef = useRef('')
  const renderFirstRef = useRef(false)
  // P2：进程被杀重开后补拉上一轮结果，只试一次；用户点停止就放弃取回
  const resumeTriedRef = useRef(false)
  const resumeAbortRef = useRef(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  // 4.4.4：安卓端输入框长按说话（4.4.7 起走本机离线流式引擎，原生桥 ZlkDictation 回传 state / level / partial / final）
  const [dictating, setDictating] = useState(false)
  const [dictPartial, setDictPartial] = useState('')
  const [dictLevel, setDictLevel] = useState(0.25)
  const [dictHint, setDictHint] = useState('')
  const [dictCancel, setDictCancel] = useState(false)
  const dictatingRef = useRef(false)
  const dictTimerRef = useRef<number | null>(null)
  const dictStartYRef = useRef(0)
  const dictCancelRef = useRef(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const dictBridge = (typeof window !== 'undefined' ? (window as unknown as {
    ZlkDictation?: { available?: () => boolean; start?: () => boolean; stop?: () => void; cancel?: () => void }
  }).ZlkDictation : undefined)
  const canDictate = Boolean(dictBridge?.start)

  useEffect(() => {
    if (!canDictate) return
    type DictEv = { type: string; text?: string; message?: string; level?: number }
    const w = window as unknown as { __zlkDictationEvent?: (ev: DictEv) => void }
    const prevHandler = w.__zlkDictationEvent
    const handler = (ev: DictEv) => {
      if (ev.type === 'state') {
        if (ev.text === 'loading') setDictHint('正在准备语音引擎…')
        else if (ev.text === 'listening') setDictHint('')
        return
      }
      if (ev.type === 'level') {
        if (typeof ev.level === 'number') setDictLevel(Math.max(0, Math.min(1, ev.level)))
        return
      }
      if (ev.type === 'partial') { setDictPartial(ev.text || ''); return }
      dictatingRef.current = false
      setDictating(false)
      setDictPartial('')
      setDictHint('')
      setDictLevel(0.25)
      dictCancelRef.current = false
      setDictCancel(false)
      if (ev.type === 'final') {
        const t = (ev.text || '').trim()
        if (t) setInput(prev => (prev ? prev + t : t))
        requestAnimationFrame(() => inputRef.current?.focus())
      } else if (ev.type === 'error') {
        setNotice(ev.message || '没听清，再说一次')
      }
    }
    w.__zlkDictationEvent = handler
    return () => {
      if (w.__zlkDictationEvent === handler) w.__zlkDictationEvent = prevHandler
    }
  }, [canDictate])

  useEffect(() => () => {
    if (dictTimerRef.current != null) window.clearTimeout(dictTimerRef.current)
    if (streamFlushRef.current != null) window.cancelAnimationFrame(streamFlushRef.current)
    if (dictatingRef.current) { try { dictBridge?.cancel?.() } catch { /* 桥已卸载 */ } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const clearDictTimer = () => {
    if (dictTimerRef.current != null) { window.clearTimeout(dictTimerRef.current); dictTimerRef.current = null }
  }
  const resetDictUi = () => {
    dictatingRef.current = false
    dictCancelRef.current = false
    setDictating(false)
    setDictPartial('')
    setDictHint('')
    setDictCancel(false)
    setDictLevel(0.25)
  }
  const onInputPointerDown = (e: React.PointerEvent<HTMLInputElement>) => {
    if (!canDictate || busy) return
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    dictStartYRef.current = e.clientY
    dictCancelRef.current = false
    setDictCancel(false)
    clearDictTimer()
    dictTimerRef.current = window.setTimeout(() => {
      dictTimerRef.current = null
      dictatingRef.current = true
      setDictating(true)
      setDictPartial('')
      setDictHint('')
      setDictLevel(0.25)
      setNotice('')
      const ok = dictBridge?.start?.()
      if (ok === false) { dictatingRef.current = false; setDictating(false) }
    }, 320)
  }
  const onInputPointerMove = (e: React.PointerEvent<HTMLInputElement>) => {
    if (!dictatingRef.current) {
      if (dictTimerRef.current != null && Math.abs(e.clientY - dictStartYRef.current) > 10) clearDictTimer()
      return
    }
    const cancel = e.clientY - dictStartYRef.current < -48
    if (cancel !== dictCancelRef.current) { dictCancelRef.current = cancel; setDictCancel(cancel) }
  }
  const onInputPointerEnd = () => {
    clearDictTimer()
    if (!dictatingRef.current) return
    if (dictCancelRef.current) {
      try { dictBridge?.cancel?.() } catch { /* 桥已卸载 */ }
      resetDictUi()
      return
    }
    try { dictBridge?.stop?.() } catch { /* 桥已卸载 */ }
  }
  const onInputPointerCancel = () => {
    clearDictTimer()
    if (!dictatingRef.current) return
    try { dictBridge?.cancel?.() } catch { /* 桥已卸载 */ }
    resetDictUi()
  }

  // 4.1.7 修复：把小卡片拖到左上角再点放大，尺寸变大后旧位移不会重夹 → 卡片顶到屏幕外（左/上被裁）。
  // 任何尺寸变化 / 视口变化后，都按当前真实尺寸反推基准位置，再把位移夹回视口 8px 边距内。
  const clampEmbeddedOffset = useCallback(() => {
    if (!embedded || !expanded) return
    const el = panelRef.current
    if (!el) return
    const width = el.offsetWidth
    const height = el.offsetHeight
    if (!width || !height) return
    const base = embeddedAnchorBase(width, height)
    const prev = embeddedOffsetRef.current
    const vw = window.innerWidth
    const vh = window.innerHeight
    const clampValue = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))
    const next = {
      x: clampValue(prev.x, 8 - base.left, vw - 8 - base.left - width),
      y: clampValue(prev.y, 8 - base.top, vh - 8 - base.top - height),
    }
    if (next.x !== prev.x || next.y !== prev.y) moveEmbeddedOffset(next)
  }, [embedded, expanded, moveEmbeddedOffset])

  useEffect(() => {
    if (!embedded || !expanded) return
    const frame = requestAnimationFrame(() => clampEmbeddedOffset())
    return () => cancelAnimationFrame(frame)
  }, [embedded, expanded, panelSize, clampEmbeddedOffset])

  useEffect(() => {
    if (!embedded) return
    const onResize = () => clampEmbeddedOffset()
    window.addEventListener('resize', onResize)
    window.visualViewport?.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.visualViewport?.removeEventListener('resize', onResize)
    }
  }, [embedded, clampEmbeddedOffset])

  const gateRef = useRef(new ApprovalGate())
  const historyRef = useRef<ChatMessage[]>([])
  const historyLoadedRef = useRef(false)
  if (!historyLoadedRef.current) {
    historyLoadedRef.current = true
    historyRef.current = loadFloatHistory()
  }
  const abortRef = useRef<AbortController | null>(null)
  const pendingResolveRef = useRef<((d: ApprovalDecision) => void) | null>(null)
  const memoryStore = getSharedMemoryStore()

  useEffect(() => {
    const sliced = msgs.slice(-FLOAT_CHAT_MAX)
    try { localStorage.setItem(FLOAT_CHAT_KEY, JSON.stringify(sliced)) } catch { /* ignore */ }
    if (embedded) writeNativeFloatHistoryJson(JSON.stringify(sliced))
  }, [embedded, msgs])

  // 原生悬浮球聊天记录同步回主窗口（例如先在桌面悬浮球聊过，再回到 App）
  useEffect(() => {
    if (!embedded) return
    const syncFromNative = () => {
      try {
        const raw = readNativeFloatHistoryJson()
        if (!raw) return
        const native = normalizeFloatMsgs(JSON.parse(raw))
        if (!native.length) return
        setMsgs(prev => {
          if (native.length <= prev.length) return prev
          const hist = trimHistoryKeepingPairs(native.filter(m => !isFailedFloatMsg(m)).map(m => ({ role: m.role, content: m.text })), 24)
          historyRef.current = hist
          try { localStorage.setItem(FLOAT_HISTORY_KEY, JSON.stringify(hist)) } catch { /* ignore */ }
          return native
        })
      } catch { /* ignore */ }
    }
    const onVisible = () => { if (document.visibilityState === 'visible') syncFromNative() }
    window.addEventListener('focus', syncFromNative)
    document.addEventListener('visibilitychange', onVisible)
    syncFromNative()
    return () => {
      window.removeEventListener('focus', syncFromNative)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [embedded])

  useEffect(() => {
    const syncSettings = (event?: Event) => {
      const detail = (event as CustomEvent<FloatingBallSettings> | undefined)?.detail
      setStyle(normalizeFloatingBallStyle(detail?.style ?? loadFloatingBallSettings().style))
    }
    window.addEventListener('storage', syncSettings)
    window.addEventListener(FLOAT_BALL_CHANGE_EVENT, syncSettings)
    return () => {
      window.removeEventListener('storage', syncSettings)
      window.removeEventListener(FLOAT_BALL_CHANGE_EVENT, syncSettings)
    }
  }, [])

  useEffect(() => {
    if (!expanded) return
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [expanded, msgs, pending, streamText])

  // 桌面独立对话窗：启动时把上次记住的宽高套回原生窗口
  useEffect(() => {
    if (!nativePanel) return
    const size = panelSizeRef.current
    void invokeDesktop('floatball_resize_panel', { width: size.w, height: size.h })
  }, [nativePanel])

  const commitPanelSize = useCallback((rawW: number, rawH: number, persist = false) => {
    const next = clampPanelSize(rawW, rawH, nativePanel)
    panelSizeRef.current = next
    setPanelSize(next)
    if (nativePanel) void invokeDesktop('floatball_resize_panel', { width: next.w, height: next.h })
    if (persist) savePanelSize(next)
  }, [nativePanel])

  const resizeRef = useRef<{ x: number; y: number; w: number; h: number; left: number; top: number; native: boolean } | null>(null)
  const onCornerResizeDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.preventDefault()
    e.stopPropagation()
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    const rect = panelRef.current?.getBoundingClientRect()
    resizeRef.current = {
      x: embedded ? e.clientX : e.screenX,
      y: embedded ? e.clientY : e.screenY,
      w: nativePanel ? panelSizeRef.current.w : Math.round(rect?.width || panelSizeRef.current.w),
      h: nativePanel ? panelSizeRef.current.h : Math.round(rect?.height || panelSizeRef.current.h),
      left: Math.round(rect?.left || 0),
      top: Math.round(rect?.top || 0),
      native: nativePanel,
    }
  }
  const onCornerResizeMove = (e: React.PointerEvent<HTMLElement>) => {
    const st = resizeRef.current
    if (!st) return
    const cx = embedded ? e.clientX : e.screenX
    const cy = embedded ? e.clientY : e.screenY
    const dx = cx - st.x
    const dy = cy - st.y
    if (st.native) {
      // 桌面独立窗口由原生侧定锚点，保持原来的右下锚定
      commitPanelSize(st.w - dx, st.h - dy)
      return
    }
    const mobile = window.innerWidth <= 680
    const maxW = Math.min(PANEL_MAX_W, Math.max(PANEL_MIN_W, window.innerWidth - (mobile ? 24 : 48)))
    const maxH = Math.min(PANEL_MAX_H, Math.max(PANEL_MIN_H, window.innerHeight - (mobile ? 96 : 48)))
    const w = Math.round(Math.max(PANEL_MIN_W, Math.min(maxW, st.w + dx)))
    const h = Math.round(Math.max(PANEL_MIN_H, Math.min(maxH, st.h + dy)))
    commitPanelSize(w, h)
    if (embedded) {
      // 拖右下角圆弧：左上角固定，卡片向右下长；通过反向平移抵消 right/bottom 锚定
      const rightGap = mobile ? 12 : 16
      const bottomGap = mobile ? 78 : 22
      const left = Math.max(8, Math.min(st.left, Math.max(8, window.innerWidth - 8 - w)))
      const top = Math.max(8, Math.min(st.top, Math.max(8, window.innerHeight - 8 - h)))
      const baseLeft = window.innerWidth - rightGap - w
      const baseTop = window.innerHeight - bottomGap - h
      moveEmbeddedOffset({ x: left - baseLeft, y: top - baseTop })
    }
  }
  const onCornerResizeUp = () => {
    if (!resizeRef.current) return
    resizeRef.current = null
    savePanelSize(panelSizeRef.current)
  }
  const togglePanelSize = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const cur = panelSizeRef.current
    const large = cur.w >= 500 || cur.h >= 720
    commitPanelSize(large ? DEFAULT_PANEL_SIZE.w : 560, large ? DEFAULT_PANEL_SIZE.h : 780, true)
  }

  const persistHistory = (next: ChatMessage[]) => {
    const trimmed = trimHistoryKeepingPairs(next, 24)
    historyRef.current = trimmed
    try { localStorage.setItem(FLOAT_HISTORY_KEY, JSON.stringify(trimmed)) } catch { /* ignore */ }
  }

  const resetStream = () => {
    streamBufRef.current = ''
    if (streamFlushRef.current != null) { window.cancelAnimationFrame(streamFlushRef.current); streamFlushRef.current = null }
    setStreamText('')
  }
  // 4.4.18 追踪：首帧真正上屏打一次 render-first，整轮结束打 render-done（同一个 callId 串起来）
  const pushStreamDelta = (delta: string, callId?: string) => {
    streamBufRef.current += delta
    const id = callId || lastCallIdRef.current
    if (id) lastCallIdRef.current = id
    if (streamFlushRef.current != null) return
    streamFlushRef.current = window.requestAnimationFrame(() => {
      streamFlushRef.current = null
      setStreamText(streamBufRef.current)
      if (id && !renderFirstRef.current) {
        renderFirstRef.current = true
        trace(id, 'render-first', `chars=${streamBufRef.current.length}`)
      }
    })
  }

  const setOpen = useCallback((open: boolean) => {
    // Windows 按 Mika 拆成球窗 + 对话窗，避免透明 WebView 拉伸后顶部重绘裁切。
    if (nativeBall || nativePanel) {
      void invokeDesktop('floatball_expand', { expanded: open })
      return
    }
    setExpanded(open)
    if (!embedded) void invokeDesktop('floatball_expand', { expanded: open })
  }, [embedded, nativeBall, nativePanel])

  const runToolLocallyWithApproval = async (toolName: string, args: Record<string, unknown>): Promise<string> => {
    const { executeAgentTool, getAgentTool } = await import('./lib/agent/tools')
    const def = getAgentTool(toolName)
    if (!def) return '未知工具'
    let allowed = def.risk === 'read'
    if (!allowed) {
      const decision = await new Promise<ApprovalDecision>(resolve => {
        pendingResolveRef.current = resolve
        setPending({
          requestId: `float-local-${Date.now()}`, taskId: 'float-local', toolName: def.name, risk: def.risk,
          title: def.title, detail: Object.entries(args).map(([k, v]) => `· ${k}：${String(v)}`).join('\n'), argsPreview: JSON.stringify(args),
        })
      })
      pendingResolveRef.current = null
      setPending(null)
      allowed = decision !== 'deny'
    }
    if (!allowed) return '你拒绝了这次操作，我没有执行任何写入。'
    const outcome = await executeAgentTool(def.name, args, buildToolContext(memoryStore))
    return outcome.content
  }

  const send = async (preset?: string) => {
    const text = (preset ?? input).trim()
    if (!text || busy) return
    setInput('')
    setNotice('')
    setStage('')
    setBusy(true)
    setMsgs(prev => [...prev, { id: `u-${Date.now()}`, role: 'user', text }])
    const myController = new AbortController()
    abortRef.current = myController

    const cfg = readClassAiConfig()
    const agentSettings = loadAgentSettings()
    const useCloud = agentSettings.modelMode === 'cloud'
    const hasDirectKey = Boolean(cfg.apiKey.trim())
    // 课表/截止/待办这类本地有数据的先本地秒答，不等模型
    try {
      const quickCtx = buildToolContext(memoryStore)
      const localCmd = parseLocalCommand(text)
      const shortcut = localCmd ? null : await tryLocalShortcut(text, quickCtx)
      if (localCmd || shortcut) {
        const reply = shortcut || await runToolLocallyWithApproval(localCmd!.tool, localCmd!.args)
        persistHistory([...historyRef.current, { role: 'user', content: text }, { role: 'assistant', content: reply }])
        setMsgs(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: reply, status: 'complete', source: 'local', tools: localCmd ? [{ name: localCmd.tool, ok: true }] : undefined }])
        setPending(null)
        setBusy(false)
        return
      }
    } catch { /* 本地直答失败就继续走模型或兜底 */ }

    if (!useCloud && !hasDirectKey) {
      try {
        const fallback = '还没配对电脑令牌：打开 Personal Agent → 设置 → 模型 → 设备配对，填电脑面板生成的配对码。'
        persistHistory([...historyRef.current, { role: 'user', content: text }, { role: 'assistant', content: fallback }])
        setMsgs(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: fallback, status: 'complete', source: 'local' }])
      } finally {
        setPending(null)
        setBusy(false)
      }
      return
    }

    // 4.4.23：不再在 JS 里提前探活选路（同 Wi-Fi 探活一超时就锁死公网隧道）。配置入口直接发，
    // 换路由原生桥按「局域网 → 公网」顺序在连接阶段失败时自动切。
    // P2：本机网关的一轮问答先在本机存档（问题 + 轮次 id），进程被杀重开后凭 id 去电脑上补拉结果
    const liveCfg = readClassAiConfig()
    const turnId = !useCloud && isLocalGatewayEndpoint(liveCfg.endpoint) ? newTurnId() : ''
    if (turnId) savePendingTurn({ id: turnId, text, startedAt: Date.now() })
    const turnStartedAt = Date.now()
    renderFirstRef.current = false
    lastCallIdRef.current = ''

    try {
      await memoryStore.reloadIfNeeded()
      const ctx = buildToolContext(memoryStore)
      ctx.publishCloudPost = async ({ title, body, kind }) => {
        const cloud = await import('./lib/cloud/cloudClient')
        const r = await cloud.cloudClient.createPost({ title, body, kind: kind as 'note' | 'material' | 'exam' })
        return r.post.id
      }
      const cloudSettings = readCloudSettings()
      const token = readCloudToken()
      const persona = loadAgentPersona()
      const personaLayer = buildAgentPersonaLayer(persona)
      const baseRequester = createModelRequester(useCloud
        ? { mode: 'cloud', cloudBaseUrl: cloudSettings.baseUrl, cloudToken: token, temperature: persona.temperature }
        : { mode: 'direct', temperature: persona.temperature, turnId: turnId || undefined })
      // P3：本机网关直连时把正文增量喂给流式气泡（agentLoop 不用改）
      resetStream()
      trace(turnId || 'turn', 'ui-send', `chars=${text.length} hist=${historyRef.current.length} cloud=${useCloud}`)
      // 4.4.23 P1-6：增量只认当前这一轮 —— 点了停止或开了新一轮之后，旧请求迟到的增量不许再串进新气泡
      const turnDelta = (delta: string, callId?: string) => {
        if (abortRef.current !== myController || myController.signal.aborted) return
        pushStreamDelta(delta, callId)
      }
      const requestModel: ModelRequestFn = (messages, tools, reqOptions) => baseRequester(messages, tools, { ...reqOptions, onDelta: turnDelta })
      const result = await runAgentTurn({
        userText: text,
        history: historyRef.current,
        ctx,
        gate: gateRef.current,
        requestModel,
        memoryStore: agentSettings.enableAutoRecall ? memoryStore : null,
        maxSteps: agentSettings.maxSteps,
        systemPromptExtra: personaLayer ? `${FLOATBALL_SYSTEM_PROMPT}\n\n${personaLayer}` : FLOATBALL_SYSTEM_PROMPT,
        // 4.4.3：启用且写好的技能（最多 3 条）真正写进系统提示词；以前技能只存不用
        skillsPrompt: buildSkillsPrompt(loadMikaSettings().skills),
        signal: myController.signal,
        // 4.4.25 P0-2：整轮 turnId 下发给循环，每次模型调用另带 callId=turnId-步数（X-Zlk-Call，网关按它幂等/取消）
        turnId: turnId || undefined,
        onEvent: ev => {
          if (ev.type === 'notice') setNotice(ev.text)
          else if (ev.type === 'tool_start') setStage(`正在${ev.title}…`)
          else if (ev.type === 'approval') setStage(`等你确认：${ev.title}`)
          else if (ev.type === 'tool_end') setStage('工具用完了，等模型接着说…')
          else if (ev.type === 'step' && ev.step >= 2) setStage('正在整理答案…')
        },
        approve: req => new Promise<ApprovalDecision>(resolve => {
          pendingResolveRef.current = (d: ApprovalDecision) => { resolve(d); setPending(null) }
          setPending(req)
        }),
      })
      if (abortRef.current === myController) {
        // 4.4.25：回复来源（结构化消息的 source 字段）
        const replySource: FloatMsgSource = useCloud ? 'cloud' : isLocalGatewayEndpoint(liveCfg.endpoint) ? 'gateway' : 'model'
        // 4.4.21：用户已经按了停止：这一轮不管原生回什么，都算「已停止」，不要显示成「没连上」。
        if (myController.signal.aborted) {
          trace(lastCallIdRef.current || turnId || 'turn', 'render-done', `stop=cancelled steps=${result.steps} chars=0 turn=${Date.now() - turnStartedAt}ms`)
          setMsgs(prev => [...prev, { id: `stop-${Date.now()}`, role: 'assistant', text: '已停止。', status: 'cancelled', source: replySource, ...(turnId ? { turnId } : {}) }])
          return
        }
        // 4.4.22 P0-3：手机这头失败了，但请求可能已经送到电脑、答案也算完了 → 凭 turnId 去电脑上取回，
        // 别让「回包丢了」变成用户再问一遍（电脑那边还会再生成一次）
        if (result.stopReason === 'error' && turnId) {
          trace(lastCallIdRef.current || turnId, 'recover-start', `turn=${turnId}`)
          setNotice('正在取回这一轮结果…')
          const got = await recoverTurnResult(turnId, {
            getRecord: id => fetchTurnRecord(readClassAiConfig().endpoint, id),
            aborted: () => myController.signal.aborted,
          })
          if (myController.signal.aborted) {
            trace(lastCallIdRef.current || turnId, 'render-done', `stop=cancelled steps=${result.steps} chars=0 turn=${Date.now() - turnStartedAt}ms`)
            setMsgs(prev => [...prev, { id: `stop-${Date.now()}`, role: 'assistant', text: '已停止。', status: 'cancelled', source: replySource, turnId }])
            return
          }
          if (got) {
            const recoveredText = sanitizeFloatingReply(got)
            trace(lastCallIdRef.current || turnId, 'recover-done', `chars=${recoveredText.length} turn=${Date.now() - turnStartedAt}ms`)
            clearPendingTurn()
            persistHistory([...historyRef.current, { role: 'user', content: text }, { role: 'assistant', content: recoveredText }])
            setMsgs(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: recoveredText, status: 'complete', source: replySource, turnId }])
            return
          }
        }
        const replyText = sanitizeFloatingReply(result.replyText)
        // 4.4.18：本轮从提问到上屏的总耗时与结果，和 callId 日志对得上
        trace(lastCallIdRef.current || turnId || 'turn', 'render-done', `stop=${result.stopReason} steps=${result.steps} chars=${replyText.length} turn=${Date.now() - turnStartedAt}ms`)
        const newMessages = result.newMessages.map((m, index) => (
          index === result.newMessages.length - 1 && m.role === 'assistant' && m.content === result.replyText
            ? { ...m, content: replyText }
            : m
        ))
        // 本轮失败（没连上等）只显示提示，不写进模型历史：这次的提问没得到答案，下次问要重新带，
        // 否则失败提示和半截的提问会一直留在历史里被模型复读
        if (result.stopReason !== 'error') persistHistory([...historyRef.current, ...newMessages])
        // 4.4.25：结构化消息状态（complete / failed / cancelled）+ 来源 + 失败类型（errorKind 来自 AgentError.kind）
        const replyStatus: FloatMsgStatus = result.stopReason === 'error' ? 'failed' : result.stopReason === 'cancelled' ? 'cancelled' : 'complete'
        setMsgs(prev => [...prev, {
          id: `a-${Date.now()}`, role: 'assistant', text: replyText,
          status: replyStatus,
          source: replySource,
          ...(result.errorKind ? { errorKind: result.errorKind } : {}),
          ...(turnId ? { turnId } : {}),
          tools: result.toolTrace.map(t => ({ name: t.name, ok: t.ok })),
        }])
      }
    } catch (error) {
      if (abortRef.current !== myController) return
      trace(lastCallIdRef.current || turnId || 'turn', 'error', `ui ${errorDetail(error)} turn=${Date.now() - turnStartedAt}ms`)
      const ae = toAgentError(error)
      if (myController.signal.aborted) {
        setMsgs(prev => [...prev, { id: `stop-${Date.now()}`, role: 'assistant', text: '已停止。', status: 'cancelled', ...(turnId ? { turnId } : {}) }])
      } else {
        // 4.4.25 P1-7：按结构化错误给不同文案（超时 / 没连上 / 401 / 429 / 500 各不相同），未知错误才用兜底话术
        const text = ae.kind === 'unknown' ? '没答上来，稍后再试。' : ae.message
        setMsgs(prev => [...prev, { id: `err-${Date.now()}`, role: 'assistant', text, status: 'failed', errorKind: ae.kind, ...(turnId ? { turnId } : {}) }])
      }
    } finally {
      if (abortRef.current === myController) {
        pendingResolveRef.current = null
        setPending(null)
        resetStream()
        if (turnId) clearPendingTurn()
        setBusy(false)
        setNotice('')
        setStage('')
      }
    }
  }

  const stopTurn = () => {
    trace(lastCallIdRef.current || 'turn', 'stop-tap', `busy=${busy}`)
    resumeAbortRef.current = true
    gateRef.current.cancel()
    abortRef.current?.abort()
    // 4.4.25：除了断开本地连接，再按 callId 让电脑端网关取消这次模型调用（连接断开没传到时模型也不会白算）
    if (lastCallIdRef.current) void cancelGatewayCall(readClassAiConfig().endpoint, lastCallIdRef.current)
    if (pendingResolveRef.current) {
      pendingResolveRef.current('deny')
      pendingResolveRef.current = null
    }
    setPending(null)
    setBusy(false)
  }

  // 4.4.26：失败气泡上的「重新取结果」——手机这头没收到，但电脑上可能已经算完了。
  // 凭气泡上的 turnId 去问 /agent/turn/<id>：拿到最终答复就直接把失败气泡换成答案并补进历史。
  const retryTurnResult = async (m: FloatMsg) => {
    if (!m.turnId || retryingId) return
    setRetryingId(m.id)
    setNotice('正在向电脑要这一轮的结果…')
    try {
      const { state, text } = interpretTurnRecord(await fetchTurnRecord(readClassAiConfig().endpoint, m.turnId))
      if (state === 'done') {
        const reply = sanitizeFloatingReply(text)
        setMsgs(prev => prev.map(x => (x.id === m.id ? { ...x, text: reply, status: 'complete', errorKind: undefined } : x)))
        // 这一轮之前失败没进模型历史：现在补上「问 + 答」，后面接着聊才有上下文
        const list = msgs
        const idx = list.findIndex(x => x.id === m.id)
        let question = ''
        for (let i = idx - 1; i >= 0; i--) { if (list[i].role === 'user') { question = list[i].text; break } }
        if (question) persistHistory([...historyRef.current, { role: 'user', content: question }, { role: 'assistant', content: reply }])
        setNotice('')
        trace(m.turnId, 'retry-fetch', `state=done chars=${reply.length}`)
      } else if (state === 'error') {
        setMsgs(prev => prev.map(x => (x.id === m.id ? { ...x, text: `这一轮没能完成：${text}` } : x)))
        setNotice('')
        trace(m.turnId, 'retry-fetch', 'state=error')
      } else if (state === 'incomplete') {
        setMsgs(prev => prev.map(x => (x.id === m.id ? { ...x, text: '上一轮在电脑上只算到一半（还没得到最终答复手机就断了），再问一次吧。' } : x)))
        setNotice('')
        trace(m.turnId, 'retry-fetch', 'state=incomplete')
      } else if (state === 'pending') {
        setNotice('电脑还在算，过十几秒再点一次「重新取结果」')
      } else {
        setNotice('电脑上没有这一轮的存档（没送到或已过期），重新问一次吧')
        trace(m.turnId, 'retry-fetch', 'state=missing')
      }
    } catch {
      setNotice('还是连不上电脑，过会儿再试')
    } finally {
      setRetryingId('')
    }
  }

  const resolveApproval = (decision: ApprovalDecision) => {
    const fn = pendingResolveRef.current
    pendingResolveRef.current = null
    setPending(null)
    if (fn) fn(decision)
  }

  // 球体拖拽：按下记录起点，移动超过 4px 交给 Rust 移动窗口；没拖动则当点击展开。
  // 用 screenX/screenY：窗口本身在跟着指针移动，clientX 会原地打转。
  const dragRef = useRef<{
    x: number; y: number; moved: boolean; dragging: boolean
    chat?: { up: boolean; down: boolean } | null
  } | null>(null)
  // 拖动结束后浏览器仍可能补发一次 click，用它压掉，避免拖完位置把卡片弹开
  const suppressClickRef = useRef(false)
  const onBallClick = () => {
    if (suppressClickRef.current) { suppressClickRef.current = false; return }
    setOpen(true)
  }
  const onDragPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    suppressClickRef.current = false
    dragRef.current = { x: embedded ? e.clientX : e.screenX, y: embedded ? e.clientY : e.screenY, moved: false, dragging: false, chat: null }
    if (nativeBall || nativePanel) void invokeDesktop('floatball_start_drag')
  }
  const onDragPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const st = dragRef.current
    if (!st) return
    const cx = embedded ? e.clientX : e.screenX
    const cy = embedded ? e.clientY : e.screenY
    const dx = cx - st.x
    const dy = cy - st.y
    if (!st.moved && Math.hypot(dx, dy) > 4) {
      if (st.chat) {
        const horizontal = Math.abs(dx) > Math.abs(dy) * 1.15
        const canScroll = dy > 0 ? st.chat.up : st.chat.down
        if (!horizontal && canScroll) {
          // 纵向且消息还能滚：让消息区自己滚
          dragRef.current = null
          return
        }
        try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
        e.preventDefault()
      } else {
        try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
      }
      st.moved = true
      st.dragging = true
      suppressClickRef.current = true
    }
    if (st.moved) {
      st.x = cx
      st.y = cy
      if (embedded) {
        const prev = embeddedOffsetRef.current
        const root = e.currentTarget.parentElement
        if (!root) return
        const width = root.offsetWidth
        const height = root.offsetHeight
        const base = embeddedAnchorBase(width, height)
        const minX = 8 - base.left
        const maxX = window.innerWidth - 8 - base.left - width
        const minY = 8 - base.top
        const maxY = window.innerHeight - 8 - base.top - height
        const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))
        moveEmbeddedOffset({
          x: clamp(prev.x + dx, minX, maxX),
          y: clamp(prev.y + dy, minY, maxY),
        })
      } else if (!nativeBall && !nativePanel) {
        void invokeDesktop('floatball_drag_by', { dx, dy, panel: nativePanel })
      }
    }
  }
  const onDragPointerUp = () => {
    const wasClick = dragRef.current && !dragRef.current.moved
    dragRef.current = null
    // Windows 原生拖动可能吞掉最后的 click；原地松开仍必须能展开。
    if (wasClick && (nativeBall || nativePanel)) setOpen(true)
  }
  const onPanelDragPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null
    if (!target) return
    if (target.closest('button, input, textarea, select, a')) return
    const chat = target.closest('.fb-chat') as HTMLElement | null
    if (!chat) { onDragPointerDown(e); return }
    if (e.button !== 0 && e.pointerType === 'mouse') return
    suppressClickRef.current = false
    const scrollable = chat.scrollHeight > chat.clientHeight + 2
    chat.style.touchAction = scrollable ? 'pan-y' : 'none'
    dragRef.current = {
      x: embedded ? e.clientX : e.screenX,
      y: embedded ? e.clientY : e.screenY,
      moved: false,
      dragging: false,
      chat: scrollable ? {
        up: chat.scrollTop > 2,
        down: chat.scrollTop + chat.clientHeight < chat.scrollHeight - 2,
      } : null,
    }
    if (!scrollable) {
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    }
  }

  // 4.4.3：安卓原生悬浮卡片把「加待办 / 记一笔」这类原话暂存下来，这里取走自动发送（以前全仓没人消费）
  const pendingQueryTriedRef = useRef(false)
  useEffect(() => {
    if (pendingQueryTriedRef.current) return
    pendingQueryTriedRef.current = true
    const q = takeFloatBallPendingQuery()
    if (!q) return
    setOpen(true)
    // 新的待办原话马上会走 send()（自带新一轮存档），就别再去补拉上一轮的旧结果了
    resumeTriedRef.current = true
    void send(q)
    // 只在挂载时取一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // P2：上一轮还没结束进程就被杀（上滑划卡 / 一键清理）→ 重开后去电脑上把那一轮的结果要回来，不丢这一轮
  useEffect(() => {
    if (resumeTriedRef.current) return
    resumeTriedRef.current = true
    const pendingTurn = loadPendingTurn()
    if (!pendingTurn) return
    if (Date.now() - pendingTurn.startedAt > 30 * 60 * 1000) { clearPendingTurn(); return }
    resumeAbortRef.current = false
    setOpen(true)
    setBusy(true)
    setNotice('正在取回上一轮结果…')
    setMsgs(prev => (prev.some(m => m.role === 'user' && m.text === pendingTurn.text) ? prev : [...prev, { id: `u-${pendingTurn.startedAt}`, role: 'user', text: pendingTurn.text }]))
    const endpoint = readClassAiConfig().endpoint
    void (async () => {
      const resumeStartedAt = Date.now()
      const deadline = resumeStartedAt + 4 * 60 * 1000
      let answer = ''
      let msgStatus: FloatMsgStatus = 'failed'
      while (Date.now() < deadline && !resumeAbortRef.current) {
        try {
          const { state, text: got } = interpretTurnRecord(await fetchTurnRecord(endpoint, pendingTurn.id))
          if (state === 'done') { answer = got; msgStatus = 'complete'; break }
          if (state === 'error') { answer = `这一轮没能完成：${got}`; break }
          if (state === 'incomplete') { answer = '上一轮在电脑上只算到一半（还没得到最终答复手机就断了），再问一次吧。'; break }
          // 刚重开那一会儿电脑可能还没把记录落盘，给 20 秒宽限再判定「没送到」
          if (state === 'missing' && Date.now() - resumeStartedAt > 20_000) { answer = '上一轮的问题没送到电脑（当时没连上），没有结果，再问一次吧。'; break }
        } catch { /* 连不上电脑就继续等（电脑刚醒 / 手机刚切回 Wi-Fi） */ }
        await new Promise<void>(resolve => { window.setTimeout(resolve, 1500) })
      }
      if (resumeAbortRef.current) {
        clearPendingTurn()
        setBusy(false)
        setNotice('')
        return
      }
      if (!answer) answer = '上一轮的结果还没取回来（电脑那边可能还在算或已经关机），过一会儿再问一次吧。'
      clearPendingTurn()
      const replyText = sanitizeFloatingReply(answer)
      // 4.4.25：结构化消息状态 —— 取回来的结果只有确实是完整回答才算 complete，失败提示不进模型历史
      if (msgStatus === 'complete') persistHistory([...historyRef.current, { role: 'user', content: pendingTurn.text }, { role: 'assistant', content: replyText }])
      setMsgs(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: replyText, status: msgStatus, source: 'gateway', turnId: pendingTurn.id }])
      setBusy(false)
      setNotice('')
    })()
    // 只在挂载时试一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!expanded) {
    if (style === 'pocket') {
      return (
        <div className={`fb-root fb-window-root fb-pocket is-closed ${embedded ? 'fb-embedded' : ''}`} style={embedded ? { transform: `translate(${embeddedOffset.x}px, ${embeddedOffset.y}px)` } : undefined} data-fb-style="pocket">
          <button
            type="button"
            className="fb-pocket-ball"
            aria-label="打开资料哭悬浮球 Agent"
            onClick={onBallClick}
            onPointerDown={onDragPointerDown}
            onPointerMove={onDragPointerMove}
            onPointerUp={onDragPointerUp}
            onPointerCancel={() => { dragRef.current = null }}
          >
            <img src={logoUrl} alt="资料哭" draggable={false} />
            <i className="fb-online-dot" />
          </button>
        </div>
      )
    }
    return (
      <div className={`fb-root fb-window-root fb-mika is-closed ${embedded ? 'fb-embedded' : ''}`} style={embedded ? { transform: `translate(${embeddedOffset.x}px, ${embeddedOffset.y}px)` } : undefined} data-fb-style="mika">
        <button
          type="button"
          className="fb-mika-ball"
          aria-label="打开资料哭悬浮球 Agent"
          onClick={onBallClick}
          onPointerDown={onDragPointerDown}
          onPointerMove={onDragPointerMove}
          onPointerUp={onDragPointerUp}
          onPointerCancel={() => { dragRef.current = null }}
        >
          <img src={logoUrl} alt="资料哭" draggable={false} />
        </button>
      </div>
    )
  }

  const rootStyle = {
    ...(embedded ? { transform: `translate(${embeddedOffset.x}px, ${embeddedOffset.y}px)` } : {}),
    '--fb-w': `${panelSize.w}px`,
    '--fb-h': `${panelSize.h}px`,
  } as React.CSSProperties

  const largePanel = panelSize.w >= 500 || panelSize.h >= 720
  return (
    <div className={`fb-root fb-window-root fb-${style} is-open ${embedded ? 'fb-embedded' : ''}`} style={rootStyle} data-fb-style={style}>
      <section
        className="fb-panel"
        ref={panelRef}
        role="dialog"
        aria-label="资料哭悬浮球 Agent"
        onPointerDown={onPanelDragPointerDown}
        onPointerMove={onDragPointerMove}
        onPointerUp={onDragPointerUp}
        onPointerCancel={() => { dragRef.current = null }}
      >
        <header className="fb-panel-head">
          <img src={logoUrl} alt="资料哭" className="fb-panel-avatar" draggable={false} />
          <div className="fb-panel-title">
            <b>资料哭 Agent</b>
          </div>
          <button
            type="button"
            className="fb-icon-btn"
            title={largePanel ? '还原窗口' : '放大窗口'}
            aria-label="切换窗口大小"
            onPointerDown={e => e.stopPropagation()}
            onClick={togglePanelSize}
          >{largePanel ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
          <button type="button" className="fb-icon-btn" aria-label="收起悬浮球" onPointerDown={e => e.stopPropagation()} onClick={() => setOpen(false)}><X size={15} /></button>
        </header>

        <div className="fb-chat" ref={listRef}>
          {msgs.length === 0 && !pending && (
            <div className="fb-empty">
              <span>有什么可以帮你？</span>
              <div className="fb-quick">
                {QUICK_ASKS.map(q => (
                  <button type="button" key={q} disabled={busy} onPointerDown={e => e.stopPropagation()} onClick={() => void send(q)}>{q}</button>
                ))}
              </div>
            </div>
          )}
          {msgs.map(m => (
            <div key={m.id} className={`fb-msg ${m.role === 'user' ? 'is-user' : 'is-ai'}`}>
              <div className="fb-bubble">
                {m.role === 'assistant' ? <MarkdownText text={m.text} /> : <span>{m.text}</span>}
                {m.role === 'assistant' && m.tools && m.tools.length > 0 && (
                  <div className="fb-tools">
                    {m.tools.map((t, i) => <em key={`${t.name}-${i}`} className={t.ok ? '' : 'is-fail'}>{t.name}</em>)}
                  </div>
                )}
                {m.role === 'assistant' && m.status === 'failed' && m.turnId && (
                  <button
                    type="button"
                    className="fb-retry-result"
                    disabled={busy || retryingId !== ''}
                    onPointerDown={e => e.stopPropagation()}
                    onClick={() => void retryTurnResult(m)}
                  >{retryingId === m.id ? '正在取…' : '重新取结果'}</button>
                )}
              </div>
            </div>
          ))}
          {pending && (
            <div className="fb-approval" role="alertdialog" aria-label="工具执行确认">
              <b>请求确认：{pending.title}</b>
              <p>{pending.detail}</p>
              <div className="fb-approval-actions">
                <button type="button" className="is-primary" onClick={() => resolveApproval('once')}>允许这一次</button>
                <button type="button" onClick={() => resolveApproval('deny')}>拒绝</button>
              </div>
            </div>
          )}
          {busy && streamText && (
            <div className="fb-msg is-ai">
              <div className="fb-bubble"><MarkdownText text={streamText} /></div>
            </div>
          )}
          {busy && !streamText && <div className="fb-typing"><i /><i /><i /><span>{stage ? `${stage} · 已等 ${waitSec} 秒` : notice ? `${notice} · 已等 ${waitSec} 秒` : waitStageText(waitSec)}</span></div>}
        </div>

        {notice && !busy && <div className="fb-notice">{notice}</div>}

        <div className="fb-input-row">
          <input
            ref={inputRef}
            aria-label="问悬浮球 Agent"
            placeholder={dictating
              ? (dictPartial ? `正在听：${dictPartial}` : '正在听，松开变文字…')
              : (canDictate ? '问资料哭 Agent…（长按说话）' : '问资料哭 Agent…')}
            value={input}
            disabled={busy}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !busy && !e.nativeEvent.isComposing) void send() }}
            onPointerDown={onInputPointerDown}
            onPointerMove={onInputPointerMove}
            onPointerUp={onInputPointerEnd}
            onPointerCancel={onInputPointerCancel}
            onPointerLeave={onInputPointerEnd}
            onContextMenu={canDictate ? e => e.preventDefault() : undefined}
            style={canDictate ? { userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as React.CSSProperties : undefined}
          />
          {busy
            ? <button type="button" className="fb-send is-stop" aria-label="停止" onPointerDown={e => e.stopPropagation()} onClick={stopTurn}><Square size={13} /></button>
            : <button type="button" className="fb-send" aria-label="发送" disabled={!input.trim()} onPointerDown={e => e.stopPropagation()} onClick={() => void send()}><Send size={14} /></button>}
        </div>

        {msgs.length > 0 && (
          <div className="fb-foot-links">
            <button type="button" onPointerDown={e => e.stopPropagation()} onClick={() => { setMsgs([]); persistHistory([]); gateRef.current.clearSessionApprovals() }}>清空对话</button>
          </div>
        )}

        {dictating && (
          <div className={`fb-voice-hud${dictCancel ? ' is-cancel' : ''}`} aria-hidden="true">
            <div className="fb-voice-hud-hint">{dictCancel ? '松开 取消' : (dictHint || '松手转文字，上移取消')}</div>
            <div className="fb-voice-hud-text">{dictPartial}</div>
            <div className="fb-voice-hud-wave">
              {Array.from({ length: 31 }).map((_, i) => {
                const env = Math.pow(Math.sin((Math.PI * i) / 30), 0.55)
                const h = Math.round(4 + 32 * env * (0.32 + 0.68 * dictLevel))
                return <i key={i} style={{ height: `${h}px`, animationDelay: `${(i % 7) * -0.11}s`, animationDuration: `${0.72 + (i % 5) * 0.09}s` }} />
              })}
            </div>
          </div>
        )}
      </section>
      <button
        type="button"
        className="fb-corner-resize"
        title="拖动调整大小"
        aria-label="拖动调整窗口大小"
        onPointerDown={onCornerResizeDown}
        onPointerMove={onCornerResizeMove}
        onPointerUp={onCornerResizeUp}
        onPointerCancel={onCornerResizeUp}
      >
        <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
          <path d="M23 8 A15 15 0 0 1 8 23" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}

/** 供主界面（App）监听悬浮球待办原话：其他窗口写入后触发一次发送。 */
export function readPendingFloatQueryFromStorage(): string {
  try {
    const raw = (localStorage.getItem(FLOATBALL_PENDING_QUERY_KEY) || '').trim()
    if (raw) localStorage.removeItem(FLOATBALL_PENDING_QUERY_KEY)
    return raw
  } catch { return '' }
}