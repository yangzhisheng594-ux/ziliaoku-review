#!/usr/bin/env node
// 启动 2.0 云端服务：node --env-file=.env server/start.mjs（或直接 node server/start.mjs，未配置项走安全默认）
import { createAppServer } from './index.mjs'

const port = Number(process.env.ZLK_PORT || 39760)
const host = process.env.ZLK_HOST || '0.0.0.0'
const app = createAppServer()

try {
  await app.listen(port, host)
  console.log(`[资料哭云端] 已启动：http://${host}:${port}/api/health`)
  console.log(`[资料哭云端] 数据目录：${app.dataDir}`)
  console.log(`[资料哭云端] 模型中转 Key：${process.env.ZLK_MODEL_API_KEY ? '已配置（服务端持有，不下发）' : '未配置（/api/model/chat 会如实返回 503）'}`)
  console.log(`[资料哭云端] 管理密钥 ZLK_ADMIN_KEY：${process.env.ZLK_ADMIN_KEY ? '已配置' : '未配置（管理确认/退款接口关闭）'}`)
  let closing = false
  const shutdown = async () => {
    if (closing) return
    closing = true
    try { await app.close() } finally { process.exit(0) }
  }
  process.on('SIGINT', () => { void shutdown() })
  process.on('SIGTERM', () => { void shutdown() })
} catch (error) {
  console.error(`[资料哭云端] 启动失败：${error?.message || error}`)
  process.exit(1)
}
