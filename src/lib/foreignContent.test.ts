/**
 * 外来内容安全回归：EPUB 里的 CSS 和更新包地址都属于「别人给的东西」，
 * 这两条链路一旦被利用，就是隐私外泄 / 装到假包。这里只钉住这两处修复。
 */
import { describe, expect, it, vi, afterEach } from 'vitest'
import { safeCss } from '../EpubReader'
import { fetchLatestRelease } from './updater'

describe('EPUB 样式净化', () => {
  it('远程 url() 被拦掉：打开书不会向作者服务器发请求', () => {
    const out = safeCss('body { background: url(https://evil.example.com/p.gif); }')
    expect(out).not.toContain('https://evil.example.com')
    expect(out).toContain('blocked-remote')
  })

  it('协议相对地址 // 也拦得住', () => {
    expect(safeCss('a{background:url("//evil.example.com/x.png")}')).not.toContain('//evil.example.com')
  })

  it('带引号和无引号两种写法都拦', () => {
    expect(safeCss("a{background:url('http://evil.example.com/a')}")).not.toContain('evil.example.com')
    expect(safeCss('a{background:url(http://evil.example.com/a)}')).not.toContain('evil.example.com')
  })

  it('fixed / sticky 改成 static：书里的样式不能盖住 App 界面骗点击', () => {
    const out = safeCss('.fake { position: fixed; top: 0 } .bar { position: sticky }')
    expect(out).not.toMatch(/position:\s*(fixed|sticky)/i)
    expect(out).toContain('position: static')
  })

  it('正常排版本地样式不受影响', () => {
    const css = 'p { line-height: 1.8; margin: 0 0 1em } .t { text-align: center }'
    expect(safeCss(css)).toBe(css)
  })

  it('data: 内联图片保留，书里的插图不会丢', () => {
    const css = 'i{background:url(data:image/png;base64,AAAA)}'
    expect(safeCss(css)).toBe(css)
  })
})

describe('检查更新的弱网保护', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('接口一直不返回时会主动中断，不会永久转圈', async () => {
    vi.stubGlobal('fetch', (_url: string, init?: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))
    vi.useFakeTimers()
    const pending = fetchLatestRelease()
    await vi.advanceTimersByTimeAsync(9000)
    await expect(pending).resolves.toBeNull()
    vi.useRealTimers()
  })

  it('接口 500 时返回 null，不当成有新版本', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve({ ok: false, status: 500 }))
    await expect(fetchLatestRelease()).resolves.toBeNull()
  })
})
