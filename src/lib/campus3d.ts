/**
 * 校园 3D 建模（1.7.2）：把 OSM 真实建筑轮廓在 WebGL 里逐栋挤出成三维实体。
 *
 * - 所有 423 栋建筑都是真实 footprint × 真实/楼层估算高度，不是贴图或等距示意。
 * - 坐标系：X 向东、Y 向上、Z 向南；地面为 XZ 平面，1 地图单位 = 0.1 世界单位。
 * - 本文件只做纯几何/矩阵计算，不碰 DOM，可单测。
 */
import { CAMPUS_BUILDINGS, MAP_H, MAP_W } from '../data/campusGeo'

export const WORLD_SCALE = 0.1
export const BUILDING_COUNT_3D = CAMPUS_BUILDINGS.length

export type Vec3 = [number, number, number]
export type CategoryKey = '教学' | '食堂' | '宿舍' | '运动' | '服务' | '科研' | '其他'
export type MaterialColors = { roof: Vec3; wall: Vec3 }
export type ScenePalette = Record<CategoryKey, MaterialColors>

export type MeshData = {
  positions: Float32Array
  normals: Float32Array
  bands: Float32Array
  colors: Float32Array
  vertexCount: number
  triangleCount: number
}

export function mapPointToWorld(x: number, y: number, heightMap = 0): Vec3 {
  return [
    (x - MAP_W / 2) * WORLD_SCALE,
    heightMap * WORLD_SCALE,
    (y - MAP_H / 2) * WORLD_SCALE,
  ]
}

function ringAreaXZ(ring: [number, number][]): number {
  let sum = 0
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, z1] = ring[i]
    const [x2, z2] = ring[(i + 1) % ring.length]
    sum += x1 * z2 - x2 * z1
  }
  return sum / 2
}

/** 耳切法三角剖分，返回顶点索引三元组；对退化/自交轮廓回退扇形剖分。 */
export function triangulatePolygon(rawRing: [number, number][]): [number, number, number][] {
  const ring: [number, number][] = []
  for (const pt of rawRing) {
    const last = ring[ring.length - 1]
    if (!last || last[0] !== pt[0] || last[1] !== pt[1]) ring.push(pt)
  }
  if (ring.length > 2 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop()
  if (ring.length < 3) return []
  const ccw = ringAreaXZ(ring) >= 0
  const idx = ring.map((_, i) => i)
  if (!ccw) idx.reverse()
  const tri: [number, number, number][] = []
  const cross = (a: [number, number], b: [number, number], c: [number, number]) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const inside = (p: [number, number], a: [number, number], b: [number, number], c: [number, number]) => {
    const d1 = cross(a, b, p), d2 = cross(b, c, p), d3 = cross(c, a, p)
    return d1 >= 0 && d2 >= 0 && d3 >= 0
  }
  let guard = 0
  while (idx.length > 3 && guard < 2000) {
    guard += 1
    let clipped = false
    for (let i = 0; i < idx.length; i += 1) {
      const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length]
      const a = ring[ia], b = ring[ib], c = ring[ic]
      if (cross(a, b, c) <= 1e-9) continue
      let hasInside = false
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue
        if (inside(ring[j], a, b, c)) { hasInside = true; break }
      }
      if (hasInside) continue
      tri.push([ia, ib, ic])
      idx.splice(i, 1)
      clipped = true
      break
    }
    if (!clipped) break
  }
  if (idx.length === 3) tri.push([idx[0], idx[1], idx[2]])
  if (!tri.length) {
    for (let i = 1; i < ring.length - 1; i += 1) tri.push([0, i, i + 1])
  }
  return tri
}

class MeshBuilder {
  positions: number[] = []
  normals: number[] = []
  bands: number[] = []
  colors: number[] = []

  pushVertex(p: Vec3, n: Vec3, band: number, color: Vec3) {
    this.positions.push(p[0], p[1], p[2])
    this.normals.push(n[0], n[1], n[2])
    this.bands.push(band)
    this.colors.push(color[0], color[1], color[2])
  }

  finish(): MeshData {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      bands: new Float32Array(this.bands),
      colors: new Float32Array(this.colors),
      vertexCount: this.positions.length / 3,
      triangleCount: this.positions.length / 9,
    }
  }
}

function pushBuilding(mb: MeshBuilder, ring: [number, number][], heightMap: number, colors: MaterialColors, lift = 0) {
  if (ring.length < 3) return
  const hMap = Math.max(0.6, heightMap)
  const floors = Math.max(1, Math.min(16, Math.round(hMap / 1.25)))
  const area = ringAreaXZ(ring)
  const ccw = area >= 0
  const baseY = lift * WORLD_SCALE
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const dx = (b[0] - a[0]) * WORLD_SCALE
    const dz = (b[1] - a[1]) * WORLD_SCALE
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) continue
    const nx = (ccw ? dz : -dz) / len
    const nz = (ccw ? -dx : dx) / len
    const p0 = mapPointToWorld(a[0], a[1], 0)
    const p1 = mapPointToWorld(b[0], b[1], 0)
    const p2 = mapPointToWorld(b[0], b[1], hMap)
    const p3 = mapPointToWorld(a[0], a[1], hMap)
    p0[1] += baseY; p1[1] += baseY; p2[1] += baseY; p3[1] += baseY
    const n: Vec3 = [nx, 0, nz]
    // 两个三角形，顶点顺序从外侧看逆时针
    mb.pushVertex(p0, n, 0, colors.wall)
    mb.pushVertex(p1, n, 0, colors.wall)
    mb.pushVertex(p2, n, floors, colors.wall)
    mb.pushVertex(p0, n, 0, colors.wall)
    mb.pushVertex(p2, n, floors, colors.wall)
    mb.pushVertex(p3, n, floors, colors.wall)
  }
  const tris = triangulatePolygon(ring)
  for (const [ia, ib, ic] of tris) {
    const a = ring[ia], b = ring[ib], c = ring[ic]
    const pa = mapPointToWorld(a[0], a[1], hMap)
    const pb = mapPointToWorld(b[0], b[1], hMap)
    const pc = mapPointToWorld(c[0], c[1], hMap)
    pa[1] += baseY; pb[1] += baseY; pc[1] += baseY
    const n: Vec3 = [0, 1, 0]
    mb.pushVertex(pa, n, -1, colors.roof)
    mb.pushVertex(pb, n, -1, colors.roof)
    mb.pushVertex(pc, n, -1, colors.roof)
  }
}

/** 生成全部建筑的合并网格（一次 draw call，移动端也稳）。 */
export function buildCampus3DGeometry(palette: ScenePalette): MeshData {
  const mb = new MeshBuilder()
  for (const building of CAMPUS_BUILDINGS) {
    const key = (building.category || '其他') as CategoryKey
    pushBuilding(mb, building.ring, building.height, palette[key] || palette['其他'])
  }
  return mb.finish()
}

/** 选中地点的真实轮廓高亮（直接用原 footprint，不造假模型）。 */
export function buildSelected3DGeometry(
  rings: [number, number][][],
  heightMap: number,
  color: Vec3,
): MeshData {
  const mb = new MeshBuilder()
  const colors: MaterialColors = { roof: color, wall: color }
  for (const ring of rings) pushBuilding(mb, ring, heightMap, colors, 0.35)
  return mb.finish()
}

// ---------- 相机 / 投影矩阵（列主序） ----------

export function mat4Perspective(fovYRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovYRad / 2)
  const nf = 1 / (near - far)
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ])
}

export function mat4LookAt(eye: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]): Float32Array {
  const zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2]
  const zl = Math.hypot(zx, zy, zz) || 1
  const z: Vec3 = [zx / zl, zy / zl, zz / zl]
  let xx = up[1] * z[2] - up[2] * z[1]
  let xy = up[2] * z[0] - up[0] * z[2]
  let xz = up[0] * z[1] - up[1] * z[0]
  const xl = Math.hypot(xx, xy, xz) || 1
  const x: Vec3 = [xx / xl, xy / xl, xz / xl]
  const y: Vec3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]),
    -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]),
    -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]),
    1,
  ])
}

export function mat4Multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16)
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
    }
  }
  return out
}

export type OrbitCamera = { yaw: number; pitch: number; distance: number; tx: number; tz: number }

export function cameraEye(cam: OrbitCamera): Vec3 {
  const cp = Math.cos(cam.pitch)
  return [
    cam.tx + cam.distance * cp * Math.sin(cam.yaw),
    cam.distance * Math.sin(cam.pitch),
    cam.tz + cam.distance * cp * Math.cos(cam.yaw),
  ]
}

export function orbitViewProjection(cam: OrbitCamera, aspect: number): { view: Float32Array; proj: Float32Array; vp: Float32Array; eye: Vec3 } {
  const eye = cameraEye(cam)
  const view = mat4LookAt(eye, [cam.tx, 0, cam.tz])
  const proj = mat4Perspective((38 * Math.PI) / 180, Math.max(0.3, aspect), 1, 420)
  return { view, proj, vp: mat4Multiply(proj, view), eye }
}

export function projectWorldPoint(point: Vec3, vp: Float32Array, width: number, height: number): { x: number; y: number; depth: number; visible: boolean } {
  const [x, y, z] = point
  const w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15]
  const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12]
  const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13]
  const cz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14]
  const ndcX = cx / (w || 1)
  const ndcY = cy / (w || 1)
  const ndcZ = cz / (w || 1)
  return {
    x: (ndcX * 0.5 + 0.5) * width,
    y: (0.5 - ndcY * 0.5) * height,
    depth: ndcZ,
    visible: w > 0 && ndcX >= -1.15 && ndcX <= 1.15 && ndcY >= -1.15 && ndcY <= 1.15 && ndcZ >= -1 && ndcZ <= 1,
  }
}

export function defaultOrbitCamera(): OrbitCamera {
  return { yaw: 0.38, pitch: 0.64, distance: 102, tx: -1, tz: 2 }
}