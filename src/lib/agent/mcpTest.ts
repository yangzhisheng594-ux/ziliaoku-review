/**
 * 4.4.3：MCP 服务器连通测试（纯函数可单测 + fetch 封装）。
 * 以前只要 HTTP 200 就报「可用」；现在必须真的拿到 JSON-RPC 的 result，错误体、SSE 解析失败、拦截页都算失败。
 * 仅测试连通，服务器上的工具尚未接入模型调用。
 */

export type McpProbeServer = {
  url: string
  transport: 'http' | 'sse' | 'stdio'
  token: string
  headers: { name: string; value: string }[]
  timeoutSec: number
  allowLocalHttp: boolean
  oauth: boolean
}

export type McpProbeResult = { ok: boolean; text: string }

export function isPrivateMcpUrl(raw: string): boolean {
  let host = ''
  try {
    host = new URL(raw).hostname.toLowerCase()
  } catch {
    return false
  }
  if (host === 'localhost' || host === '::1' || host === '[::1]' || host.endsWith('.local')) return true
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true
  const m = host.match(/^172\.(\d+)\./)
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true
  return false
}

/** 返回 null 表示可以测；否则返回不能测的原因。 */
export function mcpPrecheck(server: McpProbeServer): string | null {
  if (server.transport === 'stdio') return '连接失败：本机进程（stdio）需要运行环境，尚未接入'
  if (server.oauth) return '连接失败：OAuth 2.1 登录尚未接入，请先用访问令牌'
  if (!/^https?:\/\//i.test(server.url.trim())) return '连接失败：地址要填 http:// 或 https://'
  if (isPrivateMcpUrl(server.url) && !server.allowLocalHttp) return '连接失败：本机/局域网地址要先勾选「允许本机/局域网 HTTP」'
  return null
}

function extractJsonRpcVerdict(obj: unknown): McpProbeResult | null {
  if (!obj || typeof obj !== 'object') return null
  const rec = obj as Record<string, unknown>
  if (rec.error && typeof rec.error === 'object') {
    const err = rec.error as Record<string, unknown>
    return { ok: false, text: `连接失败：${String(err.message || err.code || '服务器返回错误')}` }
  }
  if (rec.result && typeof rec.result === 'object') {
    const r = rec.result as Record<string, unknown>
    const info = (r.serverInfo && typeof r.serverInfo === 'object' ? r.serverInfo : {}) as Record<string, unknown>
    const name = String(info.name || '').trim()
    const ver = String(info.version || '').trim()
    const label = [name, ver].filter(Boolean).join(' ')
    const proto = String(r.protocolVersion || '').trim()
    return { ok: true, text: `可用 · 已握手${label ? `（${label}）` : ''}${proto ? ` · ${proto}` : ''}` }
  }
  return null
}

/** 解析 initialize 响应：支持普通 JSON、SSE（data: 行）和批量数组；解析不出 JSON-RPC result 就算失败。 */
export function parseMcpInitializeResponse(body: string, contentType: string): McpProbeResult {
  const text = String(body || '').trim()
  if (!text) return { ok: false, text: '连接失败：服务器返回空内容' }
  const isSse = /text\/event-stream/i.test(contentType || '') || /^data:/m.test(text)
  const candidates: string[] = []
  if (isSse) {
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^data:\s*(.+)$/)
      if (m) candidates.push(m[1].trim())
    }
  } else {
    candidates.push(text)
  }
  for (const raw of candidates) {
    try {
      const parsed = JSON.parse(raw) as unknown
      const list = Array.isArray(parsed) ? parsed : [parsed]
      for (const item of list) {
        const verdict = extractJsonRpcVerdict(item)
        if (verdict) return verdict
      }
    } catch {
      // 这一行不是 JSON，继续下一行
    }
  }
  if (/<html|<!doctype/i.test(text)) return { ok: false, text: '连接失败：返回的是网页而不是 MCP 响应（地址可能不对）' }
  return { ok: false, text: '连接失败：响应里没有 JSON-RPC 的 result（不是 MCP 服务器或协议不兼容）' }
}

export async function probeMcpServer(server: McpProbeServer, appVersion: string): Promise<McpProbeResult> {
  const pre = mcpPrecheck(server)
  if (pre) return { ok: false, text: pre }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(Math.max(1, server.timeoutSec || 30), 20) * 1000)
  const authHeaders: Record<string, string> = {
    ...(server.token ? { authorization: `Bearer ${server.token}` } : {}),
    ...Object.fromEntries(server.headers.filter(h => h.name.trim()).map(h => [h.name.trim(), h.value])),
  }
  try {
    if (server.transport === 'sse') {
      const res = await fetch(server.url, {
        method: 'GET',
        headers: { accept: 'text/event-stream', ...authHeaders },
        signal: controller.signal,
      })
      if (!res.ok) return { ok: false, text: `连接失败：HTTP ${res.status}` }
      const ct = res.headers.get('content-type') || ''
      if (!/text\/event-stream/i.test(ct)) return { ok: false, text: `连接失败：不是 SSE 流（content-type ${ct || '空'}）` }
      return { ok: true, text: '可用 · SSE 流已连通（尚未握手，工具调用未接入）' }
    }
    const res = await fetch(server.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...authHeaders,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'ziliaoku', version: appVersion || 'dev' } },
      }),
      signal: controller.signal,
    })
    const body = (await res.text()).slice(0, 20000)
    if (!res.ok) return { ok: false, text: `连接失败：HTTP ${res.status}${body ? ` · ${body.slice(0, 60)}` : ''}` }
    return parseMcpInitializeResponse(body, res.headers.get('content-type') || '')
  } catch (e) {
    const msg = e instanceof Error ? (e.name === 'AbortError' ? '超时' : e.message) : String(e)
    return { ok: false, text: `连接失败：${msg || '网络错误'}` }
  } finally {
    clearTimeout(timer)
  }
}