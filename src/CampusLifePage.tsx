/**
 * 校园生活页（1.7.0）：空教室 / 洗衣房 / 浴室 / 座位预约 / 考研。
 * 全部是离线本机工具：手动维护 + 本地记录，不登录教务、图书馆、洗衣机或一卡通接口。
 * 样式只用 theme.css token，无投影无渐变。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  Armchair, BookOpen, CalendarDays, Check, Clock, Droplets, ExternalLink, GraduationCap, Plus, Shirt, Trash2, X,
} from 'lucide-react'
import {
  DEFAULT_SLOTS, WEEKDAY_LABELS, loadBlocks, weekdayOf,
} from './lib/timetable'
import {
  SLOT_MAX, SLOT_MIN, addRoom, addRoomBlock, freeRooms, loadRoomBlocks, loadRooms, removeRoom, removeRoomBlock,
  saveRoomBlocks, saveRooms, type Room, type RoomBlock,
} from './lib/emptyRooms'
import {
  LAUNDRY_DURATIONS, addLaundryMachine, finishLaundry, laundryMinutesLeft, laundryStatus, loadLaundry,
  removeLaundryMachine, saveLaundry, setLaundryBroken, sortLaundry, startLaundry, type LaundryMachine,
} from './lib/laundry'
import {
  addShowerSpot, loadShowerActive, loadShowerSessions, loadShowerSpots, removeShowerSpot, saveShowerActive,
  saveShowerSessions, saveShowerSpots, setShowerStatus, showerTodayTotalSec, sortShowerSpots, startShower, stopShower,
  type ShowerActive, type ShowerSession, type ShowerSpot,
} from './lib/shower'
import {
  DEFAULT_SEAT_LIBRARY, addSeatBooking, loadSeatBookings, removeSeatBooking, saveSeatBookings, seatStatusLabel,
  setSeatStatus, sortSeatBookings, type SeatBooking, type SeatStatus,
} from './lib/seatBookings'
import {
  KAOYAN_DEFAULT_DATE, addKaoyanSchool, kaoyanDaysLabel, loadKaoyan, removeKaoyanSchool, saveKaoyan, setKaoyanDate,
  type KaoyanSchool, type KaoyanState,
} from './lib/kaoyan'
import { loadCountdowns, saveCountdowns } from './lib/calendarStore'
import { upsertCountdown } from './lib/countdowns'
import { todayYmd } from './lib/schoolCalendar'
import { openExternal } from './lib/links'
import './CampusLifePage.css'

type LifeTab = 'rooms' | 'laundry' | 'shower' | 'seat' | 'kaoyan'

const TABS: { id: LifeTab; label: string; icon: typeof Armchair }[] = [
  { id: 'rooms', label: '空教室', icon: Armchair },
  { id: 'laundry', label: '洗衣', icon: Shirt },
  { id: 'shower', label: '浴室', icon: Droplets },
  { id: 'seat', label: '座位', icon: BookOpen },
  { id: 'kaoyan', label: '考研', icon: GraduationCap },
]

const SLOT_OPTIONS = Array.from({ length: SLOT_MAX - SLOT_MIN + 1 }, (_, index) => SLOT_MIN + index)

function formatHms(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

function formatShowerTotal(totalSec: number): string {
  if (totalSec < 60) return `${totalSec} 秒`
  return `${Math.round(totalSec / 60)} 分钟`
}

function slotTimeLabel(slot: number): string {
  const item = DEFAULT_SLOTS.find(entry => entry.slot === slot)
  return item ? `${slot} 节 ${item.start}` : `${slot} 节`
}

const LAUNDRY_LABELS: Record<string, string> = { free: '空闲', washing: '使用中', done: '待取衣', broken: '故障' }

export function CampusLifePage() {
  const [tab, setTab] = useState<LifeTab>('rooms')
  const [today, setToday] = useState(() => todayYmd())
  const [, setNowTick] = useState(() => Date.now())
  const now = Date.now()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const flashTimer = useRef<number | null>(null)

  // ---- 空教室 ----
  const [rooms, setRooms] = useState<Room[]>(() => loadRooms())
  const [roomBlocks, setRoomBlocks] = useState<RoomBlock[]>(() => loadRoomBlocks())
  const [courses] = useState(() => loadBlocks())
  const [roomWeekday, setRoomWeekday] = useState(() => weekdayOf(new Date()))
  const [roomStart, setRoomStart] = useState(1)
  const [roomEnd, setRoomEnd] = useState(2)
  const [roomBuilding, setRoomBuilding] = useState('')
  const [roomName, setRoomName] = useState('')
  const [roomCapacity, setRoomCapacity] = useState('')
  const [roomNote, setRoomNote] = useState('')
  const [blockRoomId, setBlockRoomId] = useState(() => loadRooms()[0]?.id ?? '')
  const [blockDay, setBlockDay] = useState(1)
  const [blockStart, setBlockStart] = useState(1)
  const [blockEnd, setBlockEnd] = useState(2)
  const [blockNote, setBlockNote] = useState('')

  // ---- 洗衣房 ----
  const [laundry, setLaundry] = useState<LaundryMachine[]>(() => loadLaundry())
  const [laundryArea, setLaundryArea] = useState('')
  const [laundryName, setLaundryName] = useState('')
  const [laundryDuration, setLaundryDuration] = useState('40')

  // ---- 浴室 ----
  const [showerSpots, setShowerSpots] = useState<ShowerSpot[]>(() => loadShowerSpots())
  const [showerSessions, setShowerSessions] = useState<ShowerSession[]>(() => loadShowerSessions())
  const [showerActive, setShowerActive] = useState<ShowerActive | null>(() => loadShowerActive())
  const [showerArea, setShowerArea] = useState('')
  const [showerName, setShowerName] = useState('')
  const [showerHours, setShowerHours] = useState('')

  // ---- 座位预约 ----
  const [seatBookings, setSeatBookings] = useState<SeatBooking[]>(() => loadSeatBookings())
  const [seatLibrary, setSeatLibrary] = useState(DEFAULT_SEAT_LIBRARY)
  const [seatArea, setSeatArea] = useState('')
  const [seatNo, setSeatNo] = useState('')
  const [seatDate, setSeatDate] = useState(() => todayYmd())
  const [seatStart, setSeatStart] = useState('09:00')
  const [seatEnd, setSeatEnd] = useState('12:00')
  const [seatNote, setSeatNote] = useState('')

  // ---- 考研 ----
  const [kaoyan, setKaoyan] = useState<KaoyanState>(() => {
    const loaded = loadKaoyan()
    return loaded.targetDate ? loaded : { ...loaded, targetDate: KAOYAN_DEFAULT_DATE }
  })
  const [kySchool, setKySchool] = useState('')
  const [kyMajor, setKyMajor] = useState('')
  const [kySubjects, setKySubjects] = useState('')
  const [kyScoreLine, setKyScoreLine] = useState('')
  const [kyNote, setKyNote] = useState('')

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') setToday(todayYmd()) }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => () => {
    if (flashTimer.current) window.clearTimeout(flashTimer.current)
  }, [])

  const flash = (text: string) => {
    setMessage(text)
    setError('')
    if (flashTimer.current) window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setMessage(current => current === text ? '' : current), 3200)
  }

  const fail = (text: string) => {
    setError(text)
    setMessage('')
  }

  const switchTab = (next: LifeTab) => {
    setTab(next)
    setMessage('')
    setError('')
  }

  const freeList = useMemo(() => freeRooms(rooms, roomBlocks, courses, roomWeekday, roomStart, roomEnd), [rooms, roomBlocks, courses, roomWeekday, roomStart, roomEnd])
  const sortedLaundry = useMemo(() => sortLaundry(laundry), [laundry])
  const sortedSpots = useMemo(() => sortShowerSpots(showerSpots), [showerSpots])
  const sortedSeatBookings = useMemo(() => sortSeatBookings(seatBookings, today), [seatBookings, today])
  const showerTodaySec = useMemo(() => showerTodayTotalSec(showerSessions, today), [showerSessions, today])

  // ---- 空教室处理 ----
  const submitRoom = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const result = addRoom(rooms, { building: roomBuilding, room: roomName, capacity: roomCapacity, note: roomNote })
    if (!result.ok) { fail(result.error); return }
    if (!saveRooms(result.items)) { fail('没保存上，手机存储空间可能满了'); return }
    setRooms(result.items)
    if (!blockRoomId) setBlockRoomId(result.room.id)
    setRoomBuilding('')
    setRoomName('')
    setRoomCapacity('')
    setRoomNote('')
    flash(`已添加教室 ${result.room.building} ${result.room.room}`)
  }

  const deleteRoom = (room: Room) => {
    const next = removeRoom(rooms, room.id)
    const nextBlocks = roomBlocks.filter(block => block.roomId !== room.id)
    if (!saveRooms(next) || !saveRoomBlocks(nextBlocks)) { fail('没保存上，手机存储空间可能满了'); return }
    setRooms(next)
    setRoomBlocks(nextBlocks)
    if (blockRoomId === room.id) setBlockRoomId(next[0]?.id ?? '')
    flash(`已删除 ${room.building} ${room.room}`)
  }

  const submitBlock = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const result = addRoomBlock(roomBlocks, rooms, { roomId: blockRoomId, weekday: blockDay, startSlot: blockStart, endSlot: blockEnd, note: blockNote })
    if (!result.ok) { fail(result.error); return }
    if (!saveRoomBlocks(result.items)) { fail('没保存上，手机存储空间可能满了'); return }
    setRoomBlocks(result.items)
    setBlockNote('')
    flash('已记下占用时段')
  }

  const deleteBlock = (id: string) => {
    const next = removeRoomBlock(roomBlocks, id)
    if (!saveRoomBlocks(next)) { fail('没保存上，手机存储空间可能满了'); return }
    setRoomBlocks(next)
    flash('已删除占用记录')
  }

  // ---- 洗衣房处理 ----
  const submitLaundry = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const result = addLaundryMachine(laundry, { area: laundryArea, name: laundryName, durationMin: laundryDuration })
    if (!result.ok) { fail(result.error); return }
    if (!saveLaundry(result.items)) { fail('没保存上，手机存储空间可能满了'); return }
    setLaundry(result.items)
    setLaundryName('')
    flash(`已添加 ${result.machine.area} ${result.machine.name}`)
  }

  const commitLaundry = (next: LaundryMachine[], okText: string) => {
    if (!saveLaundry(next)) { fail('没保存上，手机存储空间可能满了'); return }
    setLaundry(next)
    flash(okText)
  }

  const startWash = (machine: LaundryMachine) => {
    commitLaundry(startLaundry(laundry, machine.id), `已开始洗：${machine.area} ${machine.name}，${machine.durationMin} 分钟`)
  }

  const finishWash = (machine: LaundryMachine) => {
    commitLaundry(finishLaundry(laundry, machine.id), `已收衣：${machine.area} ${machine.name}`)
  }

  const toggleBroken = (machine: LaundryMachine) => {
    const broken = machine.status !== 'broken'
    commitLaundry(setLaundryBroken(laundry, machine.id, broken), broken ? '已标记故障' : '已恢复空闲')
  }

  const deleteMachine = (machine: LaundryMachine) => {
    commitLaundry(removeLaundryMachine(laundry, machine.id), '已从看板移除')
  }

  // ---- 浴室处理 ----
  const submitShower = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const result = addShowerSpot(showerSpots, { area: showerArea, name: showerName, openHours: showerHours })
    if (!result.ok) { fail(result.error); return }
    if (!saveShowerSpots(result.items)) { fail('没保存上，手机存储空间可能满了'); return }
    setShowerSpots(result.items)
    setShowerName('')
    flash(`已添加淋浴位 ${result.spot.area} ${result.spot.name}`)
  }

  const beginShower = (spot: ShowerSpot) => {
    if (showerActive) { fail('先把上一次洗浴结束并记录，再开始下一次'); return }
    const result = startShower(showerSpots, spot.id, Date.now())
    if (!result.ok) { fail(result.error); return }
    if (!saveShowerSpots(result.spots) || !saveShowerActive(result.active)) { fail('没保存上，手机存储空间可能满了'); return }
    setShowerSpots(result.spots)
    setShowerActive(result.active)
    flash(`已开始洗浴计时：${spot.area} ${spot.name}`)
  }

  const endShower = () => {
    if (!showerActive) return
    const result = stopShower(showerSpots, showerActive, Date.now())
    const nextSessions = [...showerSessions, result.session].slice(-500)
    if (!saveShowerSpots(result.spots) || !saveShowerSessions(nextSessions) || !saveShowerActive(null)) {
      fail('没保存上，手机存储空间可能满了')
      return
    }
    setShowerSpots(result.spots)
    setShowerSessions(nextSessions)
    setShowerActive(null)
    flash(`已记录本次洗浴 ${formatHms(result.session.durationSec)}`)
  }

  const toggleShowerBroken = (spot: ShowerSpot) => {
    if (showerActive?.spotId === spot.id) { fail('这次洗浴还没结束，先点「结束并记录」'); return }
    const nextStatus = spot.status === 'broken' ? 'free' : 'broken'
    const next = setShowerStatus(showerSpots, spot.id, nextStatus)
    if (!saveShowerSpots(next)) { fail('没保存上，手机存储空间可能满了'); return }
    setShowerSpots(next)
    flash(nextStatus === 'broken' ? '已标记故障' : '已恢复空闲')
  }

  const deleteShowerSpot = (spot: ShowerSpot) => {
    if (showerActive?.spotId === spot.id) { fail('这次洗浴还没结束，先点「结束并记录」'); return }
    const next = removeShowerSpot(showerSpots, spot.id)
    if (!saveShowerSpots(next)) { fail('没保存上，手机存储空间可能满了'); return }
    setShowerSpots(next)
    flash('已从浴室看板移除')
  }

  // ---- 座位预约处理 ----
  const submitSeat = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const result = addSeatBooking(seatBookings, {
      library: seatLibrary, area: seatArea, seat: seatNo, date: seatDate, startTime: seatStart, endTime: seatEnd, note: seatNote,
    })
    if (!result.ok) { fail(result.error); return }
    if (!saveSeatBookings(result.items)) { fail('没保存上，手机存储空间可能满了'); return }
    setSeatBookings(result.items)
    setSeatArea('')
    setSeatNo('')
    setSeatNote('')
    flash(`已记下预约 ${result.booking.date} ${result.booking.startTime} ${result.booking.seat}`)
  }

  const changeSeatStatus = (booking: SeatBooking, status: SeatStatus) => {
    const next = setSeatStatus(seatBookings, booking.id, status)
    if (!saveSeatBookings(next)) { fail('没保存上，手机存储空间可能满了'); return }
    setSeatBookings(next)
    flash(status === 'checked' ? '已标记签到' : status === 'done' ? '已标记完成' : '已取消预约')
  }

  const deleteBooking = (booking: SeatBooking) => {
    const next = removeSeatBooking(seatBookings, booking.id)
    if (!saveSeatBookings(next)) { fail('没保存上，手机存储空间可能满了'); return }
    setSeatBookings(next)
    flash('已删除预约备忘')
  }

  const openSeatOfficial = () => {
    if (openExternal('https://lib.hzau.edu.cn/')) flash('正在打开华中农业大学图书馆')
    else fail('没打开浏览器，稍后再试，或手动访问 https://lib.hzau.edu.cn/')
  }

  // ---- 考研处理 ----
  const changeKaoyanDate = (value: string) => {
    try {
      const next = setKaoyanDate(kaoyan, value)
      saveKaoyan(next)
      setKaoyan(next)
      flash(value ? '已更新初试日期' : '已清空初试日期')
    } catch (err) {
      fail(err instanceof Error ? err.message : '日期不对')
    }
  }

  const submitKaoyanSchool = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const result = addKaoyanSchool(kaoyan, { school: kySchool, major: kyMajor, subjects: kySubjects, scoreLine: kyScoreLine, note: kyNote })
    if (!result.ok) { fail(result.error); return }
    if (!saveKaoyan(result.state)) { fail('没保存上，手机存储空间可能满了'); return }
    setKaoyan(result.state)
    setKySchool('')
    setKyMajor('')
    setKySubjects('')
    setKyScoreLine('')
    setKyNote('')
    flash(`已添加意向 ${result.item.school}${result.item.major ? ` · ${result.item.major}` : ''}`)
  }

  const deleteKaoyanSchool = (item: KaoyanSchool) => {
    const next = removeKaoyanSchool(kaoyan, item.id)
    if (!saveKaoyan(next)) { fail('没保存上，手机存储空间可能满了'); return }
    setKaoyan(next)
    flash('已删除意向院校')
  }

  const addKaoyanCountdown = async () => {
    if (!kaoyan.targetDate) { fail('先定一个初试日期'); return }
    try {
      const existing = await loadCountdowns()
      const title = '考研初试'
      const existingItem = existing.find(item => item.title === title)
      if (existingItem && existingItem.date === kaoyan.targetDate) {
        flash('考研初试已经在倒数日里')
        return
      }
      const next = existingItem
        ? upsertCountdown(existing, { id: existingItem.id, title, date: kaoyan.targetDate, repeat: 'none' }, Date.now())
        : upsertCountdown(existing, { title, date: kaoyan.targetDate, repeat: 'none' }, Date.now())
      await saveCountdowns(next)
      flash(existingItem ? '已更新校历里的考研初试倒数日' : '已加入校历倒数日')
    } catch (err) {
      fail(err instanceof Error ? err.message : '加入倒数日失败')
    }
  }

  const openKaoyanLink = (url: string, title: string) => {
    if (openExternal(url)) flash(`正在打开「${title}」`)
    else fail('没打开浏览器，稍后再试')
  }

  return <section className="life-page">
    <div className="life-head">
      <div>
        <h1><CalendarDays size={20} />校园生活</h1>
        <p>空教室、洗衣房、浴室、图书馆座位和考研都放一处。只做本机看板和记录，不登录学校或第三方账号。</p>
      </div>
    </div>

    {(message || error) && <div className={`life-notice${error ? ' is-error' : ''}`} role="status">{error || message}</div>}

    <div className="life-tabs" role="tablist" aria-label="校园生活分类">
      {TABS.map(item => {
        const Icon = item.icon
        return <button
          type="button"
          key={item.id}
          role="tab"
          aria-selected={tab === item.id}
          data-life-tab={item.id}
          className={`life-tab${tab === item.id ? ' is-active' : ''}`}
          onClick={() => switchTab(item.id)}
        ><Icon size={16} /><span>{item.label}</span></button>
      })}
    </div>

    {tab === 'rooms' && <div className="life-panel" role="tabpanel" data-life-panel="rooms">
      <div className="life-section-title"><b>空教室速查</b><small>按我的课表 + 手动占用排除 · 本机计算</small></div>
      <div className="life-filter-row">
        <label className="life-field">星期
          <select aria-label="空教室星期" data-room-day value={roomWeekday} onChange={event => setRoomWeekday(Number(event.target.value))}>
            {WEEKDAY_LABELS.map((label, index) => <option key={label} value={index + 1}>周{label}</option>)}
          </select>
        </label>
        <label className="life-field">开始节次
          <select aria-label="空教室开始节次" data-room-start value={roomStart} onChange={event => setRoomStart(Number(event.target.value))}>
            {SLOT_OPTIONS.map(slot => <option key={slot} value={slot}>{slotTimeLabel(slot)}</option>)}
          </select>
        </label>
        <label className="life-field">结束节次
          <select aria-label="空教室结束节次" data-room-end value={roomEnd} onChange={event => setRoomEnd(Number(event.target.value))}>
            {SLOT_OPTIONS.map(slot => <option key={slot} value={slot}>{slotTimeLabel(slot)}</option>)}
          </select>
        </label>
      </div>
      <div className="life-section-title"><b>空闲结果</b><small data-free-count>空教室 {freeList.length} / {rooms.length} 间</small></div>
      {rooms.length === 0
        ? <p className="life-empty">还没有教室。先在下面添加你常去的教室（例如 一教 101），再按星期和节次筛。</p>
        : freeList.length === 0
          ? <p className="life-empty">这个时段没有空闲教室：可能被手动占用，或你的课表里正好有课。</p>
          : <div className="life-card-grid">
            {freeList.map(room => <article key={room.id} className="life-card" data-free-room={room.id}>
              <div className="life-card-head">
                <div><b>{room.building} {room.room}</b><small>{room.capacity ? `${room.capacity} 座` : '座位数未填'}{room.note ? ` · ${room.note}` : ''}</small></div>
                <button type="button" className="life-icon-button" aria-label={`删除教室 ${room.building} ${room.room}`} onClick={() => deleteRoom(room)}><X size={15} /></button>
              </div>
            </article>)}
          </div>}
      <details className="life-more">
        <summary>按我的课表排除了 {courses.length} 节课程；考试/全校占用看官方（企业微信 → 华中农大微校园 → 教育教学在线 → 空闲教室）</summary>
      </details>

      <form className="life-form" onSubmit={submitRoom}>
        <label className="life-field">教学楼
          <input aria-label="教学楼" value={roomBuilding} maxLength={40} placeholder="如 一教" onChange={event => setRoomBuilding(event.target.value)} />
        </label>
        <label className="life-field">教室号
          <input aria-label="教室" value={roomName} maxLength={40} placeholder="如 101" onChange={event => setRoomName(event.target.value)} />
        </label>
        <label className="life-field">座位数（可选）
          <input aria-label="座位数" value={roomCapacity} inputMode="numeric" maxLength={4} placeholder="如 60" onChange={event => setRoomCapacity(event.target.value)} />
        </label>
        <label className="life-field">备注（可选）
          <input aria-label="教室备注" value={roomNote} maxLength={60} placeholder="如 有插座 / 空调" onChange={event => setRoomNote(event.target.value)} />
        </label>
        <button type="submit" className="life-button life-button-primary life-form-submit" data-room-add><Plus size={15} />添加教室</button>
      </form>

      <div className="life-section-title"><b>手动占用</b><small>临时借教室 / 占座自己记</small></div>
      {rooms.length === 0
        ? <p className="life-empty">先添加教室，才能记占用。</p>
        : <form className="life-form" onSubmit={submitBlock}>
          <label className="life-field">教室
            <select aria-label="占用教室" value={blockRoomId} onChange={event => setBlockRoomId(event.target.value)}>
              {rooms.map(room => <option key={room.id} value={room.id}>{room.building} {room.room}</option>)}
            </select>
          </label>
          <label className="life-field">星期
            <select aria-label="占用星期" value={blockDay} onChange={event => setBlockDay(Number(event.target.value))}>
              {WEEKDAY_LABELS.map((label, index) => <option key={label} value={index + 1}>周{label}</option>)}
            </select>
          </label>
          <label className="life-field">开始节次
            <select aria-label="占用开始节次" value={blockStart} onChange={event => setBlockStart(Number(event.target.value))}>
              {SLOT_OPTIONS.map(slot => <option key={slot} value={slot}>{slot}</option>)}
            </select>
          </label>
          <label className="life-field">结束节次
            <select aria-label="占用结束节次" value={blockEnd} onChange={event => setBlockEnd(Number(event.target.value))}>
              {SLOT_OPTIONS.map(slot => <option key={slot} value={slot}>{slot}</option>)}
            </select>
          </label>
          <label className="life-field is-wide">备注（可选）
            <input aria-label="占用备注" value={blockNote} maxLength={60} placeholder="如 班会 / 实验" onChange={event => setBlockNote(event.target.value)} />
          </label>
          <button type="submit" className="life-button life-button-primary life-form-submit" data-room-block-add><Plus size={15} />记占用</button>
        </form>}
      {roomBlocks.length > 0 && <div className="life-list">
        {roomBlocks.map(block => {
          const room = rooms.find(item => item.id === block.roomId)
          return <div key={block.id} className="life-row" data-room-block={block.id}>
            <div><b>{room ? `${room.building} ${room.room}` : '已删教室'} · 周{WEEKDAY_LABELS[block.weekday - 1] || block.weekday} 第 {block.startSlot}–{block.endSlot} 节</b>
              {block.note && <small>{block.note}</small>}
            </div>
            <button type="button" className="life-icon-button" aria-label="删除占用" onClick={() => deleteBlock(block.id)}><Trash2 size={15} /></button>
          </div>
        })}
      </div>}
      <p className="life-foot">空教室结果是「你清单里的教室」减去「我的课表」和「手动占用」，不是全校实时空闲教室；全校数据以学校官方查询为准。</p>
    </div>}

    {tab === 'laundry' && <div className="life-panel" role="tabpanel" data-life-panel="laundry">
      <div className="life-section-title"><b>洗衣房看板</b><small>本机手动维护 · 不连洗衣机</small></div>
      <form className="life-form" onSubmit={submitLaundry}>
        <label className="life-field">洗衣房位置
          <input aria-label="洗衣房位置" value={laundryArea} maxLength={30} placeholder="如 荟园 3 栋" onChange={event => setLaundryArea(event.target.value)} />
        </label>
        <label className="life-field">机器编号
          <input aria-label="机器编号" value={laundryName} maxLength={30} placeholder="如 1 号机" onChange={event => setLaundryName(event.target.value)} />
        </label>
        <label className="life-field">洗涤时长
          <select aria-label="洗涤时长" value={laundryDuration} onChange={event => setLaundryDuration(event.target.value)}>
            {LAUNDRY_DURATIONS.map(minute => <option key={minute} value={minute}>{minute} 分钟</option>)}
          </select>
        </label>
        <button type="submit" className="life-button life-button-primary life-form-submit" data-laundry-add><Plus size={15} />添加机器</button>
      </form>
      {sortedLaundry.length === 0
        ? <p className="life-empty">看板还是空的。记下常去的洗衣机，洗的时候点「开始洗」，到点会显示待取衣。</p>
        : <div className="life-card-grid">
          {sortedLaundry.map(machine => {
            const status = laundryStatus(machine, now)
            const minutes = laundryMinutesLeft(machine, now)
            return <article key={machine.id} className={`life-card is-${status}`} data-laundry-id={machine.id} data-laundry-status={status}>
              <div className="life-card-head">
                <div>
                  <b>{machine.area} · {machine.name}</b>
                  <small>{status === 'washing' ? `使用中 · 剩 ${minutes} 分钟（${machine.durationMin} 分钟）` : status === 'done' ? `待取衣 · ${machine.durationMin} 分钟已洗完` : status === 'broken' ? '故障 / 暂停使用' : `空闲 · 默认 ${machine.durationMin} 分钟`}</small>
                </div>
                <span className={`life-chip is-${status}`}>{LAUNDRY_LABELS[status] || status}</span>
              </div>
              <div className="life-actions">
                {status === 'free' && <button type="button" className="life-button life-button-primary life-mini" data-laundry-start onClick={() => startWash(machine)}>开始洗</button>}
                {(status === 'washing' || status === 'done') && <button type="button" className="life-button life-button-primary life-mini" data-laundry-finish onClick={() => finishWash(machine)}>{status === 'done' ? '已收衣' : '洗完了'}</button>}
                {status !== 'broken'
                  ? <button type="button" className="life-button life-mini" data-laundry-broken onClick={() => toggleBroken(machine)}>报故障</button>
                  : <button type="button" className="life-button life-mini" data-laundry-recover onClick={() => toggleBroken(machine)}>恢复空闲</button>}
                <button type="button" className="life-icon-button" aria-label={`移除 ${machine.area} ${machine.name}`} onClick={() => deleteMachine(machine)}><X size={15} /></button>
              </div>
            </article>
          })}
        </div>}
      <p className="life-foot">洗衣房状态要自己手动点，不会自动读 U净 / 胖乖 / 完美校园等实时设备数据；付款和启动仍在官方小程序/App 里完成。</p>
    </div>}

    {tab === 'shower' && <div className="life-panel" role="tabpanel" data-life-panel="shower">
      {showerActive && <div className="life-active" data-shower-active>
        <div>
          <b>正在洗浴 · {showerActive.area} {showerActive.name}</b>
          <small data-shower-timer>已用 {formatHms((now - showerActive.startedAt) / 1000)}</small>
        </div>
        <button type="button" className="life-button life-button-primary life-mini" data-shower-stop onClick={endShower}><Check size={15} />结束并记录</button>
      </div>}
      <div className="life-section-title"><b>浴室 / 洗浴</b><small data-shower-total>今日已洗 {formatShowerTotal(showerTodaySec)}</small></div>
      <form className="life-form" onSubmit={submitShower}>
        <label className="life-field">浴室楼栋
          <input aria-label="浴室楼栋" value={showerArea} maxLength={30} placeholder="如 荟园 3 栋" onChange={event => setShowerArea(event.target.value)} />
        </label>
        <label className="life-field">淋浴位 / 水控编号
          <input aria-label="淋浴位编号" value={showerName} maxLength={30} placeholder="如 2 楼 5 号" onChange={event => setShowerName(event.target.value)} />
        </label>
        <label className="life-field">开放时间（可选）
          <input aria-label="浴室开放时间" value={showerHours} maxLength={40} placeholder="如 17:00-23:00" onChange={event => setShowerHours(event.target.value)} />
        </label>
        <button type="submit" className="life-button life-button-primary life-form-submit" data-shower-add><Plus size={15} />添加淋浴位</button>
      </form>
      {sortedSpots.length === 0
        ? <p className="life-empty">还没有淋浴位。记下常去的浴室和淋浴位，开始洗时点一下就能计时。</p>
        : <div className="life-card-grid">
          {sortedSpots.map(spot => {
            const isActive = showerActive?.spotId === spot.id
            const status = isActive ? 'using' : spot.status
            const label = status === 'using' ? '使用中' : status === 'broken' ? '故障' : '空闲'
            return <article key={spot.id} className={`life-card is-${status}`} data-shower-spot={spot.id} data-shower-status={status}>
              <div className="life-card-head">
                <div>
                  <b>{spot.area} · {spot.name}</b>
                  <small>{spot.openHours ? `开放 ${spot.openHours}` : '开放时间未填'}</small>
                </div>
                <span className={`life-chip is-${status}`}>{label}</span>
              </div>
              <div className="life-actions">
                {status === 'free' && <button type="button" className="life-button life-button-primary life-mini" data-shower-start disabled={Boolean(showerActive)} onClick={() => beginShower(spot)}>开始洗浴</button>}
                {status !== 'using' && <button type="button" className="life-button life-mini" data-shower-broken onClick={() => toggleShowerBroken(spot)}>{status === 'broken' ? '恢复空闲' : '报故障'}</button>}
                {status !== 'using' && <button type="button" className="life-icon-button" aria-label={`移除 ${spot.area} ${spot.name}`} onClick={() => deleteShowerSpot(spot)}><X size={15} /></button>}
              </div>
            </article>
          })}
        </div>}
      {showerSessions.length > 0 && <>
        <div className="life-section-title"><b>最近洗浴记录</b><small>只存本机</small></div>
        <div className="life-list">
          {showerSessions.slice(-5).reverse().map(session => <div key={session.id} className="life-row" data-shower-log={session.id}>
            <div><b>{session.area} {session.name}</b><small>{todayYmd(new Date(session.startedAt))} · {formatHms(session.durationSec)}</small></div>
            <span className="life-chip">{formatShowerTotal(session.durationSec)}</span>
          </div>)}
        </div>
      </>}
      <p className="life-foot">浴室占用和计时是本机手动看板，不连水控、不读取一卡通余额；热水开关和扣费仍在学校水控设备上完成。</p>
    </div>}

    {tab === 'seat' && <div className="life-panel" role="tabpanel" data-life-panel="seat">
      <div className="life-section-title"><b>图书馆座位预约</b><small>本机记预约 + 官方入口</small></div>
      <div className="life-inline-actions">
        <button type="button" className="life-button life-button-primary life-mini" data-seat-official onClick={openSeatOfficial}><ExternalLink size={15} />打开图书馆预约</button>
        <small>选座、签到和违约规则在官方系统里完成</small>
      </div>
      <form className="life-form" onSubmit={submitSeat}>
        <label className="life-field is-wide">场馆
          <input aria-label="预约场馆" value={seatLibrary} maxLength={30} onChange={event => setSeatLibrary(event.target.value)} />
        </label>
        <label className="life-field">区域 / 楼层
          <input aria-label="座位区域" value={seatArea} maxLength={30} placeholder="如 四楼自习区" onChange={event => setSeatArea(event.target.value)} />
        </label>
        <label className="life-field">座位号
          <input aria-label="座位号" value={seatNo} maxLength={30} placeholder="如 A12" onChange={event => setSeatNo(event.target.value)} />
        </label>
        <label className="life-field">日期
          <input type="date" aria-label="预约日期" value={seatDate} onChange={event => setSeatDate(event.target.value)} />
        </label>
        <label className="life-field">开始时间
          <input type="time" aria-label="预约开始时间" value={seatStart} onChange={event => setSeatStart(event.target.value)} />
        </label>
        <label className="life-field">结束时间
          <input type="time" aria-label="预约结束时间" value={seatEnd} onChange={event => setSeatEnd(event.target.value)} />
        </label>
        <label className="life-field">备注（可选）
          <input aria-label="预约备注" value={seatNote} maxLength={60} placeholder="如 靠窗 / 带电脑" onChange={event => setSeatNote(event.target.value)} />
        </label>
        <button type="submit" className="life-button life-button-primary life-form-submit" data-seat-add><Plus size={15} />记下预约</button>
      </form>
      {sortedSeatBookings.length === 0
        ? <p className="life-empty">还没有预约备忘。在图书馆系统约好后记一条，到点不容易忘。</p>
        : <div className="life-card-grid">
          {sortedSeatBookings.map(booking => {
            const active = booking.status === 'reserved' || booking.status === 'checked'
            return <article key={booking.id} className={`life-card is-${booking.status}`} data-seat-booking={booking.id}>
              <div className="life-card-head">
                <div>
                  <b>{booking.area ? `${booking.area} · ` : ''}{booking.seat}</b>
                  <small>{booking.library} · {booking.date} {booking.startTime}–{booking.endTime}{booking.note ? ` · ${booking.note}` : ''}</small>
                </div>
                <span className={`life-chip is-${booking.status}`}>{seatStatusLabel(booking, today)}</span>
              </div>
              {active && <div className="life-actions">
                {booking.status === 'reserved' && <button type="button" className="life-button life-button-primary life-mini" data-seat-checkin onClick={() => changeSeatStatus(booking, 'checked')}>已签到</button>}
                <button type="button" className="life-button life-mini" data-seat-done onClick={() => changeSeatStatus(booking, 'done')}>已完成</button>
                {booking.status === 'reserved' && <button type="button" className="life-button life-mini" data-seat-cancel onClick={() => changeSeatStatus(booking, 'cancelled')}>取消</button>}
              </div>}
              <div className="life-actions">
                <button type="button" className="life-icon-button" aria-label={`删除预约 ${booking.date} ${booking.seat}`} onClick={() => deleteBooking(booking)}><Trash2 size={15} /></button>
              </div>
            </article>
          })}
        </div>}
      <p className="life-foot">资料哭不登录图书馆账号、不抓座位图，也不自动预约；这里只是把约好的时间地点记在本机。</p>
    </div>}

    {tab === 'kaoyan' && <div className="life-panel" role="tabpanel" data-life-panel="kaoyan">
      <div className="life-card life-kaoyan-hero">
        <div className="life-card-head">
          <div>
            <b>考研初试倒计时</b>
            <small>默认按 {KAOYAN_DEFAULT_DATE} 预估，具体以研招网和学校通知为准</small>
          </div>
          <Clock size={20} />
        </div>
        <div className="life-kaoyan-days" data-kaoyan-countdown>{kaoyanDaysLabel(kaoyan.targetDate, today)}</div>
        <div className="life-filter-row">
          <label className="life-field">初试日期
            <input type="date" aria-label="考研初试日期" data-kaoyan-date value={kaoyan.targetDate} onChange={event => changeKaoyanDate(event.target.value)} />
          </label>
          <button type="button" className="life-button life-button-primary life-kaoyan-add" data-kaoyan-countdown-add onClick={() => void addKaoyanCountdown()}>加入倒数日</button>
        </div>
      </div>
      <div className="life-inline-actions">
        <button type="button" className="life-button life-mini" data-kaoyan-link="yz" onClick={() => openKaoyanLink('https://yz.chsi.com.cn/', '中国研究生招生信息网')}><ExternalLink size={15} />研招网</button>
        <button type="button" className="life-button life-mini" data-kaoyan-link="yjs" onClick={() => openKaoyanLink('https://yjs.hzau.edu.cn/', '华中农业大学研究生院')}><ExternalLink size={15} />华农研究生院</button>
      </div>

      <div className="life-section-title"><b>意向院校</b><small>本机收藏 · 不抓招生目录</small></div>
      <form className="life-form" onSubmit={submitKaoyanSchool}>
        <label className="life-field">院校
          <input aria-label="考研院校" value={kySchool} maxLength={40} placeholder="如 华中农业大学" onChange={event => setKySchool(event.target.value)} />
        </label>
        <label className="life-field">专业
          <input aria-label="考研专业" value={kyMajor} maxLength={40} placeholder="如 水产" onChange={event => setKyMajor(event.target.value)} />
        </label>
        <label className="life-field is-wide">考试科目
          <input aria-label="考研考试科目" value={kySubjects} maxLength={80} placeholder="如 政治 / 英语一 / 专业课" onChange={event => setKySubjects(event.target.value)} />
        </label>
        <label className="life-field">复试线 / 目标分
          <input aria-label="考研分数线" value={kyScoreLine} maxLength={40} placeholder="如 300" onChange={event => setKyScoreLine(event.target.value)} />
        </label>
        <label className="life-field">备注
          <input aria-label="考研备注" value={kyNote} maxLength={80} placeholder="招生人数 / 参考书" onChange={event => setKyNote(event.target.value)} />
        </label>
        <button type="submit" className="life-button life-button-primary life-form-submit" data-kaoyan-add><Plus size={15} />添加意向</button>
      </form>
      {kaoyan.schools.length === 0
        ? <p className="life-empty">还没有意向院校。把想考的学校和专业记下来，初试日期可以一键加入校历倒数日。</p>
        : <div className="life-card-grid">
          {kaoyan.schools.map(item => <article key={item.id} className="life-card" data-kaoyan-school={item.id}>
            <div className="life-card-head">
              <div>
                <b>{item.school}{item.major ? ` · ${item.major}` : ''}</b>
                <small>{item.subjects || '考试科目未填'}{item.scoreLine ? ` · 分数线 ${item.scoreLine}` : ''}{item.note ? ` · ${item.note}` : ''}</small>
              </div>
              <button type="button" className="life-icon-button" aria-label={`删除意向 ${item.school}`} onClick={() => deleteKaoyanSchool(item)}><X size={15} /></button>
            </div>
          </article>)}
        </div>}
      <p className="life-foot">招生目录、报名时间和分数线以研招网及目标院校研究生院最新公告为准；资料哭只做本机倒计时和意向备忘。</p>
    </div>}
  </section>
}