import { readJson, writeJson } from './safeStorage'

/**
 * 本机个人资料。
 *
 * 为什么不上云：现在没有账号体系，上传等于凭空多一个服务器和一份隐私责任。
 * 全部存在 localStorage，换机不带走，界面上也不解释这件事。
 *
 * 读的时候必须清洗：老版本、手改存储、写一半断电都可能留下脏数据，
 * 直接往界面里塞会让头像变成裂图、昵称变成一坨 JSON。
 */

export type Gender = '' | '男' | '女' | '不愿透露'

export type UserProfile = {
  avatar: string
  name: string
  nickname: string
  gender: Gender
  grade: string
  major: string
  bio: string
}

export const PROFILE_KEY = 'user-profile-v1'

export const PROFILE_GENDERS: Gender[] = ['男', '女', '不愿透露']

export const PROFILE_GRADES = ['大一', '大二', '大三', '大四', '研一', '研二', '研三', '已毕业']

export const PROFILE_LIMITS = { name: 20, nickname: 20, major: 30, bio: 60 } as const

export const EMPTY_PROFILE: UserProfile = {
  avatar: '', name: '', nickname: '', gender: '', grade: '', major: '', bio: '',
}

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  // 控制字符/换行先变空格：昵称写「a\nb」会把「我」页的单行名字撑断，粘贴带进来的 \u0000 也会进存储
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
  // 先截断再去一次尾部空白：截断点正好落在空格上时，不能留个尾巴给界面
  return (text.length > max ? text.slice(0, max) : text).trimEnd()
}

/** 头像只认内联图片，别的一律当没设，避免把 data:text/html 之类的东西塞进 img.src */
function cleanAvatar(value: unknown): string {
  return typeof value === 'string' && value.startsWith('data:image/') && value.length <= 400_000 ? value : ''
}

export function normalizeProfile(raw: unknown): UserProfile {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const gender = source.gender
  return {
    avatar: cleanAvatar(source.avatar),
    name: clean(source.name, PROFILE_LIMITS.name),
    nickname: clean(source.nickname, PROFILE_LIMITS.nickname),
    gender: PROFILE_GENDERS.includes(gender as Gender) ? gender as Gender : '',
    grade: PROFILE_GRADES.includes(source.grade as string) ? source.grade as string : '',
    major: clean(source.major, PROFILE_LIMITS.major),
    bio: clean(source.bio, PROFILE_LIMITS.bio),
  }
}

export function loadProfile(): UserProfile {
  return normalizeProfile(readJson<unknown>(PROFILE_KEY, null))
}

export function saveProfile(profile: UserProfile): boolean {
  return writeJson(PROFILE_KEY, normalizeProfile(profile))
}

/** 头像旁边显示的名字：昵称优先，其次真名，都没有才用默认名 */
export function displayName(profile: UserProfile): string {
  return profile.nickname || profile.name || '志五'
}