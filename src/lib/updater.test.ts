import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkForceUpdate, isForcedUpdate, parseReleaseManifest, pickLatestRelease, releaseChannel } from './updater'

afterEach(() => vi.unstubAllGlobals())

describe('Release 正文里的强更 / 崩溃上报配置', () => {
  it('从正文里取配置行并剔除展示文案', () => {
    const body = [
      '资料哭 1.1.29（待测）',
      '',
      '- 修复若干问题',
      '最低支持版本: 1.1.20',
      '崩溃上报地址: https://open.feishu.cn/open-apis/bot/v2/hook/abc',
    ].join('\n')
    const manifest = parseReleaseManifest(body)
    expect(manifest.minSupportedVersion).toBe('1.1.20')
    expect(manifest.crashWebhook).toBe('https://open.feishu.cn/open-apis/bot/v2/hook/abc')
    expect(manifest.notes).not.toContain('最低支持版本')
    expect(manifest.notes).not.toContain('崩溃上报地址')
    expect(manifest.notes).toContain('修复若干问题')
  })

  it('兼容英文键名和 v 前缀，没有配置时返回空', () => {
    expect(parseReleaseManifest('min-supported-version: v1.0.86').minSupportedVersion).toBe('1.0.86')
    expect(parseReleaseManifest('crash-webhook: http://insecure.example/x').crashWebhook).toBe('')
    const empty = parseReleaseManifest('普通发布说明')
    expect(empty.minSupportedVersion).toBe('')
    expect(empty.crashWebhook).toBe('')
    expect(empty.notes).toBe('普通发布说明')
  })

  it('当前版本低于最低支持版本才算强制更新', () => {
    expect(isForcedUpdate('1.0.86', '1.1.20')).toBe(true)
    expect(isForcedUpdate('1.1.20', '1.1.20')).toBe(false)
    expect(isForcedUpdate('1.1.21', '1.1.20')).toBe(false)
    expect(isForcedUpdate('1.0.86', '')).toBe(false)
    expect(isForcedUpdate('1.0.86', undefined)).toBe(false)
  })

  it('1.0.x 看稳定通道，1.1.x 测试线看预发布列表', () => {
    expect(releaseChannel('1.0.86')).toBe('stable')
    expect(releaseChannel('1.1.0')).toBe('prerelease')
    expect(releaseChannel('1.1.32')).toBe('prerelease')
  })

  it('预发布列表取版本号最高的一条，忽略草稿并解析最低支持版本与 SHA-256', () => {
    const best = pickLatestRelease([
      { tag_name: 'v1.0.86', body: '稳定版' },
      {
        tag_name: 'v1.1.33',
        body: '资料哭 1.1.33\n最低支持版本: 1.1.33\n- 修复',
        assets: [{ name: 'ziliaoku.apk', browser_download_url: 'https://github.com/x/a.apk', size: 123, digest: 'sha256:abc' }],
      },
      { tag_name: 'v1.1.99', draft: true, body: '最低支持版本: 1.1.99' },
      { tag_name: 'v1.1.29', body: '旧测试版' },
    ])
    expect(best?.version).toBe('1.1.33')
    expect(best?.minSupportedVersion).toBe('1.1.33')
    expect(best?.apk?.sha256).toBe('abc')
    expect(best?.notes).not.toContain('最低支持版本')
  })

  it('离线时不拿缓存里的最低支持版本拦人', async () => {
    const store = new Map<string, string>()
    store.set('zlk.update.latest.v2', JSON.stringify({
      at: Date.now(),
      release: { version: '1.1.34', notes: '', releaseUrl: '', apk: null, minSupportedVersion: '1.1.34' },
    }))
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
    })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    const result = await checkForceUpdate('1.1.33')
    expect(result.forced).toBe(false)
    expect(result.minSupportedVersion).toBe('')
  })
})