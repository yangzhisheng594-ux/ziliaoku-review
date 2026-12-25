// 2.0 云后端 HTTP 路由（零第三方依赖，全部接口在 /api/* 下，JSON 收发，Bearer Token 鉴权，开放 CORS 供 Tauri WebView 调用）。
import fs from 'node:fs'
import path from 'node:path'
import { SYNC_COLLECTIONS, getPostUnlockState } from './db.mjs'
import { checkPublicText, createRateLimiter, hashPassword, newId, newToken, safeEqualString, sha256Hex, stripSensitiveFields, verifyPassword } from './security.mjs'

const SESSION_TTL_MS = 30 * 24 * 3600 * 1000
const JSON_LIMIT_DEFAULT = 2 * 1024 * 1024

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

function readJsonBody(req, maxBytes = JSON_LIMIT_DEFAULT) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    let tooBig = false
    req.on('data', chunk => {
      size += chunk.length
      if (size > maxBytes) {
        tooBig = true
        reject(new HttpError(413, 'payload_too_large', `请求体超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooBig) return
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) { resolve({}); return }
      try {
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object')
        resolve(parsed)
      } catch {
        reject(new HttpError(400, 'invalid_json', '请求体必须是 JSON 对象'))
      }
    })
    req.on('error', err => { if (!tooBig) reject(err) })
  })
}

function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try { db.exec('ROLLBACK') } catch { /* 事务已关闭时忽略 */ }
    throw error
  }
}

function applyBalanceDelta(db, userId, deltaCents, reason, refOrderId, note, nowMs) {
  const existing = db.prepare('SELECT balance_cents FROM balances WHERE user_id = ?').get(userId)
  const next = (existing ? Number(existing.balance_cents) : 0) + deltaCents
  if (existing) {
    db.prepare('UPDATE balances SET balance_cents = ? WHERE user_id = ?').run(next, userId)
  } else {
    db.prepare('INSERT INTO balances (user_id, balance_cents) VALUES (?, ?)').run(userId, next)
  }
  db.prepare('INSERT INTO balance_ledger (id, user_id, delta_cents, balance_after_cents, reason, ref_order_id, note, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(newId('bl'), userId, deltaCents, next, reason, refOrderId, String(note || '').slice(0, 200), nowMs)
  return next
}

export function createHandler({ db, dataDir, env, fetchImpl, options = {} }) {
  const rateLimiter = createRateLimiter()
  const maxFileBytes = options.maxFileBytes || Number(env.ZLK_MAX_FILE_MB || 50) * 1024 * 1024
  const modelBaseUrl = String(env.ZLK_MODEL_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '')
  const modelApiKey = String(env.ZLK_MODEL_API_KEY || '')
  const modelName = String(env.ZLK_MODEL_NAME || 'deepseek-chat')
  const dailyTokenLimit = Number(env.ZLK_DAILY_MODEL_TOKENS || 200_000)
  const dailyRequestLimit = Number(env.ZLK_DAILY_MODEL_REQUESTS || 100)
  const adminKey = String(env.ZLK_ADMIN_KEY || '')

  let authWritesSinceSweep = 0
  function sweepExpiredSessionsIfNeeded() {
    authWritesSinceSweep += 1
    if (authWritesSinceSweep < 20) return
    authWritesSinceSweep = 0
    try { db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()) } catch { /* 清理失败不影响登录 */ }
  }

  function getClientIp(req) {
    return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'local').split(',')[0].trim()
  }

  function getAuthUser(req) {
    const header = String(req.headers.authorization || '')
    if (!header.startsWith('Bearer ')) return null
    const token = header.slice(7).trim()
    if (!token || token.length > 200) return null
    const tokenHash = sha256Hex(token)
    const row = db.prepare('SELECT s.token_hash, s.expires_at, u.id, u.username, u.nickname FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?').get(tokenHash)
    if (!row) return null
    if (Number(row.expires_at) < Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
      return null
    }
    return { id: row.id, username: row.username, nickname: row.nickname, tokenHash: row.token_hash }
  }

  function requireUser(req) {
    const user = getAuthUser(req)
    if (!user) throw new HttpError(401, 'unauthorized', '请先登录云端账号')
    return user
  }

  function requireAdmin(req) {
    if (!adminKey) throw new HttpError(503, 'admin_not_configured', '服务端尚未配置 ZLK_ADMIN_KEY 管理密钥')
    if (!safeEqualString(req.headers['x-admin-key'], adminKey)) throw new HttpError(403, 'forbidden_admin', '管理密钥不正确')
  }

  function serializePost(row, userId) {
    const unlock = getPostUnlockState(db, row.id, userId, Number(row.price_cents))
    const out = {
      id: row.id,
      authorId: row.author_id,
      authorName: row.author_name,
      kind: row.kind,
      title: row.title,
      summary: row.summary,
      priceCents: Number(row.price_cents),
      course: row.course,
      likes: Number(row.likes),
      hasFile: Boolean(row.file_id),
      createdAt: Number(row.created_at),
      isOwner: unlock.isOwner,
      unlocked: unlock.unlocked,
      orderStatus: unlock.orderStatus,
      locked: !unlock.unlocked,
    }
    if (unlock.unlocked) {
      out.body = row.body
      out.fileId = row.file_id || null
    } else {
      out.body = ''
      out.fileId = null
    }
    return out
  }

  async function handleAuth(req, res, parts) {
    // POST /api/auth/register | login | logout, GET /api/auth/me
    const sub = parts[2]
    if (sub === 'register' && req.method === 'POST') {
      if (!rateLimiter.allow(`reg:${getClientIp(req)}`, 15, 10 * 60_000)) throw new HttpError(429, 'rate_limited', '注册太频繁，请 10 分钟后再试')
      const body = await readJsonBody(req)
      const username = String(body.username || '').trim()
      const password = String(body.password || '')
      const nickname = String(body.nickname || username).trim().slice(0, 24)
      if (!/^[A-Za-z0-9_\-一-龥]{3,24}$/.test(username)) throw new HttpError(400, 'bad_username', '用户名需 3–24 位字母、数字、下划线或中文')
      if (password.length < 6 || password.length > 128) throw new HttpError(400, 'bad_password', '密码长度需 6–128 位')
      const exists = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(username)
      if (exists) throw new HttpError(409, 'user_exists', '该用户名已被注册')
      const now = Date.now()
      const userId = newId('u')
      const passHash = await hashPassword(password)
      db.prepare('INSERT INTO users (id, username, pass_hash, nickname, created_at) VALUES (?,?,?,?,?)').run(userId, username, passHash, nickname, now)
      db.prepare('INSERT INTO balances (user_id, balance_cents) VALUES (?, 0)').run(userId)
      const token = newToken()
      db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)').run(sha256Hex(token), userId, now, now + SESSION_TTL_MS)
      sweepExpiredSessionsIfNeeded()
      return sendJson(res, 200, { token, user: { id: userId, username, nickname } })
    }

    if (sub === 'login' && req.method === 'POST') {
      if (!rateLimiter.allow(`login:${getClientIp(req)}`, 20, 10 * 60_000)) throw new HttpError(429, 'rate_limited', '登录尝试太频繁，请稍后再试')
      const body = await readJsonBody(req)
      const username = String(body.username || '').trim()
      const row = db.prepare('SELECT id, username, nickname, pass_hash FROM users WHERE username = ? COLLATE NOCASE').get(username)
      if (!row || !(await verifyPassword(String(body.password || ''), row.pass_hash))) {
        throw new HttpError(401, 'bad_credentials', '用户名或密码不对')
      }
      const now = Date.now()
      const token = newToken()
      db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)').run(sha256Hex(token), row.id, now, now + SESSION_TTL_MS)
      sweepExpiredSessionsIfNeeded()
      return sendJson(res, 200, { token, user: { id: row.id, username: row.username, nickname: row.nickname } })
    }

    if (sub === 'logout' && req.method === 'POST') {
      const user = requireUser(req)
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(user.tokenHash)
      return sendJson(res, 200, { ok: true })
    }

    if (sub === 'me' && req.method === 'GET') {
      const user = requireUser(req)
      return sendJson(res, 200, { user: { id: user.id, username: user.username, nickname: user.nickname } })
    }
    throw new HttpError(404, 'not_found', '接口不存在')
  }

  async function handleSync(req, res, url) {
    const user = requireUser(req)
    if (req.method === 'POST' && url.pathname === '/api/sync/push') {
      const body = await readJsonBody(req, 8 * 1024 * 1024)
      if (Array.isArray(body.items) && body.items.length > 1000) {
        throw new HttpError(400, 'too_many_items', '单次推送最多 1000 条，请分批推送（防静默截断丢数据）')
      }
      const items = Array.isArray(body.items) ? body.items : []
      const acceptedIds = []
      const rejectedIds = []
      let accepted = 0
      let skipped = 0
      const nowMs = Date.now()
      withTransaction(db, () => {
        for (const raw of items) {
          const coll = String(raw?.coll || '')
          const id = String(raw?.id || '')
          const key = `${coll}::${id}`
          let updatedAt = Number(raw?.updatedAt)
          if (!SYNC_COLLECTIONS.has(coll) || !id || id.length > 120 || !Number.isFinite(updatedAt) || updatedAt <= 0) { rejectedIds.push(key); continue }
          if (updatedAt > nowMs + 5 * 60_000) updatedAt = nowMs // 防坏时钟把本地时间打到未来永久赢 LWW
          const deleted = raw.deleted ? 1 : 0
          const dataStr = JSON.stringify(raw.data && typeof raw.data === 'object' ? raw.data : {})
          if (dataStr.length > 500_000) { rejectedIds.push(key); continue }
          const existing = db.prepare('SELECT updated_at, deleted FROM sync_items WHERE user_id = ? AND coll = ? AND item_id = ?').get(user.id, coll, id)
          // LWW：远端更新则跳过写入（云端版本后续 pull 下来即可收敛）；同时间戳时墓碑优先防复活
          const remoteNewer = existing && Number(existing.updated_at) > updatedAt
          const tombstoneTie = existing && Number(existing.updated_at) === updatedAt && Number(existing.deleted) === 1 && deleted === 0
          if (remoteNewer || tombstoneTie) {
            skipped += 1
            acceptedIds.push(key) // 服务端已有同级或更新版本，无需重试推送
            continue
          }
          if (existing) {
            db.prepare('UPDATE sync_items SET data_json = ?, updated_at = ?, deleted = ? WHERE user_id = ? AND coll = ? AND item_id = ?')
              .run(deleted ? '{}' : dataStr, updatedAt, deleted, user.id, coll, id)
          } else {
            db.prepare('INSERT INTO sync_items (user_id, coll, item_id, data_json, updated_at, deleted) VALUES (?,?,?,?,?,?)')
              .run(user.id, coll, id, deleted ? '{}' : dataStr, updatedAt, deleted)
          }
          accepted += 1
          acceptedIds.push(key)
        }
      })
      return sendJson(res, 200, { accepted, skipped, rejected: rejectedIds.length, acceptedIds, rejectedIds, serverTime: nowMs })
    }

    if (req.method === 'GET' && url.pathname === '/api/sync/pull') {
      const since = Math.max(0, Number(url.searchParams.get('since') || 0))
      const pageSince = Math.max(0, Number(url.searchParams.get('pageSince') || 0))
      const afterSeq = Math.max(0, Number(url.searchParams.get('afterSeq') || 0))
      const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit') || 1000)))
      const effectiveSince = afterSeq > 0 ? pageSince : since
      const serverTime = Date.now() // 高水位在查询前取值，后续新写入一定 > serverTime
      // 复合游标 (updated_at, rowid)：同毫秒多条记录跨页也不丢不重
      const rows = db.prepare('SELECT rowid AS seq, coll, item_id, data_json, updated_at, deleted FROM sync_items WHERE user_id = ? AND (updated_at > ? OR (updated_at = ? AND rowid > ?)) ORDER BY updated_at ASC, rowid ASC LIMIT ?')
        .all(user.id, effectiveSince, effectiveSince, afterSeq, limit + 1)
      const hasMore = rows.length > limit
      const pageRows = hasMore ? rows.slice(0, limit) : rows
      const last = pageRows[pageRows.length - 1]
      return sendJson(res, 200, {
        serverTime,
        hasMore,
        lastUpdatedAt: last ? Number(last.updated_at) : null,
        lastSeq: last ? Number(last.seq) : null,
        items: pageRows.map(r => ({ coll: r.coll, id: r.item_id, data: JSON.parse(r.data_json), updatedAt: Number(r.updated_at), deleted: Boolean(r.deleted) })),
      })
    }
    throw new HttpError(404, 'not_found', '同步接口不存在')
  }

  async function handlePosts(req, res, url, parts) {
    // /api/posts 与 /api/posts/:id 及子资源 comments / like
    const user = getAuthUser(req) // 浏览公开列表允许未登录
    if (parts.length === 2 && req.method === 'GET') {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 30)))
      const offset = Math.max(0, Number(url.searchParams.get('offset') || 0))
      const kind = url.searchParams.get('kind')
      const q = String(url.searchParams.get('q') || '').trim().slice(0, 40)
      let sql = "SELECT * FROM posts WHERE status = 'published'"
      const params = []
      if (kind && ['note', 'material', 'exam'].includes(kind)) { sql += ' AND kind = ?'; params.push(kind) }
      if (q) { sql += ' AND (title LIKE ? OR summary LIKE ? OR course LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`) }
      sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?'
      params.push(limit, offset)
      const rows = db.prepare(sql).all(...params)
      return sendJson(res, 200, { posts: rows.map(r => serializePost(r, user?.id || null)) })
    }

    if (parts.length === 2 && req.method === 'POST') {
      const author = requireUser(req)
      const body = await readJsonBody(req)
      const title = String(body.title || '').trim()
      const content = String(body.body || '').trim()
      const kind = ['note', 'material', 'exam'].includes(body.kind) ? body.kind : 'note'
      const priceCents = body.priceCents === undefined ? 0 : Math.round(Number(body.priceCents))
      const course = String(body.course || '').trim().slice(0, 40)
      const summary = priceCents > 0
        ? (String(body.summary || '').trim().slice(0, 200) || title) // 付费帖绝不自动截正文当摘要，防摘要泄露正文
        : (String(body.summary || '').trim().slice(0, 200) || content.slice(0, 120))
      if (checkPublicText(title, 80, '标题')) throw new HttpError(400, 'bad_title', checkPublicText(title, 80, '标题'))
      if (checkPublicText(content, 20_000, '正文')) throw new HttpError(400, 'bad_body', checkPublicText(content, 20_000, '正文'))
      if (!Number.isInteger(priceCents) || priceCents < 0 || priceCents > 10_000_00) throw new HttpError(400, 'bad_price', '价格须为 0 到 1,000,000 分之间的整数')
      let fileId = body.fileId ? String(body.fileId) : null
      if (fileId) {
        const f = db.prepare('SELECT owner_id FROM files WHERE id = ?').get(fileId)
        if (!f || f.owner_id !== author.id) throw new HttpError(403, 'file_not_owned', '只能挂载自己上传的文件')
      }
      const now = Date.now()
      const id = newId('post')
      db.prepare('INSERT INTO posts (id, author_id, author_name, kind, title, summary, body, price_cents, course, status, likes, file_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, author.id, author.nickname || author.username, kind, title, summary, content, priceCents, course, 'published', 0, fileId, now, now)
      if (fileId) db.prepare('UPDATE files SET post_id = ? WHERE id = ?').run(id, fileId)
      const row = db.prepare('SELECT * FROM posts WHERE id = ?').get(id)
      return sendJson(res, 200, { post: serializePost(row, author.id) })
    }

    const postId = parts[2]
    const sub = parts[3] || ''
    const postRow = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId)
    if (!postRow || postRow.status === 'deleted') throw new HttpError(404, 'post_not_found', '帖子不存在或已删除')
    if (postRow.status === 'hidden' && user?.id !== postRow.author_id) throw new HttpError(404, 'post_not_found', '帖子不存在或已下架')

    if (!sub && req.method === 'GET') {
      if (postRow.status === 'hidden' && user?.id !== postRow.author_id) throw new HttpError(404, 'post_not_found', '帖子已下架')
      return sendJson(res, 200, { post: serializePost(postRow, user?.id || null) })
    }

    if (!sub && req.method === 'DELETE') {
      const owner = requireUser(req)
      if (owner.id !== postRow.author_id) throw new HttpError(403, 'forbidden', '只能删除自己发布的帖子')
      db.prepare("UPDATE posts SET status = 'deleted', updated_at = ? WHERE id = ?").run(Date.now(), postId)
      return sendJson(res, 200, { ok: true })
    }

    if (sub === 'like' && req.method === 'POST') {
      const liker = requireUser(req)
      return sendJson(res, 200, toggleLike(db, liker.id, 'post', postId))
    }

    if (sub === 'comments' && req.method === 'GET') {
      const rows = db.prepare("SELECT * FROM comments WHERE post_id = ? AND status = 'visible' ORDER BY created_at ASC LIMIT 500").all(postId)
      const likedSet = user ? new Set(db.prepare("SELECT target_id FROM likes WHERE user_id = ? AND target_type = 'comment'").all(user.id).map(r => r.target_id)) : new Set()
      return sendJson(res, 200, { comments: rows.map(c => ({ id: c.id, postId: c.post_id, parentId: c.parent_id || null, authorId: c.author_id, authorName: c.author_name, text: c.text, likes: Number(c.likes), likedByMe: likedSet.has(c.id), createdAt: Number(c.created_at) })) })
    }

    if (sub === 'comments' && req.method === 'POST') {
      const commenter = requireUser(req)
      const body = await readJsonBody(req)
      const text = String(body.text || '').trim()
      const errText = checkPublicText(text, 1000, '评论')
      if (errText) throw new HttpError(400, 'bad_comment', errText)
      let parentId = body.parentId ? String(body.parentId) : null
      if (parentId) {
        const p = db.prepare("SELECT id FROM comments WHERE id = ? AND post_id = ? AND status = 'visible'").get(parentId, postId)
        if (!p) parentId = null
      }
      const id = newId('c')
      db.prepare('INSERT INTO comments (id, post_id, parent_id, author_id, author_name, text, likes, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(id, postId, parentId, commenter.id, commenter.nickname || commenter.username, text, 0, 'visible', Date.now())
      return sendJson(res, 200, { comment: { id, postId, parentId, authorId: commenter.id, authorName: commenter.nickname || commenter.username, text, likes: 0, likedByMe: false, createdAt: Date.now() } })
    }

    throw new HttpError(404, 'not_found', '帖子接口不存在')
  }

  function toggleLike(database, userId, targetType, targetId) {
    const table = targetType === 'post' ? 'posts' : 'comments'
    const visibleStatus = targetType === 'post' ? 'published' : 'visible'
    return withTransaction(database, () => {
      const row = database.prepare(`SELECT likes FROM ${table} WHERE id = ? AND status = ?`).get(targetId, visibleStatus)
      if (!row) throw new HttpError(404, 'not_found', '目标不存在')
      const liked = Boolean(database.prepare('SELECT 1 FROM likes WHERE user_id = ? AND target_type = ? AND target_id = ?').get(userId, targetType, targetId))
      if (liked) {
        database.prepare('DELETE FROM likes WHERE user_id = ? AND target_type = ? AND target_id = ?').run(userId, targetType, targetId)
        database.prepare(`UPDATE ${table} SET likes = MAX(0, likes - 1) WHERE id = ?`).run(targetId)
      } else {
        database.prepare('INSERT INTO likes (user_id, target_type, target_id) VALUES (?,?,?)').run(userId, targetType, targetId)
        database.prepare(`UPDATE ${table} SET likes = likes + 1 WHERE id = ?`).run(targetId)
      }
      const updated = database.prepare(`SELECT likes FROM ${table} WHERE id = ?`).get(targetId)
      return { liked: !liked, likes: Number(updated.likes) }
    })
  }

  async function handleComments(req, res, parts) {
    const commentId = parts[2]
    const sub = parts[3] || ''
    if (sub === 'like' && req.method === 'POST') {
      const user = requireUser(req)
      return sendJson(res, 200, toggleLike(db, user.id, 'comment', commentId))
    }
    if (!sub && req.method === 'DELETE') {
      const user = requireUser(req)
      const row = db.prepare("SELECT * FROM comments WHERE id = ? AND status = 'visible'").get(commentId)
      if (!row) throw new HttpError(404, 'not_found', '评论不存在')
      if (row.author_id !== user.id) throw new HttpError(403, 'forbidden', '只能删除自己的评论')
      db.prepare("UPDATE comments SET status = 'deleted', text = '' WHERE id = ?").run(commentId)
      return sendJson(res, 200, { ok: true })
    }
    throw new HttpError(404, 'not_found', '评论接口不存在')
  }

  async function handleFiles(req, res, parts) {
    const user = requireUser(req)
    if (parts.length === 2 && req.method === 'GET') {
      const rows = db.prepare('SELECT id, name, sha256, size, mime, post_id, created_at FROM files WHERE owner_id = ? ORDER BY created_at DESC LIMIT 500').all(user.id)
      return sendJson(res, 200, { files: rows.map(r => ({ id: r.id, name: r.name, sha256: r.sha256, size: Number(r.size), mime: r.mime, postId: r.post_id || null, createdAt: Number(r.created_at) })) })
    }

    if (parts.length === 2 && req.method === 'POST') {
      if (!rateLimiter.allow(`upload:${user.id}`, 60, 10 * 60_000)) throw new HttpError(429, 'rate_limited', '上传太频繁，请稍后再试')
      const body = await readJsonBody(req, maxFileBytes * 1.4 + 64 * 1024)
      const name = String(body.name || '').trim().slice(0, 120)
      const b64 = String(body.dataBase64 || '')
      if (!name) throw new HttpError(400, 'bad_name', '文件名不能为空')
      if (!b64) throw new HttpError(400, 'bad_file', '文件内容不能为空')
      let buf
      try { buf = Buffer.from(b64, 'base64') } catch { throw new HttpError(400, 'bad_base64', 'dataBase64 不是合法 base64') }
      if (!buf.length || buf.length > maxFileBytes) throw new HttpError(413, 'file_too_large', `文件大小须在 1B–${Math.round(maxFileBytes / 1024 / 1024)}MB 之间`)
      const digest = sha256Hex(buf)
      if (body.sha256 && String(body.sha256).toLowerCase() !== digest) throw new HttpError(400, 'sha_mismatch', '文件 sha256 校验不一致，请重新上传')
      const mime = String(body.mime || 'application/octet-stream').slice(0, 100)
      const relPath = `${digest}.bin`
      const absPath = path.join(dataDir, 'files', relPath)
      if (!fs.existsSync(absPath)) {
        const tmp = `${absPath}.${process.pid}.tmp`
        fs.writeFileSync(tmp, buf)
        fs.renameSync(tmp, absPath)
      }
      // 同一用户重复上传相同内容且同名 → 复用已有文件行（幂等，防网络重试产生重复云盘文件）
      const dup = db.prepare('SELECT id FROM files WHERE owner_id = ? AND sha256 = ? AND name = ?').get(user.id, digest, name)
      const id = dup ? dup.id : newId('file')
      if (!dup) {
        db.prepare('INSERT INTO files (id, owner_id, name, sha256, size, mime, rel_path, post_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(id, user.id, name, digest, buf.length, mime, relPath, null, Date.now())
      }
      return sendJson(res, 200, { file: { id, name, sha256: digest, size: buf.length, mime }, deduplicated: Boolean(dup) })
    }

    if (parts.length === 3 && req.method === 'GET') {
      const row = db.prepare('SELECT * FROM files WHERE id = ?').get(parts[2])
      if (!row) throw new HttpError(404, 'file_not_found', '文件不存在')
      if (row.owner_id !== user.id) {
        // 他人文件只有在挂载到公开可见且已解锁的帖子时才允许下载
        if (!row.post_id) throw new HttpError(403, 'forbidden', '无权下载该私有文件')
        const post = db.prepare("SELECT * FROM posts WHERE id = ? AND status = 'published'").get(row.post_id)
        if (!post) throw new HttpError(403, 'forbidden', '该文件所属帖子不可见')
        const state = getPostUnlockState(db, post.id, user.id, Number(post.price_cents))
        if (!state.unlocked) throw new HttpError(402, 'payment_required', '该资料属于付费内容，请先解锁后再下载附件')
      }
      const absPath = path.join(dataDir, 'files', row.rel_path)
      if (!fs.existsSync(absPath)) throw new HttpError(404, 'file_missing', '云端文件数据缺失')
      const buf = fs.readFileSync(absPath)
      return sendJson(res, 200, { file: { id: row.id, name: row.name, mime: row.mime, sha256: row.sha256, size: Number(row.size) }, dataBase64: buf.toString('base64') })
    }

    throw new HttpError(404, 'not_found', '云盘接口不存在')
  }

  async function handleUnlock(req, res, url, parts) {
    if (parts[2] === 'mine' && req.method === 'GET') {
      const user = requireUser(req)
      const bought = db.prepare('SELECT * FROM unlock_orders WHERE buyer_id = ? ORDER BY created_at DESC LIMIT 200').all(user.id)
      const sold = db.prepare('SELECT * FROM unlock_orders WHERE seller_id = ? ORDER BY created_at DESC LIMIT 200').all(user.id)
      const bal = db.prepare('SELECT balance_cents FROM balances WHERE user_id = ?').get(user.id)
      const ledger = db.prepare('SELECT * FROM balance_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(user.id)
      return sendJson(res, 200, {
        balanceCents: bal ? Number(bal.balance_cents) : 0,
        bought: bought.map(serializeOrder),
        sold: sold.map(serializeOrder),
        ledger: ledger.map(l => ({ id: l.id, deltaCents: Number(l.delta_cents), balanceAfterCents: Number(l.balance_after_cents), reason: l.reason, orderId: l.ref_order_id, note: l.note, createdAt: Number(l.created_at) })),
      })
    }

    if (parts[2] === 'orders' && parts.length === 3 && req.method === 'POST') {
      const buyer = requireUser(req)
      const body = await readJsonBody(req)
      const postId = String(body.postId || '').trim()
      const voucherNo = String(body.voucherNo || '').trim().slice(0, 80)
      const note = String(body.note || '').trim().slice(0, 200)
      if (!voucherNo || voucherNo.length < 4) throw new HttpError(400, 'bad_voucher', '请填写转账单号（至少 4 位，供管理员对账）')
      const post = db.prepare("SELECT * FROM posts WHERE id = ? AND status = 'published'").get(postId)
      if (!post) throw new HttpError(404, 'post_not_found', '要解锁的帖子不存在')
      if (post.author_id === buyer.id) throw new HttpError(400, 'own_post', '自己的帖子无需购买解锁')
      if (Number(post.price_cents) <= 0) throw new HttpError(400, 'free_post', '免费内容无需下单解锁')

      // 已解锁的直接返回（幂等）
      const already = db.prepare("SELECT * FROM unlock_orders WHERE post_id = ? AND buyer_id = ? AND status = 'confirmed'").get(postId, buyer.id)
      if (already) return sendJson(res, 200, { order: serializeOrder(already), alreadyUnlocked: true })

      // 同一买家重复点提交且已有待审订单（流水号相同或不同但仍在 pending）→ 复用 pending 订单防重复申请
      const pendingSame = db.prepare("SELECT * FROM unlock_orders WHERE post_id = ? AND buyer_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1").get(postId, buyer.id)
      if (pendingSame) return sendJson(res, 200, { order: serializeOrder(pendingSame), deduplicated: true })

      // 同一条流水号被别人/同帖用过 → 标记给管理员提示（不能自动确认，只能管理员核实）
      const voucherUsed = db.prepare("SELECT id FROM unlock_orders WHERE voucher_no = ? AND status IN ('confirmed','pending') LIMIT 1").get(voucherNo)

      const id = newId('uo')
      const now = Date.now()
      db.prepare('INSERT INTO unlock_orders (id, post_id, buyer_id, seller_id, amount_cents, voucher_no, note, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(id, postId, buyer.id, post.author_id, Number(post.price_cents), voucherNo, voucherUsed ? `${note} [注意：流水号与另一笔订单重复]`.trim() : note, 'pending', now)
      const row = db.prepare('SELECT * FROM unlock_orders WHERE id = ?').get(id)
      return sendJson(res, 200, { order: serializeOrder(row), voucherWarning: Boolean(voucherUsed) })
    }

    throw new HttpError(404, 'not_found', '解锁/结算接口不存在')
  }

  async function handleAdmin(req, res, url, parts) {
    // 管理端审核：/api/admin/unlock/confirm、/api/admin/refund、/api/admin/orders（均需 X-Admin-Key）
    if (parts[2] === 'unlock' && parts[3] === 'confirm' && req.method === 'POST') {
      requireAdmin(req)
      const body = await readJsonBody(req)
      const orderId = String(body.orderId || '').trim()
      const result = withTransaction(db, () => {
        const order = db.prepare('SELECT * FROM unlock_orders WHERE id = ?').get(orderId)
        if (!order) throw new HttpError(404, 'order_not_found', '订单不存在')
        if (order.status === 'confirmed') return { order, idempotent: true }
        if (order.status === 'refunded') throw new HttpError(409, 'order_refunded', '该订单已退款，不能重复确认')
        if (order.status !== 'pending') throw new HttpError(409, 'bad_order_status', `当前状态 ${order.status} 不允许确认`)
        const now = Date.now()
        db.prepare("UPDATE unlock_orders SET status = 'confirmed', reviewed_at = ?, reviewed_by = 'admin' WHERE id = ?").run(now, orderId)
        applyBalanceDelta(db, order.seller_id, Number(order.amount_cents), 'unlock_income', orderId, `解锁订单收入（${order.post_id}）`, now)
        return { order: db.prepare('SELECT * FROM unlock_orders WHERE id = ?').get(orderId), idempotent: false }
      })
      return sendJson(res, 200, { order: serializeOrder(result.order), idempotent: result.idempotent })
    }

    if (parts[2] === 'refund' && req.method === 'POST') {
      requireAdmin(req)
      const body = await readJsonBody(req)
      const orderId = String(body.orderId || '').trim()
      const reason = String(body.reason || '人工核实后退款').trim().slice(0, 200)
      const result = withTransaction(db, () => {
        const order = db.prepare('SELECT * FROM unlock_orders WHERE id = ?').get(orderId)
        if (!order) throw new HttpError(404, 'order_not_found', '订单不存在')
        if (order.status === 'refunded') return { order, idempotent: true }
        if (order.status !== 'confirmed') throw new HttpError(409, 'bad_order_status', '只有已确认的订单才能退款')
        const now = Date.now()
        db.prepare("UPDATE unlock_orders SET status = 'refunded', refunded_at = ?, refund_reason = ? WHERE id = ?").run(now, reason, orderId)
        applyBalanceDelta(db, order.seller_id, -Number(order.amount_cents), 'refund_reversal', orderId, `退款冲正：${reason}`, now)
        return { order: db.prepare('SELECT * FROM unlock_orders WHERE id = ?').get(orderId), idempotent: false }
      })
      return sendJson(res, 200, { order: serializeOrder(result.order), idempotent: result.idempotent })
    }

    if (parts[2] === 'unlock' && parts[3] === 'reject' && req.method === 'POST') {
      requireAdmin(req)
      const body = await readJsonBody(req)
      const orderId = String(body.orderId || '').trim()
      const reason = String(body.reason || '凭证核对未通过').trim().slice(0, 200)
      const result = withTransaction(db, () => {
        const order = db.prepare('SELECT * FROM unlock_orders WHERE id = ?').get(orderId)
        if (!order) throw new HttpError(404, 'order_not_found', '订单不存在')
        if (order.status === 'rejected') return { order, idempotent: true }
        if (order.status !== 'pending') throw new HttpError(409, 'bad_order_status', '只有待审订单可以驳回（已确认订单请用退款）')
        const now = Date.now()
        db.prepare("UPDATE unlock_orders SET status = 'rejected', reviewed_at = ?, reviewed_by = 'admin', refund_reason = ? WHERE id = ?").run(now, reason, orderId)
        return { order: db.prepare('SELECT * FROM unlock_orders WHERE id = ?').get(orderId), idempotent: false }
      })
      return sendJson(res, 200, { order: serializeOrder(result.order), idempotent: result.idempotent })
    }

    if (parts[2] === 'orders' && req.method === 'GET') {
      requireAdmin(req)
      const status = url.searchParams.get('status')
      const rows = status
        ? db.prepare('SELECT * FROM unlock_orders WHERE status = ? ORDER BY created_at DESC LIMIT 300').all(status)
        : db.prepare('SELECT * FROM unlock_orders ORDER BY created_at DESC LIMIT 300').all()
      return sendJson(res, 200, { orders: rows.map(serializeOrder) })
    }

    throw new HttpError(404, 'not_found', '管理接口不存在')
  }

  function serializeOrder(r) {
    return {
      id: r.id, postId: r.post_id, buyerId: r.buyer_id, sellerId: r.seller_id,
      amountCents: Number(r.amount_cents), voucherNo: r.voucher_no, note: r.note,
      status: r.status, createdAt: Number(r.created_at), reviewedAt: r.reviewed_at ? Number(r.reviewed_at) : null,
      refundedAt: r.refunded_at ? Number(r.refunded_at) : null, refundReason: r.refund_reason || null,
    }
  }

  async function handleYuketang(req, res) {
    const user = requireUser(req)
    if (req.method === 'POST') {
      const body = await readJsonBody(req, 4 * 1024 * 1024)
      const stats = { stripped: 0 }
      const cleaned = stripSensitiveFields(body.payload && typeof body.payload === 'object' ? body.payload : body, 0, stats)
      const json = JSON.stringify(cleaned)
      if (json.length > 2_000_000) throw new HttpError(413, 'snapshot_too_large', '雨课堂快照过大（上限 2MB），请分课程上报')
      const now = Date.now()
      const existing = db.prepare('SELECT user_id FROM yuketang_snapshots WHERE user_id = ?').get(user.id)
      if (existing) db.prepare('UPDATE yuketang_snapshots SET payload_json = ?, updated_at = ? WHERE user_id = ?').run(json, now, user.id)
      else db.prepare('INSERT INTO yuketang_snapshots (user_id, payload_json, updated_at) VALUES (?,?,?)').run(user.id, json, now)
      return sendJson(res, 200, { ok: true, updatedAt: now, strippedSensitiveFields: stats.stripped, sizeBytes: json.length })
    }
    const row = db.prepare('SELECT payload_json, updated_at FROM yuketang_snapshots WHERE user_id = ?').get(user.id)
    return sendJson(res, 200, { payload: row ? JSON.parse(row.payload_json) : null, updatedAt: row ? Number(row.updated_at) : 0 })
  }

  function todayKey() {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  function bumpUsage(userId, tokensToAdd, requestBump = false) {
    const day = todayKey()
    const cur = db.prepare('SELECT requests, tokens FROM model_usage WHERE user_id = ? AND day = ?').get(userId, day)
    if (cur) db.prepare('UPDATE model_usage SET requests = ?, tokens = ? WHERE user_id = ? AND day = ?').run(Number(cur.requests) + (requestBump ? 1 : 0), Number(cur.tokens) + tokensToAdd, userId, day)
    else db.prepare('INSERT INTO model_usage (user_id, day, requests, tokens) VALUES (?,?,?,?)').run(userId, day, requestBump ? 1 : 0, tokensToAdd)
  }

  async function handleModel(req, res, url) {
    if (url.pathname === '/api/model/quota' && req.method === 'GET') {
      const user = requireUser(req)
      const row = db.prepare('SELECT requests, tokens FROM model_usage WHERE user_id = ? AND day = ?').get(user.id, todayKey())
      return sendJson(res, 200, {
        configured: Boolean(modelApiKey),
        modelName,
        dailyTokenLimit,
        dailyRequestLimit,
        usedTokens: row ? Number(row.tokens) : 0,
        usedRequests: row ? Number(row.requests) : 0,
      })
    }

    if (url.pathname !== '/api/model/chat' || req.method !== 'POST') throw new HttpError(404, 'not_found', '模型接口不存在')
    const user = requireUser(req)
    if (!modelApiKey) throw new HttpError(503, 'model_not_configured', '云端中转站尚未配置 ZLK_MODEL_API_KEY（服务端持有 Key，不下发到客户端）')

    const usageRow = db.prepare('SELECT requests, tokens FROM model_usage WHERE user_id = ? AND day = ?').get(user.id, todayKey())
    if (usageRow && Number(usageRow.tokens) >= dailyTokenLimit) throw new HttpError(429, 'quota_exceeded', `今日模型中转 token 额度已用完（上限 ${dailyTokenLimit}）`)
    if (usageRow && Number(usageRow.requests) >= dailyRequestLimit) throw new HttpError(429, 'quota_exceeded', `今日模型中转调用次数已达上限（${dailyRequestLimit} 次）`)
    if (!rateLimiter.allow(`model:${user.id}`, 20, 60_000)) throw new HttpError(429, 'rate_limited', '模型调用过快，请稍等 1 分钟')

    const body = await readJsonBody(req, 4 * 1024 * 1024)
    const messages = Array.isArray(body.messages) ? body.messages.slice(-60) : []
    if (!messages.length) throw new HttpError(400, 'empty_messages', 'messages 不能为空')
    const sanitizedMessages = messages.map(m => {
      if (!m || typeof m !== 'object') return { role: 'user', content: '' }
      const out = { role: ['system', 'user', 'assistant', 'tool'].includes(m.role) ? m.role : 'user' }
      if (typeof m.content === 'string') out.content = m.content.slice(0, 50_000)
      else if (Array.isArray(m.content)) out.content = m.content.slice(0, 20)
      else out.content = ''
      if (Array.isArray(m.tool_calls)) out.tool_calls = m.tool_calls.slice(0, 16)
      if (typeof m.tool_call_id === 'string') out.tool_call_id = m.tool_call_id.slice(0, 80)
      return out
    })
    const totalChars = JSON.stringify(sanitizedMessages).length
    if (totalChars > 300_000) throw new HttpError(413, 'prompt_too_large', '输入内容过长（超过 30 万字符）')

    const payload = {
      model: modelName, // Key 与模型名都由服务端统一控制，防客户端换贵模型刷额度
      messages: sanitizedMessages,
      temperature: typeof body.temperature === 'number' ? Math.min(1, Math.max(0, body.temperature)) : 0.2,
      max_tokens: Math.min(4096, Math.max(64, Number(body.max_tokens) || 2048)),
      stream: false,
    }
    if (Array.isArray(body.tools) && body.tools.length) {
      payload.tools = body.tools.slice(0, 40)
      payload.tool_choice = ['auto', 'none', 'required'].includes(body.tool_choice) ? body.tool_choice : 'auto'
    }

    bumpUsage(user.id, 0, true) // 先记一次请求占用频控，成功后再累加 token
    const endpoint = /\/chat\/completions$/.test(modelBaseUrl) ? modelBaseUrl : `${modelBaseUrl}/chat/completions`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 120_000)
    try {
      const upstream = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${modelApiKey}` },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      const text = await upstream.text()
      if (!upstream.ok) {
        let upstreamDetail = ''
        try {
          const errJson = JSON.parse(text)
          const rawMsg = typeof errJson?.error?.message === 'string' ? errJson.error.message : typeof errJson?.message === 'string' ? errJson.message : ''
          upstreamDetail = rawMsg ? `：${rawMsg.replace(/\s+/g, ' ').slice(0, 200)}` : ''
        } catch { /* 非 JSON 不拼原始大段文本 */ }
        throw new HttpError(upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502, 'upstream_error', `上游模型接口返回 HTTP ${upstream.status}${upstreamDetail}`)
      }
      let parsed = null
      try { parsed = JSON.parse(text) } catch { throw new HttpError(502, 'bad_upstream_json', '上游模型返回非 JSON') }
      const tokensUsed = Number(parsed?.usage?.total_tokens) || Math.ceil(totalChars / 2) + Number(parsed?.usage?.completion_tokens || 0) || 500
      bumpUsage(user.id, tokensUsed, false)
      return sendJson(res, 200, parsed)
    } catch (error) {
      if (error instanceof HttpError) throw error
      if (error?.name === 'AbortError') throw new HttpError(504, 'upstream_timeout', '上游模型响应超时（120 秒）')
      throw new HttpError(502, 'upstream_unreachable', `连不上上游模型服务：${error?.message || error}`)
    } finally {
      clearTimeout(timer)
    }
  }

  async function handleVoiceprint(req, res) {
    const user = requireUser(req)
    if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed', '请用 POST 上传待分离音频')
    const url = String(env.ZLK_VOICEPRINT_URL || '').trim()
    if (!url) throw new HttpError(503, 'voiceprint_not_configured', '云端尚未配置声纹分离服务（ZLK_VOICEPRINT_URL），可先使用本机离线声纹分离')
    const body = await readJsonBody(req, 40 * 1024 * 1024)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 180_000)
    try {
      const upstream = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(env.ZLK_VOICEPRINT_KEY ? { Authorization: `Bearer ${env.ZLK_VOICEPRINT_KEY}` } : {}) },
        body: JSON.stringify({
          audioBase64: typeof body.audioBase64 === 'string' ? body.audioBase64 : undefined,
          expectedSpeakers: Number.isInteger(body.expectedSpeakers) ? body.expectedSpeakers : undefined,
          userId: user.id,
        }),
        signal: controller.signal,
      })
      const text = await upstream.text()
      res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(text)
      return
    } catch (error) {
      if (error?.name === 'AbortError') throw new HttpError(504, 'voiceprint_timeout', '声纹分离服务超时')
      throw new HttpError(502, 'voiceprint_unreachable', `连不上声纹分离服务：${error?.message || error}`)
    } finally {
      clearTimeout(timer)
    }
  }

  return async function handle(req, res) {
    const origin = req.headers.origin
    // 允许来自 Tauri WebView、本地开发端口以及任意客户端 Origin（鉴权靠 Bearer Token，不用 Cookie）
    res.setHeader('Access-Control-Allow-Origin', origin || '*')
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Key')
    res.setHeader('X-Content-Type-Options', 'nosniff')

    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }

    try {
      const url = new URL(req.url || '/', 'http://localhost')
      let parts
      try { parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent) } catch { throw new HttpError(400, 'bad_uri', 'URL 路径编码不合法') }
      if (!url.pathname.startsWith('/api/')) throw new HttpError(404, 'not_found', '仅提供 /api/* 接口')

      if (url.pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, modelConfigured: Boolean(modelApiKey), voiceprintConfigured: Boolean(env.ZLK_VOICEPRINT_URL), adminConfigured: Boolean(adminKey), time: Date.now() })
      }
      if (parts[1] === 'auth') return await handleAuth(req, res, parts)
      if (parts[1] === 'sync') return await handleSync(req, res, url)
      if (parts[1] === 'posts') return await handlePosts(req, res, url, parts)
      if (parts[1] === 'comments') return await handleComments(req, res, parts)
      if (parts[1] === 'files') return await handleFiles(req, res, parts)
      if (parts[1] === 'unlock') return await handleUnlock(req, res, url, parts)
      if (parts[1] === 'admin') return await handleAdmin(req, res, url, parts)
      if (parts[1] === 'yuketang') return await handleYuketang(req, res)
      if (parts[1] === 'model') return await handleModel(req, res, url)
      if (parts[1] === 'voiceprint') return await handleVoiceprint(req, res)
      throw new HttpError(404, 'not_found', '接口不存在')
    } catch (error) {
      if (res.writableEnded) return
      const status = error instanceof HttpError ? error.status : 500
      const code = error instanceof HttpError ? error.code : 'internal_error'
      const message = error instanceof HttpError ? error.message : '服务器内部错误'
      if (!(error instanceof HttpError)) console.error('[zlk-cloud] 未捕获异常:', error)
      sendJson(res, status, { error: { code, message } })
    }
  }
}
