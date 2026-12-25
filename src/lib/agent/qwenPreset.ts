/**
 * 本机模型网关一键预设（7777 面板：千问 4 35B / Gemma 4 26B / Inkling 2 Mini）。
 * 电脑端走 127.0.0.1:7777/v1；安卓手机走同一 Wi-Fi 的电脑局域网地址，连不上时请求层自动换公网隧道。
 * 启动时自动写入/纠正配置，用户不需要先去点「连接」或手填 API。
 */
import { readClassAiConfig, writeClassAiConfig, type ClassAiConfig } from '../classAi'
import { isAndroidUA } from '../floatingBall'
import {
  LOCAL_GATEWAY_API_KEY, LOCAL_GATEWAY_DESKTOP_ENDPOINT, LOCAL_GATEWAY_LAN_ENDPOINT, LOCAL_GATEWAY_MODELS,
  LOCAL_GATEWAY_PUBLIC_ENDPOINT, isLocalGatewayEndpoint,
} from './localGateway'

export const QWEN35_MODEL = LOCAL_GATEWAY_MODELS[0].id
export const QWEN35_API_KEY = LOCAL_GATEWAY_API_KEY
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
  return writeClassAiConfig({ endpoint: qwen35Endpoint(), model, apiKey: QWEN35_API_KEY })
}

export function applyQwen35Preset(): ClassAiConfig {
  return applyLocalModelPreset(QWEN35_MODEL)
}

/**
 * 启动时确保本地模型配置可用：
 * - 从没配过（Key 为空）→ 写入本机网关预设；
 * - 存的是本机网关预设自己的 Key，但端点/模型不对（比如手机上存了 127.0.0.1）→ 纠正为当前平台入口；
 * - 用户自己填的其它模型/Key 一律不动。
 */
export function ensureDefaultModelPreset(): void {
  try {
    const cfg = readClassAiConfig()
    const key = cfg.apiKey.trim()
    if (!key) { applyQwen35Preset(); return }
    if (key !== QWEN35_API_KEY || !isLocalGatewayEndpoint(cfg.endpoint)) return
    const model = LOCAL_MODEL_IDS.has(cfg.model) ? cfg.model : QWEN35_MODEL
    // 只在 Android 上把桌面回环纠正成局域网；已存成局域网/公网隧道的保持原样，
    // 否则出门被自动选到公网后，重启又被掰回局域网 = 又连不上。
    const endpoint = isAndroidUA() && cfg.endpoint === QWEN35_DESKTOP_ENDPOINT ? QWEN35_LAN_ENDPOINT : cfg.endpoint
    if (cfg.endpoint !== endpoint || cfg.model !== model) {
      writeClassAiConfig({ endpoint, model, apiKey: QWEN35_API_KEY })
    }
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