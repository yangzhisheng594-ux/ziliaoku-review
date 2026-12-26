/**
 * 4.4.27：设备配对换令牌 —— 电脑面板生成 8 位一次性配对码，手机拿配对码向网关换一个设备令牌，
 * 令牌加密存在本机（安卓走 AiBridge 的 Keystore）；窗口链路和原生悬浮卡共用这一份配置。
 * 以后换令牌/吊销令牌都在面板点一下，不用重装 App。
 */
import { gatewayPostText, readClassAiConfig, writeClassAiConfig } from '../classAi'
import { LOCAL_GATEWAY_MODELS } from './localGateway'
import { QWEN35_MODEL, qwen35Endpoint } from './qwenPreset'

export const PAIR_CODE_LENGTH = 8

/** 去掉空格/横线并转大写：用户抄码带空格、小写也能认。 */
export function normalizePairCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, PAIR_CODE_LENGTH)
}

/** 从模型接口地址取网关根地址（去掉末尾 /v1）。 */
export function gatewayBaseFromEndpoint(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, '').replace(/\/v\d+$/i, '')
  return /^https?:\/\//i.test(trimmed) ? trimmed : ''
}

/** 从 UA 认手机型号（一加 13 → PJZ110），认不出来就叫「手机」。 */
export function deviceNameFromUA(ua: string): string {
  const m = /Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|\))/i.exec(ua)
  const name = (m?.[1] ?? '').trim()
  return name ? name.slice(0, 40) : '手机'
}

/** 4.4.28：WebView 的 UA 是缩减版（只写 Android 10; K），认不出型号 —— 优先读原生桥给的系统设备名。 */
export function deviceNameFromBridge(bridge: { deviceName?: () => string } | undefined): string {
  try {
    const name = typeof bridge?.deviceName === 'function' ? String(bridge.deviceName() ?? '').trim() : ''
    return name.slice(0, 40)
  } catch {
    return ''
  }
}

export type PairOutcome = { name: string; tail: string }

/** 原生桥失败回「ERR:模型接口报错（HTTP 400）：配对码不对…」；桌面 fetch 回人话或英文网络错，统一成人话。 */
function pairErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '')
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(raw)) {
    return '连不上电脑：确认手机和电脑在同一个 Wi-Fi，电脑面板开着'
  }
  const text = raw.replace(/^ERR:/, '').trim()
  const cut = text.lastIndexOf('）：')
  return ((cut >= 0 ? text.slice(cut + 2) : text).trim()) || '配对失败，去电脑面板重新生成配对码'
}

/** 用配对码换令牌：成功后把令牌写进本机模型配置（安卓 Keystore 加密），地址/模型归位本机网关预设。 */
export async function pairGatewayDevice(rawCode: string): Promise<PairOutcome> {
  const code = normalizePairCode(rawCode)
  if (code.length !== PAIR_CODE_LENGTH) {
    throw new Error(`配对码是 ${PAIR_CODE_LENGTH} 位字母数字，在电脑面板「手机令牌」里生成`)
  }
  const current = readClassAiConfig()
  const base = gatewayBaseFromEndpoint(current.endpoint) || gatewayBaseFromEndpoint(qwen35Endpoint())
  if (!base) throw new Error('先填好本机模型接口地址（例如 http://192.168.1.101:7777/v1）')
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const host = typeof window !== 'undefined' ? (window as unknown as { ZlkAi?: { deviceName?: () => string } }) : undefined
  const device = deviceNameFromBridge(host?.ZlkAi) || deviceNameFromUA(ua)
  let text = ''
  try {
    text = await gatewayPostText(`${base}/agent/pair`, JSON.stringify({ code, device }))
  } catch (error) {
    throw new Error(pairErrorMessage(error))
  }
  if (text.startsWith('ERR:')) throw new Error(pairErrorMessage(text))
  let data: { token?: unknown; name?: unknown } = {}
  try {
    data = JSON.parse(text) as { token?: unknown; name?: unknown }
  } catch {
    throw new Error('电脑回来的不是配对结果，检查接口地址')
  }
  const token = typeof data.token === 'string' ? data.token.trim() : ''
  if (!token) throw new Error('电脑没发回令牌，去面板重新生成配对码')
  const model = LOCAL_GATEWAY_MODELS.some(item => item.id === current.model) ? current.model : QWEN35_MODEL
  writeClassAiConfig({ endpoint: qwen35Endpoint(), model, apiKey: token })
  return { name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : '设备', tail: token.slice(-4) }
}