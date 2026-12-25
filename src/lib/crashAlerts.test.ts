import { describe, expect, it } from 'vitest'
import { buildCrashRequest, truncateUtf8, type CrashPayload } from './crashAlerts'

const payload: CrashPayload = {
  kind: 'js',
  time: 1766000000000,
  version: '1.1.33',
  platform: 'android',
  device: 'OnePlus PJZ110',
  page: '/home',
  message: '测试错误',
  stack: 'Error: boom\n    at test.ts:1:1',
}

describe('崩溃报警：企业微信机器人兼容', () => {
  it('企微 URL 使用 msgtype/text.content，不使用飞书的 msg_type', () => {
    const req = buildCrashRequest('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test', payload) as {
      msgtype?: string
      text?: { content?: string }
      msg_type?: string
    }
    expect(req.msgtype).toBe('text')
    expect(req.msg_type).toBeUndefined()
    expect(req.text?.content).toContain('【资料哭崩溃报警】')
    expect(req.text?.content).toContain('测试错误')
  })

  it('长中文堆栈按 UTF-8 字节截断到 2000 字节内', () => {
    const req = buildCrashRequest('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test', {
      ...payload,
      stack: '错误堆栈'.repeat(1000),
    }) as { text?: { content?: string } }
    const content = req.text?.content ?? ''
    expect(new TextEncoder().encode(content).length).toBeLessThanOrEqual(2000)
    expect(content).toContain('…（已截断）')
  })

  it('飞书 URL 保持 msg_type/content.text', () => {
    const req = buildCrashRequest('https://open.feishu.cn/open-apis/bot/v2/hook/abc', payload) as {
      msg_type?: string
      content?: { text?: string }
    }
    expect(req.msg_type).toBe('text')
    expect(req.content?.text).toContain('【资料哭崩溃报警】')
  })

  it('截断不切坏 emoji / 代理对', () => {
    const out = truncateUtf8('崩溃😀崩溃😀崩溃😀', 13)
    expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(13)
    expect(out).not.toContain('\uFFFD')
  })
})