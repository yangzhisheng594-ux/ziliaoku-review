import { describe, expect, it } from 'vitest'
import { AgentError, isRetryableAgentError, kindForHttpStatus, toAgentError } from './agentError'
import { isRetryable } from './modelClient'
import { httpAgentError } from '../classAi'

describe('AgentError（4.4.25 P1-7 结构化错误）', () => {
  it('HTTP 状态码按 kind 归类', () => {
    expect(kindForHttpStatus(401)).toBe('auth')
    expect(kindForHttpStatus(403)).toBe('auth')
    expect(kindForHttpStatus(429)).toBe('rate_limited')
    expect(kindForHttpStatus(500)).toBe('server')
    expect(kindForHttpStatus(400)).toBe('bad_request')
  })

  it('可重试的只有没送到 / 超时 / 限流 / 5xx；401、取消、断流、400 不重试', () => {
    const mk = (kind: ConstructorParameters<typeof AgentError>[0]['kind']) => new AgentError({ kind, message: kind })
    expect(mk('not_delivered').retryable).toBe(true)
    expect(mk('timeout').retryable).toBe(true)
    expect(mk('rate_limited').retryable).toBe(true)
    expect(mk('server').retryable).toBe(true)
    expect(mk('auth').retryable).toBe(false)
    expect(mk('cancelled').retryable).toBe(false)
    expect(mk('stream_broken').retryable).toBe(false)
    expect(mk('bad_request').retryable).toBe(false)
  })

  it('modelClient.isRetryable 读结构化 kind，也兼容老的纯文案错误', () => {
    expect(isRetryable(new AgentError({ kind: 'auth', message: '模型接口拒绝访问（HTTP 401）' }))).toBe(false)
    expect(isRetryable(new AgentError({ kind: 'not_delivered', message: '没连上，稍后再试。' }))).toBe(true)
    expect(isRetryable(new Error('没连上，稍后再试。（局域网超时）'))).toBe(true)
    expect(isRetryable(new Error('模型接口拒绝访问（HTTP 401）：bad key'))).toBe(false)
  })

  it('四种失败文案各不相同（Key 错 / 超时 / 断网 / 500）', () => {
    const auth = httpAgentError(401, '{"error":{"message":"令牌不对"}}')
    const server = httpAgentError(500, 'Internal Server Error')
    const timeout = new AgentError({ kind: 'timeout', message: '等电脑回话超时了（局域网），稍后再试。' })
    const offline = toAgentError(new Error('连不上模型接口，检查网络、接口地址或跨域限制'))
    const texts = new Set([auth.message, server.message, timeout.message, offline.message])
    expect(texts.size).toBe(4)
    expect(auth.kind).toBe('auth')
    expect(auth.http).toBe(401)
    expect(server.kind).toBe('server')
    expect(offline.kind).toBe('not_delivered')
  })

  it('429 限流与 409 正在处理各自有独立 kind 与文案', () => {
    const rl = httpAgentError(429, '{"error":{"message":"请求太快了"}}')
    expect(rl.kind).toBe('rate_limited')
    expect(rl.message).toContain('限流')
    const busy = httpAgentError(409, '{"error":{"message":"这次调用电脑上还在算"}}')
    expect(busy.kind).toBe('bad_request')
    expect(busy.message).toContain('还在处理')
  })

  it('isRetryableAgentError 对结构化错误直接给结果', () => {
    expect(isRetryableAgentError(new AgentError({ kind: 'stream_broken', message: '回答到一半断了' }))).toBe(false)
    expect(isRetryableAgentError(new AgentError({ kind: 'timeout', message: '超时' }))).toBe(true)
  })
})