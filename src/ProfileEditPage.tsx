import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Camera } from 'lucide-react'
import {
  PROFILE_GENDERS, PROFILE_GRADES, PROFILE_LIMITS,
  type Gender, type UserProfile,
} from './lib/userProfile'
import './ProfileEdit.css'

type TextField = 'name' | 'nickname' | 'major' | 'bio'
type ChoiceField = 'gender' | 'grade'
type Sheet = TextField | ChoiceField | null

const FIELD_LABEL: Record<Sheet & string, string> = {
  name: '姓名', nickname: '昵称', gender: '性别', grade: '年级', major: '专业', bio: '简介',
}

const TEXT_PLACEHOLDER: Record<TextField, string> = {
  name: '真实姓名', nickname: '别人看到的名字', major: '学院 · 专业', bio: '一句话介绍自己',
}

const MAX_LENGTH: Record<TextField, number> = {
  name: PROFILE_LIMITS.name, nickname: PROFILE_LIMITS.nickname,
  major: PROFILE_LIMITS.major, bio: PROFILE_LIMITS.bio,
}

/** 头像缩到 256px 再转 jpeg：原图动辄几 MB，直接塞 localStorage 会写爆配额 */
function shrinkAvatar(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      const side = Math.min(image.width, image.height)
      const size = Math.min(256, side)
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const context = canvas.getContext('2d')
      if (!context) { reject(new Error('canvas unavailable')); return }
      context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size)
      resolve(canvas.toDataURL('image/jpeg', 0.85))
    }
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image decode failed')) }
    image.src = url
  })
}

export function ProfileEditPage({
  profile, onChange, onBack,
}: {
  profile: UserProfile
  onChange: (profile: UserProfile) => void
  onBack: () => void
}) {
  const [sheet, setSheet] = useState<Sheet>(null)
  const [draft, setDraft] = useState('')
  const [avatarError, setAvatarError] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const closeSheet = () => setSheet(null)

  // 安卓实体返回键：弹层先关弹层，再退页面
  useEffect(() => {
    const back = (event: Event) => {
      event.preventDefault()
      if (sheet) { setSheet(null); return }
      onBack()
    }
    window.addEventListener('library-back', back)
    return () => window.removeEventListener('library-back', back)
  }, [sheet, onBack])

  useEffect(() => {
    if (!sheet) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setSheet(null) }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [sheet])

  const openText = (field: TextField) => {
    setDraft(profile[field])
    setSheet(field)
  }

  const confirmText = () => {
    if (!sheet || sheet === 'gender' || sheet === 'grade') return
    onChange({ ...profile, [sheet]: draft.trim() })
    setSheet(null)
  }

  const choose = (field: ChoiceField, value: Gender | string) => {
    // 再点一次已选中的项 = 取消选择：以前只能改选不能清空，选错了回不到「未填写」
    onChange({ ...profile, [field]: profile[field] === value ? '' : value })
    setSheet(null)
  }

  const pickAvatar = async (file: File | undefined) => {
    if (!file) return
    setAvatarError(false)
    try {
      const avatar = await shrinkAvatar(file)
      onChange({ ...profile, avatar })
    } catch {
      setAvatarError(true)
    }
  }

  const rows: { field: Sheet & string; value: string }[] = [
    { field: 'name', value: profile.name },
    { field: 'nickname', value: profile.nickname },
    { field: 'gender', value: profile.gender },
    { field: 'grade', value: profile.grade },
    { field: 'major', value: profile.major },
    { field: 'bio', value: profile.bio },
  ]

  return <section className="profile-edit-page">
    <header className="settings-head profile-edit-head">
      <button type="button" className="settings-back" aria-label="返回" onClick={onBack}><ChevronLeft size={22} /></button>
      <h1>我的资料</h1>
    </header>

    <div className="profile-avatar-block">
      <button type="button" className="profile-avatar-btn" aria-label="更换头像" onClick={() => fileRef.current?.click()}>
        <img src={profile.avatar || '/app-icon.png'} alt="" />
        <span className="profile-avatar-cam"><Camera size={14} /></span>
      </button>
      <input
        ref={fileRef} type="file" accept="image/*" hidden
        onChange={event => { void pickAvatar(event.target.files?.[0]); event.target.value = '' }}
      />
      {avatarError && <span className="profile-avatar-error">这张图读不出来，换一张</span>}
      {profile.avatar && <button type="button" className="profile-avatar-remove" onClick={() => onChange({ ...profile, avatar: '' })}>移除头像</button>}
    </div>

    <div className="settings-group profile-group">
      {rows.map(row => <button
        key={row.field} type="button"
        className="settings-row settings-row-button profile-row"
        onClick={() => {
          if (row.field === 'gender' || row.field === 'grade') setSheet(row.field)
          else openText(row.field)
        }}
      >
        <span className="profile-row-label">{FIELD_LABEL[row.field]}</span>
        <span className={`profile-row-value${row.value ? '' : ' is-empty'}`}>{row.value || '未填写'}</span>
        <ChevronRight size={18} className="settings-row-end" />
      </button>)}
    </div>

    {/* 弹层挂 body：页面切换动画留了 transform，会把 fixed 的包含块改成内容区，底部 tabbar 就会盖上来 */}
    {sheet && createPortal(<div className="profile-sheet-mask" onClick={closeSheet}>
      <div className="profile-sheet" onClick={event => event.stopPropagation()}>
        <div className="profile-sheet-head">
          <b>{FIELD_LABEL[sheet]}</b>
          {sheet !== 'gender' && sheet !== 'grade'
            ? <button type="button" className="profile-sheet-done" onClick={confirmText}>完成</button>
            : <button type="button" className="profile-sheet-done" onClick={closeSheet}>取消</button>}
        </div>
        {sheet === 'gender'
          ? <div className="profile-options">
            {PROFILE_GENDERS.map(option => <button
              key={option} type="button"
              className={`profile-option${profile.gender === option ? ' active' : ''}`}
              onClick={() => choose('gender', option)}
            >{option}</button>)}
          </div>
          : sheet === 'grade'
            ? <div className="profile-options">
              {PROFILE_GRADES.map(option => <button
                key={option} type="button"
                className={`profile-option${profile.grade === option ? ' active' : ''}`}
                onClick={() => choose('grade', option)}
              >{option}</button>)}
            </div>
            : <div className="profile-input-wrap">
              <input
                className="profile-input" aria-label={TEXT_PLACEHOLDER[sheet]}
                value={draft}
                maxLength={MAX_LENGTH[sheet]}
                placeholder={TEXT_PLACEHOLDER[sheet]}
                onChange={event => setDraft(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') confirmText() }}
              />
              <small className="profile-input-count">{draft.length}/{MAX_LENGTH[sheet]}</small>
            </div>}
      </div>
    </div>, document.body)}
  </section>
}
