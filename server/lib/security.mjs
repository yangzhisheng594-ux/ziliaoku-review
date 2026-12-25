// 安全工具：scrypt 密码哈希、SHA-256 令牌摘要、常量时间比较、敏感字段递归剥离、轻量限流。
import { scrypt as _scrypt, randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(_scrypt)

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const derived = await scryptAsync(String(password), salt, 64, { N: 16384, r: 8, p: 1 })
  return `scrypt$${salt}$${Buffer.from(derived).toString('hex')}`
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, salt, hex] = String(stored || '').split('$')
    if (scheme !== 'scrypt' || !salt || !hex) return false
    const expected = Buffer.from(hex, 'hex')
    const derived = Buffer.from(await scryptAsync(String(password), salt, expected.length, { N: 16384, r: 8, p: 1 }))
    return expected.length === derived.length && timingSafeEqual(expected, derived)
  } catch {
    return false
  }
}

export function newToken() {
  return randomBytes(32).toString('hex')
}

export function newId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`
}

export function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex')
}

export function safeEqualString(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8')
  const bb = Buffer.from(String(b ?? ''), 'utf8')
  if (ba.length !== bb.length || ba.length === 0) return false
  return timingSafeEqual(ba, bb)
}

const FORBIDDEN_KEYS = new Set([
  'cookie', 'cookies', 'set-cookie', 'token', 'access_token', 'refresh_token', 'accesstoken', 'refreshtoken',
  'password', 'passwd', 'pwd', 'authorization', 'session', 'sessionid', 'session_id', 'jwt', 'apikey', 'api_key',
])

/** 递归剔除雨课堂等第三方快照里的 Cookie / token / 密码字段，返回清理后的深拷贝与剔除计数。 */
export function stripSensitiveFields(value, depth = 0, stats = { stripped: 0 }) {
  if (depth > 12) return null
  if (Array.isArray(value)) return value.slice(0, 5000).map(item => stripSensitiveFields(item, depth + 1, stats))
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, val] of Object.entries(value)) {
      const normalized = key.toLowerCase().replace(/[\s_-]/g, '')
      const compactForbidden = [...FORBIDDEN_KEYS].some(f => f.replace(/[_-]/g, '') === normalized)
      if (compactForbidden) {
        stats.stripped += 1
        continue
      }
      out[key] = stripSensitiveFields(val, depth + 1, stats)
    }
    return out
  }
  if (typeof value === 'string' && value.length > 50_000) return `${value.slice(0, 50_000)}…`
  return value
}

/** 简单滑动窗口内存限流（单机部署够用，重启清零）。 */
export function createRateLimiter() {
  const buckets = new Map()
  return {
    allow(key, limit, windowMs) {
      const now = Date.now()
      const list = (buckets.get(key) || []).filter(ts => now - ts < windowMs)
      if (list.length >= limit) {
        buckets.set(key, list)
        return false
      }
      list.push(now)
      buckets.set(key, list)
      if (buckets.size > 10_000) {
        for (const [k, arr] of buckets) {
          if (!arr.some(ts => now - ts < windowMs)) buckets.delete(k)
        }
      }
      return true
    },
  }
}

/** 基础社区内容卫生校验：长度、去空、防刷链接墙。返回错误串或 null。 */
export function checkPublicText(text, maxLen, label) {
  if (typeof text !== 'string') return `${label}格式不对`
  const clean = text.trim()
  if (!clean) return `${label}不能为空`
  if (clean.length > maxLen) return `${label}不能超过 ${maxLen} 字`
  const urls = clean.match(/https?:\/\//g)
  if (urls && urls.length > 8) return `${label}包含过多链接，疑似刷屏`
  return null
}
