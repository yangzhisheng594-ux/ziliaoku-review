import { describe, expect, it } from 'vitest'
import {
  CAMPUS_BUILDINGS, CAMPUS_GREENS, CAMPUS_OUTLINE, CAMPUS_PIXEL_BUILDINGS, CAMPUS_PIXEL_TERRAIN, CAMPUS_PLACE_SHAPES,
  CAMPUS_PLACES, CAMPUS_ROADS, CAMPUS_SPORTS, CAMPUS_WATERS, FULL_MAP_VIEW, MAP_ATTRIBUTION, MAP_CATEGORIES, MAP_H,
  MAP_W, PIXEL_COLS, PIXEL_GRID, PIXEL_ROWS, clampMapView, declutterScreenPoints, filterCampusPlaces, layoutMapLabels,
  layoutMarkerLabels, mapPointToScreen, mapZoomLevel, pinchMapView, projectMapPoint, sanitizeMapFavorites, screenPointToMap, toggleMapFavorite,
  zoomMapView,
} from './campusMap'

describe('校园地图（华农真实几何 2D / 3D / 像素）', () => {
  it('地点数据完整、id 唯一、坐标在真实画布内、分类合法', () => {
    expect(CAMPUS_PLACES.length).toBeGreaterThanOrEqual(54)
    expect(new Set(CAMPUS_PLACES.map(place => place.id)).size).toBe(CAMPUS_PLACES.length)
    for (const place of CAMPUS_PLACES) {
      expect(MAP_CATEGORIES).toContain(place.category)
      expect(place.name.length).toBeGreaterThan(0)
      expect(place.short.length).toBe(1)
      expect(place.x).toBeGreaterThanOrEqual(0)
      expect(place.x).toBeLessThanOrEqual(MAP_W)
      expect(place.y).toBeGreaterThanOrEqual(0)
      expect(place.y).toBeLessThanOrEqual(MAP_H)
      expect(place.w).toBeGreaterThan(0)
      expect(place.h).toBeGreaterThan(0)
      expect(place.height).toBeGreaterThan(0)
      expect(place.tier === 1 || place.tier === 2).toBe(true)
    }
    expect(CAMPUS_PLACES.some(place => place.id === 'library' && place.name === '图书馆')).toBe(true)
    expect(CAMPUS_PLACES.some(place => place.id === 'taoyuan' && place.name === '桃园食堂')).toBe(true)
    expect(CAMPUS_PLACES.some(place => place.id === 'west-gate' && place.name === '西大门')).toBe(true)
    // 地图简称：只改展示名，不改 id/坐标
    for (const [id, name] of [['teach-3', '三教'], ['huiyuan-dorm', '荟园'], ['boyuan-dorm', '博园'], ['field-1', '西运'], ['field-2', '东运'], ['cainiao', '菜鸟驿站']]) {
      expect(CAMPUS_PLACES.find(place => place.id === id)?.name).toBe(name)
    }
    // 对照学校充电桩页实测坐标补上的片区：博园/南苑/宝积苑/步行街
    for (const id of ['boyuan-dorm', 'nanyuan-dorm', 'baoji-dorm', 'walking-street']) {
      const place = CAMPUS_PLACES.find(item => item.id === id)
      expect(place).toBeTruthy()
      expect(place!.x).toBeGreaterThan(250)
    }
    expect(CAMPUS_PLACES.filter(place => place.category === '食堂').length).toBeGreaterThanOrEqual(5)
    expect(CAMPUS_PLACES.some(place => place.category === '宿舍')).toBe(true)
  })

  it('OSM 真实几何已离线内置：建筑/道路/水体/绿地/边界数量与坐标合法', () => {
    expect(MAP_ATTRIBUTION).toContain('OpenStreetMap')
    expect(MAP_W).toBe(1000)
    expect(MAP_H).toBe(688)
    expect(CAMPUS_OUTLINE.length).toBeGreaterThanOrEqual(50)
    expect(CAMPUS_BUILDINGS.length).toBeGreaterThanOrEqual(400)
    expect(CAMPUS_ROADS.length).toBeGreaterThanOrEqual(300)
    expect(CAMPUS_WATERS.length).toBeGreaterThanOrEqual(20)
    expect(CAMPUS_GREENS.length).toBeGreaterThanOrEqual(20)
    expect(CAMPUS_SPORTS.length).toBeGreaterThanOrEqual(20)
    for (const building of CAMPUS_BUILDINGS) {
      expect(building.ring.length).toBeGreaterThanOrEqual(3)
      expect(building.height).toBeGreaterThan(0)
      for (const [x, y] of building.ring) {
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(MAP_W)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThanOrEqual(MAP_H)
      }
    }
    const libraryBuilding = CAMPUS_BUILDINGS.find(building => building.name === '图书馆')
    expect(libraryBuilding).toBeTruthy()
    const library = CAMPUS_PLACES.find(place => place.id === 'library')
    expect(library?.buildingRef).toContain('w98842746')
    expect(CAMPUS_PLACE_SHAPES.library?.length).toBeGreaterThan(0)
  })

  it('像素栅格：125×86 格、8 单位一格，含地形与建筑层高', () => {
    expect(PIXEL_GRID).toBe(8)
    expect(PIXEL_COLS).toBe(125)
    expect(PIXEL_ROWS).toBe(86)
    expect(CAMPUS_PIXEL_TERRAIN).toHaveLength(PIXEL_ROWS)
    expect(CAMPUS_PIXEL_BUILDINGS).toHaveLength(PIXEL_ROWS)
    for (const row of CAMPUS_PIXEL_TERRAIN) expect(row.length).toBe(PIXEL_COLS)
    for (const row of CAMPUS_PIXEL_BUILDINGS) expect(row.length).toBe(PIXEL_COLS)
    const terrain = CAMPUS_PIXEL_TERRAIN.join('')
    expect(terrain).toContain('w')
    expect(terrain).toContain('g')
    expect(terrain).toContain('R')
    const buildingCells = CAMPUS_PIXEL_BUILDINGS.join('').split('').filter(ch => ch !== '0').length
    expect(buildingCells).toBeGreaterThan(1200)
    expect(projectMapPoint(11, 13, 'pixel')).toEqual({ x: 8, y: 16 })
    expect(projectMapPoint(11, 13, '2d')).toEqual({ x: 11, y: 13 })
  })

  it('搜索与分类/收藏筛选', () => {
    const byLib = filterCampusPlaces(CAMPUS_PLACES, { query: '图书馆' }).map(place => place.id)
    expect(byLib[0]).toBe('library')
    expect(filterCampusPlaces(CAMPUS_PLACES, { query: '座位预约' }).map(place => place.id)).toContain('library')
    expect(filterCampusPlaces(CAMPUS_PLACES, { query: '博园' }).map(place => place.id)).toContain('boyuan-dorm')
    const canteens = filterCampusPlaces(CAMPUS_PLACES, { category: '食堂' })
    expect(canteens.length).toBeGreaterThanOrEqual(5)
    expect(canteens.every(place => place.category === '食堂')).toBe(true)
    expect(filterCampusPlaces(CAMPUS_PLACES, { favoritesOnly: true, favorites: ['library'] }).map(place => place.id)).toEqual(['library'])
    expect(filterCampusPlaces(CAMPUS_PLACES, { category: '食堂', query: '桃园' }).map(place => place.id)).toEqual(['taoyuan'])
    expect(filterCampusPlaces(CAMPUS_PLACES, { query: '菜鸟驿站' }).map(place => place.id)).toContain('cainiao')
  })

  it('双指捏合：锚点不漂移、可放大缩小、视口始终合法', () => {
    const size = { w: 360, h: 360 * MAP_H / MAP_W }
    const startView = FULL_MAP_VIEW
    const startFinger = { x: 120, y: 90 }
    const anchorMap = screenPointToMap(startView, size, startFinger.x, startFinger.y)
    const next = pinchMapView(startView, startFinger, { x: 150, y: 100 }, 100, 220, size)
    expect(mapZoomLevel(next)).toBeCloseTo(2.2, 4)
    const anchorAfter = screenPointToMap(next, size, 150, 100)
    expect(anchorAfter.x).toBeCloseTo(anchorMap.x, 3)
    expect(anchorAfter.y).toBeCloseTo(anchorMap.y, 3)
    const zoomed = clampMapView({ x: 100, y: 80, w: 300, h: 300 * MAP_H / MAP_W })
    const back = pinchMapView(zoomed, startFinger, startFinger, 200, 20, size)
    expect(mapZoomLevel(back)).toBeCloseTo(1, 4)
    expect(back.w).toBe(FULL_MAP_VIEW.w)
    const zoomBtn = zoomMapView(zoomed, 2)
    expect(zoomBtn.w).toBeLessThan(zoomed.w)
    expect(mapPointToScreen(zoomed, size, 250, 200).x).toBeGreaterThan(0)
  })

  it('标注固定字号 + 屏幕空间避让：重叠藏低优先级，放大后两个都露出', () => {
    const size = { w: 360, h: 248 }
    const view = { x: 0, y: 0, w: 1000, h: 1000 * MAP_H / MAP_W }
    const candidates = [
      { id: 'a', text: '图书馆', x: 500, y: 340, priority: 1, kind: 'place' as const, anchor: 'above' as const },
      { id: 'b', text: '第三教学楼', x: 575, y: 340, priority: 2, kind: 'place' as const, anchor: 'above' as const },
      { id: 'c', text: '西大门', x: 40, y: 200, priority: 9, kind: 'place' as const, anchor: 'above' as const },
    ]
    const full = layoutMapLabels(candidates, view, size, { fontSize: 11, maxVisible: 10 })
    expect(full.map(label => label.id)).toContain('a')
    expect(full.map(label => label.id)).toContain('c')
    expect(full.map(label => label.id)).not.toContain('b')
    for (const a of full) for (const b of full) {
      if (a === b) continue
      const overlap = a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top
      expect(overlap).toBe(false)
    }
    const zoomed = zoomMapView(view, 3, 500, 340)
    const zoomedLabels = layoutMapLabels(candidates, zoomed, size, { fontSize: 11, maxVisible: 10 })
    expect(zoomedLabels.map(label => label.id)).toEqual(expect.arrayContaining(['a', 'b']))
    const forced = layoutMapLabels(candidates, view, size, { fontSize: 11, maxVisible: 1 })
    expect(forced).toHaveLength(1)
    expect(forced[0].width).toBeLessThanOrEqual(96)
  })

  it('标记点避让：选中强制保留，重叠时保高优先级', () => {
    const kept = declutterScreenPoints([
      { id: 'low', x: 100, y: 100, priority: 20 },
      { id: 'high', x: 105, y: 102, priority: 10 },
      { id: 'forced', x: 106, y: 103, priority: 30, force: true },
      { id: 'far', x: 200, y: 140, priority: 30 },
    ], 18)
    expect(kept).toContain('forced')
    expect(kept).toContain('far')
    expect(kept).not.toContain('low')
    expect(kept).not.toContain('high')
    const noForce = declutterScreenPoints([
      { id: 'low', x: 100, y: 100, priority: 20 },
      { id: 'high', x: 105, y: 102, priority: 10 },
    ], 18)
    expect(noForce).toEqual(['high'])
  })

  it('标记与标签成对布局：1:1 对应、标签不压别的标记、选中强制显示、放不下就成对跳过', () => {
    const size = { w: 334, h: 230 }
    const items = [
      { id: 'lib', name: '图书馆', sx: 170, sy: 120, priority: 11 },
      { id: 'main', name: '行政楼（主楼）', sx: 174, sy: 118, priority: 13 },
      { id: 'gate', name: '西大门', sx: 33, sy: 92, priority: 12 },
      { id: 'lake', name: '青年湖', sx: 180, sy: 122, priority: 18, force: true },
      { id: 'far', name: '第三运动场', sx: 252, sy: 160, priority: 15 },
    ]
    const placed = layoutMarkerLabels(items, size, { minDistance: 24, maxCount: 10, maxWidth: 104 })
    expect(placed.pins.length).toBe(placed.labels.length)
    expect(placed.pins.map(pin => pin.id)).toContain('lake')
    expect(placed.pins.map(pin => pin.id)).toContain('gate')
    expect(placed.pins.map(pin => pin.id)).not.toContain('main')
    for (const label of placed.labels) {
      expect(label.left).toBeGreaterThanOrEqual(4)
      expect(label.top).toBeGreaterThanOrEqual(4)
      expect(label.left + label.width).toBeLessThanOrEqual(size.w - 4)
      expect(label.top + label.height).toBeLessThanOrEqual(size.h - 4)
    }
    for (const a of placed.labels) {
      for (const b of placed.labels) {
        if (a.id === b.id) continue
        const overlap = a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top
        expect(overlap).toBe(false)
      }
    }
    // 标签不得压住其他地点的标记点
    for (const label of placed.labels) {
      for (const pin of placed.pins) {
        if (pin.id === label.id) continue
        const hit = label.left < pin.sx + 7 && label.left + label.width > pin.sx - 7 && label.top < pin.sy + 7 && label.top + label.height > pin.sy - 7
        expect(hit).toBe(false)
      }
    }
    const limited = layoutMarkerLabels(items, size, { minDistance: 24, maxCount: 2, maxWidth: 104 })
    expect(limited.pins.length).toBeLessThanOrEqual(2)
  })

  it('收藏白名单与切换', () => {
    expect(sanitizeMapFavorites(['library', 'library', 'hacker', 123, 'west-gate'])).toEqual(['library', 'west-gate'])
    expect(toggleMapFavorite(['library'], 'library')).toEqual([])
    expect(toggleMapFavorite([], 'library')).toEqual(['library'])
    expect(toggleMapFavorite(['library'], 'unknown')).toEqual(['library'])
  })
})