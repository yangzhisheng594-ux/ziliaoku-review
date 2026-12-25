/**
 * 按页面记忆 window 滚动位置（4.1.4 “返回首页回到最顶部”修复）。
 *
 * 纯 Map 存取，不监听滚动；React 层负责在 scroll 时 save、切页后 restore。
 * 页面种类是固定的 Page 联合（二十多个），无需 LRU 淘汰。
 */
export class ScrollMemory<P extends string = string> {
  private positions = new Map<P, number>()

  save(page: P, scrollY: number): void {
    // 切页瞬间旧文档高度可能已收缩，浏览器会给出被 clamp 的值；
    // 调用方靠 scroll 事件实时记录，这里再兜一层：非法值直接忽略，不覆盖已有位置。
    if (!Number.isFinite(scrollY) || scrollY < 0) return
    this.positions.set(page, scrollY)
  }

  /** 没记录过的页面一律从顶部开始，保留“进新页面回顶”的原行为。 */
  restore(page: P): number {
    return this.positions.get(page) ?? 0
  }

  has(page: P): boolean {
    return this.positions.has(page)
  }
}
