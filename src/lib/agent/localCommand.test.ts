import { describe, expect, it } from 'vitest'
import { parseLocalCommand } from './localCommand'

const NOW = new Date(2026, 11, 23, 10, 0, 0) // 2026-12-23 周三

describe('localCommand（无模型 Key 的本地快捷指令解析）', () => {
  it('页面示例与快捷按钮里的句子都能命中本地指令（回归：此前落「还没配模型 Key」兜底）', () => {
    expect(parseLocalCommand('帮我加一条后天交实验报告的待办', NOW)).toEqual({
      tool: 'add_todo', args: { title: '交实验报告', due: '2026-12-25' },
    })
    expect(parseLocalCommand('记住我喜欢睡前复盘', NOW)).toEqual({
      tool: 'remember_fact', args: { content: '我喜欢睡前复盘' },
    })
  })

  it('原有格式不回退：加/完成待办、记一笔、记住（带冒号）', () => {
    expect(parseLocalCommand('加待办：买水产教材 2026-12-26', NOW)).toEqual({
      tool: 'add_todo', args: { title: '买水产教材', due: '2026-12-26' },
    })
    expect(parseLocalCommand('加待办 买课本 2026-12-26', NOW)).toEqual({
      tool: 'add_todo', args: { title: '买课本', due: '2026-12-26' },
    })
    expect(parseLocalCommand('加待办：周五前交实验报告', NOW)).toEqual({
      tool: 'add_todo', args: { title: '周五前交实验报告' },
    })
    expect(parseLocalCommand('加一条买课本的待办', NOW)).toEqual({
      tool: 'add_todo', args: { title: '买课本' },
    })
    expect(parseLocalCommand('完成待办 买课本', NOW)).toEqual({
      tool: 'complete_todo', args: { query: '买课本' },
    })
    expect(parseLocalCommand('记一笔 餐饮 12.5', NOW)).toEqual({
      tool: 'add_ledger_entry', args: { kind: 'expense', category: '餐饮', amount: 12.5, note: '' },
    })
    expect(parseLocalCommand('记住：怕辣', NOW)).toEqual({
      tool: 'remember_fact', args: { content: '怕辣' },
    })
    expect(parseLocalCommand('记住：我晚上九点复习效率最高', NOW)).toEqual({
      tool: 'remember_fact', args: { content: '我晚上九点复习效率最高' },
    })
  })

  it('相对日期跨月/跨年正确进位；与指令无关的句子返回 null', () => {
    expect(parseLocalCommand('加一条后天交实验报告的待办', new Date(2026, 11, 31, 8, 0, 0))).toEqual({
      tool: 'add_todo', args: { title: '交实验报告', due: '2027-01-02' },
    })
    expect(parseLocalCommand('今天天气怎么样', NOW)).toBeNull()
    expect(parseLocalCommand('你好', NOW)).toBeNull()
    expect(parseLocalCommand('记住', NOW)).toBeNull()
  })
})