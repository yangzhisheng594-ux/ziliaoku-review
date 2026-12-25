import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ArrowUpDown, Share2, GraduationCap, Lock } from 'lucide-react'
import './Medal.css'

/**
 * 我的勋章（占位版）。
 *
 * 结构照微信读书勋章页：金色大标题 → 已得勋章 → 收藏馆卡片 → 勋章体系 → 未解锁勋章。
 * 勋章图案由用户自己设计，这里只用统一的占位章，不擅自定稿视觉。
 *
 * 挂 body：主内容区有 transform，fixed 会被当成相对它定位，底部导航会压在上面。
 */
export function MedalPage({ onBack }: { onBack: () => void }) {
  useEffect(() => {
    const back = (event: Event) => { event.preventDefault(); onBack() }
    window.addEventListener('library-back', back)
    return () => window.removeEventListener('library-back', back)
  }, [onBack])

  const page = <section className="medal-page">
    <header className="medal-head">
      <button type="button" className="medal-icon" aria-label="返回" onClick={onBack}><ChevronLeft size={22} /></button>
      <div className="medal-head-actions">
        <button type="button" className="medal-icon" aria-label="排序"><ArrowUpDown size={19} /></button>
        <button type="button" className="medal-icon" aria-label="分享"><Share2 size={19} /></button>
      </div>
    </header>

    <div className="medal-title">
      <h1>我的勋章 <b>1</b></h1>
      <p>记录你的学习成就</p>
    </div>

    <div className="medal-got">
      <span className="medal-coin medal-coin-got"><GraduationCap size={30} /></span>
      <small>学生认证</small>
    </div>

    <div className="medal-card">
      <div>
        <b># 晒晒我的勋章收藏馆</b>
        <p>一路读下来，记得收藏每一枚</p>
      </div>
      <button type="button">去逛逛</button>
    </div>

    <div className="medal-divider">资料哭勋章体系</div>

    <div className="medal-group">
      <p className="medal-group-title">每周学习挑战</p>
      <div className="medal-locked-row">
        <div className="medal-locked">
          <span className="medal-coin"><Lock size={20} /><b>待设计</b></span>
          <small>完美一周</small>
        </div>
        <div className="medal-locked">
          <span className="medal-coin"><Lock size={20} /><b>待设计</b></span>
          <small>连续打卡</small>
        </div>
      </div>
    </div>

    <p className="medal-foot">勋章图案还没定，这一版只做入口和框架</p>
  </section>
  // SSR / 预览环境没有 body，退化成直接渲染，避免整页崩
  return typeof document === 'undefined' ? page : createPortal(page, document.body)
}
