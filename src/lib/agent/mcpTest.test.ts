import { describe, expect, it } from 'vitest'
import { isPrivateMcpUrl, mcpPrecheck, parseMcpInitializeResponse, probeMcpServer, type McpProbeServer } from './mcpTest'

const base: McpProbeServer = { url: 'https://mcp.example.com/mcp', transport: 'http', token: '', headers: [], timeoutSec: 30, allowLocalHttp: false, oauth: false }

describe('mcpTest（4.4.3 MCP 连通测试）', () => {
  it('内网/本机地址识别', () => {
    expect(isPrivateMcpUrl('http://127.0.0.1:8080/mcp')).toBe(true)
    expect(isPrivateMcpUrl('http://192.168.1.5:3000/mcp')).toBe(true)
    expect(isPrivateMcpUrl('http://172.20.1.1/mcp')).toBe(true)
    expect(isPrivateMcpUrl('http://172.32.1.1/mcp')).toBe(false)
    expect(isPrivateMcpUrl('http://machine.local/mcp')).toBe(true)
    expect(isPrivateMcpUrl('https://mcp.example.com/mcp')).toBe(false)
    expect(isPrivateMcpUrl('not a url')).toBe(false)
  })

  it('预检：stdio / OAuth / 非法地址 / 本机 HTTP 未勾选都直接失败', () => {
    expect(mcpPrecheck({ ...base, transport: 'stdio' })).toContain('stdio')
    expect(mcpPrecheck({ ...base, oauth: true })).toContain('OAuth')
    expect(mcpPrecheck({ ...base, url: 'ftp://x' })).toContain('http://')
    expect(mcpPrecheck({ ...base, url: 'http://127.0.0.1:8080/mcp' })).toContain('允许本机/局域网 HTTP')
    expect(mcpPrecheck({ ...base, url: 'http://127.0.0.1:8080/mcp', allowLocalHttp: true })).toBeNull()
    expect(mcpPrecheck(base)).toBeNull()
  })

  it('解析 initialize 响应：普通 JSON / SSE / 批量 / error / 空 / HTML 都不误报可用', () => {
    const ok = parseMcpInitializeResponse(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'demo', version: '1.2' } } }), 'application/json')
    expect(ok.ok).toBe(true)
    expect(ok.text).toContain('已握手')
    expect(ok.text).toContain('demo 1.2')

    const sse = parseMcpInitializeResponse('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2024-11-05"}}\n\n', 'text/event-stream')
    expect(sse.ok).toBe(true)

    const batch = parseMcpInitializeResponse(JSON.stringify([{ jsonrpc: '2.0', method: 'notifications/progress' }, { jsonrpc: '2.0', id: 1, result: {} }]), 'application/json')
    expect(batch.ok).toBe(true)

    expect(parseMcpInitializeResponse(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } }), 'application/json')).toMatchObject({ ok: false })
    expect(parseMcpInitializeResponse('', 'application/json').ok).toBe(false)
    expect(parseMcpInitializeResponse('<!doctype html><html>login</html>', 'text/html').ok).toBe(false)
    expect(parseMcpInitializeResponse('{"hello":"world"}', 'application/json').ok).toBe(false)
  })

  it('HTTP 200 但返回网页 / 非 JSON-RPC 不算可用；真 result 才算', async () => {
    const origFetch = globalThis.fetch
    try {
      globalThis.fetch = (async () => new Response('<html>captive portal</html>', { status: 200, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch
      const bad = await probeMcpServer(base, '4.4.3')
      expect(bad.ok).toBe(false)

      globalThis.fetch = (async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'srv', version: '0.1' } } }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
      const good = await probeMcpServer(base, '4.4.3')
      expect(good.ok).toBe(true)
      expect(good.text).toContain('可用')

      globalThis.fetch = (async () => new Response('nope', { status: 401 })) as unknown as typeof fetch
      const unauth = await probeMcpServer(base, '4.4.3')
      expect(unauth.ok).toBe(false)
      expect(unauth.text).toContain('HTTP 401')
    } finally {
      globalThis.fetch = origFetch
    }
  })
})