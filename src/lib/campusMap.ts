/**
 * 校园地图（1.7.2）：华农主校区真实几何离线版 + 屏幕空间手势/标注布局。
 *
 * 几何来自 OpenStreetMap（© OpenStreetMap contributors, ODbL），生成脚本 scripts/geo/build-campus-geo.mjs。
 * 坐标是 1000×688 的本地画布（x 向东、y 向南），不是官方测绘；只作校园认路参考，不联网、不申请定位。
 */
import {
  CAMPUS_BUILDINGS, CAMPUS_GEO_PLACES, CAMPUS_OUTLINE, CAMPUS_PLACE_SHAPES, CAMPUS_WATERS, CAMPUS_GREENS,
  CAMPUS_ROADS, CAMPUS_SPORTS, CAMPUS_PIXEL_TERRAIN, CAMPUS_PIXEL_BUILDINGS, PIXEL_GRID, PIXEL_COLS, PIXEL_ROWS,
  MAP_W, MAP_H, MAP_ATTRIBUTION,
} from '../data/campusGeo'
import { readJson, removeKey, writeJson } from './safeStorage'

export {
  CAMPUS_BUILDINGS, CAMPUS_OUTLINE, CAMPUS_PLACE_SHAPES, CAMPUS_WATERS, CAMPUS_GREENS,
  CAMPUS_ROADS, CAMPUS_SPORTS, CAMPUS_PIXEL_TERRAIN, CAMPUS_PIXEL_BUILDINGS, PIXEL_GRID, PIXEL_COLS, PIXEL_ROWS,
  MAP_W, MAP_H, MAP_ATTRIBUTION,
}

export type MapMode = '2d' | '3d' | 'pixel'
export type PlaceCategory = '教学' | '食堂' | '宿舍' | '运动' | '服务' | '地标' | '科研'

export type CampusPlace = {
  id: string
  name: string
  /** 地图圆点里的单字 */
  short: string
  category: PlaceCategory
  /** 真实投影坐标（0–1000 × 0–688） */
  x: number
  y: number
  /** 真实占地包围盒宽/深（地图坐标单位，1 单位≈3.3 米） */
  w: number
  h: number
  /** 3D 拉伸高度（地图坐标单位，基于真实楼层/默认层高估算） */
  height: number
  description: string
  tags: string[]
  /** 对应的 OSM 建筑/区域 ref；用于选中时高亮真实轮廓 */
  buildingRef?: string[]
  /** 1 = 默认视图常驻候选；2 = 放大或筛选时展开 */
  tier: 1 | 2
}

export type MapView = { x: number; y: number; w: number; h: number }
export type MapSize = { w: number; h: number }

export const MAP_CATEGORIES: PlaceCategory[] = ['教学', '食堂', '宿舍', '运动', '服务', '地标', '科研']
export const MAP_MODES: { id: MapMode; label: string; hint: string }[] = [
  { id: '2d', label: '2D', hint: '真实平面轮廓' },
  { id: '3d', label: '3D', hint: '可旋转立体建模' },
  { id: 'pixel', label: '像素', hint: '8 格像素校园' },
]
export const MAP_FAVORITES_KEY = 'ziliaoku-map-favorites-v1'
/** 与生成脚本一致的像素格尺寸（8 地图单位≈一格） */
export const PIXEL_STEP = PIXEL_GRID
export const MAP_UNITS_PER_METER = 0.3058
export const MAP_ASPECT = MAP_H / MAP_W
export const FULL_MAP_VIEW: MapView = {
  x: -12,
  y: -(1024 * MAP_ASPECT - MAP_H) / 2,
  w: 1024,
  h: 1024 * MAP_ASPECT,
}
/** 2D / 3D 最小视口宽度：最大约 14 倍放大。 */
export const MIN_MAP_VIEW_W = 72
/** 像素视图可放大到 42 倍（24 单位≈一栋楼的局部立面），足够后期往楼前/体育场里放 16×32 人物。 */
export const PIXEL_MIN_MAP_VIEW_W = 24
export const MAP_ZOOM_LEVELS = [1, 1.7, 2.5, 3.4] as const

const TIER1 = new Set([
  'west-gate', 'library', 'main-building', 'teach-1', 'teach-2', 'teach-3', 'teach-4', 'yifu',
  'taoyuan', 'huiyuan-canteen', 'huiyuan-dorm', 'beiyuan-dorm', 'boyuan-dorm', 'gym', 'old-gym',
  'field-1', 'field-2', 'field-3', 'hospital', 'micro-lab', 'crop-lab', 'youth-lake', 'activity',
])
/** 默认全图优先露出的指路骨架，其余 tier1 由避让算法补位 */
const LABEL_BOOST = new Map([
  ['library', 1], ['west-gate', 2], ['main-building', 3], ['gym', 4], ['taoyuan', 5],
  ['huiyuan-dorm', 6], ['beiyuan-dorm', 7], ['youth-lake', 8], ['teach-1', 9], ['boyuan-dorm', 10],
])

export const CAMPUS_PLACES: CampusPlace[] = CAMPUS_GEO_PLACES.map(place => ({
  ...place,
  tier: TIER1.has(place.id) ? 1 : 2,
}))

export type MapFilter = {
  query?: string
  category?: PlaceCategory | '全部'
  favoritesOnly?: boolean
  favorites?: string[]
}

export function filterCampusPlaces(places: CampusPlace[], filter: MapFilter): CampusPlace[] {
  const query = (filter.query || '').trim().toLowerCase()
  const category = filter.category && filter.category !== '全部' ? filter.category : null
  const favorites = new Set(filter.favorites || [])
  return places.filter(place => {
    if (category && place.category !== category) return false
    if (filter.favoritesOnly && !favorites.has(place.id)) return false
    if (!query) return true
    const haystack = [place.name, place.category, place.description, ...place.tags].join(' ').toLowerCase()
    return haystack.includes(query)
  })
}

/** 2D 原坐标；像素按 8 格量化。3D 使用独立 WebGL 相机，不走 2D 等距投影。 */
export function projectMapPoint(x: number, y: number, mode: MapMode): { x: number; y: number } {
  if (mode === 'pixel') {
    return { x: Math.round(x / PIXEL_STEP) * PIXEL_STEP, y: Math.round(y / PIXEL_STEP) * PIXEL_STEP }
  }
  return { x, y }
}

export function projectMapRing(ring: [number, number][], mode: MapMode): [number, number][] {
  return ring.map(([x, y]) => {
    const p = projectMapPoint(x, y, mode)
    return [p.x, p.y] as [number, number]
  })
}

/** 2D / 像素保持稳定顺序；3D 标注由相机逐帧投影后再按优先级避让。 */
export function sortPlacesForMode(places: CampusPlace[], _mode: MapMode): CampusPlace[] {
  return [...places]
}

// ---------- 视口变换（纯函数，可单测） ----------

export function clampMapView(view: MapView, minW = MIN_MAP_VIEW_W): MapView {
  const w = Math.min(FULL_MAP_VIEW.w, Math.max(minW, view.w))
  const h = w * MAP_ASPECT
  const cx = view.x + view.w / 2
  const cy = view.y + view.h / 2
  const pad = 40
  const x = Math.min(MAP_W + pad - w, Math.max(-pad, cx - w / 2))
  const y = Math.min(MAP_H + pad - h, Math.max(-pad, cy - h / 2))
  return { x, y, w, h }
}

export function mapZoomLevel(view: MapView): number {
  return FULL_MAP_VIEW.w / view.w
}

/** 以地图坐标 (fx, fy) 为锚点缩放；不传则绕视口中心。 */
export function zoomMapView(view: MapView, factor: number, fx?: number, fy?: number, minW = MIN_MAP_VIEW_W): MapView {
  const nextW = Math.min(FULL_MAP_VIEW.w, Math.max(minW, view.w / factor))
  const ratio = nextW / view.w
  const pivotX = fx ?? view.x + view.w / 2
  const pivotY = fy ?? view.y + view.h / 2
  return clampMapView({
    x: pivotX - (pivotX - view.x) * ratio,
    y: pivotY - (pivotY - view.y) * ratio,
    w: nextW,
    h: nextW * MAP_ASPECT,
  }, minW)
}

export function screenPointToMap(view: MapView, size: MapSize, clientX: number, clientY: number): { x: number; y: number } {
  return {
    x: view.x + (clientX / Math.max(1, size.w)) * view.w,
    y: view.y + (clientY / Math.max(1, size.h)) * view.h,
  }
}

export function mapPointToScreen(view: MapView, size: MapSize, x: number, y: number): { x: number; y: number } {
  return {
    x: ((x - view.x) / view.w) * size.w,
    y: ((y - view.y) / view.h) * size.h,
  }
}

/**
 * 双指捏合：以两指中点为锚点同时缩放 + 双指平移。
 * 坐标以画布左上角为原点（CSS 像素），保证捏合时手指下的地图点不漂。
 */
export function pinchMapView(
  startView: MapView,
  startFinger: { x: number; y: number },
  currentFinger: { x: number; y: number },
  startDistance: number,
  currentDistance: number,
  size: MapSize,
  minW = MIN_MAP_VIEW_W,
): MapView {
  const safeStart = Math.max(12, startDistance)
  const ratio = Math.min(4, Math.max(0.25, currentDistance / safeStart))
  const nextW = Math.min(FULL_MAP_VIEW.w, Math.max(minW, startView.w / ratio))
  const anchor = screenPointToMap(startView, size, startFinger.x, startFinger.y)
  const nextX = anchor.x - (currentFinger.x / Math.max(1, size.w)) * nextW
  const nextY = anchor.y - (currentFinger.y / Math.max(1, size.h)) * nextW * MAP_ASPECT
  return clampMapView({ x: nextX, y: nextY, w: nextW, h: nextW * MAP_ASPECT }, minW)
}

// ---------- 屏幕空间标注避让（字不随地图缩放；放大只增加标注数量） ----------

export type LabelCandidate = {
  id: string
  text: string
  /** 地图坐标 */
  x: number
  y: number
  /** 越小越优先；选中/筛选命中放最前 */
  priority: number
  kind?: 'place' | 'building'
  /** 强制显示（如当前选中地点） */
  force?: boolean
  /** 锚点在标签上方（地点标记）还是标签中心（建筑名） */
  anchor?: 'above' | 'center'
}

export type ScreenPointCandidate = {
  id: string
  x: number
  y: number
  priority: number
  force?: boolean
}

function estimateTextWidth(text: string, fontSize: number, maxWidth: number): number {
  let units = 0
  for (const ch of Array.from(text)) units += /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 1 : 0.58
  return Math.min(maxWidth, Math.ceil(units * fontSize + 12))
}

export type LayoutLabel = {
  id: string
  text: string
  kind: 'place' | 'building'
  sx: number
  sy: number
  left: number
  top: number
  width: number
  height: number
  force?: boolean
}

export type LabelAvoidRect = { id?: string; left: number; top: number; right: number; bottom: number }

function boxesOverlap(a: { left: number; top: number; right: number; bottom: number }, b: { left: number; top: number; right: number; bottom: number }): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

/**
 * 贪心避让：标签字号固定在屏幕像素（不随地图缩放），重叠就藏优先级低的；
 * 同时避开地图标记点（avoid 传标记包围盒，id 相同的是自己标记不避），靠边时换到标记下方/侧边。
 * 放大后地图点间距拉开，自然露出更多标签。
 */
export function layoutMapLabels(
  candidates: LabelCandidate[],
  view: MapView,
  size: MapSize,
  opts: { fontSize?: number; maxVisible?: number; maxWidth?: number; pad?: number; avoid?: LabelAvoidRect[] } = {},
): LayoutLabel[] {
  const fontSize = opts.fontSize ?? 11
  const maxVisible = opts.maxVisible ?? 24
  const maxWidth = opts.maxWidth ?? 96
  const height = fontSize + 8
  const pad = opts.pad ?? 3
  const avoid = opts.avoid ?? []
  const ordered = [...candidates].sort((a, b) => Number(Boolean(b.force)) - Number(Boolean(a.force)) || a.priority - b.priority)
  const boxes: { left: number; top: number; right: number; bottom: number }[] = []
  const out: LayoutLabel[] = []
  const clampLeft = (left: number, width: number) => Math.min(size.w - width - 4, Math.max(4, left))
  const clampTop = (top: number) => Math.min(size.h - height - 4, Math.max(4, top))
  for (const item of ordered) {
    if (!item.force && out.length >= maxVisible) break
    const sx = ((item.x - view.x) / view.w) * size.w
    const sy = ((item.y - view.y) / view.h) * size.h
    if (!item.force && (sx < 6 || sy < 6 || sx > size.w - 6 || sy > size.h - 6)) continue
    const width = estimateTextWidth(item.text, fontSize, maxWidth)
    const primaryTop = item.anchor === 'center' ? sy - height / 2 : sy - 10 - height
    const primaryLeft = sx - width / 2
    const placements: { left: number; top: number }[] = []
    // 仅当主位置在顶部被裁掉、或 force（选中地点必须露出）时尝试下方/右侧/左侧
    const clippedTop = primaryTop < 4
    if (clippedTop) {
      placements.push({ left: clampLeft(primaryLeft, width), top: clampTop(sy + 10) })
    } else {
      placements.push({ left: clampLeft(primaryLeft, width), top: clampTop(primaryTop) })
    }
    if (clippedTop || item.force) {
      if (!clippedTop) placements.push({ left: clampLeft(primaryLeft, width), top: clampTop(sy + 10) })
      placements.push(
        { left: clampLeft(sx + 10, width), top: clampTop(sy - height / 2) },
        { left: clampLeft(sx - 10 - width, width), top: clampTop(sy - height / 2) },
      )
    }
    const fits = (left: number, top: number) => {
      const box = { left: left - pad, top: top - pad, right: left + width + pad, bottom: top + height + pad }
      if (boxes.some(other => boxesOverlap(box, other))) return false
      if (avoid.some(rect => rect.id !== item.id && boxesOverlap(box, rect))) return false
      return true
    }
    let chosen: { left: number; top: number } | null = null
    for (const placement of placements) {
      if (fits(placement.left, placement.top)) { chosen = placement; break }
    }
    if (!chosen) {
      if (!item.force) continue
      chosen = placements[0]
    }
    boxes.push({ left: chosen.left - pad, top: chosen.top - pad, right: chosen.left + width + pad, bottom: chosen.top + height + pad })
    out.push({ id: item.id, text: item.text, kind: item.kind ?? 'place', sx, sy, left: chosen.left, top: chosen.top, width, height, force: item.force })
  }
  return out
}

export type MarkerLabelSeed = {
  id: string
  name: string
  sx: number
  sy: number
  priority: number
  force?: boolean
}

export type PlacedMarker = { id: string; sx: number; sy: number; force?: boolean }

/**
 * 标记与标签成对布局：先选不挤在一起的地图标记，再给每个标记找不压其他标记/标签的位置；
 * 找不到位置的非选中地点整对跳过，保证「每个露出的标记都有名字，每个名字都不压别的标记」。
 * 2D/像素/3D 共用（3D 传屏幕坐标即可）。
 */
export function layoutMarkerLabels(
  items: MarkerLabelSeed[],
  size: MapSize,
  opts: { fontSize?: number; maxWidth?: number; pad?: number; minDistance?: number; maxCount?: number; avoid?: LabelAvoidRect[] } = {},
): { pins: PlacedMarker[]; labels: LayoutLabel[] } {
  const fontSize = opts.fontSize ?? 11
  const maxWidth = opts.maxWidth ?? 96
  const pad = opts.pad ?? 2
  const minDistance = opts.minDistance ?? 24
  const maxCount = opts.maxCount ?? Infinity
  const fixedAvoid = opts.avoid ?? []
  const height = fontSize + 8
  const ordered = [...items].sort((a, b) => Number(Boolean(b.force)) - Number(Boolean(a.force)) || a.priority - b.priority)
  const pins: PlacedMarker[] = []
  const labels: LayoutLabel[] = []
  const labelBoxes: { left: number; top: number; right: number; bottom: number }[] = []
  const pinRects: { left: number; top: number; right: number; bottom: number }[] = []
  const clampLeft = (left: number, width: number) => Math.min(size.w - width - 4, Math.max(4, left))
  const clampTop = (top: number) => Math.min(size.h - height - 4, Math.max(4, top))
  for (const item of ordered) {
    if (!item.force && pins.length >= maxCount) break
    if (!item.force && (item.sx < 8 || item.sy < 8 || item.sx > size.w - 8 || item.sy > size.h - 8)) continue
    if (!item.force && pins.some(pin => Math.hypot(pin.sx - item.sx, pin.sy - item.sy) < minDistance)) continue
    const pinRect = { left: item.sx - 9, top: item.sy - 9, right: item.sx + 9, bottom: item.sy + 9 }
    if (!item.force && fixedAvoid.some(rect => boxesOverlap(pinRect, rect))) continue
    const width = estimateTextWidth(item.name, fontSize, maxWidth)
    const primaryTop = item.sy - 10 - height
    const primaryLeft = item.sx - width / 2
    const clippedTop = primaryTop < 4
    const placements: { left: number; top: number }[] = []
    if (clippedTop) placements.push({ left: clampLeft(primaryLeft, width), top: clampTop(item.sy + 10) })
    else placements.push({ left: clampLeft(primaryLeft, width), top: clampTop(primaryTop) })
    if (!clippedTop) placements.push({ left: clampLeft(primaryLeft, width), top: clampTop(item.sy + 10) })
    placements.push(
      { left: clampLeft(item.sx + 10, width), top: clampTop(item.sy - height / 2) },
      { left: clampLeft(item.sx - 10 - width, width), top: clampTop(item.sy - height / 2) },
    )
    const fits = (left: number, top: number) => {
      const box = { left: left - pad, top: top - pad, right: left + width + pad, bottom: top + height + pad }
      if (labelBoxes.some(other => boxesOverlap(box, other))) return false
      if (pinRects.some(rect => boxesOverlap(box, rect))) return false
      if (fixedAvoid.some(rect => boxesOverlap(box, rect))) return false
      return true
    }
    let chosen: { left: number; top: number } | null = null
    for (const placement of placements) {
      if (fits(placement.left, placement.top)) { chosen = placement; break }
    }
    if (!chosen) {
      if (!item.force) continue
      chosen = placements[0]
    }
    pins.push({ id: item.id, sx: item.sx, sy: item.sy, force: item.force })
    labels.push({
      id: item.id, text: item.name, kind: 'place', sx: item.sx, sy: item.sy,
      left: chosen.left, top: chosen.top, width, height, force: item.force,
    })
    labelBoxes.push({ left: chosen.left - pad, top: chosen.top - pad, right: chosen.left + width + pad, bottom: chosen.top + height + pad })
    pinRects.push(pinRect)
  }
  return { pins, labels }
}

/** 标记点避让：保持屏幕固定大小，距离太近时优先保选中 / 高优先级点；可限制最多保留数量。 */
export function declutterScreenPoints(items: ScreenPointCandidate[], minDistance = 20, maxCount = Infinity): string[] {
  const ordered = [...items].sort((a, b) => Number(Boolean(b.force)) - Number(Boolean(a.force)) || a.priority - b.priority)
  const kept: ScreenPointCandidate[] = []
  for (const item of ordered) {
    if (item.force) { kept.push(item); continue }
    if (kept.length >= maxCount) break
    if (kept.some(other => Math.hypot(other.x - item.x, other.y - item.y) < minDistance)) continue
    kept.push(item)
  }
  return kept.map(item => item.id)
}

/** 3D 建筑名称候选：太长/太小的楼不显示在 2D 平面标签里，交给地点详情。 */
export type BuildingLabelSeed = { id: string; name: string; x: number; y: number }
export const MAP_BUILDING_LABELS: BuildingLabelSeed[] = CAMPUS_BUILDINGS.flatMap(building => {
  if (!building.name || building.name.length > 10) return []
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of building.ring) {
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y
  }
  if (maxX - minX < 10 || maxY - minY < 8) return []
  const x = (minX + maxX) / 2
  const y = (minY + maxY) / 2
  if (CAMPUS_PLACES.some(place => Math.hypot(place.x - x, place.y - y) < 12)) return []
  return [{ id: building.id, name: building.name, x, y }]
})

export function placeLabelPriority(place: CampusPlace, selectedId?: string, matched?: boolean): number {
  if (place.id === selectedId) return 0
  if (matched) return 1
  return 10 + (LABEL_BOOST.get(place.id) ?? (place.tier === 1 ? 30 : 80))
}

export function sanitizeMapFavorites(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const known = new Set(CAMPUS_PLACES.map(place => place.id))
  const out: string[] = []
  for (const value of raw) {
    if (typeof value !== 'string' || !known.has(value) || out.includes(value)) continue
    out.push(value)
  }
  return out
}

export function loadMapFavorites(): string[] {
  return sanitizeMapFavorites(readJson<unknown>(MAP_FAVORITES_KEY, []))
}

export function saveMapFavorites(ids: string[]): boolean {
  const clean = sanitizeMapFavorites(ids)
  if (!clean.length) { removeKey(MAP_FAVORITES_KEY); return true }
  return writeJson(MAP_FAVORITES_KEY, clean)
}

export function toggleMapFavorite(favorites: string[], id: string): string[] {
  if (!CAMPUS_PLACES.some(place => place.id === id)) return favorites
  return favorites.includes(id) ? favorites.filter(item => item !== id) : [...favorites, id]
}