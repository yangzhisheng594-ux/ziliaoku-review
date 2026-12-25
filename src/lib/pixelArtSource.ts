/**
 * 像素校园画稿源（1.7.2 v8 画法，1.8.2 起挪出主包）：星露谷原版画风 × 华农真实校园。
 *
 * 这份代码只在打包前用 tools/pixel-export.html 在真实浏览器里跑一次，把 3000×2064 的整幅画稿
 * 导出成 pack-src/campus-pixel.webp → 传 zlk-assets/map-packs/ 按需下载；
 * 主包不再 import 本文件（手机端只画下载好的整图，避免 3D 切像素时几千个 sprite 重绘把内存顶爆）。
 *
 * - 主楼按 OSM 真实轮廓做 2.5D 挤出（长条/回字/多翼现代平顶楼），小型无名附属屋保留星露谷式小屋 sprite；
 * - 运动场对照高德/卫星瓦片重画，道路/水体按 OSM 真实几何画细线，并裁掉 relation 误并入的南侧/东南尾段；
 * - 配色对齐星露谷原图；世界尺度 3×（源画布 3000×2064），单栋楼可放大到 42 倍看清门窗；
 * - 树沿用星露谷橡树/樱花/松树比例，避让真实建筑轮廓；对象按底边 Y 排序形成 2.5D 遮挡。
 */
import {
  CAMPUS_BUILDINGS, CAMPUS_OUTLINE, CAMPUS_PIXEL_TERRAIN, CAMPUS_ROADS, CAMPUS_SPORTS, CAMPUS_WATERS,
  FULL_MAP_VIEW, PIXEL_COLS, PIXEL_GRID, PIXEL_ROWS,
} from './campusMap'
type RGB = [number, number, number]
type GeoBuilding = (typeof CAMPUS_BUILDINGS)[number]
type RoofStyle = { base: RGB; light: RGB; dark: RGB; hi: RGB; ridge: RGB }
type WallPattern = 'siding' | 'brick' | 'stone' | 'timber'
type WallStyle = {
  wall: RGB; light: RGB; shade: RGB; trim: RGB; base: RGB; baseDark: RGB
  glass: RGB; glassLight: RGB; glassDark: RGB; pattern: WallPattern
}
type Look = { roof: RoofStyle; wall: WallStyle; frame: RGB }
type TreePalette = { outline: RGB; dark: RGB; mid: RGB; light: RGB; hi: RGB; trunkOutline: RGB; trunkDark: RGB; trunkMid: RGB; trunkLight: RGB }
type Variant = 'grand' | 'hall' | 'row' | 'house' | 'clinic' | 'shed'
type SignKind = 'cross' | 'book' | 'bowl' | 'flag' | 'flask' | 'star' | 'bed' | 'shield' | 'none'

const G = PIXEL_GRID
/** 1 地图单位 = 3 像素：2D 的 1024×688 校园展开为 3072×2115 源画布，单栋楼可放大到看清瓦片/窗棂。 */
const WORLD_SCALE = 3
const CELL = G * WORLD_SCALE
const O = { x: FULL_MAP_VIEW.x, y: FULL_MAP_VIEW.y }
const mx = (x: number) => (x - O.x) * WORLD_SCALE
const my = (y: number) => (y - O.y) * WORLD_SCALE

/**
 * 像素图裁剪轮廓：OSM relation 10811687 的顶点 63–99 是一段误并入的南侧/东南尾段
 * （延伸到校外的窄条与底边，用户已红线剔除）；这里在 [62] 与 [100] 之间直接收口，
 * 只影响像素视图，不改 2D/3D 共用的原始轮廓数据。
 */
const PIXEL_OUTLINE: [number, number][] = [
  ...CAMPUS_OUTLINE.slice(0, 63),
  ...CAMPUS_OUTLINE.slice(100),
]

function rgb(c: RGB, a = 1): string {
  return a === 1 ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${a})`
}

function mix(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t))
  return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)]
}

function hash2(x: number, y: number, salt = 0): number {
  let h = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= Math.imul(salt + 17, 3266489917)
  h = Math.imul(h ^ (h >>> 16), 2246822519)
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

const OUTLINE: RGB = [52, 32, 22]
/** 调色板对齐《星露谷物语》原图：高饱和嫩绿草地、暖橙土路、暖棕石板、亮青蓝水，告别灰暗土色。 */
const P = {
  paper: [240, 226, 192] as RGB,
  paperDot: [226, 209, 172] as RGB,
  paperLine: [204, 184, 146] as RGB,
  outline: OUTLINE,
  grass: [118, 190, 78] as RGB,
  grassLight: [144, 210, 100] as RGB,
  grassBright: [170, 226, 122] as RGB,
  grassDark: [94, 160, 66] as RGB,
  grassDeep: [58, 118, 56] as RGB,
  lawn: [136, 204, 90] as RGB,
  lawnLight: [160, 222, 110] as RGB,
  lawnDark: [116, 184, 78] as RGB,
  dirt: [220, 164, 88] as RGB,
  dirtLight: [240, 192, 120] as RGB,
  dirtDark: [178, 124, 64] as RGB,
  dirtDeep: [108, 70, 40] as RGB,
  lane: [198, 162, 112] as RGB,
  laneLight: [226, 194, 146] as RGB,
  laneDark: [154, 120, 82] as RGB,
  cobble: [172, 146, 112] as RGB,
  cobbleLight: [208, 184, 146] as RGB,
  cobbleDark: [132, 108, 80] as RGB,
  cobbleDeep: [80, 58, 40] as RGB,
  sand: [228, 190, 124] as RGB,
  sandLight: [246, 216, 154] as RGB,
  sandDark: [186, 148, 94] as RGB,
  sandDeep: [110, 82, 52] as RGB,
  water: [72, 166, 194] as RGB,
  waterLight: [124, 212, 228] as RGB,
  waterFoam: [228, 248, 244] as RGB,
  waterDark: [46, 126, 154] as RGB,
  waterDeep: [28, 88, 116] as RGB,
  lily: [126, 190, 96] as RGB,
  lilyDark: [64, 122, 70] as RGB,
  blossomPink: [244, 166, 198] as RGB,
  pebble: [164, 146, 120] as RGB,
  pebbleLight: [204, 186, 160] as RGB,
  pebbleDark: [98, 82, 64] as RGB,
  stone: [166, 148, 124] as RGB,
  stoneLight: [206, 188, 164] as RGB,
  stoneDark: [100, 84, 68] as RGB,
  window: [250, 220, 144] as RGB,
  windowGlint: [255, 248, 228] as RGB,
  smoke: [230, 224, 210] as RGB,
  gold: [232, 188, 84] as RGB,
  track: [202, 88, 64] as RGB,
  trackDark: [146, 58, 44] as RGB,
  field: [92, 178, 78] as RGB,
  fieldLight: [116, 204, 96] as RGB,
  court: [86, 158, 132] as RGB,
  courtClay: [214, 118, 84] as RGB,
  courtBlue: [102, 148, 176] as RGB,
  line: [248, 242, 216] as RGB,
}

/** 星露谷原版 8 套配色：适度提高饱和度与明度，贴近原图暖亮色，不做灰暗写实。 */
const LOOKS_RAW: Look[] = [
  { // 0 奶油壁板 + 橘红瓦（农场主屋）
    roof: { base: [178, 88, 54], light: [208, 118, 74], dark: [114, 54, 38], hi: [232, 152, 98], ridge: [148, 68, 44] },
    wall: {
      wall: [226, 182, 132], light: [246, 214, 172], shade: [180, 132, 90], trim: [72, 46, 34],
      base: [136, 124, 106], baseDark: [74, 64, 54], glass: [126, 166, 176], glassLight: [176, 212, 214],
      glassDark: [68, 106, 122], pattern: 'siding',
    },
    frame: [74, 108, 126],
  },
  { // 1 蓝灰木筋墙 + 酒红瓦
    roof: { base: [102, 42, 78], light: [136, 64, 106], dark: [56, 24, 48], hi: [174, 98, 136], ridge: [78, 32, 62] },
    wall: {
      wall: [108, 142, 152], light: [142, 178, 184], shade: [74, 106, 118], trim: [34, 48, 68],
      base: [112, 112, 108], baseDark: [60, 60, 62], glass: [120, 164, 174], glassLight: [174, 208, 210],
      glassDark: [64, 102, 118], pattern: 'timber',
    },
    frame: [236, 232, 218],
  },
  { // 2 米白壁板 + 石板瓦
    roof: { base: [96, 94, 96], light: [132, 128, 128], dark: [58, 56, 58], hi: [172, 166, 162], ridge: [78, 74, 74] },
    wall: {
      wall: [220, 208, 184], light: [248, 238, 214], shade: [172, 158, 132], trim: [82, 62, 46],
      base: [132, 122, 108], baseDark: [72, 64, 54], glass: [126, 166, 176], glassLight: [184, 212, 214],
      glassDark: [68, 106, 122], pattern: 'siding',
    },
    frame: [78, 58, 42],
  },
  { // 3 石墙 + 胡桃木瓦
    roof: { base: [94, 62, 44], light: [128, 88, 62], dark: [52, 32, 24], hi: [166, 124, 88], ridge: [70, 46, 34] },
    wall: {
      wall: [142, 132, 114], light: [178, 168, 148], shade: [96, 88, 74], trim: [54, 40, 30],
      base: [102, 94, 82], baseDark: [54, 48, 42], glass: [120, 156, 164], glassLight: [174, 202, 202],
      glassDark: [60, 92, 106], pattern: 'stone',
    },
    frame: [54, 40, 30],
  },
  { // 4 红砖墙 + 暗酒红瓦
    roof: { base: [96, 44, 50], light: [132, 66, 68], dark: [54, 24, 32], hi: [176, 102, 88], ridge: [68, 30, 38] },
    wall: {
      wall: [172, 106, 70], light: [208, 138, 96], shade: [122, 68, 46], trim: [62, 38, 30],
      base: [120, 104, 88], baseDark: [62, 52, 44], glass: [126, 160, 168], glassLight: [184, 208, 206],
      glassDark: [64, 94, 108], pattern: 'brick',
    },
    frame: [240, 228, 206],
  },
  { // 5 蜂蜜木墙 + 锈陶瓦
    roof: { base: [166, 96, 58], light: [202, 132, 82], dark: [102, 54, 38], hi: [232, 172, 114], ridge: [132, 70, 44] },
    wall: {
      wall: [192, 152, 104], light: [222, 188, 138], shade: [138, 104, 70], trim: [66, 44, 32],
      base: [126, 110, 92], baseDark: [68, 56, 46], glass: [126, 162, 170], glassLight: [182, 208, 206],
      glassDark: [64, 96, 110], pattern: 'siding',
    },
    frame: [68, 46, 32],
  },
  { // 6 米白灰泥 + 苔绿瓦（半木筋）
    roof: { base: [92, 108, 66], light: [126, 142, 88], dark: [54, 66, 40], hi: [166, 178, 114], ridge: [72, 86, 52] },
    wall: {
      wall: [222, 204, 168], light: [246, 232, 202], shade: [174, 154, 120], trim: [62, 48, 36],
      base: [138, 126, 108], baseDark: [72, 62, 52], glass: [126, 164, 172], glassLight: [184, 212, 212],
      glassDark: [64, 98, 112], pattern: 'timber',
    },
    frame: [84, 58, 40],
  },
  { // 7 暖砖墙 + 青灰瓦（不用蓝色瓦顶，避免被看成水面）
    roof: { base: [96, 118, 110], light: [130, 152, 142], dark: [60, 78, 74], hi: [168, 188, 176], ridge: [78, 98, 92] },
    wall: {
      wall: [180, 118, 82], light: [214, 150, 106], shade: [130, 76, 50], trim: [58, 38, 30],
      base: [126, 110, 94], baseDark: [66, 56, 48], glass: [128, 162, 172], glassLight: [188, 212, 212],
      glassDark: [66, 96, 112], pattern: 'brick',
    },
    frame: [236, 222, 196],
  },
]

function boostRgb(c: RGB, sat: number, lift: number): RGB {
  const lum = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11
  return [
    clamp(Math.round(lum + (c[0] - lum) * sat + lift), 0, 255),
    clamp(Math.round(lum + (c[1] - lum) * sat + lift), 0, 255),
    clamp(Math.round(lum + (c[2] - lum) * sat + lift), 0, 255),
  ]
}
function brightLook(l: Look): Look {
  return {
    roof: {
      base: boostRgb(l.roof.base, 1.28, 20), light: boostRgb(l.roof.light, 1.28, 20), dark: boostRgb(l.roof.dark, 1.22, 16),
      hi: boostRgb(l.roof.hi, 1.24, 16), ridge: boostRgb(l.roof.ridge, 1.24, 14),
    },
    wall: {
      wall: boostRgb(l.wall.wall, 1.16, 12), light: boostRgb(l.wall.light, 1.14, 12), shade: boostRgb(l.wall.shade, 1.16, 10),
      trim: boostRgb(l.wall.trim, 1.1, 6), base: boostRgb(l.wall.base, 1.12, 12), baseDark: boostRgb(l.wall.baseDark, 1.1, 8),
      glass: boostRgb(l.wall.glass, 1.22, 10), glassLight: boostRgb(l.wall.glassLight, 1.18, 10), glassDark: boostRgb(l.wall.glassDark, 1.2, 8),
      pattern: l.wall.pattern,
    },
    frame: boostRgb(l.frame, 1.08, 6),
  }
}
const LOOKS: Look[] = LOOKS_RAW.map(brightLook)

/** 校医院/门诊：亮白壁板 + 苔绿瓦 + 屋顶红十字（不用蓝瓦，免得被当成水面）。 */
const CLINIC_LOOK: Look = brightLook({
  roof: { base: [124, 146, 128], light: [158, 180, 160], dark: [78, 98, 82], hi: [198, 216, 194], ridge: [102, 124, 106] },
  wall: {
    wall: [236, 242, 236], light: [255, 255, 248], shade: [186, 204, 200], trim: [104, 72, 52],
    base: [164, 158, 146], baseDark: [92, 86, 78], glass: [144, 192, 210], glassLight: [218, 242, 246],
    glassDark: [74, 128, 150], pattern: 'siding',
  },
  frame: [104, 72, 52],
})

/** 图书馆：亮奶油石墙 + 鲜陶土橘瓦。 */
const LIBRARY_LOOK: Look = brightLook({
  roof: { ...LOOKS[0].roof, base: [224, 108, 58], light: [248, 152, 88], dark: [154, 64, 38], hi: [255, 198, 126] },
  wall: { ...LOOKS[0].wall, wall: [248, 226, 184], light: [255, 244, 212], shade: [204, 174, 132], pattern: 'stone' },
  frame: [78, 108, 124],
})

/** 无名附属建筑/机房：轻微压色保留暖亮基底，不再压成一片黑灰。 */
function mutedLook(look: Look, amount: number): Look {
  const mute = (c: RGB): RGB => mix(c, [178, 158, 130], amount)
  const roof = look.roof
  const wall = look.wall
  return {
    roof: { base: mute(roof.base), light: mute(roof.light), dark: mute(roof.dark), hi: mute(roof.hi), ridge: mute(roof.ridge) },
    wall: {
      wall: mute(wall.wall), light: mute(wall.light), shade: mute(wall.shade), trim: mute(wall.trim),
      base: mute(wall.base), baseDark: mute(wall.baseDark), glass: mute(wall.glass), glassLight: mute(wall.glassLight),
      glassDark: mute(wall.glassDark), pattern: wall.pattern,
    },
    frame: mute(look.frame),
  }
}
const SHED_LOOKS: Look[] = [
  mutedLook(LOOKS[3], 0.1),
  mutedLook(LOOKS[5], 0.2),
  mutedLook(LOOKS[6], 0.18),
  mutedLook(LOOKS[0], 0.16),
]

/** 体育馆主馆：暖橘陶瓦大跨屋顶 + 奶油石墙，屋顶画天窗。 */
const ARENA_LOOK: Look = brightLook({
  roof: { ...LOOKS[0].roof, base: [190, 108, 64], light: [222, 146, 88], dark: [126, 68, 44], hi: [248, 190, 124], ridge: [158, 84, 50] },
  wall: { ...LOOKS[0].wall, wall: [242, 228, 200], light: [255, 244, 222], shade: [188, 168, 136], pattern: 'stone' },
  frame: LOOKS[0].frame,
})
const OLD_ARENA_LOOK: Look = brightLook({
  roof: { ...LOOKS[6].roof, base: [112, 136, 112], light: [146, 170, 142], dark: [68, 88, 72], hi: [186, 206, 174], ridge: [88, 110, 90] },
  wall: { ...LOOKS[4].wall },
  frame: LOOKS[4].frame,
})
const LANDMARK_BUILDINGS: GeoBuilding[] = [
  {
    id: 'poi-gym', ref: 'poi-gym', name: '新体育馆', height: 9, category: '服务',
    ring: [[686, 230], [706, 230], [706, 264], [686, 264]],
  },
  {
    id: 'poi-old-gym', ref: 'poi-old-gym', name: '老体育馆', height: 8, category: '服务',
    ring: [[652, 284], [674, 284], [674, 306], [652, 306]],
  },
]

const TREE_OAK: TreePalette = {
  outline: [24, 72, 38], dark: [28, 98, 46], mid: [48, 142, 58], light: [92, 188, 72], hi: [156, 226, 104],
  trunkOutline: [58, 36, 20], trunkDark: [110, 68, 34], trunkMid: [160, 104, 52], trunkLight: [206, 146, 80],
}
const TREE_PINE: TreePalette = {
  outline: [20, 62, 48], dark: [24, 86, 62], mid: [42, 120, 78], light: [72, 154, 92], hi: [118, 190, 108],
  trunkOutline: [54, 34, 20], trunkDark: [104, 66, 34], trunkMid: [152, 102, 52], trunkLight: [200, 144, 78],
}
const TREE_PINK: TreePalette = {
  outline: [112, 58, 76], dark: [172, 88, 116], mid: [218, 126, 158], light: [246, 170, 198], hi: [255, 214, 230],
  trunkOutline: [64, 38, 26], trunkDark: [116, 70, 42], trunkMid: [162, 102, 58], trunkLight: [206, 140, 84],
}

const FLOWER_COLORS: RGB[] = [
  [255, 250, 228], [250, 208, 98], [246, 156, 186], [132, 194, 234], [238, 128, 108], [190, 152, 238],
]

// ---------- 像素几何/基础绘制 ----------

function pointInRing(x: number, y: number, ring: [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const hit = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi
    if (hit) inside = !inside
  }
  return inside
}

function fillPolyPx(ctx: CanvasRenderingContext2D, pts: [number, number][], color: string): void {
  let minY = Infinity
  let maxY = -Infinity
  for (const p of pts) {
    if (p[1] < minY) minY = p[1]
    if (p[1] > maxY) maxY = p[1]
  }
  ctx.fillStyle = color
  const y0 = Math.floor(minY)
  const y1 = Math.ceil(maxY)
  const xs: number[] = []
  for (let y = y0; y < y1; y += 1) {
    const yc = y + 0.5
    xs.length = 0
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
        xs.push(a[0] + ((yc - a[1]) * (b[0] - a[0])) / (b[1] - a[1]))
      }
    }
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xa = Math.floor(xs[i])
      const xb = Math.ceil(xs[i + 1])
      if (xb > xa) ctx.fillRect(xa, y, xb - xa, 1)
    }
  }
}

function linePx(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, width = 1): void {
  const dx = x1 - x0
  const dy = y1 - y0
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))))
  ctx.fillStyle = color
  for (let i = 0; i <= steps; i += 1) {
    const x = Math.round(x0 + (dx * i) / steps - width / 2)
    const y = Math.round(y0 + (dy * i) / steps - width / 2)
    ctx.fillRect(x, y, width, width)
  }
}

function strokePolyPx(ctx: CanvasRenderingContext2D, pts: [number, number][], color: string, width = 1): void {
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    linePx(ctx, a[0], a[1], b[0], b[1], color, width)
  }
}

function scaleRing(pts: [number, number][], cx: number, cy: number, k: number): [number, number][] {
  return pts.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k] as [number, number])
}

function pixelDisc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.fillStyle = color
  for (let dy = -r; dy < r; dy += 2) {
    const span = Math.sqrt(Math.max(0, r * r - (dy + 1) * (dy + 1)))
    const w = Math.max(2, Math.round(span / 2) * 2)
    const x = Math.round(cx - w / 2)
    ctx.fillRect(x, Math.round(cy + dy), w, 2)
  }
}

function campusPath(ctx: CanvasRenderingContext2D): void {
  ctx.beginPath()
  PIXEL_OUTLINE.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(mx(x), my(y))
    else ctx.lineTo(mx(x), my(y))
  })
  ctx.closePath()
}

function terrainAt(gx: number, gy: number): string {
  if (gx < 0 || gy < 0 || gx >= PIXEL_COLS || gy >= PIXEL_ROWS) return '.'
  return CAMPUS_PIXEL_TERRAIN[gy]?.[gx] || '.'
}

function terrainIsSoft(ch: string): boolean {
  return ch === 's' || ch === 'w'
}

// ---------- 地形（24px 大格 + 12px 子块细节） ----------

function paintGrass(ctx: CanvasRenderingContext2D, x: number, y: number, gx: number, gy: number, lawn: boolean): void {
  const patch = hash2(Math.floor(gx / 4), Math.floor(gy / 3), 9)
  const base = lawn
    ? (patch < 0.3 ? P.lawnLight : patch > 0.75 ? P.lawnDark : P.lawn)
    : (patch < 0.25 ? P.grassLight : patch > 0.78 ? P.grassDark : P.grass)
  ctx.fillStyle = rgb(base)
  ctx.fillRect(x, y, CELL, CELL)
  // 12px 子块微差，避免整格色块
  for (let sy = 0; sy < 2; sy += 1) {
    for (let sx = 0; sx < 2; sx += 1) {
      const h = hash2(gx * 2 + sx, gy * 2 + sy, 11)
      if (h < 0.22) {
        ctx.fillStyle = rgb(lawn ? P.lawnLight : P.grassLight, 0.55)
        ctx.fillRect(x + sx * 12, y + sy * 12, 12, 12)
      } else if (h > 0.8) {
        ctx.fillStyle = rgb(lawn ? P.lawnDark : P.grassDark, 0.5)
        ctx.fillRect(x + sx * 12, y + sy * 12, 12, 12)
      }
    }
  }
  // 草叶簇
  for (let i = 0; i < 3; i += 1) {
    const h = hash2(gx * 7 + i, gy * 5 + i, 14)
    if (h > 0.42) continue
    const bx = x + 2 + Math.floor(hash2(gx + i, gy, 15) * 18)
    const by = y + 2 + Math.floor(hash2(gx, gy + i, 16) * 17)
    ctx.fillStyle = rgb(P.grassDeep)
    ctx.fillRect(bx, by, 2, 5)
    ctx.fillRect(bx + 4, by + 1, 2, 4)
    ctx.fillStyle = rgb(P.grassBright)
    ctx.fillRect(bx - 2, by - 1, 2, 3)
    ctx.fillRect(bx + 2, by, 2, 2)
  }
}

function ringArea(ring: [number, number][]): number {
  let s = 0
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[(i + 1) % ring.length]
    s += x1 * y2 - x2 * y1
  }
  return Math.abs(s / 2)
}

/** Chaikin 圆角：OSM 水体多边形被简化成 4–6 个折点，圆滑两次才像自然湖塘而不是蓝三角。 */
function smoothRing(ring: [number, number][], iterations = 2): [number, number][] {
  let pts = ring
  for (let k = 0; k < iterations; k += 1) {
    const out: [number, number][] = []
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25])
      out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75])
    }
    pts = out
  }
  return pts
}

/**
 * 矢量道路/水体底图：在 1/3 分辨率离屏画布上按真实 OSM 线位/轮廓绘制，
 * 再最近邻放大 3× 贴回源画布，得到硬边像素质感且不再有 8 格大色块。
 */
function buildVectorGround(srcW: number, srcH: number): HTMLCanvasElement {
  const layer = document.createElement('canvas')
  layer.width = Math.ceil(srcW / WORLD_SCALE)
  layer.height = Math.ceil(srcH / WORLD_SCALE)
  // 后面要 getImageData 读 alpha，强制走 CPU 离屏画布，避免 GPU 画布刷新时显存暴涨（安卓 WebView 会 OOM 闪退）
  const g = layer.getContext('2d', { willReadFrequently: true })
  if (!g) return layer
  g.imageSmoothingEnabled = false
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.translate(-O.x, Math.round(-O.y))

  // 1) 真实水体多边形（过滤 OSM 里几十平米的装饰小水池，避免全图冒蓝点）
  const waters = CAMPUS_WATERS.filter(ring => ring.length >= 3 && ringArea(ring) >= 120)
  for (const rawRing of waters) {
    const ring = smoothRing(rawRing, 2)
    const path = new Path2D()
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    ring.forEach(([x, y], i) => {
      if (i === 0) path.moveTo(x, y)
      else path.lineTo(x, y)
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    })
    path.closePath()
    // 暖沙岸线 + 深水描边，替代方块蓝
    g.strokeStyle = rgb(P.sandLight)
    g.lineWidth = 2.6
    g.stroke(path)
    g.fillStyle = rgb(P.water)
    g.fill(path)
    g.strokeStyle = rgb(P.waterDark)
    g.lineWidth = 1.1
    g.stroke(path)
    g.save()
    g.clip(path)
    // 浅水边沿
    g.strokeStyle = rgb(P.waterLight, 0.55)
    g.lineWidth = 1.8
    g.stroke(path)
    // 像素波纹
    for (let y = Math.floor(y0); y <= y1; y += 4) {
      for (let x = Math.floor(x0); x <= x1; x += 7) {
        const h = hash2(x, y, 73)
        if (h > 0.24) continue
        const px = Math.round(x + (h * 19) % 5)
        const py = Math.round(y + (h * 37) % 3)
        if (!pointInRing(px + 1, py + 0.5, ring)) continue
        g.fillStyle = rgb(h < 0.16 ? P.waterLight : P.waterDark, 0.85)
        g.fillRect(px, py, 2, 1)
      }
    }
    g.restore()
  }

  // 2) 真实 OSM 道路：细线按等级分宽，最宽的城市主干道也不过 5 个地图像素（约 16m）
  type RoadVisual = { w: number; halo: number; fill: RGB; edge: RGB }
  const ROAD_VISUALS: Record<string, RoadVisual> = {
    path: { w: 1, halo: 2, fill: P.dirt, edge: P.dirtDeep },
    service: { w: 2, halo: 4, fill: P.lane, edge: P.cobbleDeep },
    campus: { w: 3, halo: 5, fill: mix(P.cobble, P.lane, 0.36), edge: P.cobbleDeep },
    major: { w: 5, halo: 7, fill: mix(P.stone, P.cobble, 0.3), edge: P.stoneDark },
  }
  for (const kind of ['path', 'service', 'campus', 'major'] as const) {
    const vis = ROAD_VISUALS[kind]
    const path = new Path2D()
    for (const road of CAMPUS_ROADS) {
      if (road.k !== kind || road.p.length < 2) continue
      road.p.forEach(([x, y], i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)))
    }
    g.setLineDash([])
    g.strokeStyle = rgb(vis.edge)
    g.lineWidth = vis.halo
    g.stroke(path)
    g.strokeStyle = rgb(vis.fill)
    g.lineWidth = vis.w
    g.stroke(path)
    if (kind === 'major') {
      // 城市道路中央米白虚线
      g.setLineDash([4, 4])
      g.strokeStyle = rgb(P.line, 0.58)
      g.lineWidth = 1
      g.stroke(path)
      g.setLineDash([])
    } else if (kind === 'campus') {
      // 校内主路：浅色碎石点划，压出石板路质感
      g.setLineDash([2, 5])
      g.strokeStyle = rgb(P.cobbleLight, 0.55)
      g.lineWidth = 1
      g.stroke(path)
      g.setLineDash([])
    }
  }
  return layer
}

function paintSand(ctx: CanvasRenderingContext2D, x: number, y: number, gx: number, gy: number): void {
  ctx.fillStyle = rgb(P.sand)
  ctx.fillRect(x, y, CELL, CELL)
  ctx.fillStyle = rgb(P.sandLight, 0.7)
  ctx.fillRect(x + 2, y + 3, 7, 2)
  ctx.fillRect(x + 13, y + 10, 8, 2)
  ctx.fillStyle = rgb(P.sandDark, 0.75)
  ctx.fillRect(x + 4, y + 14, 5, 2)
  ctx.fillRect(x + 15, y + 4, 4, 2)
  if (hash2(gx, gy, 52) > 0.7) {
    ctx.fillStyle = rgb(P.sandLight)
    ctx.fillRect(x + 16, y + 16, 3, 3)
  }
  if (!terrainIsSoft(terrainAt(gx, gy - 1))) {
    ctx.fillStyle = rgb(P.sandDeep)
    ctx.fillRect(x, y, CELL, 2)
    ctx.fillStyle = rgb(P.sandLight)
    ctx.fillRect(x, y + 2, CELL, 3)
  }
  if (!terrainIsSoft(terrainAt(gx - 1, gy))) {
    ctx.fillStyle = rgb(P.sandDeep)
    ctx.fillRect(x, y, 2, CELL)
    ctx.fillStyle = rgb(P.sandLight)
    ctx.fillRect(x + 2, y, 3, CELL)
  }
  if (!terrainIsSoft(terrainAt(gx, gy + 1))) {
    ctx.fillStyle = rgb(P.sandDark)
    ctx.fillRect(x, y + CELL - 4, CELL, 4)
  }
  if (!terrainIsSoft(terrainAt(gx + 1, gy))) {
    ctx.fillStyle = rgb(P.sandDark)
    ctx.fillRect(x + CELL - 4, y, 4, CELL)
  }
}

// ---------- 运动场（跑道/球场逐块铺） ----------

function paintSports(ctx: CanvasRenderingContext2D): void {
  type SportPoly = {
    index: number; pts: [number, number][]; ring: [number, number][]
    minX: number; maxX: number; minY: number; maxY: number; w: number; h: number; cx: number; cy: number
    bboxArea: number; polyArea: number; ratio: number
  }
  const polys: SportPoly[] = CAMPUS_SPORTS.map((ring, index) => {
    const pts: [number, number][] = ring.map(([x, y]) => [mx(x), my(y)])
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    let area2 = 0
    for (let i = 0; i < pts.length; i += 1) {
      const [x, y] = pts[i]
      const [nx, ny] = pts[(i + 1) % pts.length]
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minY = Math.min(minY, y); maxY = Math.max(maxY, y)
      area2 += x * ny - nx * y
    }
    const w = maxX - minX
    const h = maxY - minY
    const bboxArea = (w * h) / (WORLD_SCALE * WORLD_SCALE)
    const polyArea = Math.abs(area2 / 2) / (WORLD_SCALE * WORLD_SCALE)
    return {
      index, pts, ring, minX, maxX, minY, maxY, w, h,
      cx: (minX + maxX) / 2, cy: (minY + maxY) / 2,
      bboxArea, polyArea, ratio: polyArea / Math.max(1, bboxArea),
    }
  })
  const inPoly = (x: number, y: number, pts: [number, number][]): boolean => {
    let inside = false
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
      const [xi, yi] = pts[i]
      const [xj, yj] = pts[j]
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
    return inside
  }
  const capsulePath = (x: number, y: number, w: number, h: number): void => {
    const r = Math.min(w, h) / 2
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.lineTo(x + w - r, y)
    ctx.arcTo(x + w, y, x + w, y + r, r)
    ctx.lineTo(x + w, y + h - r)
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r)
    ctx.lineTo(x + r, y + h)
    ctx.arcTo(x, y + h, x, y + h - r, r)
    ctx.lineTo(x, y + r)
    ctx.arcTo(x, y, x + r, y, r)
    ctx.closePath()
  }
  const fillCapsule = (x: number, y: number, w: number, h: number, color: string): void => {
    capsulePath(x, y, w, h)
    ctx.fillStyle = color
    ctx.fill()
  }
  const strokeCapsule = (x: number, y: number, w: number, h: number, color: string, width: number): void => {
    capsulePath(x, y, w, h)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }

  // 真实布局：第一/第二/第三/附属学校运动场 = 红色椭圆跑道 + 绿色草皮足球场
  const trackIds = new Set([0, 3, 61])
  const tracks = polys.filter(p => trackIds.has(p.index))
  const drawTrack = (p: SportPoly): void => {
    const pad = 3
    const x = p.minX + pad
    const y = p.minY + pad
    const w = p.w - pad * 2
    const h = p.h - pad * 2
    // 浅暖色混凝土散水 + 深棕轮廓
    fillCapsule(x - 6, y - 6, w + 12, h + 12, rgb(OUTLINE))
    fillCapsule(x - 3, y - 3, w + 6, h + 6, rgb(mix(P.sandLight, P.line, 0.3)))
    // 红色塑胶跑道
    fillCapsule(x + 1, y + 1, w - 2, h - 2, rgb(OUTLINE))
    fillCapsule(x + 3, y + 3, w - 6, h - 6, rgb(P.track))
    const band = Math.max(7, Math.round(Math.min(w, h) * 0.115))
    // 跑道分道线（中线）
    strokeCapsule(x + 3 + band * 0.5, y + 3 + band * 0.5, w - 6 - band, h - 6 - band, rgb(P.line, 0.48), 1.5)
    // 内场：绿色草皮足球场
    const ix = x + 3 + band
    const iy = y + 3 + band
    const iw = w - 6 - band * 2
    const ih = h - 6 - band * 2
    fillCapsule(ix - 2, iy - 2, iw + 4, ih + 4, rgb(OUTLINE))
    fillCapsule(ix, iy, iw, ih, rgb(P.field))
    ctx.save()
    capsulePath(ix, iy, iw, ih)
    ctx.clip()
    for (let sy = Math.floor(iy); sy < iy + ih; sy += 14) {
      ctx.fillStyle = rgb(P.fieldLight, 0.62)
      ctx.fillRect(p.minX - 10, sy, p.w + 20, 7)
    }
    ctx.restore()
    strokeCapsule(ix, iy, iw, ih, rgb(P.line), 2)
    // 足球场白线：中线、中圈、禁区、球门区
    const fcx = ix + iw / 2
    const fcy = iy + ih / 2
    const vertical = ih >= iw
    const L = vertical ? ih : iw
    const W = vertical ? iw : ih
    ctx.save()
    capsulePath(ix, iy, iw, ih)
    ctx.clip()
    ctx.strokeStyle = rgb(P.line, 0.92)
    ctx.lineWidth = 1.5
    if (vertical) {
      linePx(ctx, ix, fcy, ix + iw, fcy, rgb(P.line, 0.92), 1.5)
      ctx.beginPath(); ctx.arc(fcx, fcy, W * 0.17, 0, Math.PI * 2); ctx.stroke()
      const boxW = W * 0.56
      const boxD = L * 0.16
      ctx.strokeRect(fcx - boxW / 2, iy + 2, boxW, boxD)
      ctx.strokeRect(fcx - boxW / 2, iy + ih - 2 - boxD, boxW, boxD)
      const gW = W * 0.26
      const gD = L * 0.065
      ctx.strokeRect(fcx - gW / 2, iy + 2, gW, gD)
      ctx.strokeRect(fcx - gW / 2, iy + ih - 2 - gD, gW, gD)
    } else {
      linePx(ctx, fcx, iy, fcx, iy + ih, rgb(P.line, 0.92), 1.5)
      ctx.beginPath(); ctx.arc(fcx, fcy, W * 0.17, 0, Math.PI * 2); ctx.stroke()
      const boxH = W * 0.56
      const boxD = L * 0.16
      ctx.strokeRect(ix + 2, fcy - boxH / 2, boxD, boxH)
      ctx.strokeRect(ix + iw - 2 - boxD, fcy - boxH / 2, boxD, boxH)
    }
    ctx.restore()
    // 起终点白线（跑道直道横切）
    const tick = Math.max(6, Math.round(band * 0.7))
    if (vertical) {
      ctx.fillStyle = rgb(P.line, 0.9)
      ctx.fillRect(Math.round(x + 3), Math.round(fcy - 1), tick + 2, 3)
      ctx.fillRect(Math.round(x + w - 3 - tick - 2), Math.round(fcy - 1), tick + 2, 3)
    } else {
      ctx.fillStyle = rgb(P.line, 0.9)
      ctx.fillRect(Math.round(fcx - 1), Math.round(y + 3), 3, tick + 2)
      ctx.fillRect(Math.round(fcx - 1), Math.round(y + h - 3 - tick - 2), 3, tick + 2)
    }
  }

  // 绿色球场（篮球/排球/网球）：统一草绿/青绿场地面 + 米白线，按真实球场网格排列
  const paintCourtCell = (x: number, y: number, w: number, h: number): void => {
    if (w < 8 || h < 12) return
    const rx = Math.round(x), ry = Math.round(y), rw = Math.round(w), rh = Math.round(h)
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(rx - 1, ry - 1, rw + 2, rh + 2)
    ctx.fillStyle = rgb(P.court)
    ctx.fillRect(rx, ry, rw, rh)
    ctx.fillStyle = rgb(P.grassLight, 0.2)
    ctx.fillRect(rx + 1, ry + 1, rw - 2, Math.max(2, Math.round(rh * 0.16)))
    const cx = rx + rw / 2
    const cy = ry + rh / 2
    const vertical = rh >= rw
    const lw = 1.25
    ctx.strokeStyle = rgb(P.line, 0.88)
    ctx.lineWidth = lw
    ctx.strokeRect(rx + 2, ry + 2, rw - 4, rh - 4)
    if (vertical) {
      linePx(ctx, cx, ry + 2, cx, ry + rh - 2, rgb(P.line, 0.88), lw)
      ctx.beginPath(); ctx.arc(cx, cy, Math.min(rw, rh) * 0.17, 0, Math.PI * 2); ctx.stroke()
      const keyW = Math.max(4, rw * 0.36)
      const keyH = Math.max(4, rh * 0.18)
      ctx.strokeRect(cx - keyW / 2, ry + 2, keyW, keyH)
      ctx.strokeRect(cx - keyW / 2, ry + rh - 2 - keyH, keyW, keyH)
    } else {
      linePx(ctx, rx + 2, cy, rx + rw - 2, cy, rgb(P.line, 0.88), lw)
      ctx.beginPath(); ctx.arc(cx, cy, Math.min(rw, rh) * 0.17, 0, Math.PI * 2); ctx.stroke()
      const keyH = Math.max(4, rh * 0.36)
      const keyW = Math.max(4, rw * 0.18)
      ctx.strokeRect(rx + 2, cy - keyH / 2, keyW, keyH)
      ctx.strokeRect(rx + rw - 2 - keyW, cy - keyH / 2, keyW, keyH)
    }
  }
  const drawCourtBlock = (p: SportPoly): void => {
    fillPolyPx(ctx, p.pts, rgb(OUTLINE))
    const innerX = Math.round(p.minX) + 1
    const innerY = Math.round(p.minY) + 1
    const innerW = Math.round(p.w) - 2
    const innerH = Math.round(p.h) - 2
    const gap = 2
    const cols = clamp(Math.round(innerW / 22), 1, 5)
    const rows = clamp(Math.round(innerH / 34), 1, 4)
    const cw = (innerW - gap * (cols - 1)) / cols
    const ch = (innerH - gap * (rows - 1)) / rows
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        paintCourtCell(innerX + c * (cw + gap), innerY + r * (ch + gap), cw, ch)
      }
    }
  }
  const drawLawnField = (p: SportPoly): void => {
    // 第三运动场片区等不规则绿地：柔和草皮条纹 + 深绿边缘，白线留给真实球场
    fillPolyPx(ctx, p.pts, rgb(P.grassDeep))
    const outer = scaleRing(p.pts, p.cx, p.cy, 0.965)
    fillPolyPx(ctx, outer, rgb(P.lawn))
    ctx.save()
    ctx.beginPath()
    outer.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
    ctx.closePath()
    ctx.clip()
    for (let sy = Math.floor(p.minY); sy < p.maxY; sy += 16) {
      ctx.fillStyle = rgb(P.lawnLight, 0.62)
      ctx.fillRect(p.minX, sy, p.w, 8)
    }
    ctx.restore()
    strokePolyPx(ctx, scaleRing(p.pts, p.cx, p.cy, 0.94), rgb(P.grassDark, 0.7), 2)
  }

  tracks.forEach(drawTrack)
  const rest = polys
    .filter(p => !tracks.includes(p))
    .filter(p => !tracks.some(t => t.bboxArea > p.bboxArea * 1.2 && inPoly(p.cx, p.cy, t.pts)))
    .sort((a, b) => b.bboxArea - a.bboxArea)
  for (const p of rest) {
    if (p.bboxArea > 900) {
      drawLawnField(p)
    } else {
      drawCourtBlock(p)
    }
  }
}

// ---------- 建筑外观分配 ----------

type Plan = {
  b: GeoBuilding
  x0: number; y0: number; x1: number; y1: number
  ax: number; baseY: number; topY: number; eaveY: number
  W: number; H: number; roofH: number; wallH: number
  look: Look; variant: Variant; sign: SignKind; digits: string
  storeys: number; seed: number; sortY: number
  /** 按真实 OSM 轮廓做 2.5D 挤出的现代校园建筑（命名主楼 + 大体量无名楼）；false 时走原小木屋 sprite */
  useReal: boolean
  /** 2.5D 立面挤出高度（px） */
  wallE: number
}

const DIGITS: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
}

function hashText(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) / 4294967296
}

function boxOf(b: GeoBuilding): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of b.ring) {
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return { x0, y0, x1, y1 }
}

function extractDigits(name: string): string {
  const cn: Record<string, string> = { 一: '1', 二: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9', 十: '10' }
  const arabic = name.match(/\d+/)
  if (arabic) return arabic[0].slice(0, 3)
  const cnNum = name.match(/([一二三四五六七八九十])(?=教学楼|食堂|栋)/)
  if (cnNum) return cn[cnNum[1]]
  const cn2 = name.match(/第([一二三四五六七八九十])/)
  if (cn2) return cn[cn2[1]]
  return ''
}

function pickLook(id: string, name: string, cat: string, bigBox: boolean, named: boolean): Look {
  if (/医院|门诊|住院|急诊/.test(name)) return CLINIC_LOOK
  if (/图书馆/.test(name)) return LIBRARY_LOOK
  const h = hashText(id + name)
  if (!named) {
    if (bigBox) return LOOKS[Math.floor(h * LOOKS.length) % LOOKS.length]
    return SHED_LOOKS[Math.floor(h * SHED_LOOKS.length) % SHED_LOOKS.length]
  }
  const pick = (pool: number[]) => LOOKS[pool[Math.floor(h * pool.length) % pool.length]]
  if (cat === '食堂') return pick(h > 0.5 ? [5, 0] : [0, 5])
  if (cat === '宿舍') return pick([0, 5, 4, 1, 6])
  if (cat === '教学') return pick([0, 1, 2, 4, 6])
  if (cat === '科研') return pick([3, 4, 2, 7])
  if (cat === '服务') {
    if (/活动中心|博物馆|艺术馆/.test(name)) return pick([6, 0, 7])
    return pick([0, 6, 2, 1, 5, 7])
  }
  return pick([0, 1, 3, 6, 5])
}

function planBuilding(b: GeoBuilding, index: number): Plan {
  const box = boxOf(b)
  const bw = Math.max(1.5, box.x1 - box.x0)
  const bh = Math.max(1.5, box.y1 - box.y0)
  // 斜向/南北向长条楼的 OSM 包围盒会偏窄：用 sqrt(bw*bh) 适度补偿，保证立面宽度接近真实体量
  const span = Math.max(bw, Math.min(bw * 2.2, Math.sqrt(bw * bh) * 1.12))
  let name = b.name || ''
  let cat = b.category || ''
  if (!name) {
    // OSM 没写名字、但高德/校园地名能确定用途的楼：按片区补回身份，宿舍按真实宿舍样式画
    const cx = (box.x0 + box.x1) / 2
    const cy = (box.y0 + box.y1) / 2
    if (cx >= 663 && cx <= 717 && cy >= 159 && cy <= 205) { name = '博园宿舍'; cat = '宿舍' }
    else if (cx >= 365 && cx <= 405 && cy >= 199 && cy <= 236) { name = '南苑宿舍'; cat = '宿舍' }
    else if (cx >= 489 && cx <= 511 && cy >= 250 && cy <= 272) { name = '宝积苑'; cat = '宿舍' }
    else if (cx >= 446 && cx <= 475 && cy >= 201 && cy <= 230) { name = '国际学术交流中心'; cat = '服务' }
    else if (cx >= 358 && cx <= 371 && cy >= 211 && cy <= 246) { name = '教育超市'; cat = '服务' }
    else if (cx >= 465 && cx <= 475 && cy >= 156 && cy <= 163) { name = '教工食堂'; cat = '食堂' }
  }
  const named = Boolean(name)
  const seed = hashText((b.id || '') + name + index) * 1000
  const digits = named ? extractDigits(name) : ''
  const clinic = named && /医院|门诊|住院|急诊/.test(name)
  const library = named && /图书馆/.test(name)
  const hall = named && (cat === '食堂' || /食堂/.test(name))
  const dorm = named && (cat === '宿舍' || /宿舍|\d+栋$/.test(name))
  const grandName = named && /图书馆|第一综合楼|第三教学楼|第四教学楼|人文社科楼|大学生活动中心|博物馆|艺术馆|行政楼|主楼/.test(name)
  const teaching = named && (cat === '教学' || /教学楼/.test(name))
  const research = named && cat === '科研'
  const arena = named && /体育馆/.test(name)

  // 命名主楼按星露谷比例放大但不再动辄 46px 起；无名附属房只给低矮压灰小屋，避免全图变成密集小屋海
  let minW = 34
  if (teaching) minW = 68
  if (hall) minW = 52
  if (dorm) minW = 42
  if (research) minW = 46
  if (clinic) minW = 78
  if (grandName) minW = 84
  if (arena) minW = /新体育馆/.test(name) ? 116 : 92
  const widthFactor = grandName || arena ? 1.06 : named ? 1.12 : 0.94
  const W = named
    ? Math.round(clamp(span * WORLD_SCALE * widthFactor + 6, minW, 220))
    : Math.round(clamp(span * WORLD_SCALE * widthFactor + 4, 13, 72))

  let variant: Variant
  if (!named) variant = 'shed'
  else if (arena) variant = 'grand'
  else if (clinic) variant = 'clinic'
  else if (grandName || W >= 104) variant = 'grand'
  else if (hall) variant = 'hall'
  else if (dorm) variant = 'row'
  else if (/^#|空调机房|动物房|动物房$/.test(name)) variant = 'shed'
  else variant = 'house'

  let H: number
  if (variant === 'grand') H = arena ? clamp(W * 0.86, 74, 104) : clamp(W * 0.96, 92, 188)
  else if (variant === 'clinic') H = clamp(W * 0.94, 64, 110)
  else if (variant === 'hall') H = clamp(W * 0.82, 52, 108)
  else if (variant === 'row') H = clamp(W * 0.78, 40, 82)
  else if (variant === 'shed') H = clamp(W * 0.62, 16, 40)
  else H = clamp(W * 0.94, 44, 108)

  const useReal = named || Math.max(bw, bh) >= 5.2
  const storeysRaw = Math.round((b.height || 3.9) / (useReal ? 3.0 : 2.0))
  let storeys = variant === 'shed' && !useReal ? 1 : clamp(storeysRaw, 1, useReal ? 6 : 4)
  if (dorm) storeys = clamp(Math.max(storeys, 5), 5, 6)
  let wallE = 0
  if (useReal) {
    // v8：立面挤出收着点，避免后排宿舍被前排高墙整栋挡住；宿舍固定 5–6 层、墙高上限 34px
    wallE = clamp(12 + storeys * 5, 18, 40)
    if (variant === 'grand') wallE = Math.max(wallE, 38)
    if (arena) wallE = Math.max(wallE, 46)
    if (variant === 'clinic') wallE = Math.max(wallE, 30)
    if (variant === 'hall') wallE = Math.max(wallE, 28)
    if (variant === 'row') wallE = clamp(Math.min(wallE, 34), 24, 34)
  }

  const look = arena
    ? (/新体育馆/.test(name) ? ARENA_LOOK : OLD_ARENA_LOOK)
    : pickLook(b.id || '', name, cat, Math.max(bw, bh) >= 7, named)
  let sign: SignKind = 'none'
  if (named) {
    if (clinic) sign = 'cross'
    else if (library) sign = 'book'
    else if (arena) sign = 'star'
    else if (hall) sign = 'bowl'
    else if (dorm) sign = 'bed'
    else if (cat === '教学') sign = 'flag'
    else if (cat === '科研') sign = 'flask'
    else if (/博物馆|艺术馆|活动中心/.test(name)) sign = 'star'
    else if (/派出所/.test(name)) sign = 'shield'
    else if (/行政楼|综合楼/.test(name)) sign = 'flag'
  }

  const baseY = my(box.y1)
  return {
    b, ...box,
    ax: mx((box.x0 + box.x1) / 2),
    baseY: useReal ? baseY : baseY + 4,
    topY: useReal ? my(box.y0) - wallE - 4 : 0,
    eaveY: useReal ? baseY - wallE : 0,
    W, H: useReal ? Math.round((box.y1 - box.y0) * WORLD_SCALE + wallE + 6) : H,
    roofH: 0, wallH: 0, look, variant, sign, digits, storeys, seed,
    useReal, wallE,
    sortY: baseY,
  }
}

function buildPlans(): Plan[] {
  const raw = [...CAMPUS_BUILDINGS, ...LANDMARK_BUILDINGS].map((b, i) => planBuilding(b, i))
  // 记录南边紧邻的上一栋，限制小屋 sprite 高度，避免联排宿舍把后排整栋挡住；真实轮廓楼不做压高
  for (const p of raw) {
    if (p.useReal) continue
    let cap = p.H
    for (const q of raw) {
      if (q === p) continue
      if (q.y1 > p.y0 + 0.8 || q.y0 >= p.y0) continue
      const overlap = Math.min(q.x1, p.x1) - Math.max(q.x0, p.x0)
      if (overlap < Math.min(q.x1 - q.x0, p.x1 - p.x0) * 0.4) continue
      const distPx = (p.y1 - q.y1) * WORLD_SCALE
      if (distPx >= 0 && distPx < p.H + 6) {
        // 南侧建筑 sprite 的屋顶不能高过北侧邻居的墙脚；留 6px 安全缝，避免把医院/后排宿舍挡掉半截
        const allowed = p.variant === 'shed' ? Math.max(16, distPx - 2) : Math.max(38, distPx - 6)
        if (allowed < cap) cap = allowed
      }
    }
    const minH = p.variant === 'shed' ? 16 : p.variant === 'row' ? 38 : 44
    p.H = Math.round(Math.max(minH, Math.min(p.H, cap)))
    p.roofH = Math.round(p.H * (p.variant === 'grand' ? 0.48 : p.variant === 'hall' ? 0.38 : p.variant === 'row' ? 0.42 : p.variant === 'shed' ? 0.46 : 0.44))
    p.wallH = p.H - p.roofH
    p.topY = p.baseY - p.H
    p.eaveY = p.topY + p.roofH
    // 大型建筑保留完整立面；小屋屋檐下至少留 10px 墙
    const minWall = p.variant === 'shed' ? 10 : 24
    if (p.wallH < minWall) {
      p.wallH = minWall
      p.roofH = Math.max(p.variant === 'shed' ? 8 : 14, p.H - minWall)
      p.topY = p.baseY - p.roofH - p.wallH
      p.eaveY = p.topY + p.roofH
      p.H = p.roofH + p.wallH
    }
  }
  return raw
}

// ---------- 建筑绘制：星露谷式人字山墙 sprite ----------

function drawWall(ctx: CanvasRenderingContext2D, x0: number, topY: number, W: number, wallH: number, look: Look, seed: number): void {
  const wall = look.wall
  const x1 = x0 + W
  const bottom = topY + wallH
  const fh = clamp(Math.round(wallH * 0.14), 5, 10)
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(x0 - 2, topY - 2, W + 4, wallH + 4)
  ctx.fillStyle = rgb(wall.wall)
  ctx.fillRect(x0, topY, W, wallH)

  if (wall.pattern === 'siding') {
    for (let ry = topY + 5; ry < bottom - fh; ry += 6) {
      ctx.fillStyle = rgb(wall.shade, 0.62)
      ctx.fillRect(x0 + 1, ry, W - 2, 1)
      ctx.fillStyle = rgb(wall.light, 0.7)
      ctx.fillRect(x0 + 1, ry + 1, W - 2, 1)
      // 错缝钉眼
      for (let rx = x0 + 6 + Math.floor(hash2(Math.round(ry), Math.round(seed), 201) * 10); rx < x1 - 8; rx += 24) {
        ctx.fillRect(rx, ry + 3, 1, 1)
      }
    }
  } else if (wall.pattern === 'brick') {
    for (let row = 0, ry = topY + 4; ry < bottom - fh; row += 1, ry += 6) {
      ctx.fillStyle = rgb(wall.shade, 0.68)
      ctx.fillRect(x0 + 1, ry + 5, W - 2, 1)
      const off = row % 2 === 0 ? 0 : 8
      for (let rx = x0 + 6 + off; rx < x1 - 3; rx += 16) {
        ctx.fillRect(rx, ry, 1, 5)
        if (hash2(row + rx, seed, 203) > 0.72) {
          ctx.fillStyle = rgb(wall.light, 0.5)
          ctx.fillRect(rx + 2, ry + 1, 8, 2)
          ctx.fillStyle = rgb(wall.shade, 0.68)
        }
      }
    }
  } else if (wall.pattern === 'stone') {
    for (let row = 0, ry = topY + 4; row < 12; row += 1, ry += 8) {
      if (ry >= bottom - fh) break
      ctx.fillStyle = rgb(wall.shade, 0.75)
      ctx.fillRect(x0 + 1, ry + 7, W - 2, 1)
      let rx = x0 + 3 + Math.floor(hash2(Math.round(seed), row, 207) * 10)
      while (rx < x1 - 6) {
        const bw = 12 + Math.floor(hash2(rx, row + seed, 208) * 12)
        ctx.fillRect(Math.min(rx + bw, x1 - 2), ry, 1, 7)
        if (hash2(rx, row, 209) > 0.45) {
          ctx.fillStyle = rgb(wall.light, 0.55)
          ctx.fillRect(rx + 1, ry + 1, Math.min(bw - 2, 8), 2)
          ctx.fillStyle = rgb(wall.shade, 0.75)
        }
        rx += bw + 1
      }
    }
  } else {
    // timber：灰泥/壁板底 + 深色木筋（参考原版蓝屋）
    for (let ry = topY + 8; ry < bottom - fh; ry += 9) {
      ctx.fillStyle = rgb(wall.shade, 0.35)
      ctx.fillRect(x0 + 4, ry, W - 8, 1)
    }
    ctx.fillStyle = rgb(wall.trim)
    ctx.fillRect(x0, topY, 5, wallH)
    ctx.fillRect(x1 - 5, topY, 5, wallH)
    ctx.fillRect(x0 + 5, topY, W - 10, 4)
    // 四角斜撑（阶梯像素）
    const brace = 12
    for (let i = 0; i < brace; i += 3) {
      ctx.fillRect(x0 + 5 + i, topY + 6 + i, 4, 4)
      ctx.fillRect(x1 - 9 - i, topY + 6 + i, 4, 4)
    }
    ctx.fillStyle = rgb(wall.light, 0.45)
    ctx.fillRect(x0 + 5, topY + 4, 2, wallH - fh - 4)
    ctx.fillRect(x1 - 7, topY + 4, 2, wallH - fh - 4)
  }

  // 角柱
  ctx.fillStyle = rgb(wall.trim)
  ctx.fillRect(x0, topY, 3, wallH - fh)
  ctx.fillRect(x1 - 3, topY, 3, wallH - fh)
  ctx.fillStyle = rgb(wall.light, 0.55)
  ctx.fillRect(x0 + 3, topY, 1, wallH - fh)
  ctx.fillRect(x1 - 4, topY, 1, wallH - fh)

  // 檐下阴影
  ctx.fillStyle = rgb(OUTLINE, 0.28)
  ctx.fillRect(x0, topY, W, 4)

  // 石砌墙裙
  ctx.fillStyle = rgb(wall.base)
  ctx.fillRect(x0, bottom - fh, W, fh)
  ctx.fillStyle = rgb(wall.baseDark)
  ctx.fillRect(x0, bottom - 2, W, 2)
  ctx.fillStyle = rgb(mix(wall.base, wall.light, 0.6))
  ctx.fillRect(x0, bottom - fh, W, 1)
  for (let sx = x0 + 9; sx < x1 - 4; sx += 13) {
    ctx.fillStyle = rgb(wall.baseDark, 0.7)
    ctx.fillRect(sx, bottom - fh, 1, fh - 2)
    ctx.fillRect(sx + 6, bottom - fh + 3, 1, fh - 5)
  }
}

function drawGableRoof(
  ctx: CanvasRenderingContext2D, cx: number, baseEaveY: number, W: number, roofH: number, look: Look,
  opts: { attic?: boolean; overhang?: number; ridgeCap?: boolean; seed?: number } = {},
): void {
  const style = look.roof
  const apexX = Math.round(cx)
  const overhang = opts.overhang ?? Math.max(3, Math.round(W * 0.025))
  const half = Math.round(W / 2) + overhang
  const topY = baseEaveY - roofH
  const seed = opts.seed ?? 0

  // 外轮廓三角
  fillPolyPx(ctx, [
    [apexX, topY - 3], [apexX - half - 4, baseEaveY + 3], [apexX + half + 4, baseEaveY + 3],
  ], rgb(OUTLINE))

  // 逐行铺设两坡瓦片
  const tileH = roofH >= 64 ? 12 : roofH >= 40 ? 9 : 7
  const tileW = roofH >= 64 ? 18 : roofH >= 40 ? 14 : 10
  const rightBase = mix(style.base, style.dark, 0.32)
  for (let ry = 0; ry < roofH; ry += 1) {
    const y = topY + ry
    const halfW = Math.max(0, Math.round(((ry + 1) / roofH) * half))
    if (halfW <= 0) continue
    const left = apexX - halfW
    const right = apexX + halfW
    const inBand = ry % tileH
    const band = Math.floor(ry / tileH)
    let lc = style.base
    let rc = rightBase
    if (inBand === 0 || inBand === 1) {
      lc = inBand === 0 ? style.hi : style.light
      rc = inBand === 0 ? mix(style.base, style.light, 0.35) : mix(style.base, style.dark, 0.1)
    } else if (inBand >= tileH - 2) {
      lc = mix(style.base, style.dark, 0.5)
      rc = style.dark
    } else if (ry > roofH * 0.72) {
      lc = mix(lc, style.dark, 0.22)
      rc = mix(rc, style.dark, 0.22)
    }
    ctx.fillStyle = rgb(lc)
    ctx.fillRect(left, y, apexX - left, 1)
    ctx.fillStyle = rgb(rc)
    ctx.fillRect(apexX, y, right - apexX, 1)
    // 瓦片竖缝（错缝）
    if (inBand >= tileH - 3 && inBand <= tileH - 1) {
      const offset = band % 2 === 0 ? Math.round(tileW * 0.25) : Math.round(tileW * 0.75)
      for (let sx = left + offset; sx < right - 2; sx += tileW) {
        const isLeft = sx < apexX
        ctx.fillStyle = rgb(isLeft ? mix(style.base, style.dark, 0.55) : mix(style.dark, OUTLINE, 0.25))
        ctx.fillRect(sx, y, 2, 1)
      }
    }
    // 少量亮瓦/旧瓦
    if (inBand >= 2 && inBand <= 4 && hash2(band, ry, seed + 311) > 0.86) {
      const pxx = left + Math.round(hash2(ry, band, seed + 312) * Math.max(2, halfW - 3))
      ctx.fillStyle = rgb(pxx < apexX ? style.hi : mix(style.light, style.dark, 0.3))
      ctx.fillRect(pxx, y, 3, 1)
    }
  }

  // 斜边外沿加 1px 深描边（阶梯）
  for (let ry = 0; ry < roofH; ry += 2) {
    const halfW = Math.round(((ry + 1) / roofH) * half)
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(apexX - halfW - 3, topY + ry, 3, 2)
    ctx.fillRect(apexX + halfW, topY + ry, 3, 2)
    // 檐口/斜边内亮线
    ctx.fillStyle = rgb(mix(style.light, style.hi, 0.35))
    ctx.fillRect(apexX - halfW + 1, topY + ry, 1, 1)
    ctx.fillStyle = rgb(mix(style.base, style.dark, 0.3))
    ctx.fillRect(apexX + halfW - 2, topY + ry, 1, 1)
  }

  // 中央屋脊盖
  const ridgeW = Math.max(6, Math.round(W * 0.06))
  if (opts.ridgeCap !== false) {
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(apexX - Math.round(ridgeW / 2) - 2, topY - 2, ridgeW + 4, roofH)
    ctx.fillStyle = rgb(style.ridge)
    ctx.fillRect(apexX - Math.round(ridgeW / 2), topY, ridgeW, roofH)
    ctx.fillStyle = rgb(style.hi)
    ctx.fillRect(apexX - Math.round(ridgeW / 2) + 1, topY + 2, 2, roofH - 4)
    ctx.fillStyle = rgb(style.dark)
    ctx.fillRect(apexX + Math.round(ridgeW / 2) - 2, topY + 1, 2, roofH - 1)
    for (let ry = tileH; ry < roofH - 2; ry += tileH) {
      ctx.fillStyle = rgb(style.dark)
      ctx.fillRect(apexX - Math.round(ridgeW / 2), topY + ry - 1, ridgeW, 2)
    }
  }

  // 檐口木封板 + 高光
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(apexX - half - 4, baseEaveY - 1, half * 2 + 8, 4)
  ctx.fillStyle = rgb(mix(look.wall.trim, [120, 78, 48], 0.5))
  ctx.fillRect(apexX - half - 2, baseEaveY, half * 2 + 4, 2)
  ctx.fillStyle = rgb(mix(style.hi, P.windowGlint, 0.25))
  ctx.fillRect(apexX - half, baseEaveY, 10, 1)

  // 山墙小窗（阁楼窗）
  if (opts.attic && roofH >= 30 && W >= 42) {
    const winW = clamp(Math.round(W * 0.15), 10, 22)
    const winH = clamp(Math.round(winW * 0.9), 10, 20)
    const wy = baseEaveY - Math.round(roofH * 0.44) - Math.round(winH / 2)
    drawStardewWindow(ctx, apexX, wy, winW, winH, look, hash2(seed, 7, 331) > 0.72, false)
  } else if (opts.attic && roofH >= 22 && W >= 26) {
    const winW = 8
    const wy = baseEaveY - Math.round(roofH * 0.45)
    drawStardewWindow(ctx, apexX, wy, winW, 9, look, false, false)
  }
}

function drawStardewWindow(
  ctx: CanvasRenderingContext2D, cx: number, top: number, w: number, h: number, look: Look, lit: boolean, flower: boolean,
): void {
  const x = Math.round(cx - w / 2)
  const y = Math.round(top)
  const frame = look.frame
  const wall = look.wall
  // 外深框 + 彩色窗框
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(x - 3, y - 3, w + 6, h + 6)
  ctx.fillStyle = rgb(frame)
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4)
  ctx.fillStyle = rgb(mix(frame, P.windowGlint, 0.35))
  ctx.fillRect(x - 2, y - 2, w + 4, 1)
  // 玻璃
  const g1 = lit ? [244, 214, 146] as RGB : wall.glassLight
  const g2 = lit ? [202, 160, 100] as RGB : wall.glassDark
  ctx.fillStyle = rgb(g1)
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = rgb(g2)
  ctx.fillRect(x, y + Math.round(h * 0.68), w, h - Math.round(h * 0.68))
  ctx.fillStyle = rgb(mix(g2, OUTLINE, 0.4))
  ctx.fillRect(x + w - Math.max(2, Math.round(w * 0.22)), y, Math.max(2, Math.round(w * 0.22)), h)
  // 反光
  ctx.fillStyle = rgb(P.windowGlint, 0.8)
  ctx.fillRect(x + 2, y + 2, 2, Math.max(2, Math.round(h * 0.35)))
  ctx.fillRect(x + 4, y + 2, 2, 2)
  // 窗棂：上下左右 4 格
  ctx.fillStyle = rgb(lit ? [118, 82, 52] : frame)
  ctx.fillRect(x + Math.floor(w / 2) - 1, y, 2, h)
  if (h >= 10) ctx.fillRect(x, y + Math.floor(h / 2) - 1, w, 2)
  // 高光点
  ctx.fillStyle = rgb(P.windowGlint)
  ctx.fillRect(x + 1, y + 1, 1, 1)
  // 窗台
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(x - 4, y + h + 3, w + 8, 2)
  ctx.fillStyle = rgb(wall.light)
  ctx.fillRect(x - 3, y + h + 2, w + 6, 2)
  if (flower) {
    const bx = x - 2
    const by = y + h + 2
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(bx - 1, by, w + 6, 5)
    ctx.fillStyle = rgb([126, 82, 50])
    ctx.fillRect(bx, by + 1, w + 4, 3)
    ctx.fillStyle = rgb(TREE_OAK.mid)
    ctx.fillRect(bx + 1, by - 2, w + 2, 3)
    ctx.fillStyle = rgb(TREE_OAK.light)
    ctx.fillRect(bx + 3, by - 3, 3, 2)
    ctx.fillRect(bx + w - 3, by - 2, 2, 2)
    const bloom = hash2(x, y, 351) > 0.5 ? P.blossomPink : P.gold
    ctx.fillStyle = rgb(bloom)
    ctx.fillRect(bx + 2, by - 3, 2, 2)
    ctx.fillRect(bx + Math.floor(w / 2), by - 4, 2, 2)
    ctx.fillRect(bx + w - 2, by - 3, 2, 2)
  }
}

function drawStardewDoor(
  ctx: CanvasRenderingContext2D, cx: number, baseY: number, w: number, h: number, look: Look,
  opts: { double?: boolean; porch?: boolean; seed?: number } = {},
): void {
  const x = Math.round(cx - w / 2)
  const y = baseY - h
  const wall = look.wall
  const trim = wall.trim
  // 石阶
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(x - 5, baseY, w + 10, 5)
  ctx.fillStyle = rgb(wall.base)
  ctx.fillRect(x - 4, baseY, w + 8, 3)
  ctx.fillStyle = rgb(mix(wall.base, wall.light, 0.6))
  ctx.fillRect(x - 4, baseY, w + 8, 1)
  ctx.fillStyle = rgb(wall.baseDark)
  ctx.fillRect(x - 2, baseY + 2, w + 4, 2)
  // 门框
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(x - 3, y - 3, w + 6, h + 3)
  ctx.fillStyle = rgb(opts.double ? mix(trim, [150, 102, 66], 0.3) : trim)
  ctx.fillRect(x - 2, y - 2, w + 4, h + 2)
  ctx.fillStyle = rgb(mix(trim, P.windowGlint, 0.3))
  ctx.fillRect(x - 2, y - 2, w + 4, 1)
  // 门洞阴影
  ctx.fillStyle = rgb(mix(trim, OUTLINE, 0.55))
  ctx.fillRect(x, y, w, h)
  // 木门
  const doorColors: RGB[] = [[134, 82, 48], [112, 56, 40], [76, 110, 112], [92, 66, 44]]
  const door = opts.double ? [124, 74, 44] as RGB : doorColors[Math.floor(hash2(x, y, 371) * doorColors.length) % doorColors.length]
  ctx.fillStyle = rgb(door)
  ctx.fillRect(x + 1, y + 1, w - 2, h - 1)
  ctx.fillStyle = rgb(mix(door, [224, 170, 108], 0.35))
  ctx.fillRect(x + 2, y + 2, 2, h - 4)
  ctx.fillStyle = rgb(mix(door, OUTLINE, 0.35))
  ctx.fillRect(x + w - 4, y + 2, 2, h - 4)
  if (opts.double) {
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(Math.round(cx) - 1, y + 1, 2, h - 1)
    ctx.fillStyle = rgb(P.gold)
    ctx.fillRect(Math.round(cx) - 4, y + Math.round(h * 0.55), 2, 2)
    ctx.fillRect(Math.round(cx) + 3, y + Math.round(h * 0.55), 2, 2)
  } else {
    // 上方玻璃小窗
    const gh = Math.max(4, Math.min(10, Math.round(h * 0.26)))
    const gw = Math.max(4, w - 8)
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(x + 4, y + 3, gw, gh + 2)
    ctx.fillStyle = rgb(look.wall.glass)
    ctx.fillRect(x + 5, y + 4, gw - 2, gh)
    ctx.fillStyle = rgb(look.wall.glassDark)
    ctx.fillRect(x + 5, y + 4 + gh - 2, gw - 2, 2)
    ctx.fillStyle = rgb(P.windowGlint)
    ctx.fillRect(x + 6, y + 5, 2, 1)
    ctx.fillStyle = rgb(trim)
    ctx.fillRect(x + 4 + Math.floor(gw / 2) - 1, y + 4, 2, gh)
    // 下嵌板
    ctx.fillStyle = rgb(mix(door, OUTLINE, 0.28))
    ctx.fillRect(x + 4, y + gh + 7, w - 8, Math.max(2, h - gh - 11))
    ctx.fillStyle = rgb(mix(door, [224, 170, 108], 0.25))
    ctx.fillRect(x + 5, y + gh + 8, w - 12, 1)
    // 门把手
    ctx.fillStyle = rgb(P.gold)
    ctx.fillRect(x + w - 6, y + Math.round(h * 0.6), 2, 2)
    ctx.fillStyle = rgb(mix(P.gold, OUTLINE, 0.4))
    ctx.fillRect(x + w - 5, y + Math.round(h * 0.6) + 2, 1, 1)
  }
  // 门侧小灯
  if (h >= 26) {
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(x - 8, y + 4, 5, 7)
    ctx.fillStyle = rgb([238, 208, 132])
    ctx.fillRect(x - 7, y + 5, 3, 4)
    ctx.fillStyle = rgb(P.windowGlint)
    ctx.fillRect(x - 7, y + 5, 1, 2)
  }
}

function drawSign(ctx: CanvasRenderingContext2D, cx: number, top: number, kind: SignKind, digits: string): void {
  if (kind === 'none' && !digits) return
  const cross = kind === 'cross'
  const bw = digits ? Math.max(20, digits.length * 8 + 8) : cross ? 26 : 26
  const bh = cross ? 26 : digits ? 22 : 24
  const x = Math.round(cx - bw / 2)
  const y = Math.round(top)
  // 悬挂小钉 + 阴影
  ctx.fillStyle = rgb(OUTLINE, 0.35)
  ctx.fillRect(x + 2, y + 3, bw, bh)
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(x - 2, y - 2, bw + 4, bh + 4)
  ctx.fillStyle = cross ? rgb([240, 234, 220]) : rgb([224, 186, 128])
  ctx.fillRect(x, y, bw, bh)
  ctx.fillStyle = cross ? rgb([176, 76, 62]) : rgb([158, 110, 68])
  ctx.fillRect(x + 2, y + 2, bw - 4, 2)
  ctx.fillRect(x + 2, y + bh - 4, bw - 4, 2)
  ctx.fillRect(x + 2, y + 2, 2, bh - 4)
  ctx.fillRect(x + bw - 4, y + 2, 2, bh - 4)
  ctx.fillStyle = cross ? rgb([240, 234, 220]) : rgb([232, 198, 144])
  ctx.fillRect(x + 4, y + 4, bw - 8, bh - 8)
  ctx.fillStyle = rgb(mix([224, 186, 128], OUTLINE, 0.45))
  ctx.fillRect(x + 3, y + 3, 2, 2)
  ctx.fillRect(x + bw - 5, y + bh - 5, 2, 2)

  const ink: RGB = [68, 42, 28]
  const ix = x + 8
  const iy = y + 6
  if (kind === 'cross') {
    const cx2 = Math.round(cx)
    const cy2 = y + Math.round(bh / 2)
    ctx.fillStyle = rgb([184, 58, 46])
    ctx.fillRect(cx2 - 3, cy2 - 10, 6, 20)
    ctx.fillRect(cx2 - 10, cy2 - 3, 20, 6)
    ctx.fillStyle = rgb([224, 92, 72])
    ctx.fillRect(cx2 - 2, cy2 - 9, 2, 7)
  } else if (digits) {
    const scale = 2
    const total = digits.length * 3 * scale + (digits.length - 1) * scale
    let dx = Math.round(cx - total / 2)
    for (const ch of digits) {
      const pat = DIGITS[ch]
      if (!pat) continue
      ctx.fillStyle = rgb(ink)
      for (let r = 0; r < 5; r += 1) {
        for (let c = 0; c < 3; c += 1) {
          if (pat[r][c] === '1') ctx.fillRect(dx + c * scale, y + 6 + r * scale, scale, scale)
        }
      }
      dx += 4 * scale
    }
  } else if (kind === 'book') {
    ctx.fillStyle = rgb(ink)
    ctx.fillRect(ix, iy, 10, 12)
    ctx.fillStyle = rgb([236, 226, 202])
    ctx.fillRect(ix + 1, iy + 1, 4, 9)
    ctx.fillRect(ix + 6, iy + 1, 4, 9)
    ctx.fillStyle = rgb(ink)
    ctx.fillRect(ix + 5, iy, 1, 12)
    ctx.fillRect(ix + 2, iy + 3, 2, 1)
    ctx.fillRect(ix + 7, iy + 3, 2, 1)
    ctx.fillRect(ix + 2, iy + 6, 2, 1)
    ctx.fillRect(ix + 7, iy + 6, 2, 1)
  } else if (kind === 'bowl') {
    ctx.fillStyle = rgb(ink)
    ctx.fillRect(ix + 1, iy + 5, 10, 2)
    ctx.fillRect(ix + 2, iy + 7, 8, 3)
    ctx.fillRect(ix + 4, iy + 10, 4, 2)
    ctx.fillStyle = rgb([232, 226, 206])
    ctx.fillRect(ix + 2, iy + 2, 2, 4)
    ctx.fillRect(ix + 5, iy + 1, 2, 5)
    ctx.fillRect(ix + 8, iy + 2, 2, 4)
  } else if (kind === 'flag') {
    ctx.fillStyle = rgb(ink)
    ctx.fillRect(ix + 2, iy, 2, 13)
    ctx.fillRect(ix + 4, iy + 1, 7, 2)
    ctx.fillRect(ix + 4, iy + 3, 5, 2)
    ctx.fillRect(ix + 4, iy + 5, 3, 2)
  } else if (kind === 'flask') {
    ctx.fillStyle = rgb(ink)
    ctx.fillRect(ix + 4, iy, 4, 2)
    ctx.fillRect(ix + 4, iy + 2, 4, 3)
    ctx.fillRect(ix + 2, iy + 5, 8, 4)
    ctx.fillRect(ix + 1, iy + 9, 10, 3)
    ctx.fillStyle = rgb([96, 154, 130])
    ctx.fillRect(ix + 3, iy + 7, 6, 4)
    ctx.fillStyle = rgb([154, 202, 164])
    ctx.fillRect(ix + 4, iy + 6, 2, 2)
  } else if (kind === 'star') {
    ctx.fillStyle = rgb([204, 150, 58])
    ctx.fillRect(ix + 4, iy, 2, 12)
    ctx.fillRect(ix + 1, iy + 4, 8, 3)
    ctx.fillRect(ix + 2, iy + 2, 6, 2)
    ctx.fillRect(ix + 3, iy + 8, 4, 3)
    ctx.fillStyle = rgb([244, 216, 136])
    ctx.fillRect(ix + 4, iy + 3, 2, 4)
  } else if (kind === 'bed') {
    ctx.fillStyle = rgb(ink)
    ctx.fillRect(ix, iy + 2, 2, 11)
    ctx.fillRect(ix, iy + 7, 11, 4)
    ctx.fillRect(ix + 9, iy + 5, 2, 6)
    ctx.fillStyle = rgb([232, 226, 206])
    ctx.fillRect(ix + 2, iy + 5, 3, 2)
    ctx.fillStyle = rgb([156, 98, 84])
    ctx.fillRect(ix + 5, iy + 5, 4, 2)
  } else if (kind === 'shield') {
    ctx.fillStyle = rgb(ink)
    ctx.fillRect(ix + 1, iy, 10, 2)
    ctx.fillRect(ix, iy + 2, 12, 6)
    ctx.fillRect(ix + 2, iy + 8, 8, 2)
    ctx.fillRect(ix + 4, iy + 10, 4, 2)
    ctx.fillStyle = rgb([96, 134, 152])
    ctx.fillRect(ix + 3, iy + 3, 6, 4)
  }
}

function drawChimney(ctx: CanvasRenderingContext2D, cx: number, top: number, look: Look, seed: number): void {
  const w = 11
  const h = 18
  const x = Math.round(cx - w / 2)
  const y = Math.round(top)
  const brick = mix(look.wall.wall, [132, 84, 64], 0.5)
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4)
  ctx.fillStyle = rgb(brick)
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = rgb(mix(brick, P.windowGlint, 0.35))
  ctx.fillRect(x + 1, y + 2, 3, h - 3)
  ctx.fillStyle = rgb(mix(brick, OUTLINE, 0.35))
  ctx.fillRect(x + w - 3, y + 2, 2, h - 3)
  for (let ry = y + 5; ry < y + h; ry += 5) {
    ctx.fillRect(x + 1, ry, w - 2, 1)
    ctx.fillRect(x + ((ry / 5) % 2 === 0 ? 4 : 6), ry - 4, 1, 4)
  }
  // 烟囱帽
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(x - 3, y - 4, w + 6, 5)
  ctx.fillStyle = rgb(P.stone)
  ctx.fillRect(x - 2, y - 3, w + 4, 3)
  ctx.fillStyle = rgb(P.stoneLight)
  ctx.fillRect(x - 1, y - 3, w, 1)
  // 两缕像素烟
  if (hash2(x, y, seed + 401) > 0.3) {
    ctx.fillStyle = rgb(P.smoke, 0.78)
    ctx.fillRect(x + 2, y - 10, 4, 4)
    ctx.fillRect(x + 5, y - 16, 4, 4)
    ctx.fillRect(x - 1, y - 22, 4, 4)
  }
}

function bayCenters(x0: number, W: number, count: number): number[] {
  const margin = W < 52 ? Math.max(5, Math.round(W * 0.14)) : 12
  const left = x0 + margin
  const right = x0 + W - margin
  const step = (right - left) / count
  const out: number[] = []
  for (let i = 0; i < count; i += 1) out.push(Math.round(left + step * (i + 0.5)))
  return out
}

function drawFacade(
  ctx: CanvasRenderingContext2D, plan: Plan, x0: number, eaveY: number, W: number, wallH: number,
  opts: { bays: number; doorIndex: number; tallWindows?: boolean; awning?: boolean; doubleDoor?: boolean; doorWidth?: number },
): void {
  const look = plan.look
  const bottom = eaveY + wallH
  const fh = clamp(Math.round(wallH * 0.14), 5, 10)
  const usableH = wallH - fh
  const cols = opts.bays
  const centers = bayCenters(x0, W, cols)
  const doorH = clamp(Math.round(usableH * (opts.doubleDoor ? 0.64 : 0.6)), 20, 42)
  const doorW = opts.doorWidth ?? clamp(Math.round(doorH * 0.52), 13, 22)
  const winH = opts.tallWindows ? clamp(Math.round(usableH * 0.42), 14, 26) : clamp(Math.round(usableH * 0.34), 11, 22)
  const winW = clamp(Math.round(winH * 0.82), 10, 20)
  const doorX = centers[clamp(opts.doorIndex, 0, cols - 1)]
  const groundWinTop = bottom - fh - winH - 6
  const rowStep = winH + 9
  const maxRows = Math.max(1, Math.floor((usableH - doorH - 8 + rowStep) / rowStep))
  const rows = clamp(plan.storeys, 1, Math.max(1, maxRows))

  // 门
  drawStardewDoor(ctx, doorX, bottom - fh + 2, doorW, doorH, look, {
    double: opts.doubleDoor, seed: plan.seed,
  })

  // 各层窗
  for (let row = 0; row < rows; row += 1) {
    const wy = row === 0 ? groundWinTop : groundWinTop - row * rowStep
    if (wy < eaveY + 6) break
    for (let c = 0; c < cols; c += 1) {
      const cx = centers[c]
      const isDoorBay = row === 0 && c === clamp(opts.doorIndex, 0, cols - 1)
      if (isDoorBay) continue
      const lit = hash2(plan.seed + row * 13, c * 7, 421) > 0.78
      const flower = row === 0 && hash2(plan.seed, c, 423) > 0.48 && W >= 58
      drawStardewWindow(ctx, cx, wy, winW, winH, look, lit, flower)
      if (opts.awning && row === 0) drawAwning(ctx, cx, wy - 6, winW + 8, look, c)
    }
  }

  // 宿舍空调外机/阳台细节
  if (plan.variant === 'row' && W >= 52) {
    for (let c = 0; c < cols; c += 1) {
      const cx = centers[c]
      if (hash2(plan.seed, c, 431) < 0.35) continue
      const wy = groundWinTop - rowStep
      if (wy < eaveY + 8) continue
      const bx = cx + Math.round(winW / 2) - 5
      ctx.fillStyle = rgb(OUTLINE)
      ctx.fillRect(bx - 1, wy + winH - 2, 10, 7)
      ctx.fillStyle = rgb([188, 190, 186])
      ctx.fillRect(bx, wy + winH - 1, 8, 5)
      ctx.fillStyle = rgb([126, 130, 128])
      ctx.fillRect(bx + 1, wy + winH + 1, 5, 1)
    }
  }
}

function drawAwning(ctx: CanvasRenderingContext2D, cx: number, top: number, w: number, look: Look, seed: number): void {
  const x = Math.round(cx - w / 2)
  const accent = seed % 2 === 0 ? [172, 84, 62] as RGB : [96, 128, 110] as RGB
  const trim = look.wall.trim
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(x - 2, top - 2, w + 4, 10)
  for (let sx = 0; sx < w; sx += 8) {
    ctx.fillStyle = rgb(accent)
    ctx.fillRect(x + sx, top - 1, Math.min(5, w - sx), 5)
    ctx.fillStyle = rgb([236, 224, 198])
    ctx.fillRect(x + sx + 5, top - 1, Math.min(3, Math.max(0, w - sx - 5)), 5)
    ctx.fillStyle = rgb(accent)
    ctx.fillRect(x + sx, top + 4, Math.min(5, w - sx), 3)
  }
  ctx.fillStyle = rgb(trim)
  ctx.fillRect(x, top + 6, w, 1)
}

// ---------- 真实轮廓 2.5D 校园建筑（贴近华农卫星/高德瓦片的现代平顶/多翼楼） ----------

function polySignedArea(pts: [number, number][]): number {
  let s = 0
  for (let i = 0; i < pts.length; i += 1) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[(i + 1) % pts.length]
    s += x1 * y2 - x2 * y1
  }
  return s / 2
}

function drawRealWall(
  ctx: CanvasRenderingContext2D, plan: Plan, p1: [number, number], p2: [number, number],
  len: number, isMain: boolean, dyRatio: number,
): void {
  const look = plan.look
  const E = plan.wallE
  const [x1, y1] = p1
  const [x2, y2] = p2
  if (len < 3 || E < 4) return
  const quad: [number, number][] = [[x1, y1], [x2, y2], [x2, y2 - E], [x1, y1 - E]]
  const baseCol = isMain ? look.wall.wall : mix(look.wall.wall, look.wall.shade, dyRatio > 0.3 ? 0.3 : 0.18)
  fillPolyPx(ctx, quad, rgb(baseCol))
  // 壁板/砖缝横纹
  ctx.save()
  ctx.beginPath()
  quad.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
  ctx.closePath()
  ctx.clip()
  for (let yy = 5; yy < E - 3; yy += 5) {
    linePx(ctx, x1, y1 - yy, x2, y2 - yy, rgb(look.wall.shade, 0.26), 1)
  }
  // 石砌墙裙
  const baseH = clamp(Math.round(E * 0.16), 3, 6)
  fillPolyPx(ctx, [[x1, y1], [x2, y2], [x2, y2 - baseH], [x1, y1 - baseH]], rgb(look.wall.base))
  linePx(ctx, x1, y1 - 1, x2, y2 - 1, rgb(look.wall.baseDark), 2)
  linePx(ctx, x1, y1 - baseH, x2, y2 - baseH, rgb(mix(look.wall.base, look.wall.light, 0.55)), 1)
  // 楼层线
  const storeys = plan.storeys
  const sH = E / storeys
  for (let r = 1; r < storeys; r += 1) {
    linePx(ctx, x1, y1 - r * sH, x2, y2 - r * sH, rgb(look.wall.shade, 0.42), 1)
  }
  ctx.restore()
  strokePolyPx(ctx, quad, rgb(OUTLINE), 3)

  // 正立面（南北向墙）和斜向长墙都开窗；斜墙窗随墙脚逐格下错，避免斜楼变成一整块空白木板
  if (len < 11) return
  const n = Math.max(1, Math.floor((len - 7) / 12))
  const winW = clamp(Math.round(E * 0.16), 5, 8)
  const winH = clamp(Math.round(sH * 0.48), 4, 9)
  const doorW = clamp(Math.round(winW * 1.9), 8, 15)
  const doorH = clamp(Math.round(sH * 0.82), 9, 20)
  const hasDoor = isMain && len > 18
  for (let r = 0; r < storeys; r += 1) {
    for (let k = 0; k < n; k += 1) {
      const t = (k + 0.5) / n
      if (hasDoor && ((r === 0 && n >= 3 && Math.abs(t - 0.5) < 0.5 / n) || Math.abs(t - 0.5) < 0.07)) continue
      const bx = x1 + (x2 - x1) * t
      const by = y1 + (y2 - y1) * t
      const wx = Math.round(bx - winW / 2)
      const wy = Math.round(by - E + r * sH + (sH - winH) / 2)
      const lit = hash2(k + 3, r + 5, Math.round(plan.seed)) > 0.8
      ctx.fillStyle = rgb(OUTLINE)
      ctx.fillRect(wx - 1, wy - 1, winW + 2, winH + 2)
      ctx.fillStyle = rgb(look.wall.trim)
      ctx.fillRect(wx, wy, winW, winH)
      ctx.fillStyle = rgb(lit ? mix(P.window, look.wall.glassLight, 0.35) : look.wall.glass)
      ctx.fillRect(wx + 1, wy + 1, winW - 2, winH - 2)
      ctx.fillStyle = rgb(look.wall.glassLight, 0.85)
      ctx.fillRect(wx + 1, wy + 1, winW - 2, 1)
      ctx.fillStyle = rgb(OUTLINE, 0.72)
      ctx.fillRect(wx + Math.floor(winW / 2), wy + 1, 1, winH - 2)
      if (winH >= 8) ctx.fillRect(wx + 1, wy + Math.floor(winH / 2), winW - 2, 1)
    }
  }
  if (hasDoor) {
    const mxDoor = x1 + (x2 - x1) * 0.5
    const myDoor = y1 + (y2 - y1) * 0.5
    const dx = Math.round(mxDoor - doorW / 2)
    const dy = Math.round(myDoor - doorH - 1)
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(dx - 2, dy - 2, doorW + 4, doorH + 3)
    ctx.fillStyle = rgb(mix(look.wall.trim, P.dirt, 0.35))
    ctx.fillRect(dx, dy, doorW, doorH)
    ctx.fillStyle = rgb(look.wall.glass, 0.9)
    ctx.fillRect(dx + 2, dy + 2, doorW - 4, Math.max(2, Math.round(doorH * 0.42)))
    ctx.fillStyle = rgb(P.line, 0.8)
    ctx.fillRect(dx + 2, dy + 2, doorW - 4, 1)
    ctx.fillStyle = rgb(look.wall.baseDark)
    ctx.fillRect(dx - 2, dy + doorH, doorW + 4, 3)
    ctx.fillStyle = rgb(look.wall.base)
    ctx.fillRect(dx - 3, dy + doorH + 3, doorW + 6, 2)
  }
}

function drawRealBuilding(ctx: CanvasRenderingContext2D, plan: Plan): void {
  const raw = plan.b.ring as [number, number][]
  let pts: [number, number][] = raw.map(([x, y]) => [Math.round(mx(x)), Math.round(my(y))])
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) {
    pts = pts.slice(0, -1)
  }
  if (pts.length < 3) return
  // 校医院/门诊 OSM 碎块过小：围绕自身中心放大 1.6 倍，保证红十字与门窗在 42 倍放大下仍清晰、可比人物高
  if (plan.sign === 'cross') {
    let cx0 = Infinity, cx1 = -Infinity, cy0 = Infinity, cy1 = -Infinity
    for (const [x, y] of pts) {
      cx0 = Math.min(cx0, x); cx1 = Math.max(cx1, x)
      cy0 = Math.min(cy0, y); cy1 = Math.max(cy1, y)
    }
    const ccx = (cx0 + cx1) / 2
    const ccy = (cy0 + cy1) / 2
    pts = pts.map(([x, y]): [number, number] => [Math.round(ccx + (x - ccx) * 1.6), Math.round(ccy + (y - ccy) * 1.6)])
  }
  const E = plan.wallE
  const look = plan.look
  const cw = polySignedArea(pts) >= 0

  // 地面投影（跟随真实轮廓，不再按 bbox 画横条）
  ctx.save()
  ctx.beginPath()
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x + 5, y + 6) : ctx.lineTo(x + 5, y + 6)))
  ctx.closePath()
  ctx.fillStyle = rgb([46, 32, 22], 0.24)
  ctx.fill()
  ctx.restore()

  // 朝向观察者（南向）的立面
  type Edge = { a: [number, number]; b: [number, number]; len: number; dyRatio: number; y: number }
  const edges: Edge[] = []
  for (let i = 0; i < pts.length; i += 1) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[(i + 1) % pts.length]
    const dx = x2 - x1
    const dy = y2 - y1
    const len = Math.hypot(dx, dy)
    if (len < 0.5) continue
    const ny = cw ? -dx : dx
    if (ny / len > 0.05) {
      edges.push({ a: [x1, y1], b: [x2, y2], len, dyRatio: Math.abs(dy) / len, y: Math.max(y1, y2) })
    }
  }
  edges.sort((a, b) => a.y - b.y)
  let mainEdge = -1
  let bestLen = 0
  edges.forEach((e, i) => {
    if (e.dyRatio < 0.3 && e.len > bestLen && e.len > 18) {
      bestLen = e.len
      mainEdge = i
    }
  })
  edges.forEach((e, i) => drawRealWall(ctx, plan, e.a, e.b, e.len, i === mainEdge, e.dyRatio))

  // 屋顶 = 真实轮廓上移 E
  const roof = pts.map(([x, y]): [number, number] => [x, y - E])
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of roof) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x)
    minY = Math.min(minY, y); maxY = Math.max(maxY, y)
  }
  const bw = maxX - minX
  const bh = maxY - minY
  fillPolyPx(ctx, roof, rgb(look.roof.base))

  ctx.save()
  ctx.beginPath()
  roof.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
  ctx.closePath()
  ctx.clip()
  // 横向瓦垄 + 错缝瓦片竖缝
  let bandIdx = 0
  for (let ty = Math.floor(minY) - 2; ty <= maxY + 4; ty += 6, bandIdx += 1) {
    ctx.fillStyle = rgb(look.roof.light, 0.34)
    ctx.fillRect(minX, ty, bw, 2)
    ctx.fillStyle = rgb(look.roof.dark, 0.26)
    ctx.fillRect(minX, ty + 4, bw, 1)
    const seamOff = bandIdx % 2 === 0 ? 1 : 5
    ctx.fillStyle = rgb(look.roof.dark, 0.22)
    for (let tx = minX + seamOff; tx < maxX; tx += 8) {
      ctx.fillRect(Math.round(tx), ty + 1, 1, 3)
    }
  }
  // 北亮南暗，轻微坡面明暗
  const midY = minY + bh * 0.48
  ctx.fillStyle = rgb(look.roof.light, 0.16)
  ctx.fillRect(minX, minY, bw, midY - minY)
  ctx.fillStyle = rgb(look.roof.dark, 0.16)
  ctx.fillRect(minX, midY, bw, maxY - midY)
  // 屋脊
  const rectFill = Math.abs(polySignedArea(pts)) / Math.max(1, (plan.x1 - plan.x0) * (plan.y1 - plan.y0) * WORLD_SCALE * WORLD_SCALE)
  if (rectFill > 0.74 && bw > 26) {
    const rx0 = Math.round(minX + bw * 0.16)
    const rx1 = Math.round(maxX - bw * 0.16)
    const ry = Math.round(midY)
    ctx.fillStyle = rgb(look.roof.ridge, 0.9)
    ctx.fillRect(rx0, ry - 1, rx1 - rx0, 3)
    ctx.fillStyle = rgb(look.roof.hi, 0.85)
    ctx.fillRect(rx0 + 2, ry - 2, rx1 - rx0 - 4, 1)
  }

  const rcx = Math.round((minX + maxX) / 2)
  const rcy = Math.round((minY + maxY) / 2)
  const name = plan.b.name || ''
  // 屋顶设备/天窗：大场馆长条天窗，大型公建中央天窗 + 空调箱 + 太阳能板
  if (plan.sign === 'star' && /体育馆/.test(name) && bw > 28 && bh > 20) {
    const sw = clamp(Math.round(bw * 0.44), 16, 46)
    const sh2 = clamp(Math.round(bh * 0.2), 8, 14)
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(rcx - Math.round(sw / 2) - 1, rcy - Math.round(sh2 / 2) - 1, sw + 2, sh2 + 2)
    ctx.fillStyle = rgb(mix(look.roof.hi, P.waterLight, 0.5))
    ctx.fillRect(rcx - Math.round(sw / 2), rcy - Math.round(sh2 / 2), sw, sh2)
    ctx.fillStyle = rgb(OUTLINE, 0.42)
    for (let gx = rcx - Math.round(sw / 2) + 6; gx < rcx + sw / 2 - 2; gx += 7) {
      ctx.fillRect(gx, rcy - Math.round(sh2 / 2), 1, sh2)
    }
    ctx.fillRect(rcx - Math.round(sw / 2), rcy, sw, 1)
  } else if (bw > 36 && bh > 24) {
    if (plan.sign === 'book' || plan.sign === 'flag' || plan.sign === 'flask' || plan.sign === 'bowl' || plan.sign === 'bed') {
      const sw = clamp(Math.round(bw * 0.3), 14, 34)
      const sh2 = clamp(Math.round(bh * 0.2), 7, 13)
      ctx.fillStyle = rgb(OUTLINE)
      ctx.fillRect(rcx - Math.round(sw / 2) - 1, rcy - Math.round(sh2 / 2) - 1, sw + 2, sh2 + 2)
      ctx.fillStyle = rgb(mix(look.roof.hi, P.waterLight, 0.4))
      ctx.fillRect(rcx - Math.round(sw / 2), rcy - Math.round(sh2 / 2), sw, sh2)
      ctx.fillStyle = rgb(OUTLINE, 0.4)
      for (let gx = rcx - Math.round(sw / 2) + 5; gx < rcx + sw / 2 - 2; gx += 6) {
        ctx.fillRect(gx, rcy - Math.round(sh2 / 2), 1, sh2)
      }
    }
    // 太阳能板 / 空调箱，固定位置避免随机杂乱
    const units = bw > 70 ? 3 : 2
    for (let i = 0; i < units; i += 1) {
      const ux = Math.round(minX + bw * (0.16 + (i * 0.68) / Math.max(1, units - 1)))
      const uy = Math.round(minY + bh * (i % 2 === 0 ? 0.26 : 0.7))
      const isSolar = (i + Math.round(plan.seed)) % 2 === 0
      const uw = isSolar ? 10 : 7
      const uh = isSolar ? 5 : 6
      ctx.fillStyle = rgb(OUTLINE)
      ctx.fillRect(ux - 1, uy - 1, uw + 2, uh + 2)
      ctx.fillStyle = rgb(isSolar ? mix(look.roof.dark, P.water, 0.55) : mix(look.wall.light, look.roof.base, 0.22))
      ctx.fillRect(ux, uy, uw, uh)
      if (isSolar) {
        ctx.fillStyle = rgb(P.line, 0.45)
        ctx.fillRect(ux + 1, uy + 1, uw - 2, 1)
      }
    }
  }
  ctx.restore()
  strokePolyPx(ctx, roof, rgb(OUTLINE), 3)
  const ringCx = (minX + maxX) / 2
  const ringCy = (minY + maxY) / 2
  strokePolyPx(ctx, scaleRing(roof, ringCx, ringCy, 0.925), rgb(look.roof.light, 0.7), 1)

  // 校医院/门诊：屋顶白底红十字，一眼可辨
  if (plan.sign === 'cross') {
    const cx = Math.round((minX + maxX) / 2)
    const cy = Math.round((minY + maxY) / 2)
    const size = clamp(Math.round(Math.min(bw, bh) * 0.78), 12, 24)
    const half = Math.round(size / 2)
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(cx - half - 1, cy - half - 1, size + 2, size + 2)
    ctx.fillStyle = rgb([255, 250, 238])
    ctx.fillRect(cx - half, cy - half, size, size)
    const arm = Math.max(2, Math.round(size * 0.18))
    const lenCross = Math.round(size * 0.64)
    ctx.fillStyle = rgb([220, 54, 44])
    ctx.fillRect(cx - Math.floor(arm / 2), cy - Math.floor(lenCross / 2), arm, lenCross)
    ctx.fillRect(cx - Math.floor(lenCross / 2), cy - Math.floor(arm / 2), lenCross, arm)
  }
}

// ---------- 建筑绘制：星露谷式人字山墙 sprite（仅用于小型无名附属屋） ----------

function drawBuilding(ctx: CanvasRenderingContext2D, plan: Plan): void {
  const { ax, baseY, topY, eaveY, W, roofH, wallH, look, variant, seed } = plan
  const x0 = Math.round(ax - W / 2)
  const cx = Math.round(ax)
  const bottom = baseY

  if (variant === 'grand') {
    // 三段式公共建筑：中间高大人字山墙 + 两侧稍矮山墙
    drawWall(ctx, x0, eaveY, W, wallH, look, seed)
    const wingH = Math.round(roofH * 0.66)
    const wingW = Math.round(W * 0.36)
    drawGableRoof(ctx, Math.round(cx - W * 0.27), eaveY, wingW, wingH, look, { attic: false, ridgeCap: true, seed: seed + 3 })
    drawGableRoof(ctx, Math.round(cx + W * 0.27), eaveY, wingW, wingH, look, { attic: false, ridgeCap: true, seed: seed + 5 })
    drawGableRoof(ctx, cx, eaveY, Math.round(W * 0.52), roofH, look, { attic: true, ridgeCap: true, seed })
    // 分段壁柱
    for (const px of [Math.round(ax - W * 0.2), Math.round(ax + W * 0.2)]) {
      ctx.fillStyle = rgb(OUTLINE)
      ctx.fillRect(px - 3, eaveY + 2, 6, wallH - 2)
      ctx.fillStyle = rgb(mix(look.wall.trim, [180, 160, 126], 0.35))
      ctx.fillRect(px - 2, eaveY + 2, 4, wallH - 2)
      ctx.fillStyle = rgb(look.wall.light, 0.6)
      ctx.fillRect(px - 2, eaveY + 2, 1, wallH - 4)
    }
    // 门廊双柱
    const doorH = clamp(Math.round((wallH - 8) * 0.56), 26, 44)
    const doorW = clamp(Math.round(doorH * 0.62), 18, 30)
    const pTop = bottom - doorH - 10
    ctx.fillStyle = rgb(OUTLINE)
    ctx.fillRect(cx - doorW / 2 - 11, pTop, 6, doorH + 8)
    ctx.fillRect(cx + doorW / 2 + 5, pTop, 6, doorH + 8)
    ctx.fillStyle = rgb(mix(look.wall.light, [210, 198, 174], 0.5))
    ctx.fillRect(cx - doorW / 2 - 10, pTop + 1, 4, doorH + 6)
    ctx.fillRect(cx + doorW / 2 + 6, pTop + 1, 4, doorH + 6)
    ctx.fillStyle = rgb(look.wall.trim)
    ctx.fillRect(cx - doorW / 2 - 12, pTop - 3, doorW + 24, 4)
    const bays = clamp(Math.floor((W - 24) / 28), 3, 7)
    const doorIndex = Math.floor(bays / 2)
    drawFacade(ctx, plan, x0, eaveY, W, wallH, {
      bays, doorIndex, tallWindows: true, doubleDoor: true, doorWidth: doorW,
    })
    // 入口山花雨棚
    const canH = 12
    fillPolyPx(ctx, [
      [cx, pTop - 4 - canH], [cx - doorW / 2 - 14, pTop - 2], [cx + doorW / 2 + 14, pTop - 2],
    ], rgb(OUTLINE))
    fillPolyPx(ctx, [
      [cx, pTop - 2 - canH], [cx - doorW / 2 - 10, pTop - 2], [cx + doorW / 2 + 10, pTop - 2],
    ], rgb(look.roof.base))
    for (let ry = 0; ry < canH - 3; ry += 3) {
      const half = Math.round(((ry + 2) / (canH - 2)) * (doorW / 2 + 9))
      ctx.fillStyle = rgb(ry % 6 === 0 ? look.roof.light : look.roof.dark)
      ctx.fillRect(cx - half, pTop - 2 - canH + 2 + ry, half, 1)
      ctx.fillRect(cx, pTop - 2 - canH + 2 + ry, half, 1)
    }
    // 山墙小圆窗
    const wy = topY + Math.round(roofH * 0.42)
    pixelDisc(ctx, cx, wy, 9, rgb(OUTLINE))
    pixelDisc(ctx, cx, wy, 7, rgb(look.frame))
    pixelDisc(ctx, cx, wy, 5, rgb(litGlass(look, hash2(seed, 9, 441) > 0.62)))
    ctx.fillStyle = rgb(look.frame)
    ctx.fillRect(cx - 1, wy - 5, 2, 10)
    ctx.fillRect(cx - 5, wy - 1, 10, 2)
    // 招牌
    if (plan.sign !== 'none' || plan.digits) {
      const sy = Math.min(pTop - canH - 27, eaveY + 5)
      drawSign(ctx, cx, Math.max(eaveY + 4, sy), plan.sign, plan.digits)
    }
    // 烟囱
    if (hash2(seed, 5, 451) > 0.35) {
      drawChimney(ctx, cx - W * 0.3, topY + Math.round(roofH * 0.16), look, seed)
    }
    // 门前花箱/灌木点缀
    for (const dir of [-1, 1]) {
      const fx = cx + dir * (doorW / 2 + 24)
      if (fx > x0 + 10 && fx < x0 + W - 10) {
        ctx.fillStyle = rgb(OUTLINE)
        ctx.fillRect(fx - 8, bottom - 10, 16, 7)
        ctx.fillStyle = rgb([116, 78, 50])
        ctx.fillRect(fx - 7, bottom - 9, 14, 5)
        pixelDisc(ctx, fx, bottom - 12, 6, rgb(TREE_OAK.mid))
        pixelDisc(ctx, fx - 2, bottom - 13, 3, rgb(TREE_OAK.light))
        ctx.fillStyle = rgb(dir > 0 ? P.gold : P.blossomPink)
        ctx.fillRect(fx - 2, bottom - 14, 2, 2)
        ctx.fillRect(fx + 2, bottom - 12, 2, 2)
      }
    }
    return
  }

  if (variant === 'hall') {
    drawWall(ctx, x0, eaveY, W, wallH, look, seed)
    drawGableRoof(ctx, cx, eaveY, W, roofH, look, { attic: true, overhang: 7, seed })
    const bays = clamp(Math.floor((W - 16) / 30), 2, 4)
    const doorIndex = Math.floor(bays / 2)
    drawFacade(ctx, plan, x0, eaveY, W, wallH, {
      bays, doorIndex, tallWindows: true, awning: true, doorWidth: 20,
    })
    if (hash2(seed, 4, 461) > 0.25) drawChimney(ctx, cx + W * 0.24, topY + Math.round(roofH * 0.22), look, seed)
    const signTop = eaveY + 4
    drawSign(ctx, cx, signTop, plan.sign, plan.digits)
    return
  }

  if (variant === 'row') {
    drawWall(ctx, x0, eaveY, W, wallH, look, seed)
    drawGableRoof(ctx, cx, eaveY, W, roofH, look, { attic: W >= 54 && roofH >= 26, overhang: 4, seed })
    const bays = clamp(Math.floor((W - 14) / 22), 2, 6)
    const doorIndex = Math.floor(bays / 2)
    drawFacade(ctx, plan, x0, eaveY, W, wallH, { bays, doorIndex, doorWidth: 16 })
    if (plan.digits) {
      const sy = Math.min(eaveY + 3, bottom - wallH * 0.5 - 11)
      drawSign(ctx, cx, Math.max(eaveY + 3, sy - 2), plan.sign, plan.digits)
    } else {
      drawSign(ctx, cx, eaveY + 3, plan.sign, plan.digits)
    }
    if (hash2(seed, 2, 471) > 0.45) drawChimney(ctx, cx - W * 0.26, topY + Math.round(roofH * 0.18), look, seed)
    return
  }

  if (variant === 'clinic') {
    drawWall(ctx, x0, eaveY, W, wallH, look, seed)
    drawGableRoof(ctx, cx, eaveY, W, roofH, look, { attic: true, overhang: 5, seed })
    const bays = W >= 60 ? 3 : 2
    const doorIndex = Math.floor(bays / 2)
    drawFacade(ctx, plan, x0, eaveY, W, wallH, {
      bays, doorIndex, tallWindows: true, doorWidth: 18,
    })
    // 红十字白牌放在山墙/门楣上方，确保一眼识别
    const signTop = Math.max(eaveY + 3, bottom - wallH * 0.5 - 22)
    drawSign(ctx, cx, signTop, 'cross', '')
    // 门口路灯柱
    const lx = x0 - 8
    const ly = bottom - 30
    if (lx > 0) {
      ctx.fillStyle = rgb(OUTLINE)
      ctx.fillRect(lx - 2, ly, 5, 30)
      ctx.fillStyle = rgb(look.wall.trim)
      ctx.fillRect(lx - 1, ly + 1, 3, 29)
      ctx.fillStyle = rgb(OUTLINE)
      ctx.fillRect(lx - 5, ly - 8, 11, 10)
      ctx.fillStyle = rgb([244, 218, 146])
      ctx.fillRect(lx - 3, ly - 6, 7, 6)
      ctx.fillStyle = rgb(P.windowGlint)
      ctx.fillRect(lx - 2, ly - 5, 2, 3)
    }
    return
  }

  if (variant === 'shed') {
    drawWall(ctx, x0, eaveY, W, wallH, look, seed)
    drawGableRoof(ctx, cx, eaveY, W, roofH, look, { attic: W >= 30 && roofH >= 22, overhang: 3, seed })
    const fh = clamp(Math.round(wallH * 0.14), 4, 8)
    const doorH = clamp(Math.round((wallH - fh) * 0.7), 12, 24)
    const doorW = clamp(Math.round(doorH * 0.55), 7, 12)
    const dx = cx + (hash2(seed, 1, 481) > 0.5 ? -Math.round(W * 0.18) : Math.round(W * 0.18))
    drawStardewDoor(ctx, dx, bottom - fh + 2, doorW, doorH, look, { seed })
    if (W >= 30) {
      const wx = dx < cx ? cx + Math.round(W * 0.2) : cx - Math.round(W * 0.2)
      const wh = clamp(Math.round((wallH - fh) * 0.45), 8, 12)
      drawStardewWindow(ctx, wx, bottom - fh - wh - 5, Math.round(wh * 0.85), wh, look, hash2(seed, 2, 483) > 0.8, false)
    }
    return
  }

  // house：普通原版小屋 / 教学科研楼
  drawWall(ctx, x0, eaveY, W, wallH, look, seed)
  drawGableRoof(ctx, cx, eaveY, W, roofH, look, { attic: true, overhang: Math.max(3, Math.round(W * 0.03)), seed })
  const cols = W >= 52 ? clamp(Math.floor((W - 18) / 25), 2, 4) : 2
  const offset = hash2(seed, 3, 491) > 0.55
  const doorIndex = offset ? clamp(Math.floor(cols / 2) + 1, 0, cols - 1) : Math.floor(cols / 2)
  drawFacade(ctx, plan, x0, eaveY, W, wallH, {
    bays: cols, doorIndex, tallWindows: W >= 72, doorWidth: 18,
  })
  // 门上招牌
  if (plan.sign !== 'none' || plan.digits) {
    const doorH = clamp(Math.round((wallH - 6) * 0.6), 20, 42)
    const baseCenters = bayCenters(x0, W, cols)
    const doorCx = baseCenters[doorIndex]
    const doorTop = bottom - clamp(Math.round(wallH * 0.14), 5, 10) - doorH + 2
    const signTop = Math.max(eaveY + 4, doorTop - 27)
    drawSign(ctx, W >= 54 ? doorCx : cx, signTop, plan.sign, plan.digits)
  }
  if (hash2(seed, 6, 493) > 0.55) {
    drawChimney(ctx, cx + (hash2(seed, 7, 495) > 0.5 ? -1 : 1) * W * 0.24, topY + Math.round(roofH * 0.2), look, seed)
  }
  // 爬藤
  if (hash2(seed, 8, 497) > 0.6 && W >= 50) {
    const vx = x0 + 6
    ctx.fillStyle = rgb(TREE_OAK.mid)
    for (let i = 0; i < 14; i += 1) {
      const py = bottom - 8 - i * 5
      if (py < eaveY + 4) break
      const px = vx + (i % 3 === 0 ? 0 : i % 3 === 1 ? 3 : 1)
      ctx.fillRect(px, py, 3, 4)
      ctx.fillStyle = rgb(i % 2 === 0 ? TREE_OAK.light : TREE_OAK.mid)
    }
  }
}

function litGlass(look: Look, lit: boolean): RGB {
  return lit ? P.window : look.wall.glass
}

// ---------- 树 / 灌木 / 地被 ----------

function drawLeafTree(ctx: CanvasRenderingContext2D, ax: number, ay: number, pal: TreePalette, blossoms: boolean): void {
  pixelDisc(ctx, ax + 1, ay + 1, 15, rgb([30, 44, 28], 0.26))
  pixelDisc(ctx, ax + 2, ay + 2, 10, rgb([30, 44, 28], 0.2))
  ctx.fillStyle = rgb(pal.trunkOutline)
  ctx.fillRect(ax - 6, ay - 34, 12, 30)
  ctx.fillRect(ax - 9, ay - 12, 4, 10)
  ctx.fillRect(ax - 12, ay - 6, 4, 5)
  ctx.fillRect(ax + 5, ay - 12, 4, 10)
  ctx.fillRect(ax + 8, ay - 6, 4, 5)
  ctx.fillRect(ax - 7, ay - 3, 14, 3)
  ctx.fillStyle = rgb(pal.trunkMid)
  ctx.fillRect(ax - 4, ay - 33, 8, 29)
  ctx.fillRect(ax - 7, ay - 10, 3, 8)
  ctx.fillRect(ax - 10, ay - 5, 3, 3)
  ctx.fillRect(ax + 4, ay - 10, 3, 8)
  ctx.fillRect(ax + 7, ay - 5, 3, 3)
  ctx.fillStyle = rgb(pal.trunkLight)
  ctx.fillRect(ax - 4, ay - 32, 2, 22)
  ctx.fillRect(ax - 6, ay - 9, 2, 6)
  ctx.fillStyle = rgb(pal.trunkDark)
  ctx.fillRect(ax + 2, ay - 32, 2, 27)
  ctx.fillRect(ax + 5, ay - 9, 2, 7)
  ctx.fillRect(ax - 1, ay - 24, 2, 3)
  ctx.fillRect(ax + 1, ay - 17, 2, 2)
  ctx.fillRect(ax - 2, ay - 6, 2, 2)

  const cy = ay - 55
  const lobes: [number, number, number][] = ([
    [0, -19, 7], [-7, -17, 8], [7, -17, 8],
    [-13, -10, 8], [13, -10, 8], [0, -10, 11],
    [-17, -3, 8], [17, -3, 8], [-9, -3, 12], [9, -3, 12],
    [-16, 5, 8], [16, 5, 8], [-9, 7, 10], [9, 7, 10],
    [0, 12, 9], [-6, 13, 6], [6, 13, 6],
  ] as [number, number, number][]).map(([dx, dy, r]) => [dx, Math.round(dy * 1.15), r] as [number, number, number])
  ctx.fillStyle = rgb(pal.outline)
  for (const [dx, dy, r] of lobes) pixelDisc(ctx, ax + dx, cy + dy, r, rgb(pal.outline))
  for (const [dx, dy, r] of lobes) pixelDisc(ctx, ax + dx, cy + dy, Math.max(2, r - 2), rgb(pal.mid))
  for (let i = 0; i < lobes.length; i += 1) {
    const [dx, dy, r] = lobes[i]
    const pick = hash2(i, 3, 131)
    if (dy >= -9 || pick > 0.45) pixelDisc(ctx, ax + dx + 2, cy + dy + 2, Math.max(2, Math.round(r * 0.42)), rgb(pal.dark))
    if (dy <= 6 || pick < 0.4) pixelDisc(ctx, ax + dx - 2, cy + dy - 2, Math.max(2, Math.round(r * 0.38)), rgb(pal.light))
    if (dy <= -3 || pick < 0.25) pixelDisc(ctx, ax + dx - 3, cy + dy - 3, Math.max(1, Math.round(r * 0.18)), rgb(pal.hi))
  }
  for (let i = 0; i < 46; i += 1) {
    const a = hash2(i, 1, 137) * Math.PI * 2
    const rr = Math.sqrt(hash2(i, 2, 138)) * 24
    const px = Math.round(ax + Math.cos(a) * rr * 0.95)
    const py = Math.round(cy - 2 + Math.sin(a) * rr * 0.9)
    const cx = (px - ax) / 24
    const cyy = (py - (cy - 2)) / 22
    if (cx * cx + cyy * cyy > 0.82) continue
    const t = hash2(i, 4, 139)
    const litSide = (px - ax) + (py - (cy - 2))
    if (litSide < 0) {
      ctx.fillStyle = rgb(t > 0.45 ? pal.light : pal.hi)
      ctx.fillRect(px, py, 2, 2)
    } else {
      ctx.fillStyle = rgb(pal.dark)
      ctx.fillRect(px, py, 2, 2)
    }
  }
  if (blossoms) {
    for (let i = 0; i < 26; i += 1) {
      const px = ax - 20 + Math.floor(hash2(i, 7, 141) * 40)
      const py = cy - 22 + Math.floor(hash2(i, 8, 142) * 40)
      const inside = lobes.some(([dx, dy, r]) => {
        const ddx = px - (ax + dx)
        const ddy = py - (cy + dy)
        return ddx * ddx + ddy * ddy < (r - 2) * (r - 2)
      })
      if (!inside) continue
      ctx.fillStyle = rgb(hash2(i, 9, 143) > 0.45 ? pal.hi : [230, 214, 218])
      ctx.fillRect(px, py, 2, 2)
    }
    ctx.fillStyle = rgb(pal.hi)
    ctx.fillRect(ax - 24, ay - 18, 2, 2)
    ctx.fillRect(ax + 23, ay - 30, 2, 2)
    ctx.fillRect(ax + 19, ay - 8, 2, 2)
  }
}

function drawPineTree(ctx: CanvasRenderingContext2D, ax: number, ay: number, pal: TreePalette): void {
  pixelDisc(ctx, ax + 1, ay + 1, 13, rgb([30, 44, 28], 0.26))
  ctx.fillStyle = rgb(pal.trunkOutline)
  ctx.fillRect(ax - 6, ay - 34, 12, 30)
  ctx.fillRect(ax - 9, ay - 10, 4, 8)
  ctx.fillRect(ax + 5, ay - 10, 4, 8)
  ctx.fillRect(ax - 12, ay - 5, 4, 4)
  ctx.fillRect(ax + 8, ay - 5, 4, 4)
  ctx.fillRect(ax - 7, ay - 3, 14, 3)
  ctx.fillStyle = rgb(pal.trunkMid)
  ctx.fillRect(ax - 4, ay - 33, 8, 29)
  ctx.fillRect(ax - 7, ay - 9, 3, 6)
  ctx.fillRect(ax + 4, ay - 9, 3, 6)
  ctx.fillStyle = rgb(pal.trunkLight)
  ctx.fillRect(ax - 4, ay - 32, 2, 21)
  ctx.fillStyle = rgb(pal.trunkDark)
  ctx.fillRect(ax + 2, ay - 32, 2, 27)
  ctx.fillRect(ax - 1, ay - 27, 2, 2)
  ctx.fillRect(ax + 1, ay - 20, 2, 2)
  ctx.fillRect(ax - 2, ay - 13, 2, 2)
  const drawTier = (topY: number, height: number, baseHalf: number, seed: number) => {
    const rows = Math.floor(height / 2)
    ctx.fillStyle = rgb(pal.outline)
    for (let row = 0; row < rows; row += 1) {
      const t = row / Math.max(1, rows - 1)
      const half = Math.max(1, Math.round((1 + t * (baseHalf - 1)) / 2) * 2 + 2)
      ctx.fillRect(ax - half, topY + row * 2, half * 2, 2)
    }
    for (let spike = -2; spike <= 2; spike += 1) {
      const sx = ax + spike * Math.round(baseHalf * 0.42)
      const drop = 4 + (Math.abs(spike) === 0 ? 2 : 0)
      ctx.fillRect(sx - 3, topY + height - 2, 6, drop + 2)
    }
    for (let row = 1; row < rows; row += 1) {
      const t = row / Math.max(1, rows - 1)
      const half = Math.max(1, Math.round((1 + t * (baseHalf - 3)) / 2) * 2)
      ctx.fillStyle = rgb(row > rows - 3 ? pal.dark : pal.mid)
      ctx.fillRect(ax - half, topY + row * 2, half * 2, 2)
      if (row < rows - 1) {
        ctx.fillStyle = rgb(pal.dark, 0.7)
        ctx.fillRect(ax + Math.floor(half * 0.35), topY + row * 2, Math.floor(half * 0.65), 2)
      }
    }
    for (let k = 1; k <= 3; k += 1) {
      const row = Math.min(rows - 2, 2 + k + (seed % 2))
      const t = row / Math.max(1, rows - 1)
      const half = Math.max(2, Math.round((1 + t * (baseHalf - 5)) / 2) * 2)
      const lx = ax - half + 4 + k
      ctx.fillStyle = rgb(pal.light)
      ctx.fillRect(lx, topY + row * 2, 4, 2)
      ctx.fillRect(lx + 3, topY + row * 2 - 2, 2, 2)
      if (k === 1) {
        ctx.fillStyle = rgb(pal.hi)
        ctx.fillRect(lx + 1, topY + row * 2, 2, 2)
      }
    }
    ctx.fillStyle = rgb(pal.dark)
    ctx.fillRect(ax - Math.round(baseHalf * 0.7), topY + height - 4, Math.round(baseHalf * 1.4), 2)
  }
  drawTier(ay - 36, 20, 21, 0)
  drawTier(ay - 53, 19, 17, 1)
  drawTier(ay - 69, 18, 13, 2)
  drawTier(ay - 84, 17, 9, 3)
  ctx.fillStyle = rgb(pal.outline)
  ctx.fillRect(ax - 2, ay - 89, 4, 5)
  ctx.fillStyle = rgb(pal.hi)
  ctx.fillRect(ax - 1, ay - 88, 2, 3)
}

function drawBush(ctx: CanvasRenderingContext2D, ax: number, ay: number, seed: number): void {
  pixelDisc(ctx, ax, ay - 1, 11, rgb([30, 44, 28], 0.22))
  const lobes: [number, number, number][] = [[-7, -5, 6], [0, -7, 7], [7, -5, 6], [-3, -2, 6], [4, -2, 6]]
  for (const [dx, dy, r] of lobes) pixelDisc(ctx, ax + dx, ay + dy, r, rgb(TREE_OAK.outline))
  for (const [dx, dy, r] of lobes) pixelDisc(ctx, ax + dx, ay + dy, r - 2, rgb(TREE_OAK.mid))
  pixelDisc(ctx, ax - 3, ay - 7, 3, rgb(TREE_OAK.light))
  pixelDisc(ctx, ax - 4, ay - 8, 1, rgb(TREE_OAK.hi))
  pixelDisc(ctx, ax + 6, ay - 3, 3, rgb(TREE_OAK.dark))
  if (seed > 0.55) {
    ctx.fillStyle = rgb(seed > 0.78 ? [168, 108, 96] : P.blossomPink)
    ctx.fillRect(ax - 4, ay - 5, 2, 2)
    ctx.fillRect(ax + 2, ay - 7, 2, 2)
    ctx.fillRect(ax + 5, ay - 3, 2, 2)
  }
}

function paintFlower(ctx: CanvasRenderingContext2D, x: number, y: number, color: RGB): void {
  ctx.fillStyle = rgb(P.grassDeep)
  ctx.fillRect(x + 3, y + 5, 2, 4)
  ctx.fillStyle = rgb([86, 122, 68])
  ctx.fillRect(x + 1, y + 7, 3, 2)
  ctx.fillRect(x + 5, y + 8, 3, 2)
  ctx.fillStyle = rgb(color)
  ctx.fillRect(x + 3, y, 2, 2)
  ctx.fillRect(x + 1, y + 2, 2, 2)
  ctx.fillRect(x + 5, y + 2, 2, 2)
  ctx.fillRect(x + 2, y + 3, 4, 2)
  ctx.fillRect(x + 3, y + 2, 2, 2)
  ctx.fillStyle = rgb(color[0] > 205 && color[1] > 190 ? [176, 136, 86] : [204, 166, 88])
  ctx.fillRect(x + 3, y + 2, 2, 2)
}

function paintGrassTuft(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = rgb(P.grassDeep)
  ctx.fillRect(x + 2, y + 4, 2, 5)
  ctx.fillRect(x + 6, y + 3, 2, 5)
  ctx.fillStyle = rgb(P.grassBright)
  ctx.fillRect(x + 4, y + 1, 2, 5)
  ctx.fillRect(x + 8, y + 4, 2, 3)
}

function paintPebble(ctx: CanvasRenderingContext2D, x: number, y: number, big: boolean): void {
  const r = big ? 6 : 4
  ctx.fillStyle = rgb(OUTLINE)
  ctx.fillRect(x + 2, y + 4, r + 4, r + 2)
  ctx.fillStyle = rgb(P.stoneDark)
  ctx.fillRect(x + 2, y + 5, r + 3, r)
  ctx.fillStyle = rgb(P.stone)
  ctx.fillRect(x + 3, y + 4, r + 1, r)
  ctx.fillStyle = rgb(P.stoneLight)
  ctx.fillRect(x + 3, y + 4, 2, 2)
}

// ---------- 主构建 ----------

type Decor =
  | { kind: 'tree'; type: 'oak' | 'pine' | 'blossom'; ax: number; ay: number; baseY: number }
  | { kind: 'bush'; ax: number; ay: number; baseY: number; seed: number }

function rectsOverlap(a: { x0: number; y0: number; x1: number; y1: number }, b: { x0: number; y0: number; x1: number; y1: number }): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0
}

export function buildPixelSource(): HTMLCanvasElement {
  const srcW = Math.ceil(FULL_MAP_VIEW.w * WORLD_SCALE)
  const srcH = Math.ceil(FULL_MAP_VIEW.h * WORLD_SCALE)
  const canvas = document.createElement('canvas')
  canvas.width = srcW
  canvas.height = srcH
  // 3000×2064 大画布 + 上千栋建筑贴图画法走 GPU 2D 后端时显存会飙到 400MB+，强制 CPU 画布（约 26MB 内存）
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return canvas
  ctx.imageSmoothingEnabled = false

  // 0) 羊皮纸底
  ctx.fillStyle = rgb(P.paper)
  ctx.fillRect(0, 0, srcW, srcH)
  ctx.fillStyle = rgb(P.paperDot)
  for (let y = 24; y < srcH; y += 48) {
    const shift = ((y / 48) % 2 === 0) ? 18 : 42
    for (let x = shift; x < srcW; x += 48) ctx.fillRect(x, y, 6, 6)
  }

  // 校园剪贴画投影
  ctx.save()
  campusPath(ctx)
  ctx.translate(15, 18)
  ctx.fillStyle = rgb([62, 44, 32], 0.2)
  ctx.fill()
  ctx.restore()

  ctx.save()
  campusPath(ctx)
  ctx.clip()
  ctx.fillStyle = rgb(P.grass)
  ctx.fillRect(0, 0, srcW, srcH)

  // 1) 地形逐格：旧栅格路/水位置改铺草地，道路与水体改为按真实 OSM 几何另画
  for (let gy = 0; gy < PIXEL_ROWS; gy += 1) {
    for (let gx = 0; gx < PIXEL_COLS; gx += 1) {
      const ch = terrainAt(gx, gy)
      if (ch === '.') continue
      const x = mx(gx * G)
      const y = my(gy * G)
      if (ch === 'g') paintGrass(ctx, x, y, gx, gy, true)
      else if (ch === 's') paintSand(ctx, x, y, gx, gy)
      else if (ch === 'p' || ch === 'r' || ch === 'R' || ch === 'w') paintGrass(ctx, x, y, gx, gy, false)
    }
  }

  // 草地缺失的补底：校内未归类地形默认草地，避免出现羊皮纸空洞
  for (let gy = 0; gy < PIXEL_ROWS; gy += 1) {
    for (let gx = 0; gx < PIXEL_COLS; gx += 1) {
      if (terrainAt(gx, gy) !== '.') continue
      if (!pointInRing(gx * G + 4, gy * G + 4, PIXEL_OUTLINE)) continue
      paintGrass(ctx, mx(gx * G), my(gy * G), gx, gy, false)
    }
  }

  // 1.5) 真实道路网 + 真实水体（1/3 分辨率离屏画好后最近邻放大）
  const ground = buildVectorGround(srcW, srcH)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(ground, 0, 0, srcW, srcH)
  // 离屏底图的 alpha 当占位掩码：花草树不能长到道路/水面上
  const gCtx = ground.getContext('2d')
  const gPixels = gCtx ? gCtx.getImageData(0, 0, ground.width, ground.height) : null
  const groundBlockedMap = (mapX: number, mapY: number): boolean => {
    if (!gPixels) return false
    const lx = Math.round(mapX - O.x)
    const ly = Math.round(mapY + 8)
    if (lx < 0 || ly < 0 || lx >= ground.width || ly >= ground.height) return false
    return gPixels.data[(ly * ground.width + lx) * 4 + 3] > 16
  }
  const groundBlockedPx = (px: number, py: number): boolean =>
    groundBlockedMap(px / WORLD_SCALE + O.x, py / WORLD_SCALE + O.y)

  // 2) 运动场（真实多边形）
  paintSports(ctx)

  // 3) 建筑方案（逐个 OSM 单体）
  const plans = buildPlans()
  const plannedSpriteBoxes = plans.map(p => {
    if (p.useReal) {
      const extra = p.sign === 'cross' ? 18 : 8
      return {
        x0: mx(p.x0) - extra,
        x1: mx(p.x1) + extra,
        y0: p.topY - extra,
        y1: p.baseY + 6,
      }
    }
    const roofOver = Math.max(8, Math.round(p.W * 0.07))
    return {
      x0: p.ax - p.W / 2 - roofOver,
      x1: p.ax + p.W / 2 + roofOver,
      y0: p.topY - 26,
      y1: p.baseY + 8,
    }
  })

  // 4) 草地野花、草簇、小石子：真实草坪 + 新铺回草地（旧路/水栅格）都撒细节，遮住底图处跳过
  for (let gy = 0; gy < PIXEL_ROWS; gy += 1) {
    for (let gx = 0; gx < PIXEL_COLS; gx += 1) {
      const ch = terrainAt(gx, gy)
      if (ch === 's') continue
      const isLawn = ch === 'g'
      if (!isLawn && !pointInRing(gx * G + 4, gy * G + 4, PIXEL_OUTLINE)) continue
      const bx = mx(gx * G)
      const by = my(gy * G)
      for (let sy = 0; sy < 2; sy += 1) {
        for (let sx = 0; sx < 2; sx += 1) {
          const px = bx + sx * 12
          const py = by + sy * 12
          if (groundBlockedPx(px + 3, py + 4)) continue
          const fh = hash2(gx * 2 + sx, gy * 2 + sy, 81)
          const nearPath = isLawn && (['p', 'r', 'R'].includes(terrainAt(gx + 1, gy))
            || ['p', 'r', 'R'].includes(terrainAt(gx - 1, gy))
            || ['p', 'r', 'R'].includes(terrainAt(gx, gy + 1))
            || ['p', 'r', 'R'].includes(terrainAt(gx, gy - 1)))
          const chance = isLawn ? (nearPath ? 0.13 : 0.055) : 0.035
          if (fh < chance) {
            const color = FLOWER_COLORS[Math.floor(hash2(gx * 2 + sx, gy * 2 + sy, 82) * FLOWER_COLORS.length) % FLOWER_COLORS.length]
            paintFlower(ctx, px + 1, py + 2, color)
          } else if (fh < chance + (isLawn ? 0.2 : 0.16)) {
            paintGrassTuft(ctx, px + 1, py + 2)
          } else if (fh > 0.985) {
            paintPebble(ctx, px, py, fh > 0.994)
          }
        }
      }
    }
  }

  // 5) 树 / 灌木：真实避让每一栋 sprite 与运动场
  const decos: Decor[] = []
  const sportBoxes = CAMPUS_SPORTS.map(ring => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const [x, y] of ring) {
      x0 = Math.min(x0, mx(x)); x1 = Math.max(x1, mx(x))
      y0 = Math.min(y0, my(y)); y1 = Math.max(y1, my(y))
    }
    return { x0: x0 - 12, y0: y0 - 12, x1: x1 + 12, y1: y1 + 12 }
  })
  const mask = Array.from({ length: PIXEL_ROWS }, () => new Uint8Array(PIXEL_COLS))
  const canPlaceTree = (gx: number, gy: number): boolean => {
    if (gx < 1 || gy < 1 || gx >= PIXEL_COLS - 1 || gy >= PIXEL_ROWS - 1) return false
    const ch = terrainAt(gx, gy)
    const grassy = ch === 'g' || ch === '.' || ch === 'p' || ch === 'r' || ch === 'R' || ch === 'w'
    if (!grassy) return false
    if (!pointInRing(gx * G + 4, gy * G + 4, PIXEL_OUTLINE)) return false
    if (terrainAt(gx + 1, gy) === 's' || terrainAt(gx - 1, gy) === 's'
      || terrainAt(gx, gy + 1) === 's' || terrainAt(gx, gy - 1) === 's') return false
    const cx = mx(gx * G + 4)
    const cy = my(gy * G + 6)
    // 树干及左右 10px 内不能压在矢量道路/水面上；树冠允许自然探出路边
    if (groundBlockedPx(cx, cy) || groundBlockedPx(cx - 10, cy) || groundBlockedPx(cx + 10, cy) || groundBlockedPx(cx, cy + 10)) return false
    const treeBox = { x0: cx - 32, x1: cx + 32, y0: cy - 90, y1: cy + 6 }
    for (const box of plannedSpriteBoxes) if (rectsOverlap(treeBox, box)) return false
    for (const box of sportBoxes) if (rectsOverlap(treeBox, box)) return false
    return true
  }

  for (let gy = 1; gy < PIXEL_ROWS - 1; gy += 1) {
    for (let gx = 1; gx < PIXEL_COLS - 1; gx += 1) {
      if (mask[gy][gx]) continue
      const onLawn = terrainAt(gx, gy) === 'g'
      if (!onLawn) {
        // 普通草地只按 4×4 片区成片长树，留出试验田/空地，别撒成均匀树林
        if (hash2(Math.floor(gx / 4), Math.floor(gy / 4), 27) > 0.24) continue
        if (hash2(gx, gy, 21) > 0.92) continue
      } else if (hash2(gx, gy, 21) > 0.82) continue
      if (!canPlaceTree(gx, gy)) continue
      const h = hash2(gx, gy, 22)
      // 落点必须与 canPlaceTree 检查的格心 (gx*G+4) 对齐，不能像 v7 那样偏到东侧两格
      const ax = Math.round(mx(gx * G + 4) + (hash2(gx, gy, 23) - 0.5) * 12)
      const ay = Math.round(my(gy * G + 5) + (hash2(gx, gy, 24) - 0.5) * 8)
      const type: 'oak' | 'pine' | 'blossom' = h < 0.64 ? 'oak' : h < 0.94 ? 'pine' : 'blossom'
      decos.push({ kind: 'tree', type, ax, ay, baseY: ay })
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (gy + dy >= 0 && gy + dy < PIXEL_ROWS && gx + dx >= 0 && gx + dx < PIXEL_COLS) mask[gy + dy][gx + dx] = 1
        }
      }
    }
  }

  for (let gy = 1; gy < PIXEL_ROWS - 1; gy += 1) {
    for (let gx = 1; gx < PIXEL_COLS - 1; gx += 1) {
      if (mask[gy][gx]) continue
      if (hash2(gx, gy, 33) > 0.22) continue
      if (!canPlaceTree(gx, gy)) continue
      const ax = Math.round(mx(gx * G + 4))
      const ay = Math.round(my(gy * G + 5))
      decos.push({ kind: 'bush', ax, ay, baseY: ay, seed: hash2(gx, gy, 34) })
      mask[gy][gx] = 1
      if (gy + 1 < PIXEL_ROWS) mask[gy + 1][gx] = 1
    }
  }

  // 6) 建筑地面投影
  ctx.fillStyle = rgb([34, 26, 20], 0.26)
  for (const p of plans) {
    if (p.useReal) continue
    const sx0 = Math.round(p.ax - p.W * 0.44) + 8
    const sy = p.baseY - 3
    ctx.fillRect(sx0, sy, Math.round(p.W * 0.88), 7)
    ctx.fillStyle = rgb([34, 26, 20], 0.14)
    ctx.fillRect(sx0 + 4, sy + 7, Math.round(p.W * 0.8), 4)
    ctx.fillStyle = rgb([34, 26, 20], 0.26)
  }

  // 7) 2.5D 排序：按底边 Y 从小到大画（南边盖住北边）
  type Sorted = { baseY: number; draw: () => void }
  const sorted: Sorted[] = []
  for (const p of plans) {
    sorted.push({ baseY: p.baseY, draw: () => (p.useReal ? drawRealBuilding(ctx, p) : drawBuilding(ctx, p)) })
  }
  for (const d of decos) {
    if (d.kind === 'bush') {
      sorted.push({ baseY: d.baseY, draw: () => drawBush(ctx, d.ax, d.ay, d.seed) })
    } else {
      sorted.push({
        baseY: d.baseY,
        draw: () => {
          if (d.type === 'oak') drawLeafTree(ctx, d.ax, d.ay, TREE_OAK, false)
          else if (d.type === 'pine') drawPineTree(ctx, d.ax, d.ay, TREE_PINE)
          else drawLeafTree(ctx, d.ax, d.ay, TREE_PINK, true)
        },
      })
    }
  }
  sorted.sort((a, b) => a.baseY - b.baseY)
  for (const item of sorted) item.draw()

  ctx.restore()

  // 8) 校园轮廓（剪贴画深棕粗边）
  ctx.save()
  campusPath(ctx)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = rgb(P.outline)
  ctx.lineWidth = 18
  ctx.stroke()
  ctx.strokeStyle = rgb(P.paperLine)
  ctx.lineWidth = 6
  ctx.stroke()
  ctx.restore()

  return canvas
}

/** 画稿画布尺寸（与 PixelMapCanvas 的 SOURCE_SCALE=3 一一对应） */
export const PIXEL_SOURCE_W = Math.ceil(FULL_MAP_VIEW.w * WORLD_SCALE)
export const PIXEL_SOURCE_H = Math.ceil(FULL_MAP_VIEW.h * WORLD_SCALE)
/** 画稿底色：主包画布裁视口前先铺同色，边界外不留透明 */
export const PIXEL_PAPER = rgb(P.paper)
