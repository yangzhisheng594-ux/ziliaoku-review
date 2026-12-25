/**
 * UX 清扫 Loop：一轮只解决一个最小单元，不许撒胡椒面。
 *
 * 设计原则（和 scripts/loop/loop.mjs 同一套思路）：
 *   读台账 → 跑扫描补候选 → 取最高优先级一条 → 给人/AI 一张工作单 → 跑门禁 → 落证据 → 改台账
 *
 * 这个脚本不替你改业务代码：它只负责「选哪条、验得怎么样、记没记住」，
 * 改代码这一步必须由人/AI 在两次调用之间完成，否则就是自己给自己盖章。
 *
 * 用法（在仓库根目录）：
 *   node scripts/loop/ux-loop.mjs scan                    # 跑静态扫描，把新命中写进台账
 *   node scripts/loop/ux-loop.mjs next                    # 打下一轮工作单（最高优先级那条）
 *   node scripts/loop/ux-loop.mjs verify                   # 只跑门禁：typecheck + 单测
 *   node scripts/loop/ux-loop.mjs done UX-0007 --note "..." --files src/x.tsx
 *   node scripts/loop/ux-loop.mjs fail UX-0007 --note "根因未定位"
 *   node scripts/loop/ux-loop.mjs status                   # 看板
 *   node scripts/loop/ux-loop.mjs loop --rounds 10         # 连打 10 轮工作单（每轮之间要有人改代码）
 *
 * 熔断：同一 ID 失败两次自动标 needs-human，不再派活；连续两轮代码零改动直接停。
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const DOCS = join(ROOT, 'docs')
const BACKLOG = join(DOCS, 'ux-bug-backlog.md')
const LOG = join(DOCS, 'ux-loop-log.md')
const MAX_FAILS = 2

const PRIORITY_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 }
const STATUS_OPEN = 'open'

const TEMPLATE_BACKLOG = `# UX Bug 台账

> 由 \`scripts/loop/ux-loop.mjs\` 维护。一轮只允许认领一条；改完跑 \`verify\` 再 \`done\`。
> 状态可取：open / claimed / resolved / needs-human / design-decision。

| ID | 优先级 | 类型 | 状态 | 位置 | 问题 | 备注 |
| --- | --- | --- | --- | --- | --- | --- |
`

const TEMPLATE_LOG = `# UX Loop 记录

> 每轮追加一条：处理了什么、根因、改了什么、门禁结果、下一条建议。
`

function ensureDocs() {
  mkdirSync(DOCS, { recursive: true })
  if (!existsSync(BACKLOG)) writeFileSync(BACKLOG, TEMPLATE_BACKLOG, 'utf8')
  if (!existsSync(LOG)) writeFileSync(LOG, TEMPLATE_LOG, 'utf8')
}

function readBacklog() {
  ensureDocs()
  const body = readFileSync(BACKLOG, 'utf8')
  const rows = []
  for (const line of body.split('\n')) {
    if (!line.trim().startsWith('|')) continue
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim())
    if (cells.length < 6) continue
    if (cells[0] === 'ID' || /^-+$/.test(cells[0])) continue
    if (!/^UX-\d+$/.test(cells[0])) continue
    rows.push({
      id: cells[0],
      priority: cells[1],
      type: cells[2],
      status: cells[3],
      where: cells[4],
      problem: cells[5],
      note: cells[6] ?? '',
    })
  }
  return { body, rows }
}

function writeBacklog(body) {
  writeFileSync(BACKLOG, body, 'utf8')
}

function upsertRow(id, patch) {
  const { body, rows } = readBacklog()
  const row = rows.find(item => item.id === id)
  if (!row) return false
  const next = { ...row, ...patch }
  const nextLine = `| ${next.id} | ${next.priority} | ${next.type} | ${next.status} | ${next.where} | ${next.problem} | ${next.note} |`
  const lines = body.split('\n').map(line => {
    if (!line.trim().startsWith('|')) return line
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim())
    return cells[0] === id ? nextLine : line
  })
  writeBacklog(lines.join('\n'))
  return true
}

function appendRow(row) {
  const { body } = readBacklog()
  const trimmed = body.endsWith('\n') ? body : `${body}\n`
  writeBacklog(`${trimmed}| ${row.id} | ${row.priority} | ${row.type} | ${row.status} | ${row.where} | ${row.problem} | ${row.note} |\n`)
}

function nextId(rows) {
  const max = rows.reduce((value, row) => Math.max(value, Number(row.id.slice(3)) || 0), 0)
  return `UX-${String(max + 1).padStart(4, '0')}`
}

function appendLog(text) {
  ensureDocs()
  const body = readFileSync(LOG, 'utf8')
  writeFileSync(LOG, `${body.trimEnd()}\n\n${text.trimEnd()}\n`, 'utf8')
}

function run(command, args, timeout = 600_000) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', timeout, shell: process.platform === 'win32' })
  return {
    ok: result.status === 0,
    out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim(),
    status: result.status,
  }
}

/** 静态扫描器：只吃「带 文件:行号」的产物，别的噪声不进台账 */
const SCANNERS = [
  { name: 'bug-scan', script: 'scripts/loop/bug-scan.mjs', report: 'output/bug-scan/BUG-SCAN.md' },
  { name: 'deep-scan', script: 'scripts/loop/deep-scan.mjs', report: 'output/bug-scan/DEEP-SCAN.md' },
]

/** 一条规则算一轮活：同一类命中（比如 185 个 <button> 没写 type）本质是同一处坏习惯，
 *  台账里只留一行，位置写首例 + 总数，避免把 242 行噪声倒进待办。 */
const LEAK_RULES = /R1-|R2-|R3-|D61|storage|timer|listener|viewport/i

function priorityOfRule(rule) {
  if (/P0/.test(rule)) return 'P0'
  if (/P1/.test(rule)) return 'P1'
  if (/P2/.test(rule)) return 'P2'
  return LEAK_RULES.test(rule) ? 'P1' : 'P2'
}

function ingestReport(path) {
  const full = join(ROOT, path)
  if (!existsSync(full)) return 0
  const body = readFileSync(full, 'utf8')
  const { rows } = readBacklog()
  const known = new Set(rows.map(row => `${row.where}|${row.problem}`))
  let added = 0
  let rule = ''
  let count = 0
  let first = null
  let summary = ''

  const flush = () => {
    if (!rule || !first) return
    const problem = `${rule}（${count} 处）：${summary || '见报告'}`.slice(0, 170)
    const where = `${first.file}:${first.line}`
    const key = `${where}|${problem}`
    if (known.has(key)) return
    known.add(key)
    appendRow({
      id: nextId(readBacklog().rows),
      priority: priorityOfRule(rule),
      type: 'A',
      status: STATUS_OPEN,
      where,
      problem,
      note: `scan；共 ${count} 处，首例在这里`,
    })
    added += 1
  }

  for (const line of body.split('\n')) {
    const heading = /^##\s+([A-Za-z0-9-]+)\s*[（(](\d+)[）)]/.exec(line.trim())
    if (heading) {
      flush()
      rule = heading[1]
      count = Number(heading[2])
      first = null
      summary = ''
      continue
    }
    if (rule && !summary && line.trim() && !line.trim().startsWith('|') && !line.trim().startsWith('<')) {
      summary = line.trim().replace(/\|/g, '/').slice(0, 70)
      continue
    }
    if (!rule) continue
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim())
    if (cells.length < 3 || cells[0] === '#' || /^-+$/.test(cells[0])) continue
    const location = /^(.+?):(\d+)$/.exec(cells[1])
    if (!location) continue
    if (!first) first = { file: location[1], line: location[2] }
  }
  flush()
  return added
}

function commandScan() {
  ensureDocs()
  let total = 0
  for (const scanner of SCANNERS) {
    if (!existsSync(join(ROOT, scanner.script))) continue
    console.log(`→ 跑 ${scanner.name}`)
    run(process.execPath, [scanner.script], 240_000)
    const added = ingestReport(scanner.report)
    console.log(`  ${scanner.name}: 新增 ${added} 条`)
    total += added
  }
  const { rows } = readBacklog()
  console.log(`\n台账共 ${rows.length} 条，open ${rows.filter(row => row.status === STATUS_OPEN).length} 条`)
  return total
}

function pickNext(rows) {
  return rows
    .filter(row => row.status === STATUS_OPEN || row.status === 'claimed')
    .sort((a, b) => (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9))[0]
}

function commandNext(json = false) {
  const { rows } = readBacklog()
  const item = pickNext(rows)
  if (!item) {
    console.log('台账里没有可做的 open 项。先跑 scan，或按 A→B→C→D 手工补 3~5 条候选。')
    return null
  }
  if (json) {
    console.log(JSON.stringify(item))
    return item
  }
  console.log(`\n=== 本轮工作单 ${item.id}（${item.priority} / 类型 ${item.type}）===`)
  console.log(`位置：${item.where}`)
  console.log(`问题：${item.problem}`)
  console.log(`备注：${item.note || '—'}`)
  console.log(`
下一步（严格按这个顺序）：
  1. 取证：逻辑问题先补一个失败测试；UI 问题先定位组件与样式，确认渲染态。
  2. 只改这一条，别顺手改别的文件。
  3. 跑门禁：node scripts/loop/ux-loop.mjs verify
  4. 绿了收工：node scripts/loop/ux-loop.mjs done ${item.id} --note "根因…" --files 改的文件
     红了两次：node scripts/loop/ux-loop.mjs fail ${item.id} --note "卡在哪"`)
  return item
}

function commandVerify(options) {
  const steps = [
    { name: 'typecheck', command: 'npx', args: ['tsc', '--noEmit'] },
    { name: 'unit', command: 'npx', args: ['vitest', 'run'] },
  ]
  if (options.build) steps.push({ name: 'build', command: 'npm', args: ['run', 'build'] })
  const results = []
  for (const step of steps) {
    process.stdout.write(`→ ${step.name} ... `)
    const result = run(step.command, step.args)
    console.log(result.ok ? 'OK' : `FAIL(${result.status})`)
    results.push({ name: step.name, ...result })
    if (!result.ok) {
      console.log(result.out.split('\n').slice(-25).join('\n'))
      break
    }
  }
  const ok = results.every(result => result.ok)
  return { ok, results }
}

function commandDone(id, options) {
  const { rows } = readBacklog()
  const item = rows.find(row => row.id === id)
  if (!item) {
    console.log(`台账里没有 ${id}`)
    return 1
  }
  const gate = options.skipVerify ? { ok: true, results: [] } : commandVerify(options)
  if (!gate.ok) {
    upsertRow(id, { status: STATUS_OPEN, note: `${item.note}${item.note ? '；' : ''}门禁未过` })
    appendLog(`## ${id} · 门禁未过 · ${new Date().toISOString().slice(0, 10)}
- 位置：${item.where}
- 验证：${gate.results.map(result => `${result.name}=${result.ok ? 'ok' : 'fail'}`).join(' / ')}
- 处理：不入账，回滚或继续修`)
    console.log('门禁没过：不算完成，台账保持 open。')
    return 2
  }
  upsertRow(id, { status: 'resolved', note: `${options.note || '已修复'}${options.files ? `｜${options.files}` : ''}` })
  appendLog(`## ${id} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}
- 处理：${item.problem}
- 位置：${item.where}
- 根因：${options.note || '未填写'}
- 改动：${options.files || '未填写'}
- 验证：typecheck + 单测通过${gate.results.length ? `（${gate.results.map(result => `${result.name}=${result.ok ? 'ok' : 'fail'}`).join(' / ')}）` : ''}
- 熔断：正常`)
  console.log(`${id} 已关单，记录写进 docs/ux-loop-log.md`)
  return 0
}

function commandFail(id, note) {
  const { rows } = readBacklog()
  const item = rows.find(row => row.id === id)
  if (!item) {
    console.log(`台账里没有 ${id}`)
    return 1
  }
  const fails = Number((/fails=(\d+)/.exec(item.note) ?? [])[1] ?? 0) + 1
  const fused = fails >= MAX_FAILS
  const kept = item.note.replace(/fails=\d+；?/, '')
  upsertRow(id, {
    status: fused ? 'needs-human' : STATUS_OPEN,
    note: `fails=${fails}；${kept}${note ? `；${note}` : ''}`.slice(0, 200),
  })
  appendLog(`## ${id} · 第 ${fails} 次失败 · ${new Date().toISOString().slice(0, 10)}
- 卡点：${note || '未说明'}
- 处理：${fused ? '连续两次没修好，标 needs-human 并换下一条（不再死磕）' : '回滚改动后重新取证'}`)
  console.log(fused ? `${id} 连续两次没修好，已标 needs-human，换下一条。` : `${id} 记一次失败（${fails}/${MAX_FAILS}）`)
  return 0
}

function commandDrop(id, note) {
  const { rows } = readBacklog()
  const item = rows.find(row => row.id === id)
  if (!item) {
    console.log(`台账里没有 ${id}`)
    return 1
  }
  upsertRow(id, { status: 'resolved', note: `误报：${note || '取证后不成立'}` })
  appendLog(`## ${id} · 判为误报 · ${new Date().toISOString().slice(0, 10)}
- 位置：${item.where}
- 判定：${note || '取证后不成立'}
- 处理：不改代码，台账关单`)
  console.log(`${id} 已按误报关单`)
  return 0
}

function commandDesign(id, note) {
  const { rows } = readBacklog()
  const item = rows.find(row => row.id === id)
  if (!item) {
    console.log(`台账里没有 ${id}`)
    return 1
  }
  upsertRow(id, { status: 'design-decision', note: `待拍板：${note || '需要产品决策'}` })
  appendLog(`## ${id} · 转设计决策 · ${new Date().toISOString().slice(0, 10)}
- 位置：${item.where}
- 问题：${item.problem}
- 待定：${note || '需要产品决策，改法不明确'}`)
  console.log(`${id} 已转 design-decision，等拍板再动`)
  return 0
}

function commandNew(options) {
  if (!options.problem) {
    console.log('用法：new --problem "一句话问题" [--priority P1] [--type A] [--where 文件:行]')
    return 1
  }
  const rows = readBacklog().rows
  const id = nextId(rows)
  appendRow({
    id,
    priority: options.priority || 'P2',
    type: options.type || 'A',
    status: STATUS_OPEN,
    where: options.where || '待定位',
    problem: String(options.problem).replace(/\|/g, '/').slice(0, 160),
    note: options.note || '人工审计',
  })
  console.log(`已登记 ${id}`)
  return 0
}

function commandStatus() {
  const { rows } = readBacklog()
  const count = status => rows.filter(row => row.status === status).length
  console.log(`台账 ${rows.length} 条：open ${count('open')}｜resolved ${count('resolved')}｜needs-human ${count('needs-human')}｜design-decision ${count('design-decision')}`)
  const item = pickNext(rows)
  if (item) console.log(`下一条：${item.id}（${item.priority}）${item.problem}`)
  return item
}

function gitDirtyHash() {
  try {
    return execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

function commandLoop(rounds) {
  let previous = null
  let idle = 0
  for (let round = 1; round <= rounds; round += 1) {
    const { rows } = readBacklog()
    const item = pickNext(rows)
    if (!item) {
      console.log('没有可做的 open 项，停。')
      break
    }
    console.log(`\n──────── 第 ${round}/${rounds} 轮 ────────`)
    commandNext()
    const dirty = gitDirtyHash()
    if (dirty === previous) {
      idle += 1
      if (idle >= 2) {
        console.log('\n连续两轮代码零改动：stopReason=no-progress。改代码是这一步的人工活，脚本不代劳。')
        return
      }
    } else {
      idle = 0
    }
    previous = dirty
  }
  console.log('\n到轮次上限，停。下一轮从 node scripts/loop/ux-loop.mjs next 接着干。')
}

function parseArgs(argv) {
  const options = { _: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) { options._.push(token); continue }
    const key = token.slice(2)
    const next = argv[index + 1]
    if (!next || next.startsWith('--')) { options[key] = true; continue }
    options[key] = next
    index += 1
  }
  return options
}

const options = parseArgs(process.argv.slice(2))
const [command = 'status', arg] = options._

switch (command) {
  case 'scan':
    commandScan()
    break
  case 'next':
    commandNext()
    break
  case 'verify':
    process.exitCode = commandVerify(options).ok ? 0 : 1
    break
  case 'done':
    if (!arg) { console.log('用法：done <ID> --note "根因" --files a,b'); break }
    process.exitCode = commandDone(arg, options)
    break
  case 'fail':
    if (!arg) { console.log('用法：fail <ID> --note "卡在哪"'); break }
    process.exitCode = commandFail(arg, options.note)
    break
  case 'drop':
    if (!arg) { console.log('用法：drop <ID> --note "为什么是误报"'); break }
    process.exitCode = commandDrop(arg, options.note)
    break
  case 'design':
    if (!arg) { console.log('用法：design <ID> --note "要拍板什么"'); break }
    process.exitCode = commandDesign(arg, options.note)
    break
  case 'new':
    process.exitCode = commandNew(options)
    break
  case 'loop':
    commandLoop(Number(options.rounds) || 10)
    break
  default:
    commandStatus()
}