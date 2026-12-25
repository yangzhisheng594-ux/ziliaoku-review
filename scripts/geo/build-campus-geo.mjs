#!/usr/bin/env node
/**
 * 从 OpenStreetMap Overpass 原始响应提取华农主校区真实几何，生成 src/data/campusGeo.ts。
 * 用法：node scripts/geo/build-campus-geo.mjs output/osm-hzau.json src/data/campusGeo.ts
 * 地理数据 © OpenStreetMap contributors, ODbL 1.0。
 */
import { readFileSync, writeFileSync } from 'node:fs'

const [, , inputPath = 'output/osm-hzau.json', outputPath = 'src/data/campusGeo.ts'] = process.argv
const data = JSON.parse(readFileSync(inputPath, 'utf8'))
const elements = data.elements
const byKey = new Map(elements.map(el => [`${el.type}/${el.id}`, el]))
const relCampus = byKey.get('relation/10811687')
if (!relCampus) throw new Error('OSM 响应里找不到华中农业大学 relation 10811687')

// ---------- 1. 拼接校园边界 ----------
const outerParts = relCampus.members.filter(m => m.role === 'outer' && Array.isArray(m.geometry)).map(m => m.geometry)
const campusRing = []
for (const part of outerParts) {
  for (const p of part) {
    const last = campusRing[campusRing.length - 1]
    if (!last || last.lat !== p.lat || last.lon !== p.lon) campusRing.push({ lat: p.lat, lon: p.lon })
  }
}
if (campusRing.length > 1) {
  const a = campusRing[0]
  const b = campusRing[campusRing.length - 1]
  if (a.lat === b.lat && a.lon === b.lon) campusRing.pop()
}

// ---------- 2. 投影：本地等距圆柱，x 向东、y 向南，宽固定 1000 ----------
const lats = campusRing.map(p => p.lat)
const lons = campusRing.map(p => p.lon)
const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2
const lon0 = (Math.min(...lons) + Math.max(...lons)) / 2
const M_PER_LAT = 110574
const M_PER_LON = 111320 * Math.cos((lat0 * Math.PI) / 180)
const toMeters = p => ({ x: (p.lon - lon0) * M_PER_LON, y: (lat0 - p.lat) * M_PER_LAT })
const meterRing = campusRing.map(toMeters)
const xs = meterRing.map(p => p.x)
const ys = meterRing.map(p => p.y)
const padMeters = 35
const minX = Math.min(...xs) - padMeters
const maxX = Math.max(...xs) + padMeters
const minY = Math.min(...ys) - padMeters
const maxY = Math.max(...ys) + padMeters
const MAP_W = 1000
const scale = MAP_W / (maxX - minX)
const MAP_H = Math.ceil(((maxY - minY) * scale) / 16) * 16
const project = p => {
  const m = toMeters(p)
  return [Math.round((m.x - minX) * scale), Math.round((m.y - minY) * scale)]
}

// ---------- 3. 几何工具 ----------
function pointInRing(pt, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lat, yi = ring[i].lon
    const xj = ring[j].lat, yj = ring[j].lon
    const hit = (yi > pt.lon) !== (yj > pt.lon) && pt.lat < ((xj - xi) * (pt.lon - yi)) / (yj - yi) + xi
    if (hit) inside = !inside
  }
  return inside
}
function pointInRingMeters(pt, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, yi = ring[i].y
    const xj = ring[j].x, yj = ring[j].y
    const hit = (yi > pt.y) !== (yj > pt.y) && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi
    if (hit) inside = !inside
  }
  return inside
}
function distPointSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}
function distToRingMeters(p, ring) {
  let best = Infinity
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    const d = distPointSeg(p.x, p.y, a.x, a.y, b.x, b.y)
    if (d < best) best = d
  }
  return best
}
function ringArea(ring) {
  let s = 0
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(s) / 2
}
function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length]
    const f = x1 * y2 - x2 * y1
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f
  }
  if (Math.abs(a) < 1e-6) {
    const n = ring.length || 1
    return [Math.round(ring.reduce((s, p) => s + p[0], 0) / n), Math.round(ring.reduce((s, p) => s + p[1], 0) / n)]
  }
  return [Math.round(cx / (3 * a)), Math.round(cy / (3 * a))]
}
function bboxOf(rings) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
  for (const ring of rings) for (const [x, y] of ring) {
    if (x < x1) x1 = x; if (y < y1) y1 = y; if (x > x2) x2 = x; if (y > y2) y2 = y
  }
  return { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 }
}
function closeAndClean(raw) {
  let ring = raw.slice()
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop()
  const out = []
  for (const p of ring) {
    const last = out[out.length - 1]
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p)
  }
  if (out.length > 2 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop()
  return out
}
function simplifyOpen(points, tolerance) {
  if (points.length <= 2) return points
  const sq = tolerance * tolerance
  const getSqSegDist = (p, a, b) => {
    let x = a[0], y = a[1], dx = b[0] - x, dy = b[1] - y
    if (dx !== 0 || dy !== 0) {
      const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy)
      if (t > 1) { x = b[0]; y = b[1] } else if (t > 0) { x += dx * t; y += dy * t }
    }
    dx = p[0] - x; dy = p[1] - y
    return dx * dx + dy * dy
  }
  const sqDistToSegment = (p, a, b) => getSqSegDist(p, a, b)
  const simplifyStep = (first, last) => {
    let maxDist = sq
    let index = -1
    for (let i = first + 1; i < last; i += 1) {
      const d = sqDistToSegment(points[i], points[first], points[last])
      if (d > maxDist) { index = i; maxDist = d }
    }
    if (index === -1) return []
    return [...simplifyStep(first, index), index, ...simplifyStep(index, last)]
  }
  const keep = new Set([0, points.length - 1, ...simplifyStep(0, points.length - 1)])
  return [...keep].sort((a, b) => a - b).map(i => points[i])
}
function simplifyRing(ring, tolerance) {
  if (ring.length <= 4) return ring
  // 找一个离首点最远的点拆成两段，避免闭合环首尾相同导致退化
  let far = 0, best = -1
  for (let i = 1; i < ring.length; i += 1) {
    const d = (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2
    if (d > best) { best = d; far = i }
  }
  const a = simplifyOpen(ring.slice(0, far + 1), tolerance)
  const b = simplifyOpen([...ring.slice(far), ring[0]], tolerance)
  const merged = [...a, ...b.slice(1, -1)]
  return closeAndClean(merged)
}

// ---------- 4. 校园内建筑（way + relation outer） ----------
const OUTDOOR_BUILDING = /^(garage|garages|roof|carport|shed|hut|kiosk|temporary|construction|ruins)$/
const buildingParts = []
function pushBuildingPart(ref, tags, rawGeometry) {
  const ring = simplifyRing(closeAndClean(rawGeometry.map(project)), 1.8)
  if (ring.length < 3) return
  const area = ringArea(ring)
  if (area < 4) return
  const bbox = bboxOf([ring])
  const centerMeters = toMeters(rawGeometry[0])
  if (!pointInRingMeters(centerMeters, meterRing) && !pointInRing(rawGeometry[0], campusRing)) {
    // 用质心再判一次（对跨边界的大楼宽容一点）
    const c = ringCentroid(ring)
    const cm = { x: minX + c[0] / scale, y: minY + c[1] / scale }
    if (!pointInRingMeters(cm, meterRing) && distToRingMeters(cm, meterRing) > 35) return
  }
  const name = (tags.name || '').trim()
  const category = guessBuildingCategory(name, tags)
  buildingParts.push({
    id: `${ref}-${buildingParts.length}`,
    ref,
    name: name || undefined,
    ring,
    cx: ringCentroid(ring)[0],
    cy: ringCentroid(ring)[1],
    w: bbox.w,
    h: bbox.h,
    height: estimateHeightMeters(tags, category),
    category,
  })
}
function guessBuildingCategory(name, tags) {
  const t = tags || {}
  if (/食堂|餐厅/.test(name) || t.amenity === 'restaurant' || t.amenity === 'fast_food' || t.amenity === 'canteen') return '食堂'
  if (t.building === 'dormitory' || /^(荟园|北苑|博园|南苑)\d+栋|宝积苑/.test(name) || /宿舍|公寓/.test(name)) return '宿舍'
  if (t.building === 'stadium' || /体育馆|运动场/.test(name)) return '运动'
  if (/实验室|研究中心|研究所|基因楼|棉花楼|昆虫楼|真菌楼|分子楼|作物|微生物|实验动物|种猪|工程研究中心|研究院/.test(name)) return '科研'
  if (/学院|教学楼|综合楼|逸夫楼|人文社科楼|求实|求真|食科|水产|景园/.test(name) || t.building === 'university' || t.building === 'college' || t.building === 'school') return '教学'
  if (/图书馆|博物馆|艺术馆|活动中心|行政|医院|门诊|书店|超市|驿站|交流中心|派出所|幼儿园|办公楼/.test(name) || ['library', 'museum', 'hospital', 'clinic', 'townhall', 'police', 'office', 'public_building', 'kindergarten'].includes(t.building) || ['library', 'museum', 'hospital', 'clinic', 'townhall', 'police', 'bank', 'post_office'].includes(t.amenity)) return '服务'
  return '其他'
}
function estimateHeightMeters(tags, category) {
  const levels = Number(tags?.['building:levels'])
  if (Number.isFinite(levels) && levels > 0) return Math.max(4, Math.min(60, levels * 3.2))
  const height = Number(tags?.height)
  if (Number.isFinite(height) && height > 0) return Math.max(4, Math.min(80, height))
  switch (category) {
    case '宿舍': return 20
    case '食堂': return 11
    case '运动': return 18
    case '科研': return 15
    case '教学': return 15
    case '服务': return 12
    default: return 9
  }
}
for (const el of elements) {
  const tags = el.tags || {}
  if (!tags.building || OUTDOOR_BUILDING.test(String(tags.building))) continue
  if (el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 4) {
    const first = el.geometry[0], last = el.geometry[el.geometry.length - 1]
    if (first.lat === last.lat && first.lon === last.lon) pushBuildingPart(`w${el.id}`, tags, el.geometry)
  } else if (el.type === 'relation' && tags.building && Array.isArray(el.members)) {
    for (const member of el.members) {
      if (member.type !== 'way' || member.role === 'inner' || !Array.isArray(member.geometry) || member.geometry.length < 4) continue
      const g = member.geometry
      if (g[0].lat !== g[g.length - 1].lat || g[0].lon !== g[g.length - 1].lon) continue
      pushBuildingPart(`r${el.id}`, tags, g)
    }
  }
}

// ---------- 5. 道路（校内 + 贴近边界的校外主路） ----------
const ROAD_CLASS = {
  trunk: 'major', trunk_link: 'major', primary: 'major', primary_link: 'major', secondary: 'major', secondary_link: 'major', tertiary: 'major', tertiary_link: 'major',
  unclassified: 'campus', residential: 'campus', living_street: 'campus', pedestrian: 'campus', service: 'service',
  footway: 'path', path: 'path', steps: 'path', cycleway: 'path',
}
const roads = []
for (const el of elements) {
  if (el.type !== 'way' || !el.tags?.highway || !Array.isArray(el.geometry) || el.geometry.length < 2) continue
  if (el.tags.highway === 'construction' || el.tags.highway === 'proposed') continue
  const kind = ROAD_CLASS[el.tags.highway]
  if (!kind) continue
  const metersPts = el.geometry.map(toMeters)
  const touch = metersPts.some(p => pointInRingMeters(p, meterRing) || distToRingMeters(p, meterRing) <= 55)
  if (!touch) continue
  const projected = el.geometry.map(project)
  // 粗略裁掉完全出界的点段：按整条保留，超出 viewBox 的部分 viewer 会裁
  const simplified = simplifyOpen(projected, kind === 'path' ? 2.2 : 1.6)
  if (simplified.length < 2) continue
  roads.push({ kind, path: simplified })
}

// ---------- 6. 水体 / 绿地 / 运动场地 ----------
const waters = []
const greens = []
const sports = []
function addPoly(target, rawRing, tolerance, extra = {}) {
  const ring = simplifyRing(closeAndClean(rawRing.map(project)), tolerance)
  if (ring.length < 3) return
  const area = ringArea(ring)
  if (area < 8) return
  target.push({ ring, ...extra })
}
const FEATURE_CLIP = /^way$/
for (const el of elements) {
  if (!FEATURE_CLIP.test(el.type) || !Array.isArray(el.geometry) || el.geometry.length < 4) continue
  const g = el.geometry
  if (g[0].lat !== g[g.length - 1].lat || g[0].lon !== g[g.length - 1].lon) continue
  const tags = el.tags || {}
  const c = toMeters(g[0])
  const inside = pointInRingMeters(c, meterRing) || distToRingMeters(c, meterRing) <= 45
  if (!inside) continue
  const type = tags.natural || tags.landuse || tags.leisure || tags.water
  if (tags.natural === 'water' || tags.landuse === 'reservoir' || tags.water) {
    addPoly(waters, g, 2.2)
  } else if (['pitch', 'track', 'sports_centre', 'playground'].includes(tags.leisure)) {
    addPoly(sports, g, 1.8)
  } else if (['park', 'garden', 'grass', 'forest', 'orchard', 'farmland', 'meadow', 'recreation_ground'].includes(type) || tags.natural === 'wood' || tags.natural === 'scrub') {
    addPoly(greens, g, 3.5)
  }
}

// ---------- 7. 地名 / 地点（真实坐标） ----------
const byId = (prefix, id) => byKey.get(`${prefix}/${id}`)
function ringsFromElement(el) {
  if (!el || el.type === 'node') return []
  if (el.type === 'way' && Array.isArray(el.geometry)) {
    const ring = simplifyRing(closeAndClean(el.geometry.map(project)), 1.8)
    return ring.length >= 3 ? [ring] : []
  }
  if (el.type === 'relation' && Array.isArray(el.members)) {
    const outs = el.members.filter(m => m.role !== 'inner' && m.type === 'way' && Array.isArray(m.geometry) && m.geometry.length >= 4 && m.geometry[0].lat === m.geometry[m.geometry.length - 1].lat && m.geometry[0].lon === m.geometry[m.geometry.length - 1].lon)
    const rings = outs.map(m => simplifyRing(closeAndClean(m.geometry.map(project)), 1.8)).filter(r => r.length >= 3)
    return rings
  }
  return []
}
function ringFromElement(el) {
  return ringsFromElement(el)[0] || null
}
function statsForRefs(refs) {
  const rings = refs.flatMap(ref => {
    const [prefix, id] = ref.split('/')
    return ringsFromElement(byId(prefix, id))
  })
  if (!rings.length) return null
  const bbox = bboxOf(rings)
  let sx = 0, sy = 0, count = 0
  for (const ring of rings) {
    const c = ringCentroid(ring); sx += c[0]; sy += c[1]; count += 1
  }
  return { x: Math.round(sx / count), y: Math.round(sy / count), w: Math.max(6, bbox.w), h: Math.max(6, bbox.h), rings, refs: refs.map(ref => ref.replace('/', '')) }
}
function statsForNameBuildings(regex) {
  const parts = buildingParts.filter(p => regex.test(p.name || ''))
  if (!parts.length) return null
  const rings = parts.map(p => p.ring)
  const bbox = bboxOf(rings)
  const sx = parts.reduce((s, p) => s + p.cx, 0) / parts.length
  const sy = parts.reduce((s, p) => s + p.cy, 0) / parts.length
  return { x: Math.round(sx), y: Math.round(sy), w: Math.max(6, bbox.w), h: Math.max(6, bbox.h), rings, refs: parts.map(p => p.ref) }
}
function placeFromElement(el, fallbackRefs) {
  if (fallbackRefs) return statsForRefs(fallbackRefs)
  if (!el) return null
  if (el.type === 'node') {
    const [x, y] = project(el)
    return { x, y, w: 7, h: 5, rings: [], refs: [] }
  }
  const rings = ringsFromElement(el)
  if (!rings.length) return null
  const bbox = bboxOf(rings)
  let sx = 0, sy = 0
  for (const ring of rings) { const c = ringCentroid(ring); sx += c[0]; sy += c[1] }
  const shortPrefix = el.type === 'way' ? 'w' : 'r'
  return { x: Math.round(sx / rings.length), y: Math.round(sy / rings.length), w: Math.max(6, bbox.w), h: Math.max(6, bbox.h), rings, refs: [`${shortPrefix}${el.id}`] }
}
// 充电桩页（bus.hzau.edu.cn/cdz/map-places.json）实测 GCJ-02 点换算到 WGS84 后的片区中心
function placeFromWgs(coord, w, h) {
  const [x, y] = project({ lat: coord[1], lon: coord[0] })
  return { x, y, w, h, rings: [], refs: [] }
}

const PLACE_DEFS = [
  // 地标 / 校门
  { id: 'west-gate', name: '西大门', short: '门', category: '地标', element: ['node', 1140523187], desc: '学校西侧主入口，西门外的路连接南湖大道方向。', tags: ['校门', '地标'], height: 5 },
  { id: 'northwest-gate', name: '西北门', short: '西', category: '地标', element: ['node', 9255428261], desc: '学校西北侧出入口，靠北苑片区。', tags: ['校门', '北苑'], height: 5 },
  { id: 'old-gate', name: '旧大门', short: '旧', category: '地标', element: ['node', 1221088104], desc: '华农旧大门，校园西侧的老地标。', tags: ['校门', '地标'], height: 5 },
  { id: 'library', name: '图书馆', short: '图', category: '教学', element: ['way', 98842746], desc: '华农图书馆，借阅、自习和座位预约都从这里进；座位可记在「校园生活 → 座位」。', tags: ['自习', '座位预约', '借书'], height: 7 },
  { id: 'main-building', name: '行政楼（主楼）', short: '主', category: '教学', element: ['way', 98842761], desc: '学校行政办公楼，大家也常叫主楼。', tags: ['主楼', '行政', '办事'], height: 7 },
  { id: 'teach-1', name: '第一教学楼', short: '一', category: '教学', element: ['way', 106041973], desc: '公共课常用教学楼，空教室速查可用。', tags: ['上课', '空教室'], height: 6 },
  { id: 'teach-2', name: '第二教学楼', short: '二', category: '教学', element: ['way', 106041964], desc: '公共课与专业课常用教学楼。', tags: ['上课', '空教室'], height: 6 },
  { id: 'teach-3', name: '三教', short: '三', category: '教学', element: ['relation', 12594080], desc: '第三教学楼，校园中部偏东，图书馆东南侧，靠近人文社科楼。', tags: ['上课', '空教室'], height: 6 },
  { id: 'teach-4', name: '第四教学楼', short: '四', category: '教学', element: ['relation', 12594081], desc: '校园东南部，桃园食堂西侧，靠近人文社科楼。', tags: ['上课', '空教室'], height: 6 },
  { id: 'yifu', name: '逸夫楼', short: '逸', category: '教学', element: ['way', 98842800], desc: '北侧教学科研楼。', tags: ['上课', '教学'], height: 6 },
  { id: 'humanities', name: '人文社科楼', short: '文', category: '教学', element: ['way', 913470205], desc: '人文社科类课程与学院办公楼。', tags: ['上课', '学院'], height: 6 },
  { id: 'general-1', name: '第一综合楼', short: '综', category: '教学', element: ['way', 106033891], desc: '西侧综合教学科研楼。', tags: ['上课', '实验'], height: 6 },
  { id: 'hort-north', name: '园艺林学学院北楼', short: '园', category: '教学', element: ['way', 106032842], desc: '园艺林学学院楼群北侧。', tags: ['学院', '上课'], height: 6 },
  { id: 'jingyuan', name: '景园楼', short: '景', category: '教学', element: ['way', 126185127], desc: '园林、景园相关教学科研楼。', tags: ['学院', '上课'], height: 6 },
  { id: 'shipin', name: '食科楼', short: '食', category: '教学', element: ['way', 106032839], desc: '食品科学技术学院所在楼，OSM 标注为「食科」。', tags: ['学院', '实验'], height: 6 },
  { id: 'shuichan', name: '水产楼', short: '水', category: '教学', element: ['way', 126183279], desc: '水产学院所在楼，OSM 标注为「水产」。', tags: ['学院', '实验'], height: 6 },
  // 食堂
  { id: 'taoyuan', name: '桃园食堂', short: '桃', category: '食堂', element: ['way', 849511859], desc: '校园中部偏东的学生食堂，靠近第四教学楼。', tags: ['吃饭', '食堂'], height: 4 },
  { id: 'huiyuan-canteen', name: '荟园食堂', short: '荟', category: '食堂', element: ['way', 126468184], desc: '荟园宿舍区食堂，旁边有快递点和超市。', tags: ['吃饭', '食堂'], height: 4 },
  { id: 'qingzhen', name: '清真食堂', short: '清', category: '食堂', element: ['way', 126462758], desc: '第二运动场东北侧，靠近博园片区。', tags: ['吃饭', '食堂'], height: 4 },
  { id: 'jiaogong', name: '教工食堂', short: '教', category: '食堂', element: ['node', 1124470894], desc: '教工食堂，靠近北苑与西侧生活区。', tags: ['吃饭', '食堂'], height: 4 },
  { id: 'yizhao-canteen', name: '一招食堂', short: '招', category: '食堂', element: ['way', 114367114], desc: '一招片区食堂，靠近国际学术交流中心。', tags: ['吃饭', '食堂'], height: 4 },
  // 宿舍片区
  { id: 'huiyuan-dorm', name: '荟园', short: '荟', category: '宿舍', buildingName: /^荟园\d+栋/, desc: '荟园宿舍区，校园东南侧学生宿舍区（荟园 1–21 栋），生活配套集中。', tags: ['宿舍', '洗衣', '快递'], height: 6 },
  { id: 'beiyuan-dorm', name: '北苑宿舍区', short: '北', category: '宿舍', buildingName: /^北苑\d+栋/, desc: '校园北侧学生宿舍区（北苑 1–15 栋）。', tags: ['宿舍', '洗衣'], height: 6 },
  { id: 'xiyuan', name: '西苑小区', short: '西', category: '宿舍', element: ['way', 97055905], desc: '学校西侧住宅区，靠近西大门和教工食堂。', tags: ['住宿', '西侧'], height: 5 },
  { id: 'boyuan-dorm', name: '博园', short: '博', category: '宿舍', wgs: [114.355994, 30.478570], size: [52, 44], desc: '博园宿舍区，校园东北侧学生宿舍区（博园 1–14 栋），靠近博园教超与第二运动场。', tags: ['宿舍', '洗衣', '快递'], height: 6 },
  { id: 'nanyuan-dorm', name: '南苑宿舍区', short: '南', category: '宿舍', wgs: [114.345618, 30.477541], size: [38, 34], desc: '校园西部偏北学生宿舍区（南苑 4/7/8/15 栋），靠近步行街。', tags: ['宿舍', '生活'], height: 6 },
  { id: 'baoji-dorm', name: '宝积苑', short: '宝', category: '宿舍', wgs: [114.349512, 30.476241], size: [20, 18], desc: '校园中部偏西住宅区，靠近图书馆北侧。', tags: ['住宿'], height: 5 },
  { id: 'walking-street', name: '步行街', short: '街', category: '服务', wgs: [114.344570, 30.476891], size: [46, 22], desc: '校园西侧生活步行街，餐饮、零食和日常采购集中。', tags: ['吃饭', '日用', '生活'], height: 2 },
  // 运动
  { id: 'gym', name: '新体育馆', short: '体', category: '运动', element: ['way', 854259586], desc: '新体育馆，室内体育课和大型活动常用。', tags: ['运动', '体育课'], height: 9 },
  { id: 'old-gym', name: '老体育馆', short: '老', category: '运动', element: ['way', 98842778], desc: '校园中部偏东，第三教学楼北侧。', tags: ['运动', '体育馆'], height: 7 },
  { id: 'field-1', name: '西运', short: '场', category: '运动', element: ['way', 97053051], desc: '第一运动场，北部运动场，跑步和体测常用。', tags: ['跑步', '体测'], height: 2 },
  { id: 'field-2', name: '东运', short: '二', category: '运动', element: ['way', 98842795], desc: '第二运动场，东北侧运动场，旁边有篮球场和网球场。', tags: ['运动', '跑步'], height: 2 },
  { id: 'field-3', name: '第三运动场', short: '三', category: '运动', element: ['way', 1002898279], desc: '东南侧运动场，靠近第四教学楼和荟园。', tags: ['运动', '体测'], height: 2 },
  { id: 'tennis', name: '网球场', short: '网', category: '运动', element: ['way', 99001170], desc: '北侧网球场。', tags: ['运动', '网球'], height: 2 },
  { id: 'basketball', name: '二运篮球场', short: '篮', category: '运动', element: ['way', 98842748], desc: '第二运动场旁篮球场。', tags: ['运动', '篮球'], height: 2 },
  // 科研
  { id: 'crop-lab', name: '作物遗传改良国家重点实验室', short: '作', category: '科研', element: ['way', 98842769], desc: '作物遗传改良国家重点实验室，校园中部科研楼。', tags: ['科研', '实验'], height: 6 },
  { id: 'micro-lab', name: '农业微生物学国家重点实验室', short: '微', category: '科研', elementRefs: ['way/98842785', 'way/98842779'], desc: '农业微生物学国家重点实验室 A/B 栋。', tags: ['科研', '实验'], height: 6 },
  { id: 'gene', name: '基因楼', short: '基', category: '科研', element: ['way', 98842773], desc: '校园中部科研楼。', tags: ['科研', '实验'], height: 6 },
  { id: 'molecule', name: '分子楼', short: '分', category: '科研', element: ['way', 106032844], desc: '校园中部科研楼。', tags: ['科研', '实验'], height: 6 },
  { id: 'cotton', name: '棉花楼', short: '棉', category: '科研', element: ['way', 106034958], desc: '棉花相关科研楼。', tags: ['科研', '实验'], height: 6 },
  { id: 'insect', name: '昆虫楼', short: '昆', category: '科研', element: ['way', 114364905], desc: '昆虫相关科研楼。', tags: ['科研', '实验'], height: 6 },
  { id: 'fungus', name: '真菌楼', short: '真', category: '科研', element: ['way', 126462645], desc: '真菌相关科研楼，靠近新体育馆。', tags: ['科研', '实验'], height: 6 },
  // 服务 / 生活
  { id: 'activity', name: '大学生活动中心', short: '活', category: '服务', element: ['way', 98842759], desc: '社团活动、演出和校园活动常在这里。', tags: ['活动', '办事'], height: 5 },
  { id: 'museum', name: '博物馆', short: '馆', category: '服务', element: ['way', 98842742], desc: '华农博物馆，紧邻青年湖东侧。', tags: ['参观', '博物馆'], height: 5 },
  { id: 'art', name: '艺术馆', short: '艺', category: '服务', element: ['way', 126462056], desc: '新体育馆西侧，靠近倍阅书店。', tags: ['参观', '艺术'], height: 5 },
  { id: 'hospital', name: '校医院', short: '医', category: '服务', element: ['node', 1124414152], desc: '校医院/门诊部，校园中部偏西，第一综合楼北侧。', tags: ['就医', '服务'], height: 4 },
  { id: 'animal-hospital', name: '动物医院', short: '宠', category: '服务', element: ['way', 112320589], desc: '华中农业大学动物医院，靠近校园西北侧。', tags: ['动物医院', '服务'], height: 4 },
  { id: 'intl-center', name: '国际学术交流中心', short: '交', category: '服务', element: ['node', 1124414157], desc: '国际学术交流中心，靠近一招食堂。', tags: ['会议', '住宿'], height: 5 },
  { id: 'bookstore', name: '倍阅书店', short: '书', category: '服务', element: ['node', 7966698967], desc: '校园书店，靠近艺术馆与新体育馆。', tags: ['书店', '文具'], height: 3 },
  { id: 'supermarket', name: '教育超市', short: '超', category: '服务', element: ['node', 1124414147], desc: '中百超市·教育超市，校园中西部，西苑小区东侧。', tags: ['超市', '日用'], height: 3 },
  { id: 'cainiao', name: '菜鸟驿站', short: '驿', category: '服务', element: ['node', 7925663899], desc: '荟园片区菜鸟驿站，取件可用「取件码」页记包裹。', tags: ['快递', '取件'], height: 3 },
  // 地标 / 景观
  { id: 'youth-lake', name: '青年湖', short: '湖', category: '地标', element: ['way', 99812526], desc: '校园北部景观湖，湖边适合散步。', tags: ['散步', '风景'], height: 1 },
  { id: 'flower-field', name: '120花田', short: '花', category: '地标', element: ['way', 924853589], desc: '校园西南部种植景观区。', tags: ['散步', '风景'], height: 1 },
  { id: 'fruit-garden', name: '果树观光示范园', short: '果', category: '科研', element: ['way', 934903231], desc: '校园东南部果树试验与观光园。', tags: ['科研', '基地'], height: 2 },
]
const places = []
const placeShapes = {}
const refTag = ref => {
  const [prefix, id] = ref.split('/')
  return `${prefix === 'node' ? 'n' : prefix === 'way' ? 'w' : 'r'}${id}`
}
for (const def of PLACE_DEFS) {
  let stats = null
  if (def.wgs) { const [w, h] = def.size || [16, 12]; stats = placeFromWgs(def.wgs, w, h) }
  else if (def.elementRefs) stats = statsForRefs(def.elementRefs)
  else if (def.buildingName) stats = statsForNameBuildings(def.buildingName)
  else if (def.element) stats = placeFromElement(byId(def.element[0], def.element[1]))
  if (!stats) { console.warn('跳过找不到几何的地点:', def.id, def.name); continue }
  const buildingRefs = def.elementRefs
    ? def.elementRefs.map(refTag)
    : (def.element ? (def.element[0] === 'node' ? [] : [refTag(`${def.element[0]}/${def.element[1]}`)]) : (stats.refs || []))
  if (stats.rings && stats.rings.length) placeShapes[def.id] = stats.rings
  places.push({
    id: def.id,
    name: def.name,
    short: def.short,
    category: def.category,
    x: stats.x,
    y: stats.y,
    w: Math.round(stats.w),
    h: Math.round(stats.h),
    height: def.height,
    description: def.desc,
    tags: def.tags,
    buildingRef: buildingRefs.length ? buildingRefs : undefined,
  })
}

// ---------- 7.5 像素地图栅格：8 单位一格，地形 + 建筑层高 -----------------
const PIXEL_STEP = 8
const PIXEL_W = Math.floor(MAP_W / PIXEL_STEP)
const PIXEL_H = Math.ceil(MAP_H / PIXEL_STEP)
function pointInProjRing(x, y, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
function rasterPoly(grid, ring, ch) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
  for (const [x, y] of ring) { if (x < x1) x1 = x; if (y < y1) y1 = y; if (x > x2) x2 = x; if (y > y2) y2 = y }
  const gx1 = Math.max(0, Math.floor(x1 / PIXEL_STEP)), gx2 = Math.min(PIXEL_W - 1, Math.floor(x2 / PIXEL_STEP))
  const gy1 = Math.max(0, Math.floor(y1 / PIXEL_STEP)), gy2 = Math.min(PIXEL_H - 1, Math.floor(y2 / PIXEL_STEP))
  for (let gy = gy1; gy <= gy2; gy += 1) {
    for (let gx = gx1; gx <= gx2; gx += 1) {
      const px = gx * PIXEL_STEP + PIXEL_STEP / 2, py = gy * PIXEL_STEP + PIXEL_STEP / 2
      if (pointInProjRing(px, py, ring)) grid[gy][gx] = ch
    }
  }
}
const terrainGrid = Array.from({ length: PIXEL_H }, () => Array(PIXEL_W).fill('.'))
for (const g of greens) rasterPoly(terrainGrid, g.ring, 'g')
for (const s of sports) rasterPoly(terrainGrid, s.ring, 's')
for (const w of waters) rasterPoly(terrainGrid, w.ring, 'w')
const ROAD_GLYPH = { path: 'p', service: 'r', campus: 'r', major: 'R' }
const ROAD_CELL_RADIUS = { path: 0.5, service: 0.6, campus: 1.05, major: 1.65 }
for (const kind of ['path', 'service', 'campus', 'major']) {
  for (const road of roads.filter(r => r.kind === kind)) {
    const pts = road.path
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1]
      const len = Math.hypot(bx - ax, by - ay)
      const steps = Math.max(1, Math.ceil(len / (PIXEL_STEP * 0.35)))
      for (let s = 0; s <= steps; s += 1) {
        const x = ax + ((bx - ax) * s) / steps, y = ay + ((by - ay) * s) / steps
        const cx = Math.floor(x / PIXEL_STEP), cy = Math.floor(y / PIXEL_STEP)
        const r = ROAD_CELL_RADIUS[kind]
        const span = Math.ceil(r)
        for (let dy = -span; dy <= span; dy += 1) {
          for (let dx = -span; dx <= span; dx += 1) {
            const gx = cx + dx, gy = cy + dy
            if (gx < 0 || gy < 0 || gx >= PIXEL_W || gy >= PIXEL_H) continue
            if (dx * dx + dy * dy > r * r) continue
            if (terrainGrid[gy][gx] === 'w') continue
            terrainGrid[gy][gx] = ROAD_GLYPH[kind]
          }
        }
      }
    }
  }
}
const buildingGrid = Array.from({ length: PIXEL_H }, () => Array(PIXEL_W).fill('0'))
for (const b of buildingParts) {
  const hMap = b.height * scale * 1.4
  const cls = String(hMap <= 2.5 ? 1 : hMap <= 4.5 ? 2 : hMap <= 6.5 ? 3 : 4)
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
  for (const [x, y] of b.ring) { if (x < x1) x1 = x; if (y < y1) y1 = y; if (x > x2) x2 = x; if (y > y2) y2 = y }
  const gx1 = Math.max(0, Math.floor(x1 / PIXEL_STEP)), gx2 = Math.min(PIXEL_W - 1, Math.floor(x2 / PIXEL_STEP))
  const gy1 = Math.max(0, Math.floor(y1 / PIXEL_STEP)), gy2 = Math.min(PIXEL_H - 1, Math.floor(y2 / PIXEL_STEP))
  for (let gy = gy1; gy <= gy2; gy += 1) {
    for (let gx = gx1; gx <= gx2; gx += 1) {
      const x = gx * PIXEL_STEP, y = gy * PIXEL_STEP
      const pts = [[x + 4, y + 4], [x, y], [x + PIXEL_STEP, y], [x, y + PIXEL_STEP], [x + PIXEL_STEP, y + PIXEL_STEP]]
      if (pts.some(([px, py]) => pointInProjRing(px, py, b.ring))) {
        if (Number(buildingGrid[gy][gx]) < Number(cls)) buildingGrid[gy][gx] = cls
      }
    }
  }
}
const pixelTerrain = terrainGrid.map(row => row.join(''))
const pixelBuildings = buildingGrid.map(row => row.join(''))

// ---------- 8. 导出紧凑 TS ----------
const heightScale = 1 // place.height 已按地图单位手填；building height 转成地图单位
const buildingsOut = buildingParts.map(b => ({
  id: b.id,
  ref: b.ref,
  name: b.name,
  ring: b.ring,
  // 地图单位下建筑普遍只有 3–8 个单位高，乘 1.4 让 3D 等距有明显立体感（仅视觉夸张，不是真实高度）
  height: Math.round((b.height * scale * 1.4) * 10) / 10,
  category: b.category === '其他' ? undefined : b.category,
}))
const outline = simplifyRing(closeAndClean(meterRing.map(p => [Math.round((p.x - minX) * scale), Math.round((p.y - minY) * scale)])), 1.2)
const roadsOut = roads.map(r => ({ k: r.kind, p: r.path }))
const watersOut = waters.map(w => w.ring)
const greensOut = greens.map(g => g.ring)
const sportsOut = sports.map(s => s.ring)
const compactPlaces = places.map(p => {
  const obj = { id: p.id, name: p.name, short: p.short, category: p.category, x: p.x, y: p.y, w: p.w, h: p.h, height: p.height, description: p.description, tags: p.tags }
  if (p.buildingRef && p.buildingRef.length) obj.buildingRef = p.buildingRef
  return obj
})

const ts = `/**
 * 华农主校区真实几何数据（离线精简版）。
 * 来源：OpenStreetMap（© OpenStreetMap contributors，ODbL 1.0），通过 Overpass 拉取后投影、简化、量化为 1000×${MAP_H} 画布。
 * 生成脚本：scripts/geo/build-campus-geo.mjs；原始数据另有备份，不在运行时联网。
 * 只作校园认路参考，非测绘/导航；新改扩建以学校官方地图为准。
 */
export const MAP_W = ${MAP_W}
export const MAP_H = ${MAP_H}
export const MAP_ATTRIBUTION = '地理数据 © OpenStreetMap 贡献者（ODbL）'
export type GeoBuildingCategory = '教学' | '食堂' | '宿舍' | '运动' | '服务' | '科研'
export type GeoRoadKind = 'major' | 'campus' | 'service' | 'path'
export type GeoBuilding = { id: string; ref: string; name?: string; ring: [number, number][]; height: number; category?: GeoBuildingCategory }
export type GeoRoad = { k: GeoRoadKind; p: [number, number][] }

export const CAMPUS_OUTLINE: [number, number][] = ${JSON.stringify(outline)}
export const CAMPUS_BUILDINGS: GeoBuilding[] = ${JSON.stringify(buildingsOut)}
export const CAMPUS_ROADS: GeoRoad[] = ${JSON.stringify(roadsOut)}
export const CAMPUS_WATERS: [number, number][][] = ${JSON.stringify(watersOut)}
export const CAMPUS_GREENS: [number, number][][] = ${JSON.stringify(greensOut)}
export const CAMPUS_SPORTS: [number, number][][] = ${JSON.stringify(sportsOut)}
export const CAMPUS_GEO_PLACES: {
  id: string; name: string; short: string; category: '教学' | '食堂' | '宿舍' | '运动' | '服务' | '地标' | '科研';
  x: number; y: number; w: number; h: number; height: number; description: string; tags: string[]; buildingRef?: string[];
}[] = ${JSON.stringify(compactPlaces)}
export const CAMPUS_PLACE_SHAPES: Record<string, [number, number][][]> = ${JSON.stringify(placeShapes)}
export const PIXEL_GRID = ${PIXEL_STEP}
export const PIXEL_COLS = ${PIXEL_W}
export const PIXEL_ROWS = ${PIXEL_H}
export const CAMPUS_PIXEL_TERRAIN: string[] = ${JSON.stringify(pixelTerrain)}
export const CAMPUS_PIXEL_BUILDINGS: string[] = ${JSON.stringify(pixelBuildings)}
`
writeFileSync(outputPath, ts, 'utf8')

const namedBuildings = buildingParts.filter(b => b.name).length
console.log(JSON.stringify({
  outputPath, bytes: Buffer.byteLength(ts), map: [MAP_W, MAP_H], scaleUnitsPerMeter: Number(scale.toFixed(4)),
  pixel: [PIXEL_W, PIXEL_H], pixelBuildings: buildingGrid.flat().filter(v => v !== '0').length,
  outlinePts: outline.length, buildings: buildingsOut.length, namedBuildings, roads: roadsOut.length,
  waters: watersOut.length, greens: greensOut.length, sports: sportsOut.length, places: compactPlaces.length,
  placesMissing: PLACE_DEFS.filter(d => !compactPlaces.some(p => p.id === d.id)).map(d => `${d.id}:${d.name}`),
}, null, 2))