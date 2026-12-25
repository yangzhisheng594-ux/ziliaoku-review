// 2.0 云后端端到端 HTTP 集成测试：真实起临时端口 + 临时 SQLite 目录 + mock 上游 fetch。
// 运行：node --test server/test/cloud.test.mjs
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAppServer } from '../index.mjs'

let app
let baseUrl
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zlk-cloud-test-'))
const ADMIN_KEY = 'test-admin-secret-123'
const MODEL_KEY = 'sk-server-only-secret-key'

function mockUpstream(url, init) {
  mockUpstream.calls.push({ url, init, body: JSON.parse(init.body) })
  if (mockUpstream.failNext429) {
    mockUpstream.failNext429 = false
    return Promise.resolve(new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 }))
  }
  return Promise.resolve(new Response(JSON.stringify({
    id: 'chatcmpl-mock', object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: '这是上游模型的回复' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
  }), { status: 200 }))
}
mockUpstream.calls = []
mockUpstream.failNext429 = false

before(async () => {
  app = createAppServer({
    dataDir: tmpDir,
    env: {
      ZLK_ADMIN_KEY: ADMIN_KEY,
      ZLK_MODEL_API_KEY: MODEL_KEY,
      ZLK_MODEL_BASE_URL: 'https://mock-upstream.test/v1',
      ZLK_MODEL_NAME: 'deepseek-chat',
      ZLK_DAILY_MODEL_TOKENS: 500,
    },
    fetchImpl: mockUpstream,
  })
  await app.listen(0, '127.0.0.1')
  baseUrl = `http://127.0.0.1:${app.server.address().port}`
})

after(async () => {
  await app.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

async function api(method, pathName, { token, body, admin } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  if (admin) headers['X-Admin-Key'] = admin
  const res = await fetch(`${baseUrl}${pathName}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* 保留 text */ }
  return { status: res.status, json, headers: res.headers, text }
}

async function register(username) {
  const r = await api('POST', '/api/auth/register', { body: { username, password: 'pass123456' } })
  assert.equal(r.status, 200, JSON.stringify(r.json))
  return r.json
}

test('健康检查不泄露任何密钥，CORS 预检开放', async () => {
  const health = await api('GET', '/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.json.modelConfigured, true)
  assert.ok(!health.text.includes(MODEL_KEY))
  const preflight = await fetch(`${baseUrl}/api/auth/me`, { method: 'OPTIONS', headers: { Origin: 'http://tauri.localhost' } })
  assert.equal(preflight.status, 204)
  assert.ok(preflight.headers.get('access-control-allow-origin'))
})

let seller, buyer, stranger

test('注册、登录、token 隔离与错误密码拒绝', async () => {
  seller = await register('seller_zs')
  buyer = await register('buyer_ls')
  stranger = await register('stranger_ww')
  assert.ok(seller.token && buyer.token && seller.token !== buyer.token)

  const bad = await api('POST', '/api/auth/login', { body: { username: 'seller_zs', password: 'wrongpass' } })
  assert.equal(bad.status, 401)
  const okLogin = await api('POST', '/api/auth/login', { body: { username: 'seller_zs', password: 'pass123456' } })
  assert.equal(okLogin.status, 200)

  const meAnon = await api('GET', '/api/auth/me')
  assert.equal(meAnon.status, 401)
  const me = await api('GET', '/api/auth/me', { token: buyer.token })
  assert.equal(me.json.user.username, 'buyer_ls')

  // 退出后旧 token 立即失效
  const tmp = await register('temp_logout')
  assert.equal((await api('POST', '/api/auth/logout', { token: tmp.token })).status, 200)
  assert.equal((await api('GET', '/api/auth/me', { token: tmp.token })).status, 401)
})

test('云同步：多用户隔离、LWW 冲突合并、删除墓碑', async () => {
  const push1 = await api('POST', '/api/sync/push', {
    token: seller.token,
    body: { items: [
      { coll: 'todos', id: 't1', data: { title: 'v1 作业', done: false }, updatedAt: 1000 },
      { coll: 'unknown_coll', id: 'x', data: {}, updatedAt: 1000 },
    ] },
  })
  assert.equal(push1.status, 200)
  assert.equal(push1.json.accepted, 1)
  assert.equal(push1.json.skipped, 0)
  assert.equal(push1.json.rejected, 1) // 非法集合归入明确 rejectedIds，不再与 LWW skipped 混淆

  // 旧时间戳推送不覆盖新数据
  const stalePush = await api('POST', '/api/sync/push', { token: seller.token, body: { items: [{ coll: 'todos', id: 't1', data: { title: '过期版本' }, updatedAt: 900 }] } })
  assert.equal(stalePush.json.accepted, 0)

  // buyer 拉不到 seller 的数据（隔离）
  const buyerPull = await api('GET', '/api/sync/pull?since=0', { token: buyer.token })
  assert.equal(buyerPull.json.items.length, 0)

  // 打墓碑删除，since 增量拉取能拿到墓碑
  await api('POST', '/api/sync/push', { token: seller.token, body: { items: [{ coll: 'todos', id: 't1', data: {}, updatedAt: 2000, deleted: true }] } })
  const inc = await api('GET', '/api/sync/pull?since=1500', { token: seller.token })
  assert.equal(inc.json.items.length, 1)
  assert.equal(inc.json.items[0].deleted, true)
})

test('付费笔记：未解锁服务端不返回正文与附件 ID，人工转账确认幂等入账，退款冲正留痕', async () => {
  // seller 上传付费附件
  const contentB64 = Buffer.from('付费真题 PDF 内容模拟').toString('base64')
  const up = await api('POST', '/api/files', { token: seller.token, body: { name: '期末真题.pdf', dataBase64: contentB64 } })
  assert.equal(up.status, 200)
  const fileId = up.json.file.id

  // 幂等重复上传同文件不重复建行
  const upAgain = await api('POST', '/api/files', { token: seller.token, body: { name: '期末真题.pdf', dataBase64: contentB64 } })
  assert.equal(upAgain.json.file.id, fileId)

  // sha256 不符拒绝
  const badSha = await api('POST', '/api/files', { token: seller.token, body: { name: 'bad.pdf', dataBase64: contentB64, sha256: '0000' } })
  assert.equal(badSha.status, 400)

  // 发布 ¥9.90 付费笔记
  const created = await api('POST', '/api/posts', { token: seller.token, body: { title: '期末绝密真题', body: '完整付费正文内容，包含所有答案解析', priceCents: 990, kind: 'exam', fileId } })
  assert.equal(created.status, 200)
  const postId = created.json.post.id

  // 未登录只能看到锁与摘要，看不到 body 和 fileId
  const anonView = await api('GET', `/api/posts/${postId}`)
  assert.equal(anonView.json.post.locked, true)
  assert.equal(anonView.json.post.body, '')
  assert.equal(anonView.json.post.fileId, null)
  assert.ok(!anonView.text.includes('完整付费正文内容'))

  // 未解锁直接下载付费附件也拒绝（402）
  assert.equal((await api('GET', `/api/files/${fileId}`, { token: buyer.token })).status, 402)

  // 作者本人可见全文
  const ownerView = await api('GET', `/api/posts/${postId}`, { token: seller.token })
  assert.equal(ownerView.json.post.locked, false)
  assert.ok(ownerView.json.post.body.includes('完整付费正文内容'))

  // 买家提交人工转账单号下单；重复点提交复用 pending 订单
  const order1 = await api('POST', '/api/unlock/orders', { token: buyer.token, body: { postId, voucherNo: 'WX202612239999' } })
  const orderDup = await api('POST', '/api/unlock/orders', { token: buyer.token, body: { postId, voucherNo: 'WX202612239999' } })
  assert.equal(order1.status, 200)
  assert.equal(order1.json.order.id, orderDup.json.order.id)
  const orderId = order1.json.order.id

  // 没确认前依然锁着
  assert.equal((await api('GET', `/api/posts/${postId}`, { token: buyer.token })).json.post.locked, true)

  // 错的管理员密钥拒绝；正确密钥确认到账给作者入账 990 分
  assert.equal((await api('POST', '/api/admin/unlock/confirm', { body: { orderId }, admin: 'wrong' })).status, 403)
  const confirm1 = await api('POST', '/api/admin/unlock/confirm', { body: { orderId }, admin: ADMIN_KEY })
  assert.equal(confirm1.status, 200)
  assert.equal(confirm1.json.idempotent, false)
  // 重复确认幂等：不能二次给作者加钱！
  const confirm2 = await api('POST', '/api/admin/unlock/confirm', { body: { orderId }, admin: ADMIN_KEY })
  assert.equal(confirm2.json.idempotent, true)

  const sellerMine = await api('GET', '/api/unlock/mine', { token: seller.token })
  assert.equal(sellerMine.json.balanceCents, 990)
  assert.equal(sellerMine.json.ledger.filter(l => l.reason === 'unlock_income').length, 1)

  // 买家已解锁可下载附件
  const afterBuy = await api('GET', `/api/posts/${postId}`, { token: buyer.token })
  assert.equal(afterBuy.json.post.locked, false)
  assert.equal(afterBuy.json.post.fileId, fileId)
  const fileDl = await api('GET', `/api/files/${fileId}`, { token: buyer.token })
  assert.equal(fileDl.status, 200)
  assert.equal(Buffer.from(fileDl.json.dataBase64, 'base64').toString(), '付费真题 PDF 内容模拟')

  // 退款：余额反向冲正（990 -> 0），退款留痕，退款后再次锁定内容且不能重新确认同一订单
  const refund1 = await api('POST', '/api/admin/refund', { body: { orderId, reason: '用户付款未到账核实' }, admin: ADMIN_KEY })
  assert.equal(refund1.status, 200)
  const refund2 = await api('POST', '/api/admin/refund', { body: { orderId, reason: '用户付款未到账核实' }, admin: ADMIN_KEY })
  assert.equal(refund2.json.idempotent, true)

  const sellerAfterRefund = await api('GET', '/api/unlock/mine', { token: seller.token })
  assert.equal(sellerAfterRefund.json.balanceCents, 0)
  assert.ok(sellerAfterRefund.json.ledger.some(l => l.reason === 'refund_reversal' && l.deltaCents === -990))
  assert.equal((await api('GET', `/api/posts/${postId}`, { token: buyer.token })).json.post.locked, true)
  assert.equal((await api('POST', '/api/admin/unlock/confirm', { body: { orderId }, admin: ADMIN_KEY })).status, 409)
  assert.equal(stranger.user.id !== seller.user.id, true)
})

test('评论区、回复、防刷点赞（再次点取消而非累加）与作者删评权限', async () => {
  const freePost = await api('POST', '/api/posts', { token: seller.token, body: { title: '免费笔记分享', body: '公开内容，大家自取', kind: 'note' } })
  const pid = freePost.json.post.id

  const c1 = await api('POST', `/api/posts/${pid}/comments`, { token: buyer.token, body: { text: '感谢分享，已收藏！' } })
  assert.equal(c1.status, 200)
  const cid = c1.json.comment.id
  await api('POST', `/api/posts/${pid}/comments`, { token: stranger.token, body: { text: '回复楼上的问题', parentId: cid } })

  // 陌生人不能删 buyer 的评论
  assert.equal((await api('DELETE', `/api/comments/${cid}`, { token: stranger.token })).status, 403)

  // 重复点赞 toggle：1 -> 0，不能刷出 2 个赞
  const like1 = await api('POST', `/api/comments/${cid}/like`, { token: stranger.token })
  const like2 = await api('POST', `/api/comments/${cid}/like`, { token: stranger.token })
  assert.equal(like1.json.liked, true)
  assert.equal(like1.json.likes, 1)
  assert.equal(like2.json.liked, false)
  assert.equal(like2.json.likes, 0)

  // 软删评论不再出现在列表
  assert.equal((await api('DELETE', `/api/comments/${cid}`, { token: buyer.token })).status, 200)
  const list = await api('GET', `/api/posts/${pid}/comments`)
  assert.ok(!list.json.comments.some(c => c.id === cid))
})

test('雨课堂云中转：剥离 Cookie/token/password 字段，手机端拉取干净快照', async () => {
  const push = await api('POST', '/api/yuketang/push', {
    token: seller.token,
    body: {
      payload: {
        courseName: '水产生物学',
        cookie: 'sessionid=topsecretcookievalue',
        headers: { Authorization: 'Bearer ykt-secret-jwt', 'Content-Type': 'application/json' },
        nested: { token: 'nested-token', homework: [{ title: '第一章作业', deadline: '2026-12-30' }] },
      },
    },
  })
  assert.equal(push.status, 200)
  assert.ok(push.json.strippedSensitiveFields >= 3)

  const pull = await api('GET', '/api/yuketang/pull', { token: seller.token })
  assert.equal(pull.json.payload.courseName, '水产生物学')
  assert.equal(pull.json.payload.nested.homework[0].title, '第一章作业')
  assert.ok(!pull.text.includes('topsecretcookievalue'))
  assert.ok(!pull.text.includes('ykt-secret-jwt'))
  assert.ok(!pull.text.includes('nested-token'))
})

test('模型中转站：Key 只在服务端转发上游、客户端拿 OpenAI 格式回复、超额配额拒绝', async () => {
  // tools 透传测试
  const r = await api('POST', '/api/model/chat', {
    token: buyer.token,
    body: {
      model: 'evil-expensive-model', // 客户端指定模型名被忽略，强制用服务端配置的 model
      messages: [{ role: 'user', content: '今天天气' }],
      tools: [{ type: 'function', function: { name: 'list_todos', description: '待办', parameters: { type: 'object', properties: {} } } }],
    },
  })
  assert.equal(r.status, 200)
  assert.equal(r.json.choices[0].message.content, '这是上游模型的回复')
  assert.equal(mockUpstream.calls.at(-1).body.model, 'deepseek-chat')
  assert.equal(mockUpstream.calls.at(-1).init.headers.Authorization, `Bearer ${MODEL_KEY}`)
  assert.ok(mockUpstream.calls.at(-1).body.tools.length === 1)
  assert.ok(!r.text.includes(MODEL_KEY))

  // 额度上限 500：前 3 次已用 450（<500 时第 4 次放行并计到 600），下次请求前因已超 500 触发 429 quota_exceeded
  await api('POST', '/api/model/chat', { token: buyer.token, body: { messages: [{ role: 'user', content: '2' }] } })
  await api('POST', '/api/model/chat', { token: buyer.token, body: { messages: [{ role: 'user', content: '3' }] } })
  const quota = await api('GET', '/api/model/quota', { token: buyer.token })
  assert.equal(quota.json.usedRequests, 3)
  assert.equal(quota.json.usedTokens, 450)
  const fourth = await api('POST', '/api/model/chat', { token: buyer.token, body: { messages: [{ role: 'user', content: '4' }] } })
  assert.equal(fourth.status, 200)
  const over = await api('POST', '/api/model/chat', { token: buyer.token, body: { messages: [{ role: 'user', content: '5' }] } })
  assert.equal(over.status, 429)
  assert.equal(over.json.error.code, 'quota_exceeded')
})

test('未配置模型 Key / 声纹上游时明确 503，不假造结果', async () => {
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'zlk-cloud-empty-'))
  const bare = createAppServer({ dataDir: dir2, env: { ZLK_ADMIN_KEY: '' } })
  await bare.listen(0, '127.0.0.1')
  const bareUrl = `http://127.0.0.1:${bare.server.address().port}`
  try {
    const reg = await (await fetch(`${bareUrl}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'nobody_u', password: '12345678' }) })).json()
    const m = await fetch(`${bareUrl}/api/model/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reg.token}` }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) })
    assert.equal(m.status, 503)
    assert.equal((await m.json()).error.code, 'model_not_configured')

    const v = await fetch(`${bareUrl}/api/voiceprint/diarize`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reg.token}` }, body: JSON.stringify({ audioBase64: 'AAAA' }) })
    assert.equal(v.status, 503)
    assert.equal((await v.json()).error.code, 'voiceprint_not_configured')

    const admin = await fetch(`${bareUrl}/api/admin/orders`, { headers: { 'X-Admin-Key': 'anything' } })
    assert.equal(admin.status, 503) // 未配管理密钥时管理后台默认关闭，绝不裸奔
  } finally {
    await bare.close()
    fs.rmSync(dir2, { recursive: true, force: true })
  }
})

test('同步分页：同毫秒 25 条跨页零丢失零重复；超 1000 拒单与超大单条明确 rejectedIds', async () => {
  const u = await register('pager_sync')
  const batch = Array.from({ length: 25 }, (_, i) => ({ coll: 'todos', id: `pg-${i}`, data: { title: `同毫秒${i}` }, updatedAt: 500000 }))
  const push = await api('POST', '/api/sync/push', { token: u.token, body: { items: batch } })
  assert.equal(push.json.accepted, 25)

  const p1 = await api('GET', '/api/sync/pull?since=0&limit=10', { token: u.token })
  assert.equal(p1.json.items.length, 10)
  assert.equal(p1.json.hasMore, true)
  const p2 = await api('GET', `/api/sync/pull?since=0&limit=10&pageSince=${p1.json.lastUpdatedAt}&afterSeq=${p1.json.lastSeq}`, { token: u.token })
  const p3 = await api('GET', `/api/sync/pull?since=0&limit=10&pageSince=${p2.json.lastUpdatedAt}&afterSeq=${p2.json.lastSeq}`, { token: u.token })
  assert.equal(p3.json.hasMore, false)
  const ids = [...p1.json.items, ...p2.json.items, ...p3.json.items].map(x => x.id)
  assert.equal(ids.length, 25)
  assert.equal(new Set(ids).size, 25)

  const tooMany = await api('POST', '/api/sync/push', { token: u.token, body: { items: Array.from({ length: 1001 }, (_, i) => ({ coll: 'todos', id: `m-${i}`, data: {}, updatedAt: 600000 })) } })
  assert.equal(tooMany.status, 400)
  assert.equal(tooMany.json.error.code, 'too_many_items')

  const oversize = await api('POST', '/api/sync/push', { token: u.token, body: { items: [
    { coll: 'todos', id: 'big-bad', data: { content: 'x'.repeat(500_100) }, updatedAt: 700000 },
    { coll: 'todos', id: 'good-ok', data: { title: '正常' }, updatedAt: 700001 },
  ] } })
  assert.equal(oversize.json.rejected, 1)
  assert.deepEqual(oversize.json.rejectedIds, ['todos::big-bad'])
  assert.ok(oversize.json.acceptedIds.includes('todos::good-ok'))
})

test('同步：同时间戳墓碑不被存活覆盖 + 未来坏时钟时间戳被钳制', async () => {
  const u = await register('tomb_tie')
  await api('POST', '/api/sync/push', { token: u.token, body: { items: [{ coll: 'todos', id: 'tt1', data: { title: 'A' }, updatedAt: 900000 }] } })
  await api('POST', '/api/sync/push', { token: u.token, body: { items: [{ coll: 'todos', id: 'tt1', data: {}, updatedAt: 900000, deleted: true }] } })
  const res = await api('POST', '/api/sync/push', { token: u.token, body: { items: [{ coll: 'todos', id: 'tt1', data: { title: '想复活' }, updatedAt: 900000 }] } })
  assert.equal(res.json.accepted, 0)
  const pull = await api('GET', '/api/sync/pull?since=0', { token: u.token })
  const tt1 = pull.json.items.find(x => x.id === 'tt1')
  assert.equal(tt1.deleted, true)

  await api('POST', '/api/sync/push', { token: u.token, body: { items: [{ coll: 'todos', id: 'clock-bad', data: { title: '坏钟' }, updatedAt: Date.now() + 30 * 86400_000 }] } })
  const pull2 = await api('GET', '/api/sync/pull?since=0', { token: u.token })
  assert.ok(pull2.json.items.find(x => x.id === 'clock-bad').updatedAt <= Date.now() + 60_000)
})

test('付费订单：驳回幂等、驳回后可重新提交新凭证、确认后不可驳回', async () => {
  const postRes = await api('POST', '/api/posts', { token: seller.token, body: { title: '水产遗传育种冲刺真题', body: '真题正文完整版内容', kind: 'exam', priceCents: 800 } })
  const pid = postRes.json.post.id
  const o1 = await api('POST', '/api/unlock/orders', { token: buyer.token, body: { postId: pid, voucherNo: 'VOUCHER-001' } })
  assert.equal(o1.json.order.status, 'pending')

  const rej = await api('POST', '/api/admin/unlock/reject', { token: '', admin: ADMIN_KEY, body: { orderId: o1.json.order.id, reason: '流水号查无此账' } })
  assert.equal(rej.status, 200)
  assert.equal(rej.json.order.status, 'rejected')
  const rejAgain = await api('POST', '/api/admin/unlock/reject', { admin: ADMIN_KEY, body: { orderId: o1.json.order.id, reason: '再次点' } })
  assert.equal(rejAgain.json.idempotent, true)

  const afterRej = await api('GET', `/api/posts/${pid}`, { token: buyer.token })
  assert.equal(afterRej.json.post.locked, true)
  assert.equal(afterRej.json.post.orderStatus, 'rejected')

  const o2 = await api('POST', '/api/unlock/orders', { token: buyer.token, body: { postId: pid, voucherNo: 'VOUCHER-002' } })
  assert.equal(o2.json.order.status, 'pending')
  assert.notEqual(o2.json.order.id, o1.json.order.id)

  await api('POST', '/api/admin/unlock/confirm', { admin: ADMIN_KEY, body: { orderId: o2.json.order.id } })
  const rejConfirmed = await api('POST', '/api/admin/unlock/reject', { admin: ADMIN_KEY, body: { orderId: o2.json.order.id } })
  assert.equal(rejConfirmed.status, 409)
})

test('隐藏帖对非作者（含已登录）全面屏蔽；非法 URL 编码返回 400 而非 500', async () => {
  const r = await api('POST', '/api/posts', { token: seller.token, body: { title: '准备下架的笔记', body: '内部草稿内容' } })
  const pid = r.json.post.id
  app.db.prepare("UPDATE posts SET status = 'hidden' WHERE id = ?").run(pid)

  assert.equal((await api('GET', `/api/posts/${pid}`, { token: buyer.token })).status, 404)
  assert.equal((await api('GET', `/api/posts/${pid}/comments`, { token: buyer.token })).status, 404)
  assert.equal((await api('POST', `/api/posts/${pid}/comments`, { token: buyer.token, body: { text: '绕过隐藏' } })).status, 404)
  assert.equal((await api('POST', `/api/posts/${pid}/like`, { token: buyer.token })).status, 404)
  assert.equal((await api('POST', `/api/posts/${pid}/like`, {})).status, 404) // 隐藏帖匿名与非作者一致 404 防探测

  const badUri = await fetch(`${baseUrl}/api/posts/%E0%A4%A`, { headers: { Authorization: `Bearer ${seller.token}` } })
  assert.equal(badUri.status, 400)
})