/**
 * 本机模型网关（E:\LocalModels\_panel\controller.py，7777 面板 + Basalt 引擎）统一参数。
 * 三个入口同一套令牌，模型按请求里的 model 按需切换：
 * - 电脑：http://127.0.0.1:7777/v1
 * - 手机同 Wi-Fi：http://192.168.1.101:7777/v1
 * - 公网隧道（Cloudflare 命名隧道，家里电脑长期开机）：https://aijiayouzhan.com/v1
 *
 * 4.4.25 P1-8：网关令牌不再写死在仓库里 —— 构建时从本机 .env.local（已被 .gitignore 忽略）的
 * VITE_ZLK_GATEWAY_KEY 注入；网关那边按设备发令牌、限流、可吊销（tokens.json）。
 */
const ENV = (import.meta as unknown as { env?: Record<string, unknown> }).env ?? {}
const ENV_GATEWAY_KEY = String(ENV.VITE_ZLK_GATEWAY_KEY ?? '').trim()
/** 4.4.26 P2-⑤：家里电脑的局域网地址不再写死在代码里 —— 构建时读 .env.local 的 VITE_ZLK_GATEWAY_LAN（缺省 192.168.1.101:7777）。 */
const ENV_LAN_BASE = String(ENV.VITE_ZLK_GATEWAY_LAN ?? '').trim().replace(/\/+$/, '').replace(/\/v1$/i, '')
export const LOCAL_GATEWAY_API_KEY = ENV_GATEWAY_KEY
/** 4.4.24 及之前内置的旧 Key：网关已吊销，只留作把旧安装的配置迁到新令牌。 */
export const LEGACY_LOCAL_GATEWAY_API_KEY = 'REDACTED_FOR_REVIEW'
export const LOCAL_GATEWAY_DESKTOP_ENDPOINT = 'http://127.0.0.1:7777/v1'
export const LOCAL_GATEWAY_LAN_ENDPOINT = `${ENV_LAN_BASE || 'http://192.168.1.101:7777'}/v1`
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
  ENV_LAN_BASE || 'http://192.168.1.101:7777',
  'https://aijiayouzhan.com',
  'http://127.0.0.1:7777',
]

/** 4.4.26 P2-⑤：任意 http://主机:7777 都认作本机网关的局域网入口（家里电脑换了 IP 也算），127.0.0.1 算本机不算。 */
function isLanGatewayBase(base: string): boolean {
  return /^http:\/\/[a-z0-9.-]+:7777$/i.test(base) && base !== 'http://127.0.0.1:7777'
}

function normalizeBase(endpoint: string): string {
  return endpoint.trim().replace(/\/+$/, '').replace(/\/v1$/i, '').toLowerCase()
}

export function isLocalGatewayEndpoint(endpoint: string): boolean {
  const base = normalizeBase(endpoint)
  return GATEWAY_BASES.some(item => item === base) || isLanGatewayBase(base)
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
  // 4.4.26 P2-⑤：配置里填的不是列表里的默认局域网 IP 也照样给公网兜底
  const m = /^(https?:\/\/[^/]+)(\/.*)?$/i.exec(trimmed)
  if (m && isLanGatewayBase(m[1].toLowerCase())) return [`https://aijiayouzhan.com${m[2] || ''}`]
  return []
}