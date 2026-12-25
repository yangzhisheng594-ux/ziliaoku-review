// 2.0 云端服务入口（可 import 给集成测试，也可被 server/start.mjs 启动）。
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDatabase } from './lib/db.mjs'
import { createHandler } from './lib/handler.mjs'

const DEFAULT_DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data')

export function createAppServer(options = {}) {
  const env = { ...process.env, ...(options.env || {}) }
  const dataDir = options.dataDir || env.ZLK_DATA_DIR || DEFAULT_DATA_DIR
  fs.mkdirSync(dataDir, { recursive: true })
  const db = openDatabase(dataDir)
  const handler = createHandler({ db, dataDir, env, fetchImpl: options.fetchImpl || globalThis.fetch, options })
  const server = http.createServer((req, res) => { void handler(req, res) })

  return {
    server,
    db,
    dataDir,
    listen(port = 0, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, () => {
          server.off('error', reject)
          resolve(server.address())
        })
      })
    },
    async close() {
      await new Promise(resolve => {
        server.close(() => resolve())
        server.closeIdleConnections?.()
      })
      db.close()
    },
  }
}
