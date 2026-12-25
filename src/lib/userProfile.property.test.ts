import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EMPTY_PROFILE, PROFILE_GENDERS, PROFILE_GRADES, PROFILE_LIMITS,
  PROFILE_KEY, displayName, loadProfile, normalizeProfile, saveProfile,
} from './userProfile'
import { forAll, intBetween, pick, stringOf, type Rng } from './propertyTestUtils'

/**
 * 个人资料的属性测试：脏存储是常态（手改、写一半、老版本结构），
 * 界面不能因为一份烂资料白屏、裂图、显示 JSON。
 */

function fakeStorage() {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  })
  return store
}

function dirtyValue(rng: Rng): unknown {
  switch (intBetween(rng, 0, 6)) {
    case 0: return stringOf(rng, ' 杨志胜志五水产养殖学大三男 　\n', 0, 100)
    case 1: return 'x'.repeat(intBetween(rng, 0, 500))
    case 2: return intBetween(rng, -1000, 1000)
    case 3: return null
    case 4: return [stringOf(rng, 'abc', 0, 10)]
    case 5: return { nested: stringOf(rng, 'abc', 0, 10) }
    default: return pick(rng, ['data:image/png;base64,AAA', 'https://x/a.png', 'data:text/html;base64,AAA', ''])
  }
}

describe('个人资料：属性不变量', () => {
  let store: Map<string, string>
  beforeEach(() => { store = fakeStorage() })

  it('任意脏输入都能归一，且归一两次结果不变', () => {
    forAll(20260113, 400, rng => ({
      avatar: dirtyValue(rng),
      name: dirtyValue(rng),
      nickname: dirtyValue(rng),
      gender: dirtyValue(rng),
      grade: dirtyValue(rng),
      major: dirtyValue(rng),
      bio: dirtyValue(rng),
    }), raw => {
      const once = normalizeProfile(raw)
      const twice = normalizeProfile(once)
      expect(twice).toEqual(once)
    })
  })

  it('长度、性别、年级、头像永远在允许范围内', () => {
    forAll(8899, 400, rng => ({
      avatar: dirtyValue(rng), name: dirtyValue(rng), nickname: dirtyValue(rng),
      gender: dirtyValue(rng), grade: dirtyValue(rng), major: dirtyValue(rng), bio: dirtyValue(rng),
    }), raw => {
      const profile = normalizeProfile(raw)
      expect(profile.name.length).toBeLessThanOrEqual(PROFILE_LIMITS.name)
      expect(profile.nickname.length).toBeLessThanOrEqual(PROFILE_LIMITS.nickname)
      expect(profile.major.length).toBeLessThanOrEqual(PROFILE_LIMITS.major)
      expect(profile.bio.length).toBeLessThanOrEqual(PROFILE_LIMITS.bio)
      expect(profile.name).toBe(profile.name.trim())
      expect(profile.gender === '' || PROFILE_GENDERS.includes(profile.gender)).toBe(true)
      expect(profile.grade === '' || PROFILE_GRADES.includes(profile.grade)).toBe(true)
      if (profile.avatar) expect(profile.avatar.startsWith('data:image/')).toBe(true)
    })
  })

  it('无论怎么存怎么读，头像旁的名字都不是空白', () => {
    forAll(5150, 200, rng => ({
      name: dirtyValue(rng), nickname: dirtyValue(rng),
    }), raw => {
      const profile = normalizeProfile(raw)
      const name = displayName(profile)
      expect(name.trim().length).toBeGreaterThan(0)
      expect(name.trim()).toBe(name)
    })
  })

  it('保存再读回必须相等（不允许存进去一套、读出来另一套）', () => {
    forAll(3141, 200, rng => normalizeProfile({
      avatar: pick(rng, ['', 'data:image/png;base64,AAA']),
      name: stringOf(rng, '杨志胜 志五', 0, 30),
      nickname: stringOf(rng, '志五 阿胜', 0, 30),
      gender: pick(rng, ['男', '女', '不愿透露', '']),
      grade: pick(rng, ['大一', '大三', '研一', '已毕业', '']),
      major: stringOf(rng, '水产养殖学 计算机', 0, 40),
      bio: stringOf(rng, '数字游民 记录', 0, 80),
    }), profile => {
      expect(saveProfile(profile)).toBe(true)
      expect(loadProfile()).toEqual(profile)
    })
  })

  it('坏 JSON、数组、超长头像都不会让读取炸掉', () => {
    for (const value of ['{', 'null', '[]', '"字符串"', '123', JSON.stringify({ avatar: `data:image/png;base64,${'A'.repeat(500_000)}` })]) {
      store.set(PROFILE_KEY, value)
      expect(() => loadProfile()).not.toThrow()
      expect(loadProfile().avatar).toBe('')
    }
    expect(loadProfile()).toEqual(EMPTY_PROFILE)
  })
})