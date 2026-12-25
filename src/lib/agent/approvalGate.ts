/**
 * 工具审批与门禁（融合 Mika ApprovalStore.kt / TaskGate.kt / RunGate 的经验）：
 * - 风险三级：read（只读，免确认）/ write（写本机数据，需确认）/ external（对外发布、上传、扣费，更严）。
 * - 放行范围三档：once（允许这一次）/ task（本次任务内同工具不再问）/ session（本次会话内同工具不再问）。
 *   external 风险禁止 session 档（防一次放行后静默反复外发），只给 once / task / deny。
 * - epoch 代次：每次取消/新任务递增，挂起等待确认期间发生取消时，旧确认的回调回来后因 epoch 不一致直接拒绝执行
 *   （对应 Mika RunGate.pausedInstanceId 防「旧暂停点击放行新暂停」的思路）。
 * - 幂等表：同一 tool_call_id + 同名同参重复到达时直接返回缓存结果，副作用只执行一次（学 RunIdempotency.kt）。
 */

export type ToolRisk = 'read' | 'write' | 'external'
export type ApprovalDecision = 'once' | 'task' | 'session' | 'deny'

export type ApprovalRequest = {
  requestId: string
  taskId: string
  toolName: string
  risk: ToolRisk
  title: string
  detail: string
  argsPreview: string
}

export type GateDecision = {
  allowed: boolean
  /** true 表示本次直接执行、不需要弹确认卡 */
  auto: boolean
  reason: 'read_tool' | 'task_allowed' | 'session_allowed' | 'user_once' | 'user_denied'
}

export type CachedToolResult = { content: string; ok: boolean }

const MAX_IDEMPOTENCY_ENTRIES = 120

export class ApprovalGate {
  private epochValue = 0
  private taskIdValue = 'task-0'
  private readonly taskApprovals = new Set<string>()
  private readonly sessionApprovals = new Set<string>()
  private readonly completed = new Map<string, CachedToolResult>()
  private readonly pendingCancel = new Map<string, () => void>()
  private cancelledEpochs = new Set<number>()

  get epoch(): number { return this.epochValue }
  get currentTaskId(): string { return this.taskIdValue }

  /** 开启新一轮用户指令任务：换 taskId，保留 session 级放行，丢弃旧任务级放行并取消挂起。 */
  beginTask(taskId: string): number {
    this.cancelPending()
    this.taskIdValue = taskId
    this.taskApprovals.clear()
    this.epochValue += 1
    this.trimCancelledEpochs()
    return this.epochValue
  }

  /** 用户主动停止：当前 epoch 立即作废，所有挂起中的审批 Promise 收到 deny。 */
  cancel(): void {
    this.cancelledEpochs.add(this.epochValue)
    this.epochValue += 1
    this.taskApprovals.clear()
    this.cancelPending()
    this.trimCancelledEpochs()
  }

  isEpochValid(epoch: number): boolean {
    return epoch === this.epochValue && !this.cancelledEpochs.has(epoch)
  }

  private trimCancelledEpochs() {
    while (this.cancelledEpochs.size > 32) {
      const oldest = this.cancelledEpochs.values().next().value
      if (oldest === undefined) break
      this.cancelledEpochs.delete(oldest)
    }
  }

  private cancelPending() {
    for (const rejectOrDeny of [...this.pendingCancel.values()]) {
      try { rejectOrDeny() } catch { /* 忽略单个回调异常，保证其余全部取消 */ }
    }
    this.pendingCancel.clear()
  }

  registerPending(requestId: string, onCancelled: () => void): () => void {
    this.pendingCancel.set(requestId, onCancelled)
    return () => { this.pendingCancel.delete(requestId) }
  }

  check(toolName: string, risk: ToolRisk): GateDecision {
    if (risk === 'read') return { allowed: true, auto: true, reason: 'read_tool' }
    if (this.taskApprovals.has(toolName)) return { allowed: true, auto: true, reason: 'task_allowed' }
    if (risk === 'write' && this.sessionApprovals.has(toolName)) {
      return { allowed: true, auto: true, reason: 'session_allowed' }
    }
    return { allowed: false, auto: false, reason: 'user_denied' }
  }

  /** 把用户确认结果落进放行规则；返回最终结果。external 永不接受 session 档。 */
  applyDecision(request: Pick<ApprovalRequest, 'toolName' | 'risk'>, decision: ApprovalDecision): GateDecision {
    if (decision === 'deny') return { allowed: false, auto: false, reason: 'user_denied' }
    if (decision === 'once') return { allowed: true, auto: true, reason: 'user_once' }
    if (decision === 'task') {
      this.taskApprovals.add(request.toolName)
      return { allowed: true, auto: true, reason: 'task_allowed' }
    }
    if (decision === 'session' && request.risk === 'write') {
      this.sessionApprovals.add(request.toolName)
      return { allowed: true, auto: true, reason: 'session_allowed' }
    }
    // external 传 session 时降级为仅本次允许，绝不越权持久放行外发
    return { allowed: true, auto: true, reason: 'user_once' }
  }

  clearSessionApprovals(): void { this.sessionApprovals.clear() }

  sessionApprovedTools(): string[] { return [...this.sessionApprovals] }

  cachedResult(callId: string, signature: string): CachedToolResult | undefined {
    return this.completed.get(`${callId}|${signature}`)
  }

  rememberResult(callId: string, signature: string, result: CachedToolResult): void {
    this.completed.set(`${callId}|${signature}`, result)
    while (this.completed.size > MAX_IDEMPOTENCY_ENTRIES) {
      const oldest = this.completed.keys().next().value
      if (oldest === undefined) break
      this.completed.delete(oldest)
    }
  }
}
