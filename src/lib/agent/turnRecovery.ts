/**
 * P2：一轮问答「进程被杀也不丢」的本地存档与结果翻译。
 * - 发问题前把 {id, text, startedAt} 写进 localStorage；请求头带 X-Zlk-Turn: id；
 *   电脑端网关（controller.py）把这轮结果写进 turns/<id>.json。
 * - 进程被杀/App 重开后，读这条记录去问电脑要结果；拿到后补进对话并清掉存档。
 * 纯本地逻辑，方便单测。
 */

export type PendingTurn = { id: string; text: string; startedAt: number }
export const PENDING_TURN_KEY = 'zlk.agent.pending-turn.v1'
const TURN_ID_RE = /^[A-Za-z0-9_-]{6,64}$/

function storage(): Storage | null {
  try { return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null } catch { return null }
}

/** 新的轮次 id：只含字母数字和短横线，和电脑端 turns/<id>.json 校验规则一致。 */
export function newTurnId(now: number = Date.now()): string {
  return `t${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function savePendingTurn(turn: PendingTurn): void {
  try { storage()?.setItem(PENDING_TURN_KEY, JSON.stringify(turn)) } catch { /* 存不进就退化成旧行为 */ }
}

export function loadPendingTurn(): PendingTurn | null {
  const store = storage()
  if (!store) return null
  try {
    const raw = store.getItem(PENDING_TURN_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<PendingTurn>
    if (!value || typeof value.id !== 'string' || !TURN_ID_RE.test(value.id) || typeof value.text !== 'string') return null
    return { id: value.id, text: value.text, startedAt: typeof value.startedAt === 'number' ? value.startedAt : Date.now() }
  } catch { return null }
}

export function clearPendingTurn(): void {
  try { storage()?.removeItem(PENDING_TURN_KEY) } catch { /* ignore */ }
}

export type TurnRecord = { id?: string; status?: string; text?: string; error?: string; tool_calls?: unknown }

export type TurnRecordState = 'pending' | 'done' | 'error' | 'missing' | 'incomplete'

/**
 * 把电脑端 turns/<id>.json 翻译成五选一：
 * - pending   还在算 → 继续等
 * - done      拿到最终答复（text 非空）
 * - error     电脑那边报错（text 是原因）
 * - missing   电脑上没这轮记录（请求没送到 / 记录被清）
 * - incomplete 算完了但只有工具调用、没有给用户的最终文字（进程死在工具步骤中间）
 */
export function interpretTurnRecord(record: unknown): { state: TurnRecordState; text: string } {
  if (!record || typeof record !== 'object') return { state: 'missing', text: '' }
  const rec = record as TurnRecord
  const status = typeof rec.status === 'string' ? rec.status : ''
  if (status === 'running') return { state: 'pending', text: '' }
  if (status === 'done') {
    const text = typeof rec.text === 'string' ? rec.text.trim() : ''
    return text ? { state: 'done', text } : { state: 'incomplete', text: '' }
  }
  if (status === 'error') {
    const error = typeof rec.error === 'string' && rec.error.trim() ? rec.error.trim() : '电脑那边报错了'
    return { state: 'error', text: error }
  }
  return { state: 'missing', text: '' }
}