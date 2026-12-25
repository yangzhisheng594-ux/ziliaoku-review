import { describe, expect, it } from 'vitest'
import { ApprovalGate } from './approvalGate'

describe('ApprovalGate（学 Mika ApprovalStore / TaskGate）', () => {
  it('只读免确认；once 不落白名单；task 只在同任务内有效', () => {
    const gate = new ApprovalGate()
    expect(gate.check('list_todos', 'read').auto).toBe(true)
    gate.applyDecision({ toolName: 'add_todo', risk: 'write' }, 'once')
    expect(gate.check('add_todo', 'write').auto).toBe(false)
    gate.applyDecision({ toolName: 'add_todo', risk: 'write' }, 'task')
    expect(gate.check('add_todo', 'write').reason).toBe('task_allowed')
    gate.beginTask('task-2')
    expect(gate.check('add_todo', 'write').auto).toBe(false)
  })

  it('session 放行只对 write 生效；external 传 session 降级为 once，防外发越权', () => {
    const gate = new ApprovalGate()
    gate.applyDecision({ toolName: 'create_note', risk: 'write' }, 'session')
    expect(gate.check('create_note', 'write').auto).toBe(true)
    gate.applyDecision({ toolName: 'publish_post', risk: 'external' }, 'session')
    expect(gate.check('publish_post', 'external').auto).toBe(false)
    gate.beginTask('t9')
    // write session 跨任务保留；task 与 external once 都不跨任务
    expect(gate.check('create_note', 'write').reason).toBe('session_allowed')
  })

  it('取消后 epoch 失效，旧 epoch 的异步确认不可再执行', () => {
    const gate = new ApprovalGate()
    const epoch = gate.beginTask('t1')
    expect(gate.isEpochValid(epoch)).toBe(true)
    let cancelledCalled = 0
    const off = gate.registerPending('req1', () => { cancelledCalled += 1 })
    gate.cancel()
    expect(cancelledCalled).toBe(1)
    expect(gate.isEpochValid(epoch)).toBe(false)
    expect(gate.isEpochValid(gate.epoch)).toBe(true)
    off()
  })

  it('幂等表按 callId+签名去重，同 callId 不同参数不串结果', () => {
    const gate = new ApprovalGate()
    gate.rememberResult('call-1', 'sigA', { content: 'ok-A', ok: true })
    expect(gate.cachedResult('call-1', 'sigA')).toEqual({ content: 'ok-A', ok: true })
    expect(gate.cachedResult('call-1', 'sigB')).toBeUndefined()
  })
})
