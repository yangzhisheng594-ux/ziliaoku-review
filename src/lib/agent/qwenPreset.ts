/**
 * 本机模型网关一键预设（7777 面板：千问 4 35B / Gemma 4 26B / Inkling 2 Mini）。
 * 电脑端走 127.0.0.1:7777/v1；安卓手机走同一 Wi-Fi 的电脑局域网地址，连不上时请求层自动换公网隧道。
 * 启动时自动写入/纠正配置，用户不需要先去点「连接」或手填 API。
 */
import { readClassAiConfig, writeClassAiConfig, type ClassAiConfig } from '../classAi'
import { isAndroidUA } from '../floatingBall'
import {
  LEGACY_LOCAL_GATEWAY_API_KEY, LOCAL_GATEWAY_API_KEY, LOCAL_GATEWAY_DESKTOP_ENDPOINT, LOCAL_GATEWAY_LAN_ENDPOINT,
  LOCAL_GATEWAY_MODELS, LOCAL_GATEWAY_PUBLIC_ENDPOINT, isLocalGatewayEndpoint,
} from './localGateway'

export const QWEN35_MODEL = LOCAL_GATEWAY_MODELS[0].id
export const QWEN35_API_KEY = LOCAL_GATEWAY_API_KEY
/** 4.4.24 及之前内置、已被网关吊销的旧 Key：只用于把旧安装的配置迁到新令牌。 */
export const QWEN35_LEGACY_API_KEY = LEGACY_LOCAL_GATEWAY_API_KEY
export const QWEN35_DESKTOP_ENDPOINT = LOCAL_GATEWAY_DESKTOP_ENDPOINT
export const QWEN35_LAN_ENDPOINT = LOCAL_GATEWAY_LAN_ENDPOINT
export const LOCAL_GATEWAY_TUNNEL_ENDPOINT = LOCAL_GATEWAY_PUBLIC_ENDPOINT

const LOCAL_MODEL_IDS = new Set<string>(LOCAL_GATEWAY_MODELS.map(item => item.id))

export function qwen35Endpoint(): string {
  return isAndroidUA() ? QWEN35_LAN_ENDPOINT : QWEN35_DESKTOP_ENDPOINT
}

export function isQwen35Config(cfg: ClassAiConfig): boolean {
  return cfg.model === QWEN35_MODEL && isLocalGatewayEndpoint(cfg.endpoint)
}

/** 写入本机模型配置；modelId 只能是网关支持的三个模型之一。 */
export function applyLocalModelPreset(modelId: string = QWEN35_MODEL): ClassAiConfig {
  const model = LOCAL_MODEL_IDS.has(modelId) ? modelId : QWEN35_MODEL
  const current = readClassAiConfig()
  // 4.4.25：这次构建没注入网关令牌（没有 .env.local）时保留现有 Key，别把可用配置写空
  const apiKey = QWEN35_API_KEY || current.apiKey
  return writeClassAiConfig({ endpoint: qwen35Endpoint(), model, apiKey })
}

export function applyQwen35Preset(): ClassAiConfig {
  return applyLocalModelPreset(QWEN35_MODEL)
}

/**
 * 启动时确保本地模型配置可用：
 * - 从没配过（Key 为空）→ 写入本机网关预设；
 * - 用的还是 4.4.24 及之前内置的旧 Key（网关已吊销）→ 换成新令牌（4.4.25 P1-8）；
 * - 已是当前令牌，但端点/模型不对（比如手机上存了 127.0.0.1）→ 纠正为当前平台入口；
 * - 用户自己填的其它模型/Key 一律不动；本次构建没注入令牌就什么都不动。
 */
export function ensureDefaultModelPreset(): void {
  try {
    const cfg = readClassAiConfig()
    const key = cfg.apiKey.trim()
    const baked = QWEN35_API_KEY
    if (!baked) return
    if (key === baked) {
      if (!isLocalGatewayEndpoint(cfg.endpoint)) return
      const model = LOCAL_MODEL_IDS.has(cfg.model) ? cfg.model : QWEN35_MODEL
      // 4.4.23：配置里只存「自动」入口（安卓=局域网，桌面=回环）；出门连不上时由原生桥按「局域网 → 公网」候选顺序换路。
      // 旧版选路写回的公网地址在这里迁回自动。
      const endpoint = qwen35Endpoint()
      if (cfg.endpoint !== endpoint || cfg.model !== model) {
        writeClassAiConfig({ endpoint, model, apiKey: baked })
      }
      return
    }
    if (key === QWEN35_LEGACY_API_KEY && (isLocalGatewayEndpoint(cfg.endpoint) || !cfg.endpoint)) {
      applyQwen35Preset()
      return
    }
    if (!key) applyQwen35Preset()
  } catch { /* 存储不可用时跳过，不阻塞启动 */ }
}

export function currentModelSummary(): { configured: boolean; label: string; endpoint: string; model: string } {
  const cfg = readClassAiConfig()
  const configured = Boolean(cfg.endpoint && cfg.model && cfg.apiKey)
  const host = cfg.endpoint.replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
  return {
    configured,
    label: configured ? (isLocalGatewayEndpoint(cfg.endpoint) ? '本机模型' : cfg.model) : '未配置模型',
    endpoint: host,
    model: cfg.model,
  }
}