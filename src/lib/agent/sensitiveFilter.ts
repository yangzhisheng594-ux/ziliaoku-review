/**
 * 记忆与经验草稿的敏感信息关卡（学 Mika SensitiveFilter.kt）：
 * 手机号/学号是普通校园事实，不拦；拦的是 API Key、身份证（带校验位与日期核验）、
 * 银行卡号（Luhn）、密码/验证码关键词搭配短密码串（含引号包裹与带符号密码）。
 * 命中返回类别名，未命中返回 null。纯函数，可在 node 与浏览器直接跑。
 */

export type SensitiveCategory = 'api_key' | 'id_number' | 'card_number' | 'password'

const API_KEY_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{20,}/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
]

const KEYWORD_SOURCE =
  '支付密码|密码|口令|验证码|校验码|动态码|安全码|安全问题|' +
  '(?<![A-Za-z])(?:password|passcode|passwd|cvv|cvc|verification code|security code|security question|one-time code)(?![A-Za-z])'
const PIN_SOURCE = '(?<![A-Za-z])(?:pin|otp)(?![A-Za-z])'
const GAP = '[\\s:：=,，是为叫]{0,4}(?:(?:is|was|are)\\s+)?'
const OWNER = '\\s*(?:就是|是|为)(?:我的|我|用户的)?\\s*'
const OPEN_QUOTE = '["\'“‘「『]'
const CLOSE_QUOTE = '["\'”’」』]'
const SYMBOL = '[!#-&(-/:-@\\[-`{-~]'
const SYMBOL_SECRET = `(?=(?:${SYMBOL}*[A-Za-z0-9]){4})(?=[A-Za-z0-9${SYMBOL}]*[A-Za-z])[A-Za-z0-9](?=[A-Za-z0-9]*${SYMBOL})`

const KEYWORD_RULES: RegExp[] = [
  new RegExp(`(?:${KEYWORD_SOURCE})${GAP}[A-Za-z0-9]{4,}`, 'i'),
  new RegExp(`(?<![A-Za-z0-9])[A-Za-z0-9]{4,}${OWNER}(?:${KEYWORD_SOURCE})`, 'i'),
  new RegExp(`${PIN_SOURCE}${GAP}[0-9]{4,}`, 'i'),
  new RegExp(`(?<![A-Za-z0-9])[0-9]{4,}${OWNER}${PIN_SOURCE}`, 'i'),
  new RegExp(`(?:${KEYWORD_SOURCE})${GAP}${OPEN_QUOTE}[A-Za-z0-9]{4,}`, 'i'),
  new RegExp(`(?<![A-Za-z0-9])[A-Za-z0-9]{4,}${CLOSE_QUOTE}${OWNER}(?:${KEYWORD_SOURCE})`, 'i'),
  new RegExp(`(?:${KEYWORD_SOURCE})${GAP}${OPEN_QUOTE}?${SYMBOL_SECRET}`, 'i'),
]

const ID_NUMBER = /(?<![0-9A-Za-z])[1-9][0-9]{16}[0-9Xx](?![0-9A-Za-z])/g
const CARD_LIKE = /(?<![0-9])[0-9](?:[ -]?[0-9]){12,18}(?![0-9])/g
const SPACES = /\s+/g

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
const ID_CHECK = '10X98765432'

function isValidIdNumber(value: string): boolean {
  const year = Number(value.slice(6, 10))
  const month = Number(value.slice(10, 12))
  const day = Number(value.slice(12, 14))
  if (year < 1900 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false
  let sum = 0
  for (let i = 0; i < 17; i += 1) sum += Number(value[i]) * ID_WEIGHTS[i]
  return ID_CHECK[sum % 11] === value[17].toUpperCase()
}

function isLuhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false
  let sum = 0
  let doubleIt = false
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = Number(digits[i])
    if (doubleIt) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    doubleIt = !doubleIt
  }
  return sum % 10 === 0
}

export function sensitiveHit(text: string): SensitiveCategory | null {
  if (!text) return null
  const normalized = text.normalize('NFKC')
  const compact = normalized.replace(SPACES, '')
  if (API_KEY_PATTERNS.some(re => re.test(normalized))) return 'api_key'
  const ids = [...normalized.matchAll(ID_NUMBER)]
  if (ids.some(m => isValidIdNumber(m[0]))) return 'id_number'
  // 长得像身份证（18 位且出生年月日段合理）却校验位不符的串，不再退化成银行卡误判
  const idCandidates = ids.map(m => m[0]).filter(value => /^[1-8][0-9]{5}(?:19|20)[0-9]{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])[0-9]{3}[0-9Xx]$/.test(value))
  const cards = [...normalized.matchAll(CARD_LIKE)].filter(m => {
    const digits = m[0].replace(/[ -]/g, '')
    return !idCandidates.some(id => id.startsWith(digits))
  })
  if (cards.some(m => isLuhn(m[0].replace(/[ -]/g, '')))) return 'card_number'
  if (KEYWORD_RULES.some(re => re.test(normalized) || re.test(compact))) return 'password'
  return null
}

/** 日志、运行记录与工具回显里的密钥脱敏：不改动原业务数据，只用于展示和记录。 */
export function redactSecrets(text: string): string {
  if (!text) return text
  return API_KEY_PATTERNS.reduce((acc, re) => acc.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`), '[已隐藏密钥]'), text)
}

export const SENSITIVE_REJECT_MESSAGES: Record<SensitiveCategory, string> = {
  api_key: '内容里像 API Key / 访问令牌，为保护账号安全不会写入长期记忆',
  id_number: '内容里含身份证号码，为保护隐私不会写入长期记忆',
  card_number: '内容里含银行卡号，为保护隐私不会写入长期记忆',
  password: '内容里含密码或验证码，为保护隐私不会写入长期记忆',
}
