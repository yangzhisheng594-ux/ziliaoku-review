import { createPortal } from 'react-dom'
import './Loading.css'

type LoadingSize = 'sm' | 'md' | 'lg'
type LoadingVariant = 'ring' | 'dots' | 'book'

/**
 * 全站唯一的「正在打开」等待层。
 *
 * 架构约定：所有格式（PDF / Word / PPT / Excel / EPUB / 图片 / 纯文本 / 格式识别，
 * 以及以后上云端的加载）都必须复用它，禁止任何格式自己再写一份加载 UI。
 * 颜色、动画、文案只在这里改一次，全站同时生效。
 */
export function OpeningOverlay({ label = '正在打开' }: { label?: string }) {
  // 必须挂到 body：Word/PPT 外面那层 ReaderZoom 有 transform，
  // fixed 会被当成相对它定位，卡片会跟着缩放变大变小。
  return createPortal(
    <div className="zlk-opening" role="status" aria-live="polite">
      <div className="zlk-opening-card">
        <Loading size="lg" variant="book" />
        <span>{label}</span>
      </div>
    </div>,
    document.body,
  )
}

/**
 * 统一加载指示器（纯 CSS，零依赖，颜色跟随 currentColor）。
 * 默认 book：书页翻动。所有资料打开 / 格式加载 / 以后上云端的等待，一律用这一个，
 * 不再出现转圈、三点波浪、长条这些杂七杂八的形态。
 * ring / dots 仅保留给极少数非资料场景兼容，资料加载禁止再用。
 */
export function Loading({
  size = 'md',
  variant = 'book',
  label,
}: {
  size?: LoadingSize
  variant?: LoadingVariant
  label?: string
}) {
  return (
    <span
      className={`loading loading-${variant} loading-${size}`}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {variant === 'dots' && (
        <>
          <i />
          <i />
          <i />
        </>
      )}
      {variant === 'book' && (
        // 摊开的书：左页静止，右页绕书脊朝用户翻起。
        // 造型要求（用户口径）：比底部导航的书标更宽，书页转角要大圆角，描边要粗，
        // 所以这里用 32×20 的宽幅 viewBox + 2.2 描边 + 全曲线页角，不用原来的瘦长书。
        <svg viewBox="0 0 32 20" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" focusable="false">
          <path d="M16 6.4C14.2 4.9 11.8 4.3 9 4.5c-1.1.1-1.8.8-1.8 1.7v9.6c0 .9.7 1.6 1.7 1.4 2.5-.3 4.8.2 6.4 1.5.4.3.7.1.7-.3V6.4Z" />
          <path className="loading-book-page" d="M16 6.4c1.8-1.5 4.2-2.1 7-1.9 1.1.1 1.8.8 1.8 1.7v9.6c0 .9-.7 1.6-1.7 1.4-2.5-.3-4.8.2-6.4 1.5-.4.3-.7.1-.7-.3V6.4Z" />
        </svg>
      )}
    </span>
  )
}
