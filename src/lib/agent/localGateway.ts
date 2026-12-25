/**
 * 本机模型网关（E:\LocalModels\_panel\controller.py，7777 面板 + Basalt 引擎）统一参数。
 * 三个入口同一套 Key，模型按请求里的 model 按需切换：
 * - 电脑：http://127.0.0.1:7777/v1
 * - 手机同 Wi-Fi：http://192.168.1.101:7777/v1
 * - 公网隧道（Cloudflare 命名隧道，家里电脑长期开机）：https://aijiayouzhan.com/v1
 */
export const LOCAL_GATEWAY_API_KEY = 'REDACTED_FOR_REVIEW'
export const LOCAL_GATEWAY_DESKTOP_ENDPOINT = 'http://127.0.0.1:7777/v1'
export const LOCAL_GATEWAY_LAN_ENDPOINT = 'http://192.168.1.101:7777/v1'
export const LOCAL_GATEWAY_PUBLIC_ENDPOINT = 'https://aijiayouzhan.com/v1'

export const LOCAL_GATEWAY_MODELS = [
  { id: 'Qwen4-35B-A3B-Uncensored', label: '千问 4 35B' },
  { id: 'Gemma-4-26B-A4B-it', label: 'Gemma 4 26B' },
  { id: 'Inkling-2-Mini', label: 'Inkling 2 Mini' },
] as const

/** 网关的三个主机入口；顺序 = 主入口失联时的换路优先级（公网最稳，放最前）。 */
const GATEWAY_BASES = [
  // 4.4.21：局域网排第一。公网隧道实测会给请求排队（真机 52 秒还没送到网关），
  // 在家先绕公网只会更慢；出门时局域网 1.5 秒连不上就换下一个。
  'http://192.168.1.101:7777',
  'https://aijiayouzhan.com',
  'http://127.0.0.1:7777',
]

function normalizeBase(endpoint: string): string {
  return endpoint.trim().replace(/\/+$/, '').replace(/\/v1$/i, '').toLowerCase()
}

export function isLocalGatewayEndpoint(endpoint: string): boolean {
  const base = normalizeBase(endpoint)
  return GATEWAY_BASES.some(item => item === base)
}

/** 给本机网关的 /v1/chat/completions 地址，返回同一路径的其他入口，用于主入口连不上时自动换路。 */
export function gatewayAlternatesForUrl(url: string): string[] {
  const trimmed = url.trim()
  const lower = trimmed.toLowerCase()
  for (const base of GATEWAY_BASES) {
    if (lower.startsWith(`${base}/`)) {
      const rest = trimmed.slice(base.length)
      return GATEWAY_BASES.filter(item => item !== base).map(item => `${item}${rest}`)
    }
  }
  return []
}