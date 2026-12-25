import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EMPTY_PROFILE, PROFILE_KEY, PROFILE_LIMITS, displayName, loadProfile, normalizeProfile, saveProfile,
} from './userProfile'

function fakeStorage() {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  })
  return store
}

describe('本机个人资料', () => {
  let store: Map<string, string>
  beforeEach(() => { store = fakeStorage() })

  it('没存过时全部为空，头像不裂图', () => {
    expect(loadProfile()).toEqual(EMPTY_PROFILE)
  })

  it('存储里是坏 JSON / 数组时按空处理，不抛也不把脏数据显示到界面', () => {
    store.set(PROFILE_KEY, '{oops')
    expect(loadProfile()).toEqual(EMPTY_PROFILE)
    store.set(PROFILE_KEY, '[]')
    expect(loadProfile()).toEqual(EMPTY_PROFILE)
  })

  it('去掉首尾空格并截断超长输入', () => {
    const profile = normalizeProfile({ name: '  杨志胜  ', bio: 'x'.repeat(200) })
    expect(profile.name).toBe('杨志胜')
    expect(profile.bio).toHaveLength(PROFILE_LIMITS.bio)
  })

  it('性别、年级只认白名单，别的一律清空', () => {
    expect(normalizeProfile({ gender: '男', grade: '大三' }).gender).toBe('男')
    expect(normalizeProfile({ gender: '外星人', grade: '大九' }).gender).toBe('')
    expect(normalizeProfile({ gender: '外星人', grade: '大九' }).grade).toBe('')
  })

  it('头像只接受内联图片，外链和超大数据都被丢掉', () => {
    expect(normalizeProfile({ avatar: 'https://example.com/a.png' }).avatar).toBe('')
    expect(normalizeProfile({ avatar: 'data:image/png;base64,AAA' }).avatar).toBe('data:image/png;base64,AAA')
    expect(normalizeProfile({ avatar: `data:image/png;base64,${'A'.repeat(400_001)}` }).avatar).toBe('')
  })

  it('昵称优先，其次姓名，都没有给默认名', () => {
    expect(displayName({ ...EMPTY_PROFILE, name: '杨志胜', nickname: '志五' })).toBe('志五')
    expect(displayName({ ...EMPTY_PROFILE, name: '杨志胜' })).toBe('杨志胜')
    expect(displayName(EMPTY_PROFILE)).toBe('志五')
  })

  it('保存后能读回同一份资料', () => {
    const profile = normalizeProfile({ name: '杨志胜', nickname: '志五', gender: '男', grade: '大三', major: '水产养殖学', bio: '数字游民预备役' })
    expect(saveProfile(profile)).toBe(true)
    expect(loadProfile()).toEqual(profile)
  })
})