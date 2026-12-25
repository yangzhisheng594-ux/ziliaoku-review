/**
 * 4.1 极客小组件：本地 `.zlkwidget` 文件格式、manifest 校验、授权记录、
 * 沙箱 iframe 文档生成（CSP + postMessage 桥）。
 *
 * 安全边界：iframe 一律 sandbox="allow-scripts"（不给 same-origin），
 * 小组件拿不到 App 的 DOM/localStorage/原生桥，只能通过 ZlkWidget API 说话。
 */
import { readJson, writeJson } from '../safeStorage'

export type WidgetSize = '4x2' | '4x1' | '2x2'
export type WidgetPermission = 'data' | 'write' | 'network' | 'storage'

export type CustomWidgetManifest = {
  id: string
  name: string
  size: WidgetSize
  permissions: WidgetPermission[]
  allowedDomains: string[]
  reason: string
  createdAt: number
  updatedAt: number
}

export type CustomWidget = {
  schema: 'zlkwidget/1'
  manifest: CustomWidgetManifest
  html: string
}

export type WidgetGrant = {
  permissions: WidgetPermission[]
  domains: string[]
  grantedAt: number
}

export const WIDGET_SIZES: WidgetSize[] = ['4x2', '4x1', '2x2']
export const WIDGET_PERMISSIONS: WidgetPermission[] = ['data', 'write', 'network', 'storage']
export const PERMISSION_LABEL: Record<WidgetPermission, string> = {
  data: '读取课表/待办/截止等本地数据',
  write: '写操作（需你逐次确认）',
  network: '访问指定联网域名',
  storage: '保存小组件自己的本地状态',
}
const MAX_HTML_SIZE = 200_000
const MAX_WIDGETS = 40
const STORAGE_KEY = 'zlk-geek-widgets-v1'
const GRANT_KEY = 'zlk-geek-widget-grants-v1'
const STORAGE_VALUE_PREFIX = 'zlk-geek-widget-storage-'
const HOST_RE = /^(\*\.)?(localhost|(\d{1,3}\.){3}\d{1,3}|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+)(:\d{1,5})?$/i

export function normalizeDomains(input: unknown): string[] {
  const list = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[\s,，;；]+/) : []
  const out: string[] = []
  for (const raw of list) {
    if (typeof raw !== 'string') continue
    let d = raw.trim().toLowerCase()
    d = d.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
    if (!d || !HOST_RE.test(d)) continue
    if (!out.includes(d)) out.push(d)
  }
  return out
}

function sanitizePermissions(input: unknown): WidgetPermission[] {
  if (!Array.isArray(input)) return []
  return WIDGET_PERMISSIONS.filter(p => input.includes(p))
}

export function validateCustomWidget(raw: unknown): { ok: true; widget: CustomWidget } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '文件不是有效的小组件包' }
  const r = raw as Record<string, unknown>
  const m = (r.manifest && typeof r.manifest === 'object' ? r.manifest : r) as Record<string, unknown>
  const html = typeof r.html === 'string' ? r.html : ''
  const name = typeof m.name === 'string' ? m.name.trim().slice(0, 40) : ''
  if (!name) return { ok: false, error: '缺少小组件名称' }
  if (!html.trim()) return { ok: false, error: '缺少小组件 HTML 代码' }
  if (html.length > MAX_HTML_SIZE) return { ok: false, error: 'HTML 超过 200KB 上限' }
  const idRaw = typeof m.id === 'string' ? m.id.trim().toLowerCase() : ''
  const id = /^[a-z0-9][a-z0-9-]{1,48}$/.test(idRaw) ? idRaw : `cw-${Date.now().toString(36)}`
  const size: WidgetSize = WIDGET_SIZES.includes(m.size as WidgetSize) ? (m.size as WidgetSize) : '4x2'
  const permissions = sanitizePermissions(m.permissions)
  const allowedDomains = permissions.includes('network') ? normalizeDomains(m.allowedDomains).slice(0, 12) : []
  const now = Date.now()
  const reason = typeof m.reason === 'string' ? m.reason.trim().slice(0, 160) : ''
  return {
    ok: true,
    widget: {
      schema: 'zlkwidget/1',
      manifest: {
        id,
        name,
        size,
        permissions,
        allowedDomains,
        reason,
        createdAt: typeof m.createdAt === 'number' ? m.createdAt : now,
        updatedAt: typeof m.updatedAt === 'number' ? m.updatedAt : now,
      },
      html,
    },
  }
}

export function createWidget(init: Partial<CustomWidgetManifest> & { html: string }): CustomWidget {
  const now = Date.now()
  const raw = {
    schema: 'zlkwidget/1',
    manifest: {
      id: init.id || `cw-${now.toString(36)}-${Math.floor(Math.random() * 1296).toString(36)}`,
      name: init.name || '未命名小组件',
      size: init.size || '4x2',
      permissions: init.permissions || [],
      allowedDomains: init.allowedDomains || [],
      reason: init.reason || '',
      createdAt: init.createdAt || now,
      updatedAt: now,
    },
    html: init.html,
  }
  const checked = validateCustomWidget(raw)
  if (!checked.ok) throw new Error(checked.error)
  return checked.widget
}

export function loadCustomWidgets(): CustomWidget[] {
  const raw = readJson<unknown[]>(STORAGE_KEY, [])
  if (!Array.isArray(raw)) return []
  const out: CustomWidget[] = []
  for (const item of raw) {
    const checked = validateCustomWidget(item)
    if (checked.ok && !out.some(w => w.manifest.id === checked.widget.manifest.id)) out.push(checked.widget)
    if (out.length >= MAX_WIDGETS) break
  }
  return out
}

export function saveCustomWidgets(widgets: CustomWidget[]): CustomWidget[] {
  const clean = widgets.slice(0, MAX_WIDGETS)
  writeJson(STORAGE_KEY, clean)
  return clean
}

export function serializeWidget(widget: CustomWidget): string {
  return JSON.stringify(widget, null, 2)
}

export function parseWidgetFile(text: string): { ok: true; widget: CustomWidget } | { ok: false; error: string } {
  try {
    return validateCustomWidget(JSON.parse(text))
  } catch {
    return { ok: false, error: '不是合法的 .zlkwidget 文件（JSON 解析失败）' }
  }
}

export function loadWidgetGrants(): Record<string, WidgetGrant> {
  const raw = readJson<Record<string, unknown>>(GRANT_KEY, {})
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, WidgetGrant> = {}
  for (const [id, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object') continue
    const v = value as Record<string, unknown>
    out[id] = {
      permissions: sanitizePermissions(v.permissions),
      domains: normalizeDomains(v.domains),
      grantedAt: typeof v.grantedAt === 'number' ? v.grantedAt : 0,
    }
  }
  return out
}

export function saveWidgetGrants(grants: Record<string, WidgetGrant>): void {
  writeJson(GRANT_KEY, grants)
}

export function grantWidget(widget: CustomWidget, existing: Record<string, WidgetGrant>): Record<string, WidgetGrant> {
  const next: Record<string, WidgetGrant> = {
    ...existing,
    [widget.manifest.id]: {
      permissions: [...widget.manifest.permissions],
      domains: [...widget.manifest.allowedDomains],
      grantedAt: Date.now(),
    },
  }
  saveWidgetGrants(next)
  return next
}

export function revokeWidgetGrant(widgetId: string, existing: Record<string, WidgetGrant>): Record<string, WidgetGrant> {
  const next = { ...existing }
  delete next[widgetId]
  saveWidgetGrants(next)
  return next
}

/** 返回还需要用户新授权的项；空数组代表可以直接运行。 */
export function pendingGrant(widget: CustomWidget, grant?: WidgetGrant): { permissions: WidgetPermission[]; domains: string[] } {
  const needPermissions = widget.manifest.permissions.filter(p => !grant?.permissions.includes(p))
  const needDomains = widget.manifest.permissions.includes('network')
    ? widget.manifest.allowedDomains.filter(d => !grant?.domains.includes(d))
    : []
  return { permissions: needPermissions, domains: needDomains }
}

function cspOrigin(domain: string): string[] {
  return [`https://${domain}`, `http://${domain}`]
}

export function buildCsp(widget: CustomWidget): string {
  const m = widget.manifest
  const hasNetwork = m.permissions.includes('network') && m.allowedDomains.length > 0
  const connect = hasNetwork ? m.allowedDomains.flatMap(cspOrigin).join(' ') : "'none'"
  const img = hasNetwork ? "data: blob: https: http:" : 'data: blob:'
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    `img-src ${img}`,
    'font-src data:',
    `connect-src ${connect}`,
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
}

function escapeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

export function buildWidgetSrcdoc(widget: CustomWidget, snapshot: unknown, now = Date.now()): string {
  const m = widget.manifest
  const payload = {
    now,
    date: new Date(now).toISOString().slice(0, 10),
    snapshot: snapshot ?? {},
  }
  const canStorage = m.permissions.includes('storage')
  const canWrite = m.permissions.includes('write')
  const apiScript = `
(function () {
  var widgetId = ${escapeForScript(m.id)};
  var payload = ${escapeForScript(payload)};
  var canStorage = ${canStorage ? 'true' : 'false'};
  var canWrite = ${canWrite ? 'true' : 'false'};
  var seq = 0;
  var pending = {};
  window.addEventListener('message', function (e) {
    var msg = e.data;
    if (!msg || msg.source !== 'zlk-host' || msg.type !== 'zlk-widget-storage-value') return;
    var resolve = pending[msg.id];
    if (resolve) { delete pending[msg.id]; resolve(msg.value); }
  });
  function askStorage(kind, key, value) {
    return new Promise(function (resolve) {
      if (!canStorage) { resolve(null); return; }
      var id = ++seq;
      pending[id] = resolve;
      parent.postMessage({ source: 'zlk-widget', type: kind, widgetId: widgetId, key: String(key), value: value, id: id }, '*');
    });
  }
  window.ZlkWidget = {
    data: payload,
    getData: function () { return payload; },
    write: function (action, data) {
      if (!canWrite) return false;
      parent.postMessage({ source: 'zlk-widget', type: 'zlk-widget-write', widgetId: widgetId, action: String(action), payload: data || {} }, '*');
      return true;
    },
    storage: {
      get: function (key) { return askStorage('zlk-widget-storage-get', key); },
      set: function (key, value) { return askStorage('zlk-widget-storage-set', key, value); }
    }
  };
})();
`
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${buildCsp(widget)}">
<style>
html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;overflow:hidden;font-family:'MiSans',-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:var(--c-fb-ink,#1f2937);-webkit-tap-highlight-color:transparent}
*{box-sizing:border-box}
</style>
<script>${apiScript}</script>
</head>
<body>
${widget.html}
</body>
</html>`
}

export function storageValueKey(widgetId: string): string {
  return `${STORAGE_VALUE_PREFIX}${widgetId}`
}

export function loadWidgetStorage(widgetId: string): Record<string, unknown> {
  return readJson<Record<string, unknown>>(storageValueKey(widgetId), {}) || {}
}

export function saveWidgetStorage(widgetId: string, data: Record<string, unknown>): void {
  writeJson(storageValueKey(widgetId), data)
}

export function deleteWidgetStorage(widgetId: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(storageValueKey(widgetId))
  } catch {
    /* ignore */
  }
}

export function customWidgetSizeLabel(size: WidgetSize): string {
  return size === '4x1' ? '4×1' : size === '2x2' ? '2×2' : '4×2'
}

/** 给 AI 工坊的固定说明：明确 API、安全约束、输出 JSON 结构。 */
export const WIDGET_AI_SYSTEM_PROMPT = `你是资料哭小组件的开发者。只输出一个 JSON 对象，不要解释，不要 Markdown。
结构：{"name":"名称","size":"4x2|4x1|2x2","permissions":["data","write","network","storage"],"allowedDomains":[],"reason":"为什么需要这些权限","html":"小组件 HTML"}
规则：
1. html 是 body 内部的完整片段，可内联 <style> 和 <script>，禁止外链脚本/CSS/字体。
2. 必须自适应父容器 100% 宽高，背景透明，圆角由外层提供，字体用系统字体；不要写死亮色背景，主色用 #2e7be9 或 var(--wr-accent) 不可用（沙箱内没有主题变量），可读取 getComputedStyle 也拿不到，直接写简洁配色即可。
3. 可用全局对象 window.ZlkWidget：
   - ZlkWidget.getData() 返回 { now, date, snapshot }；snapshot 包含课表/待办/截止/复习/资料/笔记/录音/主动提醒等数据（结构不确定就用 Object.keys 防御式读取）。
   - ZlkWidget.storage.get(key) / set(key, value) 返回 Promise，需声明 storage 权限。
   - ZlkWidget.write("add-todo", { title: "..." }) 发起写操作，宿主会弹确认，需声明 write 权限。
4. 默认不加 network 权限；只有用户明确要求联网才声明 network 并列出 allowedDomains（只写域名，不带协议）。
5. 体积小、刷新快、无外部依赖、不弹 alert。`

export function buildWidgetAiMessages(prompt: string, currentHtml?: string): Array<{ role: string; content: string }> {
  const user = currentHtml && currentHtml.trim()
    ? `需求：${prompt}\n\n在现有代码基础上修改，保持可用：\n${currentHtml.slice(0, 12000)}`
    : `需求：${prompt}`
  return [
    { role: 'system', content: WIDGET_AI_SYSTEM_PROMPT },
    { role: 'user', content: user },
  ]
}