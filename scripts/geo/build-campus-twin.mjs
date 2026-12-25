#!/usr/bin/env node
/**
 * 校园数字孪生扩展数据：在 campusGeo.ts 的真实几何之上，生成 3D 渲染需要的派生数据
 * （楼层/配色种子、运动场地类型、停车场、行道树、路灯、停放车辆）。
 * 用法：node scripts/geo/build-campus-twin.mjs output/osm-hzau.json src/data/campusGeo.ts pack-src/campus-twin.json
 * 输出是 JSON 数据包（1.8.2 起按需下载，不进 APK），传到 zlk-assets 的 map-packs/campus-twin.json。
 * 地理数据 © OpenStreetMap contributors, ODbL 1.0。树木/路灯/车辆为程序化布点，仅作视觉示意，非实测。
 */
import { readFileSync, writeFileSync } from 'node:fs'

const [, , rawPath = 'output/osm-hzau.json', geoPath = 'src/data/campusGeo.ts', outPath = 'pack-src/campus-twin.json'] = process.argv
const raw = JSON.parse(readFileSync(rawPath, 'utf8'))
const elements = raw.elements
const geoText = readFileSync(geoPath, 'utf8')

function grabArray(text, name) {
  const start = text.indexOf(`export const ${name}`)
  if (start < 0) throw new Error(`campusGeo.ts 里找不到 ${name}`)
  const eq = text.indexOf('= [', start)
  const open = eq + 2
  let depth = 0, inStr = false, esc = false
  for (let i = open; i < text.length; i += 1) {
    const c = text[i]
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue }
    if (c === '"') { inStr = true; continue }
    if (c === '[') depth += 1
    else if (c === ']') { depth -= 1; if (depth === 0) return JSON.parse(text.slice(open, i + 1)) }
  }
  throw new Error(`${name} 数组未闭合`)
}

const OUTLINE = grabArray(geoText, 'CAMPUS_OUTLINE')
const BUILDINGS = grabArray(geoText, 'CAMPUS_BUILDINGS')
const ROADS = grabArray(geoText, 'CAMPUS_ROADS')
const WATERS = grabArray(geoText, 'CAMPUS_WATERS')
const GREENS = grabArray(geoText, 'CAMPUS_GREENS')
const SPORTS = grabArray(geoText, 'CAMPUS_SPORTS')

// ---------- 投影（与 build-campus-geo.mjs 保持一致，用来对齐原始 OSM 的场地类型） ----------
const byKey = new Map(elements.map(el => [`${el.type}/${el.id}`, el]))
const relCampus = byKey.get('relation/10811687')
if (!relCampus) throw new Error('OSM 响应里找不到 relation 10811687')
const outerParts = relCampus.members.filter(m => m.role === 'outer' && Array.isArray(m.geometry)).map(m => m.geometry)
const campusRing = []
for (const part of outerParts) for (const p of part) {
  const last = campusRing[campusRing.length - 1]
  if (!last || last.lat !== p.lat || last.lon !== p.lon) campusRing.push({ lat: p.lat, lon: p.lon })
}
if (campusRing.length > 1) {
  const a = campusRing[0], b = campusRing[campusRing.length - 1]
  if (a.lat === b.lat && a.lon === b.lon) campusRing.pop()
}
const lats = campusRing.map(p => p.lat), lons = campusRing.map(p => p.lon)
const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2
const lon0 = (Math.min(...lons) + Math.max(...lons)) / 2
const M_PER_LAT = 110574
const M_PER_LON = 111320 * Math.cos((lat0 * Math.PI) / 180)
const toMeters = p => ({ x: (p.lon - lon0) * M_PER_LON, y: (lat0 - p.lat) * M_PER_LAT })
const meterRing = campusRing.map(toMeters)
const xs = meterRing.map(p => p.x), ys = meterRing.map(p => p.y)
const padMeters = 35
const minX = Math.min(...xs) - padMeters, maxX = Math.max(...xs) + padMeters
const minY = Math.min(...ys) - padMeters, maxY = Math.max(...ys) + padMeters
const MAP_W = 1000
const scale = MAP_W / (maxX - minX)
const project = p => { const m = toMeters(p); return [Math.round((m.x - minX) * scale), Math.round((m.y - minY) * scale)] }

function pointInRingXY(x, y, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]
    const hit = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi
    if (hit) inside = !inside
  }
  return inside
}
function bboxOfRings(rings) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
  for (const ring of rings) for (const [x, y] of ring) { if (x < x1) x1 = x; if (y < y1) y1 = y; if (x > x2) x2 = x; if (y > y2) y2 = y }
  return { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 }
}
function ringArea(ring) {
  let s = 0
  for (let i = 0; i < ring.length; i += 1) { const a = ring[i], b = ring[(i + 1) % ring.length]; s += a[0] * b[1] - b[0] * a[1] }
  return Math.abs(s) / 2
}
function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length]
    const f = x1 * y2 - x2 * y1
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f
  }
  if (Math.abs(a) < 1e-6) { const n = ring.length || 1; return [ring.reduce((s, p) => s + p[0], 0) / n, ring.reduce((s, p) => s + p[1], 0) / n] }
  return [cx / (3 * a), cy / (3 * a)]
}
function distPointSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}
function pointInRingMeters(pt, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, yi = ring[i].y, xj = ring[j].x, yj = ring[j].y
    const hit = (yi > pt.y) !== (yj > pt.y) && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi
    if (hit) inside = !inside
  }
  return inside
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
function closeAndClean(arr) {
  const ring = arr.slice()
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop()
  const out = []
  for (const p of ring) { const last = out[out.length - 1]; if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p) }
  if (out.length > 2 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop()
  return out
}
function simplifyOpen(points, tolerance) {
  if (points.length <= 2) return points
  const sq = tolerance * tolerance
  const sqSeg = (p, a, b) => {
    let x = a[0], y = a[1], dx = b[0] - x, dy = b[1] - y
    if (dx !== 0 || dy !== 0) {
      const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy)
      if (t > 1) { x = b[0]; y = b[1] } else if (t > 0) { x += dx * t; y += dy * t }
    }
    dx = p[0] - x; dy = p[1] - y
    return dx * dx + dy * dy
  }
  const step = (first, last) => {
    let maxDist = sq, index = -1
    for (let i = first + 1; i < last; i += 1) { const d = sqSeg(points[i], points[first], points[last]); if (d > maxDist) { index = i; maxDist = d } }
    if (index === -1) return []
    return [...step(first, index), index, ...step(index, last)]
  }
  const keep = new Set([0, points.length - 1, ...step(0, points.length - 1)])
  return [...keep].sort((a, b) => a - b).map(i => points[i])
}
function simplifyRing(ring, tolerance) {
  if (ring.length <= 4) return ring
  let far = 0, best = -1
  for (let i = 1; i < ring.length; i += 1) { const d = (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2; if (d > best) { best = d; far = i } }
  const a = simplifyOpen(ring.slice(0, far + 1), tolerance)
  const b = simplifyOpen([...ring.slice(far), ring[0]], tolerance)
  return closeAndClean([...a, ...b.slice(1, -1)])
}

// 确定性伪随机
function mulberry32(seed) {
  let t = seed >>> 0
  return () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296 }
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } return h >>> 0 }
const rnd = mulberry32(20261222)

// ---------- 1. 运动场地类型（与 CAMPUS_SPORTS 严格同序） ----------
const sportsRaw = []
for (const el of elements) {
  if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 4) continue
  const g = el.geometry
  if (g[0].lat !== g[g.length - 1].lat || g[0].lon !== g[g.length - 1].lon) continue
  const tags = el.tags || {}
  const c = toMeters(g[0])
  const inside = pointInRingMeters(c, meterRing) || distToRingMeters(c, meterRing) <= 45
  if (!inside) continue
  if (['pitch', 'track', 'sports_centre', 'playground'].includes(tags.leisure)) {
    const ring = simplifyRing(closeAndClean(g.map(project)), 1.8)
    if (ring.length < 3 || ringArea(ring) < 8) continue
    const sport = String(tags.sport || '').split(';')
    let type = 'court'
    if (tags.leisure === 'track') type = 'track'
    else if (sport.includes('basketball')) type = 'basketball'
    else if (sport.includes('tennis')) type = 'tennis'
    else if (sport.includes('soccer') || sport.includes('football')) type = 'soccer'
    else if (sport.includes('volleyball')) type = 'volleyball'
    else if (sport.includes('badminton')) type = 'badminton'
    else if (tags.leisure === 'playground') type = 'ground'
    sportsRaw.push(type)
  }
}
if (sportsRaw.length !== SPORTS.length) throw new Error(`运动场地数量对不上：raw=${sportsRaw.length} geo=${SPORTS.length}`)
const sportCounts = {}
for (const t of sportsRaw) sportCounts[t] = (sportCounts[t] || 0) + 1

// ---------- 2. 停车场多边形 ----------
const PARKING = []
for (const el of elements) {
  if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 4) continue
  const tags = el.tags || {}
  if (tags.amenity !== 'parking') continue
  const g = el.geometry
  if (g[0].lat !== g[g.length - 1].lat || g[0].lon !== g[g.length - 1].lon) continue
  const c = toMeters(g[0])
  if (!pointInRingMeters(c, meterRing) && distToRingMeters(c, meterRing) > 35) continue
  const ring = simplifyRing(closeAndClean(g.map(project)), 1.6)
  if (ring.length < 3 || ringArea(ring) < 10) continue
  // 只保留在校内（或紧贴边界）的停车场
  const cen = ringCentroid(ring)
  if (!pointInRingXY(cen[0], cen[1], OUTLINE)) continue
  PARKING.push(ring)
}

// ---------- 3. 建筑派生：楼层 / 配色种子 / 类别 ----------
const KIND = { 教学: 0, 科研: 1, 宿舍: 2, 食堂: 3, 运动: 4, 服务: 5 }
const TWIN_BUILDINGS = BUILDINGS.map(b => {
  const h = hashStr(b.id)
  const seed = (h % 1000) / 1000
  const kind = KIND[b.category] ?? 6
  const area = ringArea(b.ring)
  let floors = Math.round(b.height * 1.55 + (seed - 0.5) * 1.1)
  if (area < 30) floors = Math.min(floors, 4)
  if (area < 12) floors = Math.min(floors, 3)
  floors = Math.max(2, Math.min(13, floors))
  const tone = (h >>> 10) % 4
  return [Math.round(seed * 1000), kind, floors, tone]
})

// ---------- 4. 植被 / 树木布点 ----------
const outlineBox = bboxOfRings([OUTLINE])
const buildingBoxes = BUILDINGS.map(b => ({ b, r: b.ring, box: bboxOfRings([b.ring]) }))
const waterBoxes = WATERS.map(r => ({ r, box: bboxOfRings([r]) }))
const sportBoxes = SPORTS.map(r => ({ r, box: bboxOfRings([r]) }))
const greenBoxes = GREENS.map(r => ({ r, box: bboxOfRings([r]), area: ringArea(r) }))
const inBox = (x, y, box, m = 0) => x >= box.x1 - m && x <= box.x2 + m && y >= box.y1 - m && y <= box.y2 + m

// 路段网格（用于最近距离）
const SEG_CELL = 24
const segGrid = new Map()
const SEGS = []
function addSeg(ax, ay, bx, by, kind) {
  const idx = SEGS.length
  SEGS.push([ax, ay, bx, by, kind])
  const x1 = Math.floor(Math.min(ax, bx) / SEG_CELL), x2 = Math.floor(Math.max(ax, bx) / SEG_CELL)
  const y1 = Math.floor(Math.min(ay, by) / SEG_CELL), y2 = Math.floor(Math.max(ay, by) / SEG_CELL)
  for (let gx = x1; gx <= x2; gx += 1) for (let gy = y1; gy <= y2; gy += 1) {
    const key = gx + ',' + gy
    let bucket = segGrid.get(key)
    if (!bucket) { bucket = []; segGrid.set(key, bucket) }
    bucket.push(idx)
  }
}
for (const road of ROADS) {
  for (let i = 0; i < road.p.length - 1; i += 1) addSeg(road.p[i][0], road.p[i][1], road.p[i + 1][0], road.p[i + 1][1], road.k)
}
function nearestRoadDist(x, y, maxDist = 14) {
  const r = Math.ceil(maxDist / SEG_CELL)
  const gx = Math.floor(x / SEG_CELL), gy = Math.floor(y / SEG_CELL)
  let best = Infinity
  for (let ix = gx - r; ix <= gx + r; ix += 1) for (let iy = gy - r; iy <= gy + r; iy += 1) {
    const bucket = segGrid.get(ix + ',' + iy)
    if (!bucket) continue
    for (const idx of bucket) {
      const s = SEGS[idx]
      const d = distPointSeg(x, y, s[0], s[1], s[2], s[3])
      if (d < best) best = d
    }
  }
  return best
}
function blockedByPoly(x, y, boxes, margin) {
  for (const { r, box } of boxes) {
    if (!inBox(x, y, box, margin)) continue
    if (pointInRingXY(x, y, r)) return true
  }
  return false
}
function isFree(x, y, { roadClear = 2.6, buildingMargin = 1.6, waterMargin = 2.2, sportMargin = 2.4, insideTol = true } = {}) {
  if (insideTol ? !pointInRingXY(x, y, OUTLINE) : false) return false
  if (blockedByPoly(x, y, buildingBoxes, buildingMargin)) return false
  if (blockedByPoly(x, y, waterBoxes, waterMargin)) return false
  if (blockedByPoly(x, y, sportBoxes, sportMargin)) return false
  if (nearestRoadDist(x, y, roadClear + 1) < roadClear) return false
  return true
}

const TREES = []
const treeGrid = new Map()
const TREE_CELL = 6
function treeTooClose(x, y, minD) {
  const gx = Math.floor(x / TREE_CELL), gy = Math.floor(y / TREE_CELL)
  for (let ix = gx - 1; ix <= gx + 1; ix += 1) for (let iy = gy - 1; iy <= gy + 1; iy += 1) {
    const bucket = treeGrid.get(ix + ',' + iy)
    if (!bucket) continue
    for (const t of bucket) if (Math.hypot(t[0] - x, t[1] - y) < minD) return true
  }
  return false
}
function pushTree(x, y, s, type, shade, minD = 2.4) {
  if (treeTooClose(x, y, minD)) return false
  const t = [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(s * 100) / 100, type, Math.round(shade * 100) / 100]
  TREES.push(t)
  const key = Math.floor(x / TREE_CELL) + ',' + Math.floor(y / TREE_CELL)
  let bucket = treeGrid.get(key)
  if (!bucket) { bucket = []; treeGrid.set(key, bucket) }
  bucket.push(t)
  return true
}

// 4a. 绿地内成片树（大块农田/果园稀疏，校园核心区浓密）
for (const g of greenBoxes) {
  const step = g.area > 2200 ? 11 : 6.4
  for (let x = g.box.x1; x <= g.box.x2; x += step) for (let y = g.box.y1; y <= g.box.y2; y += step) {
    const px = x + (rnd() - 0.5) * step * 0.9, py = y + (rnd() - 0.5) * step * 0.9
    if (!inBox(px, py, g.box)) continue
    if (!pointInRingXY(px, py, g.r)) continue
    const density = g.area > 2200 ? 0.3 : 0.78
    if (rnd() > density) continue
    if (!isFree(px, py, { roadClear: 2.2, buildingMargin: 1.2, sportMargin: 1.5, waterMargin: 1.6 })) continue
    const roll = rnd()
    const type = roll < 0.16 ? 2 : roll < 0.42 ? 1 : 0
    pushTree(px, py, 0.72 + rnd() * 0.55, type, rnd(), type === 2 ? 1.6 : 2.2)
    if (TREES.length > 3600) break
  }
}
const greenTreeCount = TREES.length

// 4b. 沿路行道树（两侧交错）
for (const road of ROADS) {
  if (road.k === 'major' && rnd() < 0.35) continue
  const spacing = road.k === 'path' ? 9 : 7.4
  const offset = road.k === 'major' ? 3.6 : road.k === 'path' ? 2.2 : 2.9
  let acc = rnd() * spacing
  let side = rnd() < 0.5 ? 1 : -1
  for (let i = 0; i < road.p.length - 1; i += 1) {
    const [ax, ay] = road.p[i], [bx, by] = road.p[i + 1]
    const len = Math.hypot(bx - ax, by - ay)
    if (len < 0.5) continue
    const dx = (bx - ax) / len, dy = (by - ay) / len
    let d = acc
    while (d < len) {
      const px = ax + dx * d - dy * offset * side, py = ay + dy * d + dx * offset * side
      side = -side
      if (isFree(px, py, { roadClear: 1.9, buildingMargin: 1.4, sportMargin: 1.8, waterMargin: 1.6 })) {
        const type = rnd() < 0.18 ? 1 : 0
        pushTree(px, py, 0.68 + rnd() * 0.5, type, rnd(), 2.3)
      }
      d += spacing
      if (TREES.length > 4200) break
    }
    acc = d - len
  }
}
const roadTreeCount = TREES.length - greenTreeCount

// 4c. 建筑周边补树
for (const { b, box } of buildingBoxes) {
  if (TREES.length > 4300) break
  const cx = box.x1 + box.w / 2, cy = box.y1 + box.h / 2
  const tries = b.category ? 4 : 2
  for (let t = 0; t < tries; t += 1) {
    const ang = rnd() * Math.PI * 2
    const rx = box.w / 2 + 2.2 + rnd() * 5.5, ry = box.h / 2 + 2.2 + rnd() * 5.5
    const px = cx + Math.cos(ang) * rx, py = cy + Math.sin(ang) * ry
    if (!isFree(px, py, { roadClear: 1.7, buildingMargin: 1.5, sportMargin: 1.6, waterMargin: 1.6 })) continue
    pushTree(px, py, 0.7 + rnd() * 0.5, rnd() < 0.28 ? 1 : 0, rnd(), 2.4)
  }
}

// ---------- 5. 路灯（沿路两侧交错；校园内为主） ----------
const LAMPS = []
const lampGrid = new Map()
const LAMP_CELL = 8
function pushLamp(x, y) {
  if (!pointInRingXY(x, y, OUTLINE)) return
  if (blockedByPoly(x, y, buildingBoxes, 0.8) || blockedByPoly(x, y, waterBoxes, 0.6) || blockedByPoly(x, y, sportBoxes, 0.6)) return
  const gx = Math.floor(x / LAMP_CELL), gy = Math.floor(y / LAMP_CELL)
  for (let ix = gx - 1; ix <= gx + 1; ix += 1) for (let iy = gy - 1; iy <= gy + 1; iy += 1) {
    const bucket = lampGrid.get(ix + ',' + iy)
    if (bucket) for (const l of bucket) if (Math.hypot(l[0] - x, l[1] - y) < 5) return
  }
  const l = [Math.round(x * 10) / 10, Math.round(y * 10) / 10]
  LAMPS.push(l)
  const key = gx + ',' + gy
  let bucket = lampGrid.get(key)
  if (!bucket) { bucket = []; lampGrid.set(key, bucket) }
  bucket.push(l)
}
const LAMP_SPACING = { major: 14, campus: 10.5, service: 15, path: 26 }
const LAMP_OFFSET = { major: 4.8, campus: 2.9, service: 2.5, path: 2.2 }
for (const road of ROADS) {
  const spacing = LAMP_SPACING[road.k] ?? 14
  const offset = LAMP_OFFSET[road.k] ?? 2.8
  let acc = spacing * 0.4
  let side = 1
  for (let i = 0; i < road.p.length - 1; i += 1) {
    const [ax, ay] = road.p[i], [bx, by] = road.p[i + 1]
    const len = Math.hypot(bx - ax, by - ay)
    if (len < 0.8) continue
    const dx = (bx - ax) / len, dy = (by - ay) / len
    let d = acc
    while (d < len) {
      const px = ax + dx * d - dy * offset * side, py = ay + dy * d + dx * offset * side
      side = -side
      pushLamp(px, py)
      d += spacing
    }
    acc = d - len
  }
}

// ---------- 6. 停放车辆（停车场排布 + 路侧） ----------
const CARS = []
function longestEdgeAngle(ring) {
  let best = -1, angle = 0
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    const d = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
    if (d > best) { best = d; angle = Math.atan2(b[1] - a[1], b[0] - a[0]) }
  }
  return angle
}
for (const ring of PARKING) {
  const box = bboxOfRings([ring])
  const ang = longestEdgeAngle(ring)
  const ux = Math.cos(ang), uy = Math.sin(ang)
  const vx = -uy, vy = ux
  const cx = box.x1 + box.w / 2, cy = box.y1 + box.h / 2
  const span = Math.hypot(box.w, box.h) / 2 + 2
  for (let u = -span; u <= span; u += 3.4) for (let v = -span; v <= span; v += 6.0) {
    const px = cx + ux * u + vx * v, py = cy + uy * u + vy * v
    if (!pointInRingXY(px, py, ring)) continue
    if (rnd() > 0.42) continue
    CARS.push([Math.round(px * 10) / 10, Math.round(py * 10) / 10, Math.round((ang * 180 / Math.PI + 90 + (rnd() < 0.5 ? 0 : 180) + 360) % 360), Math.floor(rnd() * 6)])
    if (CARS.length > 170) break
  }
  if (CARS.length > 170) break
}
// 停车场不够时，在 service / campus 路边补少量路侧停车
const parkingLotCarCount = CARS.length
if (CARS.length < 110) {
  const roadside = ROADS.filter(r => r.k === 'service' || r.k === 'campus')
  for (const road of roadside) {
    if (CARS.length > 130) break
    if (road.p.length < 2 || rnd() < 0.4) continue
    let acc = 6 + rnd() * 10
    for (let i = 0; i < road.p.length - 1 && CARS.length <= 130; i += 1) {
      const [ax, ay] = road.p[i], [bx, by] = road.p[i + 1]
      const len = Math.hypot(bx - ax, by - ay)
      if (len < 1) continue
      const dx = (bx - ax) / len, dy = (by - ay) / len
      for (let d = acc; d < len && CARS.length <= 130; d += 9 + rnd() * 8) {
        if (rnd() < 0.45) continue
        const side = rnd() < 0.5 ? 1 : -1
        const px = ax + dx * d - dy * 3.1 * side, py = ay + dy * d + dx * 3.1 * side
        if (!isFree(px, py, { roadClear: 2.0, buildingMargin: 1.5, sportMargin: 1.5, waterMargin: 1.5 })) continue
        CARS.push([Math.round(px * 10) / 10, Math.round(py * 10) / 10, Math.round((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360), Math.floor(rnd() * 6)])
      }
      acc = 5 + rnd() * 8
    }
  }
}

// ---------- 7. 导出（1.8.2 起输出 JSON 数据包，不打进安装包，放 zlk-assets/map-packs 按需下载） ----------
const round1 = n => Math.round(n * 10) / 10
const parkingOut = PARKING.map(r => r.map(([x, y]) => [x, y]))
const out = {
  buildings: TWIN_BUILDINGS,
  sportKinds: sportsRaw,
  parking: parkingOut,
  trees: TREES,
  lamps: LAMPS,
  cars: CARS,
  stats: { buildings: BUILDINGS.length, roads: ROADS.length, waters: WATERS.length, greens: GREENS.length, sports: SPORTS.length, places: 54, trees: TREES.length, lamps: LAMPS.length, cars: CARS.length, parkingLots: PARKING.length },
}
const text = JSON.stringify(out)
writeFileSync(outPath, text, 'utf8')
console.log(JSON.stringify({
  outPath, bytes: Buffer.byteLength(text), buildings: BUILDINGS.length, sports: SPORTS.length, sportCounts,
  parkingLots: PARKING.length, cars: CARS.length, parkingLotCarCount,
  trees: TREES.length, greenTreeCount, roadTreeCount,
  lamps: LAMPS.length,
}))