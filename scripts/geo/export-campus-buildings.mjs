/**
 * 导出全校 423 栋建筑给 Blender 批量建模用：
 * 输入：src/data/campusGeo.ts（真实 OSM 轮廓）+ pack-src/campus-twin.json（层数/配色种子）+ output/osm-hzau.json（求米制比例）
 * 输出：E:\zlk-build\models\campus-buildings.json
 * 坐标系：校区统一米制（x 东、y 北），原点=地图中心 (MAP_W/2, MAP_H/2)。图书馆 index 单独标出（已有 hand-made 精模）。
 * 用法：node --experimental-strip-types scripts/geo/export-campus-buildings.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const outPath = process.argv[2] || 'E:\\zlk-build\\models\\campus-buildings.json'
const geo = await import('../../src/data/campusGeo.ts')
const twin = JSON.parse(readFileSync(new URL('../../pack-src/campus-twin.json', import.meta.url), 'utf8'))
const osm = JSON.parse(readFileSync(new URL('../../output/osm-hzau.json', import.meta.url), 'utf8'))
const rel = osm.elements.find(e => e.type === 'relation' && e.id === 10811687)
const lat0 = (rel.bounds.minlat + rel.bounds.maxlat) / 2
const mPerLon = 111320 * Math.cos((lat0 * Math.PI) / 180)
const metersPerUnit = ((rel.bounds.maxlon - rel.bounds.minlon) * mPerLon + 70) / geo.MAP_W
const CX = geo.MAP_W / 2, CY = geo.MAP_H / 2

const round3 = n => Math.round(n * 1000) / 1000
const list = []
let skipped = 0
geo.CAMPUS_BUILDINGS.forEach((b, i) => {
  const meta = twin.buildings[i] || [500, 6, 6, 0]
  const [seedI, kind, floorsRaw, tone] = meta
  // 清环：去连续重复点 + 去闭合重复点
  const pts = []
  for (const [x, y] of b.ring) {
    const mx = round3((x - CX) * metersPerUnit), my = round3(-(y - CY) * metersPerUnit)
    const last = pts[pts.length - 1]
    if (!last || last[0] !== mx || last[1] !== my) pts.push([mx, my])
  }
  if (pts.length > 2 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop()
  if (pts.length < 3) { skipped += 1; return }
  let a2 = 0, per = 0
  for (let k = 0; k < pts.length; k += 1) {
    const p = pts[k], q = pts[(k + 1) % pts.length]
    a2 += p[0] * q[1] - q[0] * p[1]
    per += Math.hypot(q[0] - p[0], q[1] - p[1])
  }
  const area = Math.abs(a2) / 2
  if (area < 4) { skipped += 1; return }
  let ring = pts
  if (a2 < 0) ring = pts.slice().reverse() // 统一逆时针（外法线 = (dy, -dx)）
  const floors = Math.max(2, Math.min(13, floorsRaw || 6))
  list.push({
    idx: i, id: b.id, ref: b.ref, name: b.name || null, category: b.category || null,
    kind, tone, seed: seedI / 1000, floors, floorHeight: 3.9,
    ring, areaM2: Math.round(area), perimeterM: Math.round(per),
    facadeM2: Math.round(per * floors * 3.6),
  })
})
mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, JSON.stringify({ metersPerUnit: Number(metersPerUnit.toFixed(4)), buildings: list }), 'utf8')
console.log(`[campus-buildings] ${list.length} 栋（跳过 ${skipped}）→ ${outPath}`)
console.log(`  library =`, list.filter(x => x.name === '图书馆').map(x => ({ idx: x.idx, floors: x.floors, area: x.areaM2 })))
const fac = list.map(x => x.facadeM2).sort((a, b) => b - a)
console.log(`  facade m²: max=${fac[0]} p90=${fac[Math.floor(fac.length * 0.1)]} median=${fac[Math.floor(fac.length / 2)]} min=${fac[fac.length - 1]}`)