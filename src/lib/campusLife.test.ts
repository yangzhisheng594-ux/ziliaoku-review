import { describe, expect, it } from 'vitest'
import {
  addRoom, addRoomBlock, freeRooms, normalizeRoomText, removeRoom, roomOccupiedByCourse, sanitizeRoomBlocks, sanitizeRooms,
} from './emptyRooms'
import {
  addLaundryMachine, finishLaundry, laundryMinutesLeft, laundryStatus, sanitizeLaundry, setLaundryBroken, startLaundry,
} from './laundry'
import {
  addShowerSpot, sanitizeShowerActive, sanitizeShowerSessions, showerTodayTotalSec, startShower, stopShower,
} from './shower'
import {
  addSeatBooking, sanitizeSeatBookings, seatStatusLabel, setSeatStatus, sortSeatBookings,
} from './seatBookings'
import {
  addKaoyanSchool, kaoyanDaysLabel, removeKaoyanSchool, sanitizeKaoyan, setKaoyanDate,
} from './kaoyan'

const NOW = new Date(2026, 11, 21, 10, 0, 0).getTime()

describe('空教室（A13 离线版）', () => {
  it('教室归一、去重、容量校验', () => {
    expect(normalizeRoomText(' 一教　１０１-Ａ ')).toBe('一教101-A')
    const one = addRoom([], { building: '一教', room: '101', capacity: '60' }, NOW)
    expect(one.ok).toBe(true)
    if (!one.ok) return
    expect(one.room).toMatchObject({ building: '一教', room: '101', capacity: 60 })
    expect(addRoom(one.items, { building: ' 一教 ', room: ' 101 ' }, NOW)).toEqual({ ok: false, error: '这间教室已经在清单里了' })
    expect(addRoom([], { building: '', room: '101' }, NOW).ok).toBe(false)
    expect(addRoom([], { building: '一教', room: '101', capacity: '0' }, NOW).ok).toBe(false)
  })

  it('排除我的课表占用与手动占用，按楼栋/教室排序', () => {
    const rooms = [
      { id: 'r1', building: '一教', room: '101', capacity: null, note: '', createdAt: NOW },
      { id: 'r2', building: '一教', room: '102', capacity: null, note: '', createdAt: NOW },
      { id: 'r3', building: '二教', room: '203', capacity: null, note: '', createdAt: NOW },
    ]
    const blocked = addRoomBlock([], rooms, { roomId: 'r2', weekday: 1, startSlot: 1, endSlot: 2 }, NOW)
    expect(blocked.ok).toBe(true)
    if (!blocked.ok) return
    const courses = [{ weekday: 1, startSlot: 1, endSlot: 2, room: '一教101' }]
    expect(roomOccupiedByCourse(courses[0], rooms[0])).toBe(true)
    expect(roomOccupiedByCourse(courses[0], rooms[1])).toBe(false)
    expect(freeRooms(rooms, blocked.items, courses, 1, 1, 2).map(room => room.id)).toEqual(['r3'])
    expect(freeRooms(rooms, blocked.items, courses, 2, 1, 2).map(room => room.id)).toEqual(['r3', 'r1', 'r2'])
    expect(freeRooms(rooms, blocked.items, courses, 9, 1, 2)).toEqual([])
  })

  it('清洗坏数据', () => {
    expect(sanitizeRooms([{ id: 'a', building: '一教', room: '101', createdAt: 1 }, { id: 'b', building: '', room: '1' }])).toHaveLength(1)
    expect(sanitizeRoomBlocks([{ id: 'b1', roomId: 'r1', weekday: 1, startSlot: 3, endSlot: 1, createdAt: 1 }, { id: 'b2', roomId: 'r1', weekday: 8, startSlot: 1, endSlot: 2 }])).toEqual([
      expect.objectContaining({ id: 'b1', startSlot: 1, endSlot: 3 }),
    ])
    expect(removeRoom([{ id: 'r1', building: '一教', room: '101', capacity: null, note: '', createdAt: 1 }], 'r1')).toEqual([])
  })
})

describe('洗衣房看板（D4 离线版）', () => {
  it('新增/去重/校验', () => {
    const one = addLaundryMachine([], { area: '荟园3栋', name: '1号机', durationMin: 40 }, NOW)
    expect(one.ok).toBe(true)
    if (!one.ok) return
    expect(one.machine).toMatchObject({ status: 'free', durationMin: 40 })
    expect(addLaundryMachine(one.items, { area: '荟园3栋', name: '1号机' }, NOW).ok).toBe(false)
    expect(addLaundryMachine([], { area: '', name: '1' }, NOW).ok).toBe(false)
    expect(addLaundryMachine([], { area: 'a', name: 'b', durationMin: 999 }, NOW).ok).toBe(false)
  })

  it('开始、剩余时间、超时待取、收衣、故障', () => {
    const added = addLaundryMachine([], { area: '荟园3栋', name: '1号机', durationMin: 30 }, NOW)
    if (!added.ok) return
    const started = startLaundry(added.items, added.machine.id, NOW)
    expect(laundryStatus(started[0], NOW + 60_000)).toBe('washing')
    expect(laundryMinutesLeft(started[0], NOW + 60_000)).toBe(29)
    expect(laundryStatus(started[0], NOW + 30 * 60_000)).toBe('done')
    expect(laundryMinutesLeft(started[0], NOW + 30 * 60_000)).toBe(0)
    expect(finishLaundry(started, added.machine.id)[0]).toMatchObject({ status: 'free' })
    expect(finishLaundry(started, added.machine.id)[0].startedAt).toBeUndefined()
    expect(setLaundryBroken(started, added.machine.id, true)[0]).toMatchObject({ status: 'broken' })
    expect(setLaundryBroken(setLaundryBroken(started, added.machine.id, true), added.machine.id, false)[0].status).toBe('free')
  })

  it('清洗坏数据', () => {
    expect(sanitizeLaundry([
      { id: 'm1', area: 'a', name: '1', durationMin: 30, status: 'washing', startedAt: 10, createdAt: 1 },
      { id: 'm2', area: 'a', name: '2', durationMin: 5, status: 'free', createdAt: 1 },
      { id: 'm3', area: 'a', name: '3', durationMin: 30, status: 'weird', createdAt: 1 },
    ])).toEqual([expect.objectContaining({ id: 'm1', startedAt: 10 })])
  })
})

describe('浴室 / 洗浴（D5 离线版）', () => {
  it('淋浴位新增、开始计时、结束写记录', () => {
    const added = addShowerSpot([], { area: '荟园3栋', name: '2楼5号', openHours: '17:00-23:00' }, NOW)
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(addShowerSpot(added.items, { area: '荟园3栋', name: '2楼5号' }, NOW).ok).toBe(false)
    const started = startShower(added.items, added.spot.id, NOW)
    expect(started.ok).toBe(true)
    if (!started.ok) return
    expect(started.spots[0].status).toBe('using')
    expect(startShower(started.spots, added.spot.id, NOW + 1000).ok).toBe(false)
    const stopped = stopShower(started.spots, started.active, NOW + 10 * 60_000)
    expect(stopped.spots[0].status).toBe('free')
    expect(stopped.session).toMatchObject({ spotId: added.spot.id, durationSec: 600 })
    expect(showerTodayTotalSec([stopped.session], '2026-12-21')).toBe(600)
    expect(showerTodayTotalSec([stopped.session], '2026-12-22')).toBe(0)
  })

  it('故障位不能开始；清洗坏数据', () => {
    expect(startShower([{ id: 's1', area: 'a', name: '1', openHours: '', status: 'broken', createdAt: 1 }], 's1', NOW)).toEqual({ ok: false, error: '这个淋浴位标记为故障，先恢复空闲再开始' })
    expect(sanitizeShowerSessions([{ id: 'x', startedAt: 10_000, endedAt: 5_000 }, { id: 'y', startedAt: 10_000, endedAt: 70_000 }])).toEqual([
      expect.objectContaining({ id: 'y', durationSec: 60 }),
    ])
    expect(sanitizeShowerActive({ spotId: 's1', startedAt: NOW })).toMatchObject({ spotId: 's1' })
    expect(sanitizeShowerActive({ spotId: '', startedAt: NOW })).toBeNull()
  })
})

describe('图书馆座位预约备忘（D3 离线版）', () => {
  it('新增校验、状态流转、排序与标签', () => {
    const added = addSeatBooking([], { area: '四楼', seat: 'A12', date: '2026-12-22', startTime: '09:00', endTime: '12:00' }, NOW)
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(added.booking).toMatchObject({ library: '华中农业大学图书馆', status: 'reserved', seat: 'A12' })
    expect(addSeatBooking([], { area: '', seat: '', date: '2026-12-22', startTime: '09:00', endTime: '08:00' }, NOW).ok).toBe(false)
    expect(addSeatBooking([], { area: '', seat: '', date: '2026-12-22', startTime: '9:00', endTime: '12:00' }, NOW).ok).toBe(false)
    const later = addSeatBooking(added.items, { area: '三楼', seat: 'B2', date: '2026-12-23', startTime: '14:00', endTime: '17:00' }, NOW + 1)
    if (!later.ok) return
    const past = addSeatBooking(later.items, { area: '三楼', seat: 'C3', date: '2026-12-20', startTime: '14:00', endTime: '17:00' }, NOW + 2)
    if (!past.ok) return
    expect(sortSeatBookings(past.items, '2026-12-21').map(item => item.seat)).toEqual(['A12', 'B2', 'C3'])
    expect(seatStatusLabel(added.booking, '2026-12-21')).toBe('明天')
    const checked = setSeatStatus(past.items, added.booking.id, 'checked').find(item => item.id === added.booking.id)
const done = setSeatStatus(past.items, added.booking.id, 'done').find(item => item.id === added.booking.id)
    expect(checked && seatStatusLabel(checked, '2026-12-21')).toBe('已签到')
    expect(done && seatStatusLabel(done, '2026-12-21')).toBe('已完成')
  })

  it('清洗坏数据', () => {
    expect(sanitizeSeatBookings([
      { id: 's1', library: '', area: '', seat: '', date: '2026-12-22', startTime: '09:00', endTime: '10:00', status: 'reserved', note: '', createdAt: 1 },
      { id: 'bad', date: '2026-02-30', startTime: '09:00', endTime: '10:00', status: 'reserved' },
    ])).toEqual([expect.objectContaining({ id: 's1', library: '华中农业大学图书馆', seat: '待定' })])
  })
})

describe('考研（B6 离线版）', () => {
  it('倒计时、目标日期校验、意向院校增删', () => {
    expect(kaoyanDaysLabel('2027-12-18', '2026-12-21')).toBe('还有 362 天')
    expect(kaoyanDaysLabel('', '2026-12-21')).toBe('还没定初试日期')
    expect(() => setKaoyanDate({ targetDate: '', schools: [] }, '2027-02-30')).toThrow('日期格式应为 YYYY-MM-DD')
    const state = setKaoyanDate({ targetDate: '', schools: [] }, '2027-12-18')
    const added = addKaoyanSchool(state, { school: '华中农业大学', major: '水产', subjects: '政治/英语/专业课', scoreLine: '300' }, NOW)
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(added.state.schools).toHaveLength(1)
    expect(addKaoyanSchool(added.state, { school: '华中农业大学', major: '水产' }, NOW).ok).toBe(false)
    expect(removeKaoyanSchool(added.state, added.item.id).schools).toEqual([])
  })

  it('清洗坏数据', () => {
    expect(sanitizeKaoyan({ targetDate: 'bad', schools: [{ id: 'k1', school: 'A' }, { id: 'k1', school: 'B' }, { id: 'k2', school: '', major: '' }] })).toEqual({
      targetDate: '',
      schools: [expect.objectContaining({ id: 'k1', school: 'A' })],
    })
  })
})