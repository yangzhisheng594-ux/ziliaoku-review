/**
 * 导航栈属性测试 —— 对应 4.1.4 审计出的返回类 bug：
 *  #2 页内“返回”用 push 跳上级，系统返回时刚关闭的子页复活；
 *  #5 底部 tab / 侧栏切换只压栈不清栈，返回键要按 N 次；
 *  #6 外部入口（悬浮球/小组件/通知）直接 updatePage，与正常导航栈不一致；
 *  #4 录音最小化返回的 pop 路径也复用同一模型。
 *
 * 这些用例不渲染 React，只穷举导航操作序列验证纯状态转移。
 */
import { describe, expect, it } from 'vitest'
import * as fc from 'fast-check'
import {
  MAX_HISTORY, goBack, goBackOr, initNav, pushPage, resetTo, switchRoot,
  type NavState,
} from '../navigation'

const HOME = 'home'
const PAGES = ['home', 'tools', 'life', 'agent', 'settings', 'privacy', 'trash', 'documents', 'quiz'] as const
type P = (typeof PAGES)[number]

const pageArb = fc.constantFrom(...PAGES)
const stateArb: fc.Arbitrary<NavState<P>> = fc.record({
  page: pageArb,
  history: fc.array(pageArb, { maxLength: MAX_HISTORY }),
})

type Op =
  | { type: 'push'; page: P }
  | { type: 'root'; page: P }
  | { type: 'reset'; page: P }
  | { type: 'back' }
  | { type: 'backOr'; fallback: P }

const opArb: fc.Arbitrary<Op> = fc.oneof(
  pageArb.map(page => ({ type: 'push', page }) as Op),
  pageArb.map(page => ({ type: 'root', page }) as Op),
  pageArb.map(page => ({ type: 'reset', page }) as Op),
  fc.constant({ type: 'back' } as Op),
  pageArb.map(fallback => ({ type: 'backOr', fallback }) as Op),
)

function applyOp(state: NavState<P>, op: Op): NavState<P> {
  switch (op.type) {
    case 'push': return pushPage(state, op.page)
    case 'root': return switchRoot(state, op.page)
    case 'reset': return resetTo(op.page)
    case 'back': {
      const outcome = goBack(state, HOME)
      return outcome.handled ? outcome.state : outcome.state
    }
    case 'backOr': return goBackOr(state, op.fallback)
  }
}

describe('navigation 模型', () => {
  it('push：重复当前页不入栈；新页入栈且栈顶是来源页；长度封顶 30', () => {
    fc.assert(fc.property(stateArb, pageArb, (state, next) => {
      const result = pushPage(state, next)
      if (next === state.page) {
        expect(result).toBe(state)
        return
      }
      expect(result.page).toBe(next)
      expect(result.history).toHaveLength(Math.min(MAX_HISTORY, state.history.length + 1))
      expect(result.history[result.history.length - 1]).toBe(state.page)
      for (const p of result.history) expect(PAGES).toContain(p)
    }))
  })

  it('goBack 三分支精确：有栈 pop；空栈非 home 回 home；home 空栈交还原生退出', () => {
    fc.assert(fc.property(stateArb, (state) => {
      const outcome = goBack(state, HOME)
      if (state.history.length > 0) {
        expect(outcome.handled).toBe(true)
        if (!outcome.handled) return
        expect(outcome.state.page).toBe(state.history[state.history.length - 1])
        expect(outcome.state.history).toEqual(state.history.slice(0, -1))
      } else if (state.page !== HOME) {
        expect(outcome).toEqual({ handled: true, state: { page: HOME, history: [] } })
      } else {
        expect(outcome.handled).toBe(false)
        expect(outcome.state).toBe(state)
      }
    }))
  })

  it('goBackOr：有栈时与 goBack 完全一致；无栈时落到 fallback 且不压当前子页', () => {
    fc.assert(fc.property(stateArb, pageArb, (state, fallback) => {
      const result = goBackOr(state, fallback)
      if (state.history.length > 0) {
        const expected = goBack(state, HOME)
        expect(result).toEqual(expected.handled ? expected.state : expected.state)
      } else {
        expect(result).toEqual({ page: fallback, history: [] })
      }
    }))
  })

  it('#2 回归：push 进子页再点页内返回，是精确逆操作，子页不会被压进栈导致返回键复活', () => {
    const reachableArb = fc.array(opArb, { maxLength: 40 }).map(ops =>
      ops.reduce(applyOp, initNav<P>(HOME)))
    fc.assert(fc.property(
      reachableArb,
      pageArb.filter(p => p !== HOME),
      pageArb,
      (before, child, fallback) => {
        const entered = pushPage(before, child)
        if (entered === before) return // 当前页就是 child，push 被忽略，不构成“进入子页”
        const left = goBackOr(entered, fallback)
        // 返回后页面与历史必须精确回到进入前：child 是当前页、从未被压进返回栈，
        // 因此随后的系统返回不会把 child 再弹出来（旧实现 setPage(parent) 会压入 child）。
        expect(left.page).toBe(before.page)
        expect(left.history).toEqual(before.history)
      },
    ))
  })

  it('#5 tab 模型：switchRoot 永远清空中间栈；根 tab 上返回行为确定，连续切 tab 不累积历史', () => {
    fc.assert(fc.property(stateArb, fc.array(pageArb, { minLength: 1, maxLength: 10 }), (state, roots) => {
      let current = state
      for (const root of roots) {
        current = switchRoot(current, root)
        expect(current.history).toEqual([])
        expect(current.page).toBe(root)
      }
      const outcome = goBack(current, HOME)
      if (current.page === HOME) {
        expect(outcome.handled).toBe(false)
      } else {
        expect(outcome.handled).toBe(true)
        if (outcome.handled) expect(outcome.state).toEqual({ page: HOME, history: [] })
      }
    }))
  })

  it('#6 外部入口 resetTo：任意旧栈都被清空，返回落点可预测，不回到跳转前的深层页面', () => {
    fc.assert(fc.property(stateArb, pageArb, (_oldState, target) => {
      const next = resetTo<P>(target)
      expect(next).toEqual({ page: target, history: [] })
      const back = goBack(next, HOME)
      if (target === HOME) expect(back.handled).toBe(false)
      else if (back.handled) expect(back.state.page).toBe(HOME)
    }))
  })

  it('随机操作序列不变量：页面合法、历史不超 30、home 空栈返回不改变状态', () => {
    fc.assert(fc.property(fc.array(opArb, { maxLength: 80 }), (ops) => {
      let state = initNav<P>(HOME)
      for (const op of ops) {
        const before = state
        state = applyOp(state, op)
        expect(PAGES).toContain(state.page)
        expect(state.history.length).toBeLessThanOrEqual(MAX_HISTORY)
        for (const p of state.history) expect(PAGES).toContain(p)
        if (op.type === 'back' && before.history.length === 0 && before.page === HOME) {
          expect(state).toBe(before)
        }
      }
    }), { numRuns: 200 })
  })
})
