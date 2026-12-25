/**
 * 导航历史纯模型（4.1.4 导航返回 bug 修复）。
 *
 * 约定：
 * - push：首页卡片、列表、onNavigate 等“前进到下一层”。当前页压栈，重复进同一页忽略。
 * - switchRoot：底部 tab / 侧栏一级入口。清空中间栈，避免 tab 来回切换把系统返回键堆成长历史。
 * - goBack：系统返回键 / Esc。有栈则 pop；栈空且不在 home 时回 home；已在 home 返回 handled=false，由原生退出。
 * - goBackOr：页面内“返回”按钮。有栈 pop 回上一层；无栈时 replace 到 fallback。
 *   关键：返回按钮不能再用 push 方式跳到上级，否则刚关闭的子页会被压进栈，系统返回时“复活”。
 * - resetTo：外部入口（悬浮球 / 小组件 / 通知 / 冷启动跳转）开新任务，清空旧栈。
 *
 * 该模块不碰 React、DOM、localStorage，方便属性测试穷举导航序列。
 */

export const MAX_HISTORY = 30

export type NavState<P extends string> = {
  page: P
  /** 栈顶是返回时要回到的上一页；不含当前页（重复回退场景下同一页面可在栈中多次出现）。 */
  history: P[]
}

export type BackOutcome<P extends string> =
  | { handled: true; state: NavState<P> }
  | { handled: false; state: NavState<P> }

export function initNav<P extends string>(home: P): NavState<P> {
  return { page: home, history: [] }
}

function cap<P extends string>(history: P[]): P[] {
  return history.length > MAX_HISTORY ? history.slice(history.length - MAX_HISTORY) : history
}

export function pushPage<P extends string>(state: NavState<P>, next: P): NavState<P> {
  if (next === state.page) return state
  return { page: next, history: cap([...state.history, state.page]) }
}

export function switchRoot<P extends string>(state: NavState<P>, root: P): NavState<P> {
  if (root === state.page && state.history.length === 0) return state
  return { page: root, history: [] }
}

export function resetTo<P extends string>(target: P): NavState<P> {
  return { page: target, history: [] }
}

export function goBack<P extends string>(state: NavState<P>, home: P): BackOutcome<P> {
  if (state.history.length > 0) {
    const history = [...state.history]
    const previous = history.pop() as P
    return { handled: true, state: { page: previous, history } }
  }
  if (state.page !== home) {
    return { handled: true, state: { page: home, history: [] } }
  }
  return { handled: false, state }
}

export function goBackOr<P extends string>(state: NavState<P>, fallback: P): NavState<P> {
  if (state.history.length > 0) {
    const history = [...state.history]
    const previous = history.pop() as P
    return { page: previous, history }
  }
  // 无栈（如外部直接打开子页）：直接落到 fallback，不把当前子页压栈。
  return { page: fallback, history: [] }
}
