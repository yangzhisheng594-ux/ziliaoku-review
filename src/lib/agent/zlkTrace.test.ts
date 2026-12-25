import { describe, expect, it } from 'vitest'
import { errorDetail, newCallId, traceLine } from './zlkTrace'

describe('zlkTrace（4.4.18 全链路追踪）', () => {
  it('newCallId 每次不同，前缀 c，长度固定', () => {
    let n = 0
    const ids = new Set<string>()
    for (let i = 0; i < 50; i += 1) ids.add(newCallId(1798208133077 + n++, () => Math.random()))
    expect(ids.size).toBe(50)
    const one = newCallId(1798208133077, () => 0.5)
    expect(one.startsWith('c')).toBe(true)
    expect(one).toMatch(/^c[0-9a-z]{9,}$/)
  })

  it('traceLine 单行、带毫秒时间戳与 callId、阶段可检索', () => {
    const line = traceLine('cabc123', 'first-chunk', 'bytes=12', new Date(1798208133077))
    expect(line.startsWith('[ZlkTrace] 1798208133077 cabc123 first-chunk')).toBe(true)
    expect(line.includes('\n')).toBe(false)
  })

  it('traceLine 把换行压平并截断超长 detail，避免一次打印整段正文', () => {
    const line = traceLine('cx', 'error', 'line1\nline2\t\tline3 ' + 'x'.repeat(400))
    expect(line.includes('\n')).toBe(false)
    expect(line.length).toBeLessThanOrEqual('[ZlkTrace] '.length + 13 + 1 + 2 + 1 + 5 + 1 + 200)
  })

  it('errorDetail 带异常类型与 HTTP 码，不含堆栈', () => {
    const err = new Error('模型接口报错（HTTP 502）') as Error & { status?: number }
    err.status = 502
    const d = errorDetail(err)
    expect(d).toContain('type=Error')
    expect(d).toContain('http=502')
    expect(d).not.toContain('\n')
    expect(errorDetail('boom')).toContain('type=string')
  })
})
