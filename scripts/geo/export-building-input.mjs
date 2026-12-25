/**
 * 把某个校园建筑（按名称）从 campusGeo 里导出成 Blender 建模输入 JSON：轮廓换算成真实米制、以轮廓中心为原点、Y 轴朝北。
 * 用法：node --experimental-strip-types scripts/geo/export-building-input.mjs 图书馆 [输出路径]
 * 默认输出：E:\zlk-build\models\building-input.json
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const name = process.argv[2] || '图书馆'
const outPath = process.argv[3] || 'E:\\zlk-build\\models\\building-input.json'

const geo = await import('../../src/data/campusGeo.ts')
const twin = JSON.parse((await import('node:fs')).readFileSync(new URL('../../pack-src/campus-twin.json', import.meta.url), 'utf8'))

// map 单位 → 米：build-campus-geo.mjs 里 MAP_W=1000 对应 校区经度跨度 + 两侧 35m padding
const osm = JSON.parse((await import('node:fs')).readFileSync(new URL('../../output/osm-hzau.json', import.meta.url), 'utf8'))
const rel = osm.elements.find(e => e.type === 'relation' && e.id === 10811687)
const lat0 = (rel.bounds.minlat + rel.bounds.maxlat) / 2
const mPerLon = 111320 * Math.cos((lat0 * Math.PI) / 180)
const spanX = (rel.bounds.maxlon - rel.bounds.minlon) * mPerLon + 70
const metersPerUnit = spanX / geo.MAP_W

const idx = geo.CAMPUS_BUILDINGS.findIndex(b => b.name === name)
if (idx < 0) throw new Error(`campusGeo 里找不到建筑：${name}`)
const b = geo.CAMPUS_BUILDINGS[idx]
const meta = twin.buildings[idx] || [500, 6, 6, 0]

let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
for (const [x, y] of b.ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y) }
const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2
// map 的 y 轴朝南（向下），Blender 的 Y 轴朝北 → 取反
const ring = b.ring.map(([x, y]) => [Number(((x - cx) * metersPerUnit).toFixed(3)), Number(-((y - cy) * metersPerUnit).toFixed(3))])

let area2 = 0
for (let i = 0; i < ring.length; i += 1) { const a = ring[i], c = ring[(i + 1) % ring.length]; area2 += a[0] * c[1] - c[0] * a[1] }

const out = {
  name,
  ref: b.ref,
  category: b.category || null,
  floors: meta[2],
  floorHeight: 3.9,
  metersPerUnit: Number(metersPerUnit.toFixed(4)),
  footprintAreaM2: Math.round(Math.abs(area2) / 2),
  ring,
}
mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, JSON.stringify(out, null, 1))
console.log(`[building-input] ${name} → ${outPath}`)
console.log(`  floors=${out.floors} floorHeight=${out.floorHeight} area=${out.footprintAreaM2}m² ring=${ring.length}pt metersPerUnit=${out.metersPerUnit}`)
console.log(`  bbox=${(maxX - minX) * metersPerUnit | 0}m × ${(maxY - minY) * metersPerUnit | 0}m`)