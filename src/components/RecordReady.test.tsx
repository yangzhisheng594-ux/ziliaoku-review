import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { RecordReady } from './RecordReady'

const handlers = { onAllowMic: () => {}, onBattery: () => {}, onNotify: () => {}, onModel: () => {}, onStart: () => {}, onClose: () => {} }

describe('RecordReady 录音前检查清单', () => {
  it('一次列完四项，并写清操作步骤', () => {
    const html = renderToStaticMarkup(<RecordReady
      status={{ mic: 'denied', battery: 'off', notify: 'off', model: 'missing' }}
      {...handlers}
    />)
    expect(html).toContain('开始录音前，先过这 4 项')
    expect(html).toContain('麦克风')
    expect(html).toContain('锁屏继续录')
    expect(html).toContain('语音转文字')
    expect(html).toContain('系统弹窗选「允许」')
  })

  it('每项没弄好时给自己的按钮，不是让用户自己找', () => {
    const html = renderToStaticMarkup(<RecordReady
      status={{ mic: 'denied', battery: 'off', notify: 'off', model: 'missing' }}
      {...handlers}
    />)
    expect(html).toContain('允许麦克风')
    expect(html).toContain('去关掉')
    expect(html).toContain('打开通知')
    expect(html).toContain('下载模型')
  })

  it('已经弄好的项打勾、不再给按钮', () => {
    const html = renderToStaticMarkup(<RecordReady
      status={{ mic: 'ok', battery: 'ok', notify: 'ok', model: 'ok' }}
      {...handlers}
    />)
    expect(html).toContain('已允许')
    expect(html).not.toContain('允许麦克风')
    expect(html).toContain('开始录音')
  })

  it('模型后台下载中：行内和主按钮都写正在下载中', () => {
    const html = renderToStaticMarkup(<RecordReady
      status={{ mic: 'ok', battery: 'off', notify: 'off', model: 'missing' }}
      modelDl={{ phase: 'downloading', percent: 35, message: '' }}
      {...handlers}
    />)
    expect(html).toContain('正在下载中 35%')
    expect(html).toContain('模型正在后台下载')
  })

  it('不适用的项不出现（桌面端没有电池/通知）', () => {
    const html = renderToStaticMarkup(<RecordReady
      status={{ mic: 'none', battery: 'none', notify: 'none', model: 'none' }}
      {...handlers}
    />)
    expect(html).not.toContain('锁屏继续录')
    expect(html).toContain('开始录音')
  })
})