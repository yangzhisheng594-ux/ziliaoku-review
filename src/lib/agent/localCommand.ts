/**
 * 无模型 Key 时的本地快捷指令解析（纯函数，便于单测）：
 * 把口语短句映射为 Agent 工具调用，走与 Agent 完全相同的工具/审批门禁，保证不联网也能真实办事。
 */
export type LocalCommand = { tool: string; args: Record<string, unknown> }

const REL_DAY_OFFSET: Record<string, number> = { 今天: 0, 今日: 0, 明天: 1, 明日: 1, 后天: 2, 大后天: 3 }

function pad2(n: number): string { return String(n).padStart(2, '0') }
function addDaysYmd(now: Date, offset: number): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function buildAddTodo(body: string, now: Date): LocalCommand {
  // 显式日期放在末尾：「买课本 2026-12-26」
  const withDate = /^(.*?)[，,\s]+(\d{4}-\d{2}-\d{2})$/.exec(body)
  if (withDate) return { tool: 'add_todo', args: { title: withDate[1].trim(), due: withDate[2] } }
  // 相对日期放在开头：「后天交实验报告」
  const rel = /^(今天|今日|明天|明日|后天|大后天)[，,\s]*(.+)$/.exec(body)
  if (rel) return { tool: 'add_todo', args: { title: rel[2].trim(), due: addDaysYmd(now, REL_DAY_OFFSET[rel[1]]) } }
  return { tool: 'add_todo', args: { title: body } }
}

export function parseLocalCommand(text: string, now: Date = new Date()): LocalCommand | null {
  const q = text.trim()
  // 「加待办：周五前交实验报告」「加待办 买课本 2026-12-26」
  const addColon = /^(?:帮我)?(?:添加|加|新建)(?:一条|个)?待办[：:\s]+(.{1,55})$/.exec(q)
  if (addColon) return buildAddTodo(addColon[1].trim(), now)
  // 「帮我加一条后天交实验报告的待办」「加一条买课本的待办」（「待办」在句尾）
  const addTail = /^(?:帮我)?(?:添加|加|新建)(?:一条|个)?(.{1,55}?)(?:的)?待办[？?。]?$/.exec(q)
  if (addTail) return buildAddTodo(addTail[1].trim(), now)
  const doneMatch = /^(?:完成|勾掉|做完)待办[：:\s]+(.{1,55})$/.exec(q)
  if (doneMatch) return { tool: 'complete_todo', args: { query: doneMatch[1].trim() } }
  const ledgerMatch = /^记一笔[：:\s]+(\S+)\s+(\d+(?:\.\d+)?)(?:元)?(?:[，,\s]+(.*))?$/.exec(q)
  if (ledgerMatch) return { tool: 'add_ledger_entry', args: { kind: 'expense', category: ledgerMatch[1], amount: Number(ledgerMatch[2]), note: ledgerMatch[3] || '' } }
  // 「记住：xxx」「记住我喜欢睡前复盘」（冒号可省）
  const remMatch = /^(?:帮我)?记住[：:，,\s]*(.{2,380})$/.exec(q)
  if (remMatch) return { tool: 'remember_fact', args: { content: remMatch[1].trim() } }
  return null
}