import { describe, expect, it } from 'vitest'
import {
  buildCsp,
  buildWidgetSrcdoc,
  createWidget,
  normalizeDomains,
  parseWidgetFile,
  pendingGrant,
  serializeWidget,
  validateCustomWidget,
} from './widgets'

describe('小组件 manifest 校验', () => {
  it('缺名称或 HTML 拒绝，正常配置生成可序列化对象', () => {
    expect(validateCustomWidget({ manifest: { name: '', permissions: [] }, html: '' }).ok).toBe(false)
    expect(validateCustomWidget({ manifest: { name: '天气' }, html: '' }).ok).toBe(false)
    const w = createWidget({ name: '课表卡片', html: '<div>hi</div>', permissions: ['data'] })
    expect(w.schema).toBe('zlkwidget/1')
    const parsed = parseWidgetFile(serializeWidget(w))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.widget.manifest.name).toBe('课表卡片')
  })

  it('没声明 network 时域名被清空；声明了只保留合法域名', () => {
    const noNet = createWidget({ name: 'a', html: '<b>x</b>', permissions: ['data'], allowedDomains: ['api.example.com'] })
    expect(noNet.manifest.allowedDomains).toEqual([])
    const net = createWidget({ name: 'b', html: '<b>x</b>', permissions: ['network'], allowedDomains: ['https://Api.Example.com/path', 'bad domain', '*.uucampus.site', 'localhost:7777'] })
    expect(net.manifest.allowedDomains).toEqual(['api.example.com', '*.uucampus.site', 'localhost:7777'])
    expect(normalizeDomains('a.com, b.com a.com')).toEqual(['a.com', 'b.com'])
  })

  it('非法 JSON 文件给出错误', () => {
    expect(parseWidgetFile('{bad').ok).toBe(false)
  })
})

describe('小组件沙箱', () => {
  const base = createWidget({ name: 'x', html: '<div>ok</div>', permissions: ['data'] })

  it('无 network 权限时 connect-src 锁死为 none', () => {
    const csp = buildCsp(base)
    expect(csp).toContain("connect-src 'none'")
    expect(csp).toContain("default-src 'none'")
  })

  it('声明 network 后只放行白名单域名', () => {
    const w = createWidget({ name: 'y', html: '<div>ok</div>', permissions: ['data', 'network'], allowedDomains: ['api.example.com'] })
    const csp = buildCsp(w)
    expect(csp).toContain('connect-src https://api.example.com http://api.example.com')
    expect(csp).not.toContain('*')
  })

  it('srcdoc 注入数据时转义 </script> 并暴露 ZlkWidget', () => {
    const html = buildWidgetSrcdoc(base, { todo: { title: '</script><img onerror=1>' } }, 1700000000000)
    expect(html).not.toContain('</script><img onerror=1>')
    expect(html).toContain('\\u003c/script\\u003e')
    expect(html).toContain('window.ZlkWidget')
    expect(html).toContain('Content-Security-Policy')
  })

  it('授权缺口：新权限或新域名都要重新确认', () => {
    const w = createWidget({ name: 'z', html: '<i>x</i>', permissions: ['data', 'network'], allowedDomains: ['a.com'] })
    expect(pendingGrant(w).permissions).toEqual(['data', 'network'])
    expect(pendingGrant(w, { permissions: ['data', 'network'], domains: ['a.com'], grantedAt: 1 })).toEqual({ permissions: [], domains: [] })
    expect(pendingGrant(w, { permissions: ['data', 'network'], domains: ['b.com'], grantedAt: 1 }).domains).toEqual(['a.com'])
  })
})