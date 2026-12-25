import { describe, expect, it } from 'vitest'
import { redactSecrets, sensitiveHit } from './sensitiveFilter'

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
const ID_CHECK = '10X98765432'

function makeId(prefix17: string): string {
  let sum = 0
  for (let i = 0; i < 17; i += 1) sum += Number(prefix17[i]) * ID_WEIGHTS[i]
  return prefix17 + ID_CHECK[sum % 11]
}

function makeCard(prefixDigits: string): string {
  for (let d = 0; d <= 9; d += 1) {
    const candidate = prefixDigits + String(d)
    let sum = 0, doubleIt = false
    for (let i = candidate.length - 1; i >= 0; i -= 1) {
      let n = Number(candidate[i])
      if (doubleIt) { n *= 2; if (n > 9) n -= 9 }
      sum += n
      doubleIt = !doubleIt
    }
    if (sum % 10 === 0) return candidate
  }
  return prefixDigits + '0'
}

describe('sensitiveFilter（学 Mika SensitiveFilter）', () => {
  it('拦截 API Key、sk- 令牌、GitHub token 与 JWT', () => {
    expect(sensitiveHit('deepseek key 是 sk-1234567890abcdef123456')).toBe('api_key')
    expect(sensitiveHit('ghp_abcdefghijklmnopqrstuvwxyz123456')).toBe('api_key')
    expect(sensitiveHit('Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456')).toBe('api_key')
  })

  it('身份证核验 MOD 11-2 与真实日期，乱编 18 位不误伤', () => {
    const valid = makeId('42010620050512123')
    expect(sensitiveHit(`我的身份证是 ${valid}`)).toBe('id_number')
    expect(sensitiveHit(`身份证 ${valid.slice(0, 17)}X`)).toBeNull()
    const badDate = makeId('42010620050230123')
    expect(sensitiveHit(badDate)).toBeNull()
  })

  it('银行卡号做 Luhn 校验，支持空格分组，普通手机号不误判', () => {
    const card = makeCard('622202123456789012')
    expect(sensitiveHit(`卡号 ${card}`)).toBe('card_number')
    const grouped = card.replace(/(.{4})/g, '$1 ').trim()
    expect(sensitiveHit(grouped)).toBe('card_number')
    expect(sensitiveHit('我的手机号是 13800138000')).toBeNull()
  })

  it('密码/验证码关键词搭配数字串、引号串、带符号密码均拦截', () => {
    expect(sensitiveHit('我的密码是 123456')).toBe('password')
    expect(sensitiveHit('password: Abcd1234')).toBe('password')
    expect(sensitiveHit('密码 = "Passw0rd!"')).toBe('password')
    expect(sensitiveHit('验证码 8 6 5 4')).toBe('password')
    expect(sensitiveHit('wifi pin: 482910')).toBe('password')
    expect(sensitiveHit('P@ssw0rd 就是我的密码')).toBe('password')
  })

  it('普通偏好与校园事实不拦截，redactSecrets 只遮密钥', () => {
    expect(sensitiveHit('我喜欢晚上十点前安静复习，周三下午去图书馆')).toBeNull()
    expect(sensitiveHit('密码一般设成什么格式比较安全？')).toBeNull()
    expect(redactSecrets('用 sk-1234567890abcdef123456 调接口')).toContain('[已隐藏密钥]')
  })
})
