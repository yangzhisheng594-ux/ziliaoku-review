/**
 * 华中农业大学 · 校园数字孪生 3D 场景（Three.js）。
 * 真实几何来自 OpenStreetMap（校区边界/423 栋建筑/508 段道路/水体/绿地/运动场），
 * 窗户灯光、路灯、绿植、车辆、雨夜氛围为程序化渲染，仅作展示；不联网。
 */
import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import {
  CAMPUS_BUILDINGS, CAMPUS_GREENS, CAMPUS_OUTLINE, CAMPUS_ROADS, CAMPUS_SPORTS, CAMPUS_WATERS, MAP_H, MAP_W,
} from '../data/campusGeo'
import type { TwinData } from '../data/campusTwin'
import type { CampusPlace } from './campusMap'

export const TWIN_SCALE = 0.1
const FLOOR_H = 0.115
const HALF_W = MAP_W / 2
const HALF_H = MAP_H / 2
const twinX = (x: number) => (x - HALF_W) * TWIN_SCALE
const twinZ = (y: number) => (y - HALF_H) * TWIN_SCALE

export type TwinLayers = { labels: boolean; lamps: boolean; trees: boolean; cars: boolean; rain: boolean }
export type TwinLabelFrame = { id: string; x: number; y: number; visible: boolean; depth: number }
export type TwinViewState = { yaw: number; pitch: number; distance: number; tx: number; tz: number }

type PlaceLike = Pick<CampusPlace, 'id' | 'name' | 'short' | 'category' | 'x' | 'y' | 'w' | 'h' | 'height' | 'tier' | 'buildingRef'>

type SceneOpts = {
  canvas: HTMLCanvasElement
  isMobile: boolean
  /** 按需下载的校园数字孪生扩展数据（1.8.2 起不进安装包） */
  twin: TwinData
  onLabels?: (frames: TwinLabelFrame[]) => void
  onView?: (view: TwinViewState) => void
  /** 标签避让的安全边距（避开左侧面板 / 顶栏 / 工具条） */
  labelInsets?: { left: number; top: number; right: number; bottom: number }
}

type CamState = { tx: number; tz: number; yaw: number; pitch: number; dist: number }

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

/** 太阳/月光共用方向（日景晴空太阳、夜景冷月光） */
const SUN_DIR = new THREE.Vector3(-42, 58, -30).normalize()
/** 沙盘底板：夜/日两套底色（日景与地面贴图场外底色 #d7e6d8 一致，保证无缝） */
const BASE_DAY = new THREE.Color('#c6dfb7')
const BASE_NIGHT = new THREE.Color('#06111f')

function ringWorld(ring: [number, number][]): [number, number][] {
  return ring.map(([x, y]) => [twinX(x), twinZ(y)] as [number, number])
}
function signedAreaXZ(ring: [number, number][]): number {
  let s = 0
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

// ---------------------------------------------------------------------------
// 地面贴图（Canvas 2D 绘制规划图风格：夜景/日景两套）
// ---------------------------------------------------------------------------
const GROUND_W = 1800
const GROUND_H = Math.round((GROUND_W * MAP_H) / MAP_W)

function drawGroundCanvas(night: boolean, sportKinds: string[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = GROUND_W
  canvas.height = GROUND_H
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  const S = GROUND_W / MAP_W
  const P = (x: number, y: number): [number, number] => [x * S, y * S]
  const traceRing = (ring: [number, number][]) => {
    ctx.beginPath()
    ring.forEach(([x, y], i) => { const [px, py] = P(x, y); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py) })
    ctx.closePath()
  }
  const tracePath = (points: [number, number][]) => {
    ctx.beginPath()
    points.forEach(([x, y], i) => { const [px, py] = P(x, y); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py) })
  }

  // 1. 场外底色 + 网格
  ctx.fillStyle = night ? '#081426' : '#c6dfb7'
  ctx.fillRect(0, 0, GROUND_W, GROUND_H)
  ctx.lineWidth = 1
  ctx.strokeStyle = night ? 'rgba(86,130,190,0.10)' : 'rgba(255,255,255,0.5)'
  for (let x = -100; x <= 1100; x += 50) { const [px] = P(x, 0); ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, GROUND_H); ctx.stroke() }
  for (let y = -60; y <= 760; y += 50) { const [, py] = P(0, y); ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(GROUND_W, py); ctx.stroke() }

  // 2. 校区底色
  traceRing(CAMPUS_OUTLINE)
  ctx.fillStyle = night ? '#0d2b2c' : '#74b862'
  ctx.fill()

  ctx.save()
  traceRing(CAMPUS_OUTLINE)
  ctx.clip()

  // 3. 绿地
  CAMPUS_GREENS.forEach((ring, i) => {
    traceRing(ring)
    ctx.fillStyle = night ? (i % 2 ? '#113a30' : '#0f352d') : (i % 2 ? '#8bc76f' : '#7cbd63')
    ctx.fill()
    // 大片农田/果园画种植纹理
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
    for (const [x, y] of ring) { if (x < x1) x1 = x; if (y < y1) y1 = y; if (x > x2) x2 = x; if (y > y2) y2 = y }
    if ((x2 - x1) * (y2 - y1) > 3200) {
      ctx.save()
      traceRing(ring)
      ctx.clip()
      ctx.strokeStyle = night ? 'rgba(52,120,96,0.32)' : 'rgba(56,118,48,0.40)'
      ctx.lineWidth = 2
      for (let k = y1 - (x2 - x1); k < y2 + 10; k += 9) {
        const [ax, ay] = P(x1, k)
        const [bx, by] = P(x2, k + (x2 - x1) * 0.55)
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke()
      }
      ctx.restore()
    }
  })

  // 4. 水体底色 + 岸线
  CAMPUS_WATERS.forEach(ring => {
    traceRing(ring)
    ctx.fillStyle = night ? '#0b2f57' : '#5dbbe8'
    ctx.fill()
    ctx.lineJoin = 'round'
    ctx.strokeStyle = night ? '#3da8dc' : '#ffffff'
    ctx.lineWidth = (night ? 3.2 : 2.6) * S
    ctx.stroke()
  })

  // 5. 运动场地底色
  const sportColor: Record<string, [string, string]> = {
    track: ['#6f2f2a', '#d05a48'], basketball: ['#1c4064', '#3b74b8'], tennis: ['#1b4f45', '#2f8d6c'],
    soccer: ['#1f4f33', '#4da25a'], ground: ['#263f4c', '#7fb1b2'], court: ['#22405a', '#5f96bd'], volleyball: ['#2a4a6a', '#6ea4c9'],
  }
  CAMPUS_SPORTS.forEach((ring, i) => {
    const kinds = sportColor[sportKinds[i]] || sportColor.court
    traceRing(ring)
    ctx.fillStyle = night ? kinds[0] : kinds[1]
    ctx.fill()
  })
  ctx.restore()

  // 6. 道路（全画幅，含校外主路）
  const roadStyle: Record<string, { w: number; night: string; day: string }> = {
    major: { w: 6.6, night: '#465770', day: '#ffffff' },
    campus: { w: 4.4, night: '#33455f', day: '#fffdf4' },
    service: { w: 3.0, night: '#293a53', day: '#f3efe1' },
    path: { w: 2.5, night: '#75653e', day: '#e9dba6' },
  }
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const kind of ['path', 'service', 'campus', 'major'] as const) {
    const st = roadStyle[kind]
    const roads = CAMPUS_ROADS.filter(r => r.k === kind)
    // 深色描边打底
    ctx.strokeStyle = night ? 'rgba(4,10,20,0.55)' : 'rgba(70,90,70,0.22)'
    ctx.lineWidth = (st.w + 1.8) * S
    for (const road of roads) { tracePath(road.p); ctx.stroke() }
    ctx.strokeStyle = night ? st.night : st.day
    ctx.lineWidth = st.w * S
    for (const road of roads) { tracePath(road.p); ctx.stroke() }
    if (kind === 'major') {
      ctx.save()
      ctx.setLineDash([7 * S, 8 * S])
      ctx.strokeStyle = night ? 'rgba(190,206,230,0.5)' : 'rgba(150,150,130,0.5)'
      ctx.lineWidth = 0.9 * S
      for (const road of roads) { tracePath(road.p); ctx.stroke() }
      ctx.restore()
    }
  }

  // 7. 建筑基座 + 落影
  for (const b of CAMPUS_BUILDINGS) {
    ctx.save()
    traceRing(b.ring)
    ctx.fillStyle = night ? '#243650' : '#ece4d2'
    ctx.shadowColor = night ? 'rgba(0,0,0,0.6)' : 'rgba(30,50,30,0.38)'
    ctx.shadowBlur = 9 * S * 0.5
    ctx.shadowOffsetX = 3.5 * S
    ctx.shadowOffsetY = 4.5 * S
    ctx.fill()
    ctx.restore()
  }

  // 8. 重点地点广场圈
  const plazaAt: [number, number, number][] = [
    [540, 172, 30], [554, 349, 34], [565, 204, 20], [696, 247, 30], [820, 290, 22], [461, 289, 26],
  ]
  ctx.strokeStyle = night ? 'rgba(130,170,220,0.28)' : 'rgba(255,255,255,0.55)'
  ctx.lineWidth = 2.2 * S * 0.6
  for (const [x, y, r] of plazaAt) {
    for (const [k, a] of [[1, 1], [0.72, 0.7], [0.48, 0.5]] as const) {
      ctx.globalAlpha = a
      ctx.beginPath()
      ctx.arc(x * S, y * S, r * k * S, 0, Math.PI * 2)
      ctx.stroke()
    }
  }
  ctx.globalAlpha = 1

  // 9. 校区边界描边
  traceRing(CAMPUS_OUTLINE)
  ctx.lineJoin = 'round'
  ctx.strokeStyle = night ? '#4a7fb8' : '#4f8f46'
  ctx.lineWidth = 3.2
  ctx.stroke()

  // 10. 细碎噪点，避免死板
  let seed = 1234567
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
  for (let i = 0; i < 5200; i += 1) {
    const x = rand() * GROUND_W, y = rand() * GROUND_H
    ctx.fillStyle = night ? (rand() > 0.5 ? 'rgba(140,180,240,0.05)' : 'rgba(0,0,0,0.10)') : (rand() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)')
    ctx.fillRect(x, y, 1 + rand() * 1.5, 1 + rand() * 1.5)
  }
  return canvas
}

// ---------------------------------------------------------------------------
// 运动场地贴图（按场地类型程序化绘制，贴到场地包围盒）
// ---------------------------------------------------------------------------
function drawSportCanvas(kind: string, wMap: number, hMap: number): HTMLCanvasElement {
  const targetW = 512
  const aspect = clamp(wMap / Math.max(hMap, 1), 0.3, 3.2)
  const W = targetW, H = Math.round(targetW / aspect)
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const ctx = c.getContext('2d')
  if (!ctx) return c
  const white = 'rgba(255,255,255,0.92)'
  const line = (lw: number) => { ctx.strokeStyle = white; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round' }
  ctx.fillStyle = '#2f5f8a'
  ctx.fillRect(0, 0, W, H)

  if (kind === 'track') {
    // 跑道：圆角体育场 + 内场足球场
    const r = H * 0.42
    const roundRect = (inset: number) => {
      const x = inset, y = inset, w = W - inset * 2, h = H - inset * 2, rr = Math.max(4, Math.min(r - inset * 0.55, h / 2))
      ctx.beginPath()
      ctx.moveTo(x + rr, y); ctx.lineTo(x + w - rr, y); ctx.arcTo(x + w, y, x + w, y + rr, rr)
      ctx.lineTo(x + w, y + h - rr); ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr)
      ctx.lineTo(x + rr, y + h); ctx.arcTo(x, y + h, x, y + h - rr, rr)
      ctx.lineTo(x, y + rr); ctx.arcTo(x, y, x + rr, y, rr); ctx.closePath()
    }
    ctx.fillStyle = '#b0503f'; roundRect(3); ctx.fill()
    ctx.fillStyle = '#3f8a52'; roundRect(H * 0.17); ctx.fill()
    for (let i = 0; i <= 6; i += 1) { line(1.6); roundRect(H * 0.025 + (H * 0.13 * i) / 6); ctx.stroke() }
    // 内场足球场线条
    const fx = W * 0.28, fy = H * 0.2, fw = W * 0.44, fh = H * 0.6
    line(2.2); ctx.strokeRect(fx, fy, fw, fh)
    ctx.beginPath(); ctx.moveTo(W / 2, fy); ctx.lineTo(W / 2, fy + fh); ctx.stroke()
    ctx.beginPath(); ctx.arc(W / 2, H / 2, fh * 0.16, 0, Math.PI * 2); ctx.stroke()
    ctx.strokeRect(fx, H / 2 - fh * 0.24, fw * 0.14, fh * 0.48)
    ctx.strokeRect(fx + fw * 0.86, H / 2 - fh * 0.24, fw * 0.14, fh * 0.48)
  } else if (kind === 'basketball') {
    ctx.fillStyle = '#2e5f8f'; ctx.fillRect(0, 0, W, H)
    const land = W >= H
    const l = 8, t = 6
    line(Math.max(2, W * 0.012))
    ctx.strokeRect(l, t, W - l * 2, H - t * 2)
    if (land) {
      ctx.beginPath(); ctx.moveTo(W / 2, t); ctx.lineTo(W / 2, H - t); ctx.stroke()
      ctx.beginPath(); ctx.arc(W / 2, H / 2, H * 0.16, 0, Math.PI * 2); ctx.stroke()
      for (const side of [0, 1]) {
        const x0 = side ? W - l : l, dir = side ? -1 : 1
        ctx.strokeRect(Math.min(x0, x0 + dir * W * 0.16), H * 0.28, W * 0.16, H * 0.44)
        ctx.beginPath(); ctx.arc(x0 + dir * W * 0.16, H / 2, H * 0.16, -Math.PI / 2, Math.PI / 2, side === 1); ctx.stroke()
        ctx.beginPath(); ctx.arc(x0 + dir * W * 0.2, H / 2, H * 0.36, side ? Math.PI * 0.62 : -Math.PI * 0.38, side ? Math.PI * 1.38 : Math.PI * 0.38); ctx.stroke()
      }
    } else {
      ctx.beginPath(); ctx.moveTo(l, H / 2); ctx.lineTo(W - l, H / 2); ctx.stroke()
      ctx.beginPath(); ctx.arc(W / 2, H / 2, W * 0.16, 0, Math.PI * 2); ctx.stroke()
      ctx.strokeRect(W * 0.28, t, W * 0.44, H * 0.16)
      ctx.strokeRect(W * 0.28, H - t - H * 0.16, W * 0.44, H * 0.16)
    }
  } else if (kind === 'tennis') {
    ctx.fillStyle = '#2e6b55'; ctx.fillRect(0, 0, W, H)
    line(Math.max(2, W * 0.011))
    const land = W >= H
    if (land) {
      ctx.strokeRect(W * 0.08, H * 0.14, W * 0.84, H * 0.72)
      ctx.beginPath(); ctx.moveTo(W * 0.08, H * 0.24); ctx.lineTo(W * 0.92, H * 0.24); ctx.moveTo(W * 0.08, H * 0.76); ctx.lineTo(W * 0.92, H * 0.76); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(W * 0.5, H * 0.24); ctx.lineTo(W * 0.5, H * 0.76); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(W * 0.29, H * 0.24); ctx.lineTo(W * 0.29, H * 0.76); ctx.moveTo(W * 0.71, H * 0.24); ctx.lineTo(W * 0.71, H * 0.76); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(W * 0.5, H * 0.08); ctx.lineTo(W * 0.5, H * 0.92); ctx.stroke()
    } else {
      ctx.strokeRect(W * 0.14, H * 0.08, W * 0.72, H * 0.84)
      ctx.beginPath(); ctx.moveTo(W * 0.24, H * 0.08); ctx.lineTo(W * 0.24, H * 0.92); ctx.moveTo(W * 0.76, H * 0.08); ctx.lineTo(W * 0.76, H * 0.92); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(W * 0.24, H * 0.5); ctx.lineTo(W * 0.76, H * 0.5); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(W * 0.08, H * 0.5); ctx.lineTo(W * 0.92, H * 0.5); ctx.stroke()
    }
  } else if (kind === 'soccer') {
    ctx.fillStyle = '#3f8a52'; ctx.fillRect(0, 0, W, H)
    for (let i = 0; i < 8; i += 2) { ctx.fillStyle = 'rgba(255,255,255,0.055)'; ctx.fillRect((W * i) / 8, 0, W / 8, H) }
    line(Math.max(2, W * 0.012))
    const land = W >= H
    if (land) {
      ctx.strokeRect(W * 0.06, H * 0.1, W * 0.88, H * 0.8)
      ctx.beginPath(); ctx.moveTo(W / 2, H * 0.1); ctx.lineTo(W / 2, H * 0.9); ctx.stroke()
      ctx.beginPath(); ctx.arc(W / 2, H / 2, H * 0.16, 0, Math.PI * 2); ctx.stroke()
      ctx.strokeRect(W * 0.06, H * 0.28, W * 0.14, H * 0.44); ctx.strokeRect(W * 0.8, H * 0.28, W * 0.14, H * 0.44)
      ctx.strokeRect(W * 0.06, H * 0.38, W * 0.055, H * 0.24); ctx.strokeRect(W * 0.885, H * 0.38, W * 0.055, H * 0.24)
    } else {
      ctx.strokeRect(W * 0.1, H * 0.06, W * 0.8, H * 0.88)
      ctx.beginPath(); ctx.moveTo(W * 0.1, H / 2); ctx.lineTo(W * 0.9, H / 2); ctx.stroke()
      ctx.beginPath(); ctx.arc(W / 2, H / 2, W * 0.16, 0, Math.PI * 2); ctx.stroke()
      ctx.strokeRect(W * 0.28, H * 0.06, W * 0.44, H * 0.14); ctx.strokeRect(W * 0.28, H * 0.8, W * 0.44, H * 0.14)
    }
  } else {
    ctx.fillStyle = kind === 'ground' ? '#32545c' : '#2b4c68'
    ctx.fillRect(0, 0, W, H)
    line(Math.max(2, W * 0.012))
    ctx.strokeRect(W * 0.08, H * 0.1, W * 0.84, H * 0.8)
    ctx.beginPath(); ctx.moveTo(W / 2, H * 0.1); ctx.lineTo(W / 2, H * 0.9); ctx.stroke()
    ctx.beginPath(); ctx.arc(W / 2, H / 2, Math.min(W, H) * 0.15, 0, Math.PI * 2); ctx.stroke()
  }
  return c
}

// ---------------------------------------------------------------------------
// 几何构建小工具
// ---------------------------------------------------------------------------
function appendBox(
  pos: number[], nrm: number[], col: number[], colors: THREE.Color[] | null,
  cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: THREE.Color, rotY = 0,
) {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2
  const cos = Math.cos(rotY), sin = Math.sin(rotY)
  const faces: { n: [number, number, number]; verts: [number, number, number][] }[] = [
    { n: [0, 1, 0], verts: [[-hx, hy, -hz], [hx, hy, -hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, -1, 0], verts: [[-hx, -hy, hz], [hx, -hy, hz], [hx, -hy, -hz], [-hx, -hy, -hz]] },
    { n: [1, 0, 0], verts: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { n: [-1, 0, 0], verts: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { n: [0, 0, 1], verts: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, 0, -1], verts: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
  ]
  for (const f of faces) {
    const nx = f.n[0] * cos + f.n[2] * sin, nz = -f.n[0] * sin + f.n[2] * cos
    const idx = [0, 1, 2, 0, 2, 3]
    for (const k of idx) {
      const v = f.verts[k]
      const rx = v[0] * cos + v[2] * sin, rz = -v[0] * sin + v[2] * cos
      pos.push(cx + rx, cy + v[1], cz + rz)
      nrm.push(nx, f.n[1], nz)
      col.push(color.r, color.g, color.b)
      colors?.push(color)
    }
  }
}

const WALL_VERT = /* glsl */`
attribute vec4 aInfo;
attribute float aHeight;
varying vec2 vUv;
varying vec3 vNormal;
varying vec4 vInfo;
varying float vHeight;
varying float vFogDepth;
void main() {
  vUv = uv;
  vNormal = normal;
  vInfo = aInfo;
  vHeight = aHeight;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vFogDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`
const WALL_FRAG = /* glsl */`
precision highp float;
uniform float uNight;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uLightDir;
varying vec2 vUv;
varying vec3 vNormal;
varying vec4 vInfo;
varying float vHeight;
varying float vFogDepth;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  float seed = vInfo.x;
  float floors = max(vInfo.y, 1.0);
  float kind = vInfo.z;
  float tone = vInfo.w;

  // 日景 / 夜景墙面色板（按建筑色调分组）
  vec3 dayWall = vec3(0.86, 0.84, 0.78);
  if (tone > 0.5 && tone <= 1.5) dayWall = vec3(0.78, 0.82, 0.86);
  else if (tone > 1.5 && tone <= 2.5) dayWall = vec3(0.91, 0.86, 0.79);
  else if (tone > 2.5) dayWall = vec3(0.80, 0.80, 0.75);
  vec3 nightWall = vec3(0.030, 0.050, 0.098);
  if (tone > 0.5 && tone <= 1.5) nightWall = vec3(0.036, 0.058, 0.110);
  else if (tone > 1.5 && tone <= 2.5) nightWall = vec3(0.048, 0.060, 0.102);
  else if (tone > 2.5) nightWall = vec3(0.024, 0.042, 0.086);

  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, normalize(uLightDir)), 0.0);
  float floorH = vHeight / floors;
  float y = vUv.y;
  float floorIdx = floor(y / floorH);
  float yIn = fract(y / floorH);

  // 窗格：低层建筑窗距更宽，高层略密
  float cellW = mix(0.19, 0.26, step(5.5, floors));
  float xCell = vUv.x / cellW;
  float colIdx = floor(xCell);
  float xIn = fract(xCell);
  float win = step(0.28, yIn) * step(yIn, 0.76) * step(0.25, xIn) * step(xIn, 0.75);
  float ground = 1.0 - step(0.5, floorIdx);
  // 首层：沿街大玻璃（食堂/服务/教学更通透）
  float groundWin = step(0.12, yIn) * step(yIn, 0.70) * step(0.12, xIn) * step(xIn, 0.88);
  win = mix(win, max(win, groundWin), ground);

  // 亮灯概率按建筑类型
  float litP = 0.30;
  if (kind > 1.5 && kind < 2.5) litP = 0.44;        // 宿舍
  else if (kind > 2.5 && kind < 3.5) litP = 0.56;   // 食堂
  else if (kind > 4.5 && kind < 5.5) litP = 0.36;   // 服务
  else if (kind > 3.5 && kind < 4.5) litP = 0.32;   // 运动
  else if (kind > 5.5) litP = 0.22;                 // 未分类
  if (ground > 0.5) litP = min(0.85, litP + 0.16);

  float r = hash21(vec2(colIdx + seed * 57.0, floorIdx + seed * 91.0 + kind * 13.0));
  float r2 = hash21(vec2(colIdx * 1.7 + 3.1 + seed * 31.0, floorIdx * 2.3 + 7.7));
  float lit = step(1.0 - litP, r);

  vec3 warm = vec3(1.0, 0.68, 0.32);
  vec3 cool = vec3(0.56, 0.78, 1.0);
  vec3 winCol = mix(warm, cool, step(0.78, r2));
  winCol *= (0.45 + 0.55 * r2);

  // 墙面细节：层间横带 + 竖向壁柱 + 顶部檐口
  float band = smoothstep(0.0, 0.07, yIn) * smoothstep(0.14, 0.07, yIn);
  float pier = smoothstep(0.5, 0.44, abs(xIn - 0.5));
  vec3 nightBase = nightWall * (0.55 + 0.75 * ndl);
  nightBase *= 0.86 + 0.14 * band;
  nightBase *= 0.88 + 0.12 * pier;
  float topBand = smoothstep(vHeight - 0.06, vHeight - 0.045, y);
  nightBase = mix(nightBase, vec3(0.09, 0.12, 0.19), topBand * 0.55);

  vec3 nightCol = mix(nightBase, nightBase * 0.5, win * (1.0 - lit) * 0.8);
  nightCol = mix(nightCol, winCol * 1.05, win * lit);

  vec3 dayBase = dayWall * (0.58 + 0.46 * ndl);
  dayBase *= 0.93 + 0.07 * band;
  dayBase *= 0.90 + 0.10 * pier;
  dayBase = mix(dayBase, vec3(0.74, 0.75, 0.73), topBand * 0.45);
  // 晴日日光质感：向阳面偏暖、背阴面偏冷蓝天光；墙脚加环境遮蔽，楼体更立体
  dayBase *= mix(vec3(0.84, 0.90, 1.02), vec3(1.08, 1.01, 0.92), ndl);
  dayBase *= mix(0.76, 1.0, smoothstep(0.0, 1.1, y));
  // 白昼玻璃：映天渐变（高处更亮）+ 窗内暗部
  vec3 glassDay = mix(vec3(0.22, 0.36, 0.52), vec3(0.52, 0.70, 0.88), r2);
  glassDay = mix(glassDay, vec3(0.78, 0.88, 0.97), smoothstep(0.15, 0.95, y / max(vHeight, 0.001)) * 0.42);
  glassDay *= 0.82 + 0.18 * ndl;
  vec3 dayCol = mix(dayBase, glassDay, win * 0.92);

  vec3 col = mix(dayCol, nightCol, uNight);
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
  col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}
`

const WATER_VERT = /* glsl */`
varying vec2 vP;
varying float vFogDepth;
void main() {
  vP = position.xz;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vFogDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`
const WATER_FRAG = /* glsl */`
precision highp float;
uniform float uTime;
uniform float uNight;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec2 vP;
varying float vFogDepth;
void main() {
  float w1 = sin(vP.x * 0.9 + uTime * 0.55 + sin(vP.y * 1.3 + uTime * 0.35) * 1.4);
  float w2 = sin(vP.y * 2.3 - uTime * 0.32 + vP.x * 0.45);
  float w = clamp(0.5 + 0.28 * w1 + 0.22 * w2, 0.0, 1.0);
  vec3 nightDeep = vec3(0.008, 0.045, 0.16);
  vec3 nightShallow = vec3(0.03, 0.26, 0.58);
  vec3 nightCol = mix(nightDeep, nightShallow, w) + vec3(0.30, 0.62, 0.95) * pow(w, 7.0) * 0.75;
  vec3 dayCol = mix(vec3(0.07, 0.30, 0.56), vec3(0.32, 0.68, 0.86), w);
  vec3 col = mix(dayCol, nightCol, uNight);
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
  col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}
`

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`
const SKY_FRAG = /* glsl */`
precision highp float;
uniform float uNight;
uniform vec3 uSunDir;
varying vec3 vDir;
void main() {
  float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 dayTop = vec3(0.13, 0.38, 0.80);
  vec3 dayHor = vec3(0.62, 0.80, 0.96);
  vec3 nightTop = vec3(0.004, 0.010, 0.032);
  vec3 nightHor = vec3(0.020, 0.055, 0.125);
  vec3 day = mix(dayHor, dayTop, smoothstep(0.5, 0.95, h));
  // 晴日太阳：高空光晕 + 日盘亮核
  float sd = max(dot(normalize(vDir), normalize(uSunDir)), 0.0);
  day += vec3(1.0, 0.86, 0.62) * (pow(sd, 90.0) * 0.9 + pow(sd, 12.0) * 0.16);
  vec3 night = mix(nightHor, nightTop, smoothstep(0.5, 0.9, h));
  gl_FragColor = vec4(mix(day, night, uNight), 1.0);
}
`

const GLOW_VERT = /* glsl */`
attribute float aSeed;
uniform float uSize;
uniform float uViewportH;
varying float vSeed;
void main() {
  vSeed = aSeed;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * uViewportH / max(1.0, -mv.z) * (0.8 + 0.4 * aSeed);
}
`
const GLOW_FRAG = /* glsl */`
precision highp float;
uniform float uNight;
varying float vSeed;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float a = smoothstep(1.0, 0.0, r);
  a = pow(a, 2.4);
  vec3 col = mix(vec3(1.0, 0.66, 0.32), vec3(1.0, 0.85, 0.6), vSeed);
  gl_FragColor = vec4(col * 1.5, a * 0.95 * uNight);
}
`
const POOL_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`
const POOL_FRAG = /* glsl */`
precision highp float;
uniform float uNight;
varying vec2 vUv;
void main() {
  vec2 p = vUv - 0.5;
  float d = length(p) * 2.0;
  float a = exp(-d * d * 4.2) * smoothstep(1.0, 0.8, d);
  gl_FragColor = vec4(vec3(1.0, 0.52, 0.22), a * 0.30 * uNight);
}
`
const RAIN_VERT = /* glsl */`
attribute vec3 aBase;
attribute float aSpeed;
attribute float aTip;
uniform float uTime;
varying float vAlpha;
void main() {
  float y = mod(aBase.y - uTime * aSpeed, 24.0);
  vec3 p = vec3(aBase.x + (22.0 - y) * 0.07, y + aTip * 0.42, aBase.z);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vAlpha = 0.55 + 0.45 * aTip;
}
`
const RAIN_FRAG = /* glsl */`
precision highp float;
uniform float uAmount;
varying float vAlpha;
void main() {
  gl_FragColor = vec4(vec3(0.62, 0.78, 1.0), 0.16 * uAmount * vAlpha);
}
`

// ---------------------------------------------------------------------------
export class CampusTwinScene {
  private renderer: THREE.WebGLRenderer
  private composer: EffectComposer
  private bloom: UnrealBloomPass
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private canvas: HTMLCanvasElement
  private isMobile: boolean
  private twin: TwinData
  private onLabels?: (frames: TwinLabelFrame[]) => void
  private onView?: (view: TwinViewState) => void

  private disposed = false
  private raf = 0
  private lastTime = 0
  private elapsed = 0
  private width = 1
  private height = 1

  // camera state
  private cur: CamState = { tx: 4, tz: -7.4, yaw: -0.5, pitch: 0.64, dist: 46 }
  private desired: CamState = { tx: 4, tz: -7.4, yaw: -0.5, pitch: 0.64, dist: 46 }
  private autoRotate = false
  private pointers = new Map<number, { x: number; y: number }>()
  private dragMode: 'rotate' | 'pan' | null = null
  private lastPinchDist = 0
  private lastPinchMid: { x: number; y: number } | null = null
  private lastMoveTime = 0
  /** 松手惯性速度（仅旋转；rad/s） */
  private dragVel = { yaw: 0, pitch: 0 }
  private lastViewSent: TwinViewState = { yaw: 99, pitch: 0, distance: 0, tx: 0, tz: 0 }
  private bindTarget: HTMLElement | null = null

  // day / night
  private nightTarget = 1
  private nightCur = 1

  // place labels
  private places: PlaceLike[] = []
  private candidateIds: Set<string> | null = null
  private selectedId: string | null = null
  private labelAnchors = new Map<string, number>() // id -> world y
  private frames: TwinLabelFrame[] = []

  // groups / materials
  private wallMat: THREE.ShaderMaterial
  private waterMat: THREE.ShaderMaterial
  private skyMat: THREE.ShaderMaterial
  private glowMat: THREE.ShaderMaterial
  private poolMat: THREE.ShaderMaterial
  private rainMat: THREE.ShaderMaterial
  private groundMat!: THREE.MeshBasicMaterial
  private groundTexDay!: THREE.CanvasTexture
  private groundTexNight!: THREE.CanvasTexture
  private groundIsDay = false
  private basePlaneMat!: THREE.MeshBasicMaterial
  private grid!: THREE.GridHelper
  private roofMats: THREE.MeshStandardMaterial[] = []
  private hemi: THREE.HemisphereLight
  private sun: THREE.DirectionalLight
  private stars?: THREE.Points
  private lampGroup = new THREE.Group()
  private poolMesh?: THREE.InstancedMesh
  private glowPoints?: THREE.Points
  private treeGroup = new THREE.Group()
  private treeMats: THREE.MeshStandardMaterial[] = []
  private carGroup = new THREE.Group()
  private movingCars: { road: [number, number][]; cum: number[]; len: number; s: number; dir: number; speed: number; meshIdx: number }[] = []
  private movingMesh?: THREE.InstancedMesh
  private movingLights?: THREE.Points
  private rainLines?: THREE.LineSegments
  private selectionRing?: THREE.Mesh
  private selectionBeam?: THREE.Mesh
  private sportsMats: THREE.MeshStandardMaterial[] = []
  private fogNight = new THREE.Color('#08162e')
  private fogDay = new THREE.Color('#d9e9f7')
  private tmpColor = new THREE.Color()
  private tmpVec = new THREE.Vector3()
  private layers: TwinLayers = { labels: true, lamps: true, trees: true, cars: true, rain: true }
  private labelInsets = { left: 0, top: 0, right: 0, bottom: 0 }

  constructor(opts: SceneOpts) {
    this.canvas = opts.canvas
    this.isMobile = opts.isMobile
    this.twin = opts.twin
    this.onLabels = opts.onLabels
    this.onView = opts.onView
    if (opts.labelInsets) this.labelInsets = opts.labelInsets

    const mobile = this.isMobile
    this.cur = this.baseCam()
    this.desired = { ...this.cur }

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.12
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 520)

    this.composer = new EffectComposer(this.renderer)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.5, 0.42, 0.7)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())

    // ---------- 天空 ----------
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: { uNight: { value: 1 }, uSunDir: { value: SUN_DIR.clone() } },
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
    })
    const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 16), this.skyMat)
    sky.frustumCulled = false
    this.scene.add(sky)

    // 星空
    const starGeo = new THREE.BufferGeometry()
    const starPos: number[] = []
    let ss = 987654321
    const srand = () => { ss = (ss * 1664525 + 1013904223) >>> 0; return ss / 4294967296 }
    for (let i = 0; i < 420; i += 1) {
      const theta = srand() * Math.PI * 2
      const phi = Math.acos(0.15 + srand() * 0.85)
      const r = 260
      starPos.push(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta))
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3))
    const starMat = new THREE.PointsMaterial({ color: 0xcfe2ff, size: 1.3, sizeAttenuation: false, transparent: true, opacity: 0.75, depthWrite: false })
    this.stars = new THREE.Points(starGeo, starMat)
    this.stars.frustumCulled = false
    this.scene.add(this.stars)

    // ---------- 灯光 ----------
    this.hemi = new THREE.HemisphereLight(0x5b7fc4, 0x0b1526, 0.62)
    this.scene.add(this.hemi)
    this.sun = new THREE.DirectionalLight(0x8fb4ff, 0.72)
    this.sun.position.set(-42, 58, -30)
    this.sun.castShadow = true
    const shadowSize = mobile ? 1024 : 2048
    this.sun.shadow.mapSize.set(shadowSize, shadowSize)
    this.sun.shadow.camera.left = -58
    this.sun.shadow.camera.right = 58
    this.sun.shadow.camera.top = 46
    this.sun.shadow.camera.bottom = -46
    this.sun.shadow.camera.near = 5
    this.sun.shadow.camera.far = 180
    this.sun.shadow.bias = -0.0007
    this.sun.shadow.normalBias = 0.035
    this.scene.add(this.sun)
    this.scene.add(this.sun.target)
    this.sun.target.position.set(0, 0, 0)

    // ---------- 地面 ----------
    // 外围底板 + 细网格（校园沙盘感）：日夜共用一套，颜色随昼夜插值
    this.basePlaneMat = new THREE.MeshBasicMaterial({ color: 0x06111f })
    const basePlane = new THREE.Mesh(new THREE.PlaneGeometry(340, 260), this.basePlaneMat)
    basePlane.rotation.x = -Math.PI / 2
    basePlane.position.y = -0.05
    this.scene.add(basePlane)
    this.grid = new THREE.GridHelper(340, 34, 0x16406e, 0x0c2748)
    this.grid.position.y = -0.04
    const gridMat = this.grid.material as THREE.LineBasicMaterial
    gridMat.transparent = true
    gridMat.opacity = 0.5
    gridMat.depthWrite = false
    this.scene.add(this.grid)
    // 地面贴图与建筑同尺度：1000×688 地图单位 × TWIN_SCALE
    // 单张地面网格按昼夜切换贴图，避免日/夜两层共面透明叠加造成横向 z-fighting 条纹
    const groundGeo = new THREE.PlaneGeometry(MAP_W * TWIN_SCALE, MAP_H * TWIN_SCALE)
    this.groundTexNight = new THREE.CanvasTexture(drawGroundCanvas(true, this.twin.sportKinds))
    this.groundTexNight.colorSpace = THREE.SRGBColorSpace
    this.groundTexNight.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy())
    this.groundTexDay = new THREE.CanvasTexture(drawGroundCanvas(false, this.twin.sportKinds))
    this.groundTexDay.colorSpace = THREE.SRGBColorSpace
    this.groundTexDay.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy())
    this.groundMat = new THREE.MeshBasicMaterial({ map: this.groundTexNight })
    const groundMesh = new THREE.Mesh(groundGeo, this.groundMat)
    groundMesh.rotation.x = -Math.PI / 2
    groundMesh.position.y = 0
    this.scene.add(groundMesh)

    // ---------- 材质 ----------
    this.wallMat = new THREE.ShaderMaterial({
      uniforms: {
        uNight: { value: 1 },
        uFogColor: { value: this.fogNight.clone() },
        uFogDensity: { value: 0.0062 },
        uLightDir: { value: new THREE.Vector3(-42, 58, -30).normalize() },
      },
      vertexShader: WALL_VERT, fragmentShader: WALL_FRAG, side: THREE.DoubleSide,
    })
    this.waterMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uNight: { value: 1 },
        uFogColor: { value: this.fogNight.clone() }, uFogDensity: { value: 0.0062 },
      },
      vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, side: THREE.DoubleSide,
    })
    this.glowMat = new THREE.ShaderMaterial({
      uniforms: { uSize: { value: 1.5 }, uViewportH: { value: 720 }, uNight: { value: 1 } },
      vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    })
    this.poolMat = new THREE.ShaderMaterial({
      uniforms: { uNight: { value: 1 } },
      vertexShader: POOL_VERT, fragmentShader: POOL_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    })
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uAmount: { value: 1 } },
      vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    })

    this.buildBuildings()
    this.buildSports()
    this.buildWaters()
    this.buildTrees()
    this.buildLamps()
    this.buildCars()
    this.buildRain()
    this.buildSelection()

    this.scene.add(this.lampGroup, this.treeGroup, this.carGroup)

    // 事件
    this.bindEvents()
    this.resize()
    this.lastTime = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  // ======================== 建筑 ========================
  private buildBuildings() {
    const pos: number[] = [], nrm: number[] = [], uv: number[] = [], info: number[] = [], hAttr: number[] = []
    const idxArr: number[] = []
    const roofPos: number[] = [], roofNrm: number[] = [], roofCol: number[] = []
    const detPos: number[] = [], detNrm: number[] = [], detCol: number[] = []

    const roofPalette = [
      new THREE.Color('#46516b'), new THREE.Color('#515c74'), new THREE.Color('#3d4860'), new THREE.Color('#5a6072'),
    ]
    const detPalette = [new THREE.Color('#8b95a8'), new THREE.Color('#737f95'), new THREE.Color('#9aa3b2')]

    CAMPUS_BUILDINGS.forEach((b, bi) => {
      const meta = this.twin.buildings[bi] || [500, 6, 5, 0]
      const seed = meta[0] / 1000, kind = meta[1], floors = meta[2], tone = meta[3]
      const h = 0.14 + floors * FLOOR_H * (0.92 + seed * 0.16)
      const ring = ringWorld(b.ring)
      if (ring.length < 3) return
      const area = signedAreaXZ(ring)
      const sign = area >= 0 ? 1 : -1

      // 墙面
      let uAcc = 0
      for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i], c = ring[(i + 1) % ring.length]
        const dx = c[0] - a[0], dz = c[1] - a[1]
        const len = Math.hypot(dx, dz)
        if (len < 1e-4) continue
        const nx = (dz * sign) / len, nz = (-dx * sign) / len
        const base = pos.length / 3
        pos.push(a[0], 0, a[1], c[0], 0, c[1], c[0], h, c[1], a[0], h, a[1])
        nrm.push(nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz)
        uv.push(uAcc, 0, uAcc + len, 0, uAcc + len, h, uAcc, h)
        for (let k = 0; k < 4; k += 1) { info.push(seed, floors, kind, tone); hAttr.push(h) }
        idxArr.push(base, base + 1, base + 2, base, base + 2, base + 3)
        uAcc += len
      }

      // 屋顶（平面三角剖分）
      const contour = ring.map(([x, z]) => new THREE.Vector2(x, z))
      let faces: number[][] = []
      try { faces = THREE.ShapeUtils.triangulateShape(contour, []) } catch { faces = [] }
      if (!faces.length) {
        for (let i = 1; i < ring.length - 1; i += 1) faces.push([0, i, i + 1])
      }
      const roofColor = roofPalette[(tone + bi) % roofPalette.length]
      for (const f of faces) {
        for (const vi of f) {
          const p = ring[vi]
          roofPos.push(p[0], h + 0.004, p[1])
          roofNrm.push(0, 1, 0)
          roofCol.push(roofColor.r, roofColor.g, roofColor.b)
        }
      }

      // 屋顶设备（空调/水箱/楼梯间）：较大的建筑才有
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
      for (const [x, z] of ring) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z }
      const bw = maxX - minX, bd = maxZ - minZ
      if (floors >= 4 && Math.max(bw, bd) > 0.55 && Math.min(bw, bd) > 0.28) {
        const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2
        const count = Math.min(3, 1 + Math.floor(seed * 3))
        for (let k = 0; k < count; k += 1) {
          const rx = (seed * 7.13 + k * 0.618) % 1, rz = (seed * 3.71 + k * 0.377) % 1
          const px = cx + (rx - 0.5) * bw * 0.55, pz = cz + (rz - 0.5) * bd * 0.55
          const sx = 0.07 + ((seed + k * 0.21) % 0.5) * 0.12, sy = 0.035 + ((seed + k * 0.13) % 0.4) * 0.06, sz = 0.07 + ((seed + k * 0.17) % 0.4) * 0.1
          appendBox(detPos, detNrm, detCol, null, px, h + sy / 2 + 0.004, pz, sx, sy, sz, detPalette[(bi + k) % detPalette.length])
        }
      }
    })

    const wallGeo = new THREE.BufferGeometry()
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
    wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    wallGeo.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 4))
    wallGeo.setAttribute('aHeight', new THREE.Float32BufferAttribute(hAttr, 1))
    wallGeo.setIndex(idxArr)
    const walls = new THREE.Mesh(wallGeo, this.wallMat)
    walls.frustumCulled = false
    walls.castShadow = true
    this.scene.add(walls)

    const roofGeo = new THREE.BufferGeometry()
    roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3))
    roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roofNrm, 3))
    roofGeo.setAttribute('color', new THREE.Float32BufferAttribute(roofCol, 3))
    const roofMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.08, side: THREE.DoubleSide })
    const roofs = new THREE.Mesh(roofGeo, roofMat)
    roofs.frustumCulled = false
    roofs.castShadow = true
    roofs.receiveShadow = true
    this.scene.add(roofs)

    const detGeo = new THREE.BufferGeometry()
    detGeo.setAttribute('position', new THREE.Float32BufferAttribute(detPos, 3))
    detGeo.setAttribute('normal', new THREE.Float32BufferAttribute(detNrm, 3))
    detGeo.setAttribute('color', new THREE.Float32BufferAttribute(detCol, 3))
    const detMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.15 })
    this.roofMats.push(roofMat, detMat)
    const det = new THREE.Mesh(detGeo, detMat)
    det.frustumCulled = false
    det.castShadow = true
    this.scene.add(det)

    // 地点标签锚点高度：取对应建筑群里的最高屋顶
    const refHeight = new Map<string, number>()
    CAMPUS_BUILDINGS.forEach((b, bi) => {
      const floors = (this.twin.buildings[bi] || [500, 6, 5, 0])[2]
      const h = 0.14 + floors * FLOOR_H
      const prev = refHeight.get(b.ref) || 0
      if (h > prev) refHeight.set(b.ref, h)
      // 建筑名也可能匹配地点名
      if (b.name) {
        const key = `name:${b.name}`
        const prevName = refHeight.get(key) || 0
        if (h > prevName) refHeight.set(key, h)
      }
    })
    this.refHeightLookup = refHeight
  }
  private refHeightLookup = new Map<string, number>()

  // ======================== 运动场地 ========================
  private buildSports() {
    // 跳过被跑道包含的足球场（跑道贴图里已经画了内场）
    const trackBoxes: { x1: number; z1: number; x2: number; z2: number }[] = []
    CAMPUS_SPORTS.forEach((ring, i) => {
      if (this.twin.sportKinds[i] !== 'track') return
      let x1 = Infinity, z1 = Infinity, x2 = -Infinity, z2 = -Infinity
      for (const [x, y] of ring) { const wx = twinX(x), wz = twinZ(y); if (wx < x1) x1 = wx; if (wz < z1) z1 = wz; if (wx > x2) x2 = wx; if (wz > z2) z2 = wz }
      trackBoxes.push({ x1, z1, x2, z2 })
    })

    CAMPUS_SPORTS.forEach((ring, i) => {
      const kind = this.twin.sportKinds[i] || 'court'
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
      for (const [x, y] of ring) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y }
      const wMap = maxX - minX, hMap = maxY - minY
      if (wMap < 6 || hMap < 6) return
      const cx = twinX((minX + maxX) / 2), cz = twinZ((minY + maxY) / 2)
      const ww = wMap * TWIN_SCALE, wh = hMap * TWIN_SCALE
      if (kind !== 'track') {
        const insideTrack = trackBoxes.some(tb => cx > tb.x1 + 0.3 && cx < tb.x2 - 0.3 && cz > tb.z1 + 0.3 && cz < tb.z2 - 0.3 && ww < (tb.x2 - tb.x1) && wh < (tb.z2 - tb.z1))
        if (insideTrack) return
      }
      const tex = new THREE.CanvasTexture(drawSportCanvas(kind, wMap, hMap))
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = 4
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
      this.sportsMats.push(mat)
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), mat)
      mesh.rotation.x = -Math.PI / 2
      mesh.position.set(cx, 0.02 + (i % 20) * 0.0008, cz)
      mesh.receiveShadow = true
      this.scene.add(mesh)
    })
  }

  // ======================== 水体 ========================
  private buildWaters() {
    const geos: THREE.BufferGeometry[] = []
    for (const ring of CAMPUS_WATERS) {
      if (ring.length < 3) continue
      const shape = new THREE.Shape()
      ring.forEach(([x, y], i) => {
        const wx = twinX(x), wz = twinZ(y)
        if (i === 0) shape.moveTo(wx, -wz); else shape.lineTo(wx, -wz)
      })
      shape.closePath()
      const geo = new THREE.ShapeGeometry(shape)
      geo.rotateX(-Math.PI / 2)
      geos.push(geo)
    }
    // 合并成一次绘制
    for (const geo of geos) {
      const mesh = new THREE.Mesh(geo, this.waterMat)
      mesh.position.y = 0.03
      mesh.frustumCulled = false
      this.scene.add(mesh)
    }
  }

  // ======================== 树木 ========================
  private buildTrees() {
    const broad: number[] = [], coni: number[] = [], shrub: number[] = []
    for (const t of this.twin.trees) {
      const [x, y, s, type] = t
      if (type === 0) broad.push(x, y, s, t[4])
      else if (type === 1) coni.push(x, y, s, t[4])
      else shrub.push(x, y, s, t[4])
    }
    const dummy = new THREE.Object3D()
    const treePalette = ['#2f6e41', '#38804a', '#2a5f3b', '#458a4c', '#3d7844']
    const coniPalette = ['#255a3d', '#2d6a48', '#1f4f36']
    const shrubPalette = ['#3d7a45', '#4a8a4f', '#356b3e']

    const makeInstances = (flat: number[], geo: THREE.BufferGeometry, palette: string[], centerY: number) => {
      const count = flat.length / 4
      if (!count) return
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, flatShading: true })
      this.treeMats.push(mat)
      const mesh = new THREE.InstancedMesh(geo, mat, count)
      mesh.frustumCulled = false
      mesh.castShadow = !this.isMobile
      mesh.receiveShadow = false
      const colors = palette.map(hex => new THREE.Color(hex))
      for (let i = 0; i < count; i += 1) {
        const x = twinX(flat[i * 4]), z = twinZ(flat[i * 4 + 1])
        const s = flat[i * 4 + 2]
        const shade = flat[i * 4 + 3]
        dummy.position.set(x, centerY * s, z)
        dummy.rotation.set(0, (x * 13.37 + z * 7.13) % 6.283, 0)
        dummy.scale.set(s, s * (0.85 + shade * 0.3), s)
        dummy.updateMatrix()
        mesh.setMatrixAt(i, dummy.matrix)
        const c = colors[Math.floor(shade * colors.length) % colors.length].clone()
        c.offsetHSL((shade - 0.5) * 0.03, 0, (shade - 0.5) * 0.06)
        mesh.setColorAt(i, c)
      }
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      this.treeGroup.add(mesh)
    }

    const broadGeo = new THREE.IcosahedronGeometry(0.21, 1)
    const coniGeo = new THREE.ConeGeometry(0.155, 0.5, 6)
    const shrubGeo = new THREE.IcosahedronGeometry(0.12, 0)
    makeInstances(broad, broadGeo, treePalette, 0.31)
    makeInstances(coni, coniGeo, coniPalette, 0.36)
    makeInstances(shrub, shrubGeo, shrubPalette, 0.13)

    // 树干（所有树共用一组细圆柱）
    const trunkCount = broad.length / 4 + coni.length / 4
    if (trunkCount) {
      const trunkGeo = new THREE.CylinderGeometry(0.014, 0.02, 0.2, 5)
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#3a2e26', roughness: 0.95 })
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trunkCount)
      trunks.frustumCulled = false
      let ti = 0
      for (const arr of [broad, coni]) {
        for (let i = 0; i < arr.length; i += 4) {
          const x = twinX(arr[i]), z = twinZ(arr[i + 1]), s = arr[i + 2]
          dummy.position.set(x, 0.095 * s, z)
          dummy.rotation.set(0, 0, 0)
          dummy.scale.set(s, s, s)
          dummy.updateMatrix()
          trunks.setMatrixAt(ti, dummy.matrix)
          ti += 1
        }
      }
      trunks.instanceMatrix.needsUpdate = true
      this.treeGroup.add(trunks)
    }
  }

  // ======================== 路灯 ========================
  private buildLamps() {
    const lamps = this.twin.lamps
    const count = lamps.length
    if (!count) return
    const dummy = new THREE.Object3D()

    // 灯杆
    const poleGeo = new THREE.CylinderGeometry(0.011, 0.016, 0.24, 5)
    const poleMat = new THREE.MeshStandardMaterial({ color: '#33415c', roughness: 0.7, metalness: 0.4 })
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, count)
    poles.frustumCulled = false
    // 灯头
    const headGeo = new THREE.SphereGeometry(0.026, 8, 6)
    const headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.75, 0.82) })
    const heads = new THREE.InstancedMesh(headGeo, headMat, count)
    heads.frustumCulled = false
    const glowPos: number[] = []
    const glowSeed: number[] = []
    lamps.forEach(([mx, my], i) => {
      const x = twinX(mx), z = twinZ(my)
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(1, 1, 1)
      dummy.position.set(x, 0.12, z)
      dummy.updateMatrix()
      poles.setMatrixAt(i, dummy.matrix)
      dummy.position.set(x, 0.255, z)
      dummy.updateMatrix()
      heads.setMatrixAt(i, dummy.matrix)
      glowPos.push(x, 0.26, z)
      glowSeed.push((i * 0.6180339) % 1)
    })
    poles.instanceMatrix.needsUpdate = true
    heads.instanceMatrix.needsUpdate = true
    this.lampGroup.add(poles, heads)

    // 光晕
    const glowGeo = new THREE.BufferGeometry()
    glowGeo.setAttribute('position', new THREE.Float32BufferAttribute(glowPos, 3))
    glowGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(glowSeed, 1))
    this.glowPoints = new THREE.Points(glowGeo, this.glowMat)
    this.glowPoints.frustumCulled = false
    this.glowPoints.renderOrder = 5
    this.lampGroup.add(this.glowPoints)

    // 地面光斑（移动端抽稀）
    const step = this.isMobile ? 2 : 1
    const poolCount = Math.ceil(count / step)
    const poolGeo = new THREE.PlaneGeometry(1, 1)
    poolGeo.rotateX(-Math.PI / 2)
    this.poolMesh = new THREE.InstancedMesh(poolGeo, this.poolMat, poolCount)
    this.poolMesh.frustumCulled = false
    this.poolMesh.renderOrder = 3
    let pi = 0
    for (let i = 0; i < count; i += step) {
      const [mx, my] = lamps[i]
      const scale = 0.55 + ((i * 0.37) % 1) * 0.3
      dummy.position.set(twinX(mx), 0.016, twinZ(my))
      dummy.rotation.set(0, (i * 1.7) % 6.28, 0)
      dummy.scale.set(scale, 1, scale)
      dummy.updateMatrix()
      this.poolMesh.setMatrixAt(pi, dummy.matrix)
      pi += 1
    }
    this.poolMesh.instanceMatrix.needsUpdate = true
    this.lampGroup.add(this.poolMesh)
  }

  // ======================== 车辆 ========================
  private buildCars() {
    const cars = this.twin.cars
    if (!cars.length) return
    const dummy = new THREE.Object3D()
    // 车身 + 车顶（合并网格）
    const bodyPos: number[] = [], bodyNrm: number[] = [], bodyCol: number[] = []
    const bodyColor = new THREE.Color('#ffffff')
    appendBox(bodyPos, bodyNrm, bodyCol, null, 0, 0.032, 0, 0.19, 0.05, 0.085, bodyColor)
    appendBox(bodyPos, bodyNrm, bodyCol, null, -0.012, 0.066, 0, 0.095, 0.036, 0.07, bodyColor)
    const carGeo = new THREE.BufferGeometry()
    carGeo.setAttribute('position', new THREE.Float32BufferAttribute(bodyPos, 3))
    carGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bodyNrm, 3))
    const carMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.35 })
    const parked = new THREE.InstancedMesh(carGeo, carMat, cars.length)
    parked.frustumCulled = false
    parked.castShadow = !this.isMobile
    const palette = ['#d9dee6', '#aab3c2', '#4e5d7a', '#7a2f35', '#2f4a6b', '#333a46'].map(h => new THREE.Color(h))
    cars.forEach(([mx, my, angle, colorIdx], i) => {
      dummy.position.set(twinX(mx), 0, twinZ(my))
      dummy.rotation.set(0, -(angle * Math.PI) / 180, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      parked.setMatrixAt(i, dummy.matrix)
      parked.setColorAt(i, palette[colorIdx % palette.length])
    })
    parked.instanceMatrix.needsUpdate = true
    if (parked.instanceColor) parked.instanceColor.needsUpdate = true
    this.carGroup.add(parked)

    // 行驶车辆：取最长的几条校园路
    const roadCandidates = CAMPUS_ROADS
      .filter(r => r.k === 'campus' || r.k === 'major')
      .map(r => {
        const pts: [number, number][] = r.p.map(([x, y]) => [twinX(x), twinZ(y)])
        const cum = [0]
        for (let i = 1; i < pts.length; i += 1) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
        return { pts, cum, len: cum[cum.length - 1] }
      })
      .filter(r => r.len > 8)
      .sort((a, b) => b.len - a.len)
      .slice(0, 10)
    if (!roadCandidates.length) return
    const movingGeo = carGeo.clone()
    const movingMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.35, emissive: new THREE.Color('#1a2740'), emissiveIntensity: 0.4 })
    this.movingMesh = new THREE.InstancedMesh(movingGeo, movingMat, roadCandidates.length)
    this.movingMesh.frustumCulled = false
    this.movingMesh.castShadow = false
    const movingPalette = ['#e6ebf2', '#8fa2bd', '#e0a23e', '#b8463f', '#5f7fae', '#d0d6df'].map(h => new THREE.Color(h))
    roadCandidates.forEach((road, i) => {
      this.movingCars.push({ road: road.pts, cum: road.cum, len: road.len, s: road.len * ((i * 0.37) % 1), dir: i % 2 ? 1 : -1, speed: 0.9 + ((i * 0.284) % 1) * 1.1, meshIdx: i })
      this.movingMesh!.setColorAt(i, movingPalette[i % movingPalette.length])
    })
    if (this.movingMesh.instanceColor) this.movingMesh.instanceColor.needsUpdate = true
    this.carGroup.add(this.movingMesh)

    // 车灯（前白后红）
    const lightGeo = new THREE.BufferGeometry()
    const lp = new Float32Array(roadCandidates.length * 2 * 3)
    const lc = new Float32Array(roadCandidates.length * 2 * 3)
    for (let i = 0; i < roadCandidates.length; i += 1) {
      lc[i * 6] = 2.2; lc[i * 6 + 1] = 2.0; lc[i * 6 + 2] = 1.5
      lc[i * 6 + 3] = 2.2; lc[i * 6 + 4] = 0.25; lc[i * 6 + 5] = 0.2
    }
    lightGeo.setAttribute('position', new THREE.BufferAttribute(lp, 3))
    lightGeo.setAttribute('color', new THREE.BufferAttribute(lc, 3))
    const lightMat = new THREE.PointsMaterial({ size: 0.085, sizeAttenuation: true, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending })
    this.movingLights = new THREE.Points(lightGeo, lightMat)
    this.movingLights.frustumCulled = false
    this.carGroup.add(this.movingLights)
  }

  // ======================== 雨 ========================
  private buildRain() {
    const drops = this.isMobile ? 420 : 760
    const base: number[] = [], speed: number[] = [], tip: number[] = []
    let st = 1337
    const rnd = () => { st = (st * 1664525 + 1013904223) >>> 0; return st / 4294967296 }
    for (let i = 0; i < drops; i += 1) {
      const x = -52 + rnd() * 104, z = -38 + rnd() * 76, y = rnd() * 24, sp = 12 + rnd() * 7
      base.push(x, y, z, x, y, z)
      speed.push(sp, sp)
      tip.push(0, 1)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(drops * 2 * 3), 3))
    geo.setAttribute('aBase', new THREE.Float32BufferAttribute(base, 3))
    geo.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speed, 1))
    geo.setAttribute('aTip', new THREE.Float32BufferAttribute(tip, 1))
    this.rainLines = new THREE.LineSegments(geo, this.rainMat)
    this.rainLines.frustumCulled = false
    this.rainLines.renderOrder = 8
    this.scene.add(this.rainLines)
  }

  // ======================== 选中标记 ========================
  private buildSelection() {
    const ringGeo = new THREE.RingGeometry(0.5, 0.62, 48)
    ringGeo.rotateX(-Math.PI / 2)
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.62, 1.6), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    this.selectionRing = new THREE.Mesh(ringGeo, ringMat)
    this.selectionRing.visible = false
    this.selectionRing.renderOrder = 6
    this.scene.add(this.selectionRing)

    const beamGeo = new THREE.CylinderGeometry(0.012, 0.03, 2.6, 8, 1, true)
    const beamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 0.7, 1.8), transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    this.selectionBeam = new THREE.Mesh(beamGeo, beamMat)
    this.selectionBeam.visible = false
    this.selectionBeam.renderOrder = 6
    this.scene.add(this.selectionBeam)
  }

  // ======================== 交互 ========================
  private bindEvents() {
    const el = (this.canvas.parentElement || this.canvas) as HTMLElement
    this.bindTarget = el
    el.style.touchAction = 'none'
    el.addEventListener('pointerdown', this.onPointerDown)
    el.addEventListener('pointermove', this.onPointerMove)
    el.addEventListener('pointerup', this.onPointerUp)
    el.addEventListener('pointercancel', this.onPointerUp)
    el.addEventListener('wheel', this.onWheel, { passive: false })
    el.addEventListener('dblclick', this.onDblClick)
  }
  private onPointerDown = (e: PointerEvent) => {
    const target = e.target as Element | null
    if (target && target.closest && target.closest('[data-map-3d-pin]')) return
    if (!this.bindTarget) return
    try { this.bindTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    this.dragMode = this.pointers.size >= 2 ? 'pan' : (e.button === 2 || e.shiftKey ? 'pan' : 'rotate')
    this.stopInertia()
    this.lastMoveTime = performance.now()
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()]
      this.lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y)
      this.lastPinchMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    }
    this.autoRotate = false
    this.onAutoRotateChange?.(false)
  }
  private stopInertia() {
    this.dragVel.yaw = 0
    this.dragVel.pitch = 0
  }
  private onPointerMove = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId)
    if (!prev) return
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const now = performance.now()
    const dt = Math.max(8, now - this.lastMoveTime) / 1000
    this.lastMoveTime = now
    if (this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      if (this.lastPinchDist > 0 && dist > 0) {
        const ratio = this.lastPinchDist / dist
        this.desired.dist = clamp(this.desired.dist * ratio, 6, 190)
        this.cur.dist = clamp(this.cur.dist * ratio, 6, 190)
      }
      if (this.lastPinchMid) this.panByPixels(mid.x - this.lastPinchMid.x, mid.y - this.lastPinchMid.y, true)
      this.lastPinchDist = dist
      this.lastPinchMid = mid
      return
    }
    if (this.dragMode === 'pan') {
      this.panByPixels(dx, dy, true)
    } else {
      // 直接写入 cur + desired（不再等阻尼追帧）：拖动 1:1 跟手；
      // 灵敏度按 OrbitControls 惯例以屏高换算：拖满一屏 = 转一圈，并记录速度用于松手惯性
      const k = (Math.PI * 2) / Math.max(1, this.height)
      const dYaw = -dx * k
      const nextPitch = clamp(this.cur.pitch + dy * k * 0.55, 0.16, 1.46)
      const dPitch = nextPitch - this.cur.pitch
      this.desired.yaw += dYaw
      this.cur.yaw += dYaw
      this.desired.pitch = nextPitch
      this.cur.pitch = nextPitch
      this.dragVel.yaw = this.dragVel.yaw * 0.5 + (dYaw / dt) * 0.5
      this.dragVel.pitch = this.dragVel.pitch * 0.5 + (dPitch / dt) * 0.5
    }
  }
  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId)
    if (this.pointers.size < 2) this.lastPinchMid = null
    if (this.pointers.size === 0) {
      const fresh = performance.now() - this.lastMoveTime < 90
      if (!fresh || this.dragMode !== 'rotate') this.stopInertia()
      else {
        this.dragVel.yaw = clamp(this.dragVel.yaw, -3.8, 3.8)
        this.dragVel.pitch = clamp(this.dragVel.pitch, -1.4, 1.4)
      }
      this.dragMode = null
    } else if (this.pointers.size === 1) {
      this.dragMode = 'rotate'
      this.stopInertia()
    }
    try { this.bindTarget?.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
  }
  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    this.desired.dist = clamp(this.desired.dist * Math.exp(e.deltaY * 0.0012), 6, 190)
  }
  private onDblClick = (e: MouseEvent) => {
    const rect = this.canvas.getBoundingClientRect()
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1
    const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1)
    // 朝双击点稍微拉近（把目标点沿屏幕偏移平移）
    const right = this.tmpVec.set(Math.cos(this.desired.yaw), 0, -Math.sin(this.desired.yaw))
    const fwd = new THREE.Vector3(-Math.sin(this.desired.yaw), 0, -Math.cos(this.desired.yaw))
    const k = this.desired.dist * 0.16
    this.desired.tx += right.x * nx * k + fwd.x * ny * k * 0.6
    this.desired.tz += right.z * nx * k + fwd.z * ny * k * 0.6
    this.desired.dist = clamp(this.desired.dist * 0.72, 6, 190)
    this.clampTarget()
  }
  private panByPixels = (dx: number, dy: number, direct = false) => {
    const h = Math.max(1, this.height)
    const worldPerPx = (2 * this.desired.dist * Math.tan((this.camera.fov * Math.PI) / 360)) / h
    const yaw = this.desired.yaw
    const rx = Math.cos(yaw), rz = -Math.sin(yaw)
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw)
    const dtx = (-rx * dx + fx * dy) * worldPerPx
    const dtz = (-rz * dx + fz * dy) * worldPerPx
    this.desired.tx += dtx
    this.desired.tz += dtz
    this.clampTarget()
    if (direct) {
      this.cur.tx = this.desired.tx
      this.cur.tz = this.desired.tz
    }
  }
  private clampTarget() {
    this.desired.tx = clamp(this.desired.tx, -52, 52)
    this.desired.tz = clamp(this.desired.tz, -36, 36)
  }
  onAutoRotateChange?: (on: boolean) => void

  // ======================== 对外 API ========================
  setPlaces(places: PlaceLike[], candidateIds: string[] | null) {
    this.places = places
    this.candidateIds = candidateIds ? new Set(candidateIds) : null
  }
  setSelected(id: string | null, place?: PlaceLike | null) {
    this.selectedId = id
    if (!this.selectionRing || !this.selectionBeam) return
    if (!place) { this.selectionRing.visible = false; this.selectionBeam.visible = false; return }
    const x = twinX(place.x), z = twinZ(place.y)
    this.selectionRing.position.set(x, 0.05, z)
    const s = clamp(Math.max(place.w || 18, place.h || 18) * TWIN_SCALE * 0.62, 0.42, 1.5)
    this.selectionRing.scale.set(s, 1, s)
    this.selectionRing.visible = true
    this.selectionBeam.position.set(x, 1.3, z)
    this.selectionBeam.visible = true
  }
  setNight(night: boolean) {
    this.nightTarget = night ? 1 : 0
  }
  setAutoRotate(on: boolean) {
    this.autoRotate = on
  }
  setTopDown(top: boolean) {
    this.stopInertia()
    if (top) {
      this.desired.pitch = 1.44
      this.desired.yaw = 0
      this.desired.dist = this.isMobile ? 128 : 100
      this.desired.tx = 0
      this.desired.tz = 0
    } else {
      this.desired = this.baseCam()
    }
    this.clampTarget()
  }
  /** 默认全景机位：桌面把整座校园当沙盘装进画面（左侧留面板位），手机取校园中部。 */
  private baseCam(): CamState {
    return this.isMobile
      ? { tx: -2, tz: -5, yaw: -0.42, pitch: 0.82, dist: 96 }
      : { tx: -6.6, tz: -3.6, yaw: -0.42, pitch: 0.76, dist: 110 }
  }
  setLayers(layers: TwinLayers) {
    this.layers = { ...layers }
    this.lampGroup.visible = layers.lamps
    this.treeGroup.visible = layers.trees
    this.carGroup.visible = layers.cars
    if (this.poolMesh) this.poolMesh.visible = layers.lamps
    if (this.rainLines) this.rainLines.visible = layers.rain
  }
  zoomBy(factor: number) {
    this.stopInertia()
    this.desired.dist = clamp(this.desired.dist * factor, 6, 190)
  }
  focusPlace(place: PlaceLike, opts?: { distance?: number; pitch?: number; yaw?: number }) {
    this.stopInertia()
    this.desired.tx = twinX(place.x)
    this.desired.tz = twinZ(place.y)
    this.desired.dist = opts?.distance ?? (this.isMobile ? 19 : 15)
    this.desired.pitch = opts?.pitch ?? 0.52
    if (opts?.yaw !== undefined) this.desired.yaw = opts.yaw
    this.clampTarget()
  }
  resetView(immediate = false) {
    this.stopInertia()
    this.desired = this.baseCam()
    if (immediate) this.cur = { ...this.desired }
  }
  setViewPartial(view: Partial<CamState>, immediate = false) {
    this.stopInertia()
    this.desired = { ...this.desired, ...view }
    this.clampTarget()
    if (immediate) this.cur = { ...this.desired }
  }
  getYaw() { return this.desired.yaw }
  getDistance() { return this.desired.dist }

  resize() {
    const w = Math.max(2, this.canvas.clientWidth), h = Math.max(2, this.canvas.clientHeight)
    this.width = w; this.height = h
    this.renderer.setSize(w, h, false)
    this.composer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.bloom.setSize(w, h)
    this.glowMat.uniforms.uViewportH.value = h * this.renderer.getPixelRatio() * 0.42
  }

  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    const el = this.bindTarget || this.canvas
    el.removeEventListener('pointerdown', this.onPointerDown)
    el.removeEventListener('pointermove', this.onPointerMove)
    el.removeEventListener('pointerup', this.onPointerUp)
    el.removeEventListener('pointercancel', this.onPointerUp)
    el.removeEventListener('wheel', this.onWheel)
    el.removeEventListener('dblclick', this.onDblClick)
    this.pointers.clear()
    this.stopInertia()
    // 遍历释放全部几何/材质，并顺带释放材质引用的贴图（material.dispose 不会释放贴图）
    const seenTex = new Set<THREE.Texture>()
    this.scene.traverse(obj => {
      const mesh = obj as THREE.Mesh
      if (mesh.geometry) mesh.geometry.dispose()
      const mat = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material
      const mats = Array.isArray(mat) ? mat : mat ? [mat] : []
      mats.forEach(m => {
        Object.values(m as unknown as Record<string, unknown>).forEach(v => {
          if (v instanceof THREE.Texture && !seenTex.has(v)) { seenTex.add(v); v.dispose() }
        })
        m.dispose()
      })
    })
    this.groundTexDay?.dispose()
    this.groundTexNight?.dispose()
    this.composer.dispose()
    this.bloom.dispose()
    this.renderer.dispose()
    this.renderer.renderLists.dispose()
    // 立即丢弃 WebGL 上下文：切换像素视图时趁早归还显存，否则 GL 资源拖到 GC 前会把进程内存顶到 1GB 被 ColorOS 杀掉
    try { this.renderer.forceContextLoss() } catch { /* ignore */ }
  }

  // ======================== 主循环 ========================
  private tick = (now: number) => {
    if (this.disposed) return
    this.raf = requestAnimationFrame(this.tick)
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000))
    this.lastTime = now
    this.elapsed += dt

    // 自动旋转
    if (this.autoRotate) this.desired.yaw += dt * 0.09

    // 松手惯性（仅旋转）：速度指数衰减，拖得越快滑得越远
    const gv = this.dragVel
    if (this.pointers.size === 0 && (Math.abs(gv.yaw) > 0.002 || Math.abs(gv.pitch) > 0.002)) {
      const decay = Math.exp(-dt * 4.6)
      const dYaw = gv.yaw * dt
      const nextPitch = clamp(this.cur.pitch + gv.pitch * dt, 0.16, 1.46)
      this.desired.yaw += dYaw
      this.cur.yaw += dYaw
      this.desired.pitch = nextPitch
      this.cur.pitch = nextPitch
      gv.yaw *= decay
      gv.pitch *= decay
      if (Math.abs(gv.yaw) < 0.002) gv.yaw = 0
      if (Math.abs(gv.pitch) < 0.002) gv.pitch = 0
    }

    // 相机阻尼（程序化转场用；拖动时 cur 已与 desired 同步，这里不会拖后腿）
    const k = 1 - Math.exp(-dt * 7.5)
    this.cur.tx += (this.desired.tx - this.cur.tx) * k
    this.cur.tz += (this.desired.tz - this.cur.tz) * k
    this.cur.yaw += (this.desired.yaw - this.cur.yaw) * k
    this.cur.pitch += (this.desired.pitch - this.cur.pitch) * k
    this.cur.dist += (this.desired.dist - this.cur.dist) * k

    const cp = Math.cos(this.cur.pitch), sp = Math.sin(this.cur.pitch)
    this.camera.position.set(
      this.cur.tx + this.cur.dist * cp * Math.sin(this.cur.yaw),
      this.cur.dist * sp + 0.2,
      this.cur.tz + this.cur.dist * cp * Math.cos(this.cur.yaw),
    )
    this.camera.lookAt(this.cur.tx, 0.45, this.cur.tz)
    this.camera.updateMatrixWorld()

    // 昼夜过渡
    const nk = 1 - Math.exp(-dt * 5.5)
    this.nightCur += (this.nightTarget - this.nightCur) * nk
    const n = this.nightCur
    this.wallMat.uniforms.uNight.value = n
    this.waterMat.uniforms.uNight.value = n
    this.skyMat.uniforms.uNight.value = n
    this.glowMat.uniforms.uNight.value = n
    this.poolMat.uniforms.uNight.value = n
    this.waterMat.uniforms.uTime.value = this.elapsed
    this.rainMat.uniforms.uTime.value = this.elapsed
    this.rainMat.uniforms.uAmount.value = this.layers.rain ? n : 0
    if (this.rainLines) this.rainLines.visible = this.layers.rain && n > 0.03
    // 单层地面：按昼夜整张换贴图（不再两层共面叠加）
    const wantDay = n < 0.5
    if (wantDay !== this.groundIsDay) {
      this.groundIsDay = wantDay
      this.groundMat.map = wantDay ? this.groundTexDay : this.groundTexNight
    }
    // 日景地面稍微提亮（抵消 ACES 压暗），夜景保持原亮度
    this.groundMat.color.setScalar(1 + (1 - n) * 0.16)
    // 沙盘底板 / 网格跟随昼夜：日景底板与地面贴图场外底色一致并隐藏深蓝网格，夜景恢复深蓝网格
    this.basePlaneMat.color.copy(BASE_DAY).lerp(BASE_NIGHT, n)
    this.grid.visible = n > 0.04
    ;(this.grid.material as THREE.LineBasicMaterial).opacity = 0.5 * n
    this.lampGroup.visible = this.layers.lamps && n > 0.02

    const fog = this.tmpColor.copy(this.fogDay).lerp(this.fogNight, n)
    const fogDensity = 0.0016 + n * 0.005
    this.wallMat.uniforms.uFogColor.value.copy(fog)
    this.wallMat.uniforms.uFogDensity.value = fogDensity
    this.waterMat.uniforms.uFogColor.value.copy(fog)
    this.waterMat.uniforms.uFogDensity.value = fogDensity
    this.scene.fog = new THREE.FogExp2(fog.getHex(), fogDensity)

    // 光照：白天晴空日光（偏暖直射 + 冷蓝天光），夜晚冷月光
    this.hemi.color.set('#e6f3ff').lerp(new THREE.Color('#4a6dba'), n)
    this.hemi.groundColor.set('#9aa88a').lerp(new THREE.Color('#0b1526'), n)
    this.hemi.intensity = 1.55 - n * 0.93
    const sunNight = new THREE.Color('#8fb4ff'), sunDay = new THREE.Color('#fff0cf')
    this.sun.color.copy(sunDay).lerp(sunNight, n)
    this.sun.intensity = 2.6 - n * 1.88
    this.wallMat.uniforms.uLightDir.value.copy(SUN_DIR)
    // 屋顶/设备/树冠在日景提亮（ACES 会把暗色压成黑块，白天需要额外补光；夜里保持原色）
    const dayAmt = 1 - n
    const roofLift = dayAmt * 3.0
    this.roofMats.forEach((mat, i) => {
      if (i === 0) mat.color.setRGB(1 + roofLift, 1 + roofLift * 0.9, 1 + roofLift * 0.72)
      else mat.color.setRGB(1 + dayAmt * 1.6, 1 + dayAmt * 1.45, 1 + dayAmt * 1.15)
    })
    const treeLift = 1 + dayAmt * 1.0
    this.treeMats.forEach(m => m.color.setRGB(treeLift, treeLift, treeLift * 0.94))
    if (this.stars) (this.stars.material as THREE.PointsMaterial).opacity = 0.78 * n
    this.bloom.strength = 0.06 + n * 0.48
    this.bloom.threshold = 0.95 - n * 0.23
    this.renderer.toneMappingExposure = 1.02 + n * 0.08
    this.sportsMats.forEach(mat => {
      mat.color.setRGB(1 - n * 0.18, 1 - n * 0.14, 1 - n * 0.06)
      mat.emissive.setRGB(0.02 * n, 0.03 * n, 0.04 * n)
    })

    // 路灯呼吸 / 选中脉冲
    if (this.selectionRing) {
      const p = 1 + 0.12 * Math.sin(this.elapsed * 3.2)
      this.selectionRing.scale.y = 1
      this.selectionRing.rotation.y += dt * 0.5
      ;(this.selectionRing.material as THREE.MeshBasicMaterial).opacity = (0.55 + 0.3 * Math.sin(this.elapsed * 3.2)) * p
    }
    this.updateMovingCars(dt)

    // 标签投影
    this.updateLabels()
    const vs = this.lastViewSent
    if (Math.abs(this.cur.yaw - vs.yaw) > 0.004 || Math.abs(this.cur.tx - vs.tx) > 0.02 || Math.abs(this.cur.tz - vs.tz) > 0.02 || Math.abs(this.cur.dist - vs.distance) > 0.02) {
      this.lastViewSent = { yaw: this.cur.yaw, pitch: this.cur.pitch, distance: this.cur.dist, tx: this.cur.tx, tz: this.cur.tz }
      this.onView?.(this.lastViewSent)
    }

    this.composer.render(dt)
  }

  private updateMovingCars(dt: number) {
    if (!this.movingMesh || !this.movingCars.length) return
    const dummy = new THREE.Object3D()
    const lightAttr = this.movingLights?.geometry.getAttribute('position') as THREE.BufferAttribute | undefined
    this.movingCars.forEach((car, i) => {
      car.s += car.dir * car.speed * dt
      if (car.s > car.len) { car.s = car.len; car.dir = -1 }
      if (car.s < 0) { car.s = 0; car.dir = 1 }
      const cum = car.cum
      let seg = 1
      while (seg < cum.length - 1 && cum[seg] < car.s) seg += 1
      const a = car.road[seg - 1], b = car.road[seg]
      const t = (car.s - cum[seg - 1]) / Math.max(1e-5, cum[seg] - cum[seg - 1])
      const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + (car.dir < 0 ? Math.PI : 0)
      // 右侧车道偏移
      const ox = Math.sin(ang) * 0.055, oz = -Math.cos(ang) * 0.055
      dummy.position.set(x + ox, 0, z + oz)
      dummy.rotation.set(0, -ang, 0)
      dummy.scale.set(0.95, 0.95, 0.95)
      dummy.updateMatrix()
      this.movingMesh!.setMatrixAt(i, dummy.matrix)
      if (lightAttr) {
        const fx = Math.cos(ang), fz = Math.sin(ang)
        lightAttr.setXYZ(i * 2, x + ox + fx * 0.105, 0.045, z + oz + fz * 0.105)
        lightAttr.setXYZ(i * 2 + 1, x + ox - fx * 0.105, 0.045, z + oz - fz * 0.105)
      }
    })
    this.movingMesh.instanceMatrix.needsUpdate = true
    if (lightAttr) lightAttr.needsUpdate = true
  }

  private labelYFor(place: PlaceLike): number {
    if (place.buildingRef && place.buildingRef.length) {
      let h = 0
      for (const ref of place.buildingRef) h = Math.max(h, this.refHeightLookup.get(ref) || 0)
      if (h > 0) return h + 0.16
    }
    const named = this.refHeightLookup.get(`name:${place.name}`)
    if (named) return named + 0.16
    if (place.category === '运动') return 0.3
    if (place.id === 'youth-lake' || place.id === 'flower-field') return 0.28
    return 0.3 + Math.min(1.5, place.height * 0.11)
  }

  private updateLabels() {
    if (!this.onLabels) return
    if (!this.layers.labels) {
      if (this.frames.length) {
        this.frames = []
        this.onLabels([])
      }
      return
    }
    const w = this.width, h = this.height
    const camPos = this.camera.position
    type Cand = { place: PlaceLike; sx: number; sy: number; depth: number }
    const cands: Cand[] = []
    for (const place of this.places) {
      if (this.candidateIds && !this.candidateIds.has(place.id)) continue
      let lift = this.labelAnchors.get(place.id)
      if (lift === undefined) { lift = this.labelYFor(place); this.labelAnchors.set(place.id, lift) }
      const wx = twinX(place.x), wz = twinZ(place.y)
      this.tmpVec.set(wx, lift, wz)
      const depth = camPos.distanceTo(this.tmpVec)
      this.tmpVec.project(this.camera)
      const sx = (this.tmpVec.x * 0.5 + 0.5) * w
      const sy = (-this.tmpVec.y * 0.5 + 0.5) * h
      const ins = this.labelInsets
      if (this.tmpVec.z > 1 || sx < ins.left + 34 || sy < ins.top + 16 || sx > w - ins.right - 38 || sy > h - ins.bottom - 20) continue
      cands.push({ place, sx, sy, depth })
    }
    // 优先级：选中 > 候选顺序 > 距离
    cands.sort((a, b) => {
      if (a.place.id === this.selectedId) return -1
      if (b.place.id === this.selectedId) return 1
      const ia = this.candOrder.get(a.place.id) ?? 99, ib = this.candOrder.get(b.place.id) ?? 99
      if (ia !== ib) return ia - ib
      return a.depth - b.depth
    })
    const placedRects: { x1: number; y1: number; x2: number; y2: number }[] = []
    const maxLabels = this.isMobile ? 6 : 14
    const usedIds = new Set<string>()
    const candById = new Map(cands.map(c => [c.place.id, c]))
    for (const c of cands) {
      if (usedIds.size >= maxLabels) break
      const rw = 38 + c.place.name.length * 13
      const rect = { x1: c.sx - rw / 2, y1: c.sy - 36, x2: c.sx + rw / 2, y2: c.sy + 6 }
      if (placedRects.some(r => !(rect.x2 < r.x1 || rect.x1 > r.x2 || rect.y2 < r.y1 || rect.y1 > r.y2))) continue
      placedRects.push(rect)
      usedIds.add(c.place.id)
    }
    const frames: TwinLabelFrame[] = this.places.map(place => {
      const c = candById.get(place.id)
      return c
        ? { id: place.id, x: c.sx, y: c.sy, visible: usedIds.has(place.id), depth: c.depth }
        : { id: place.id, x: -999, y: -999, visible: false, depth: 999 }
    })
    this.frames = frames
    this.onLabels(frames)
  }
  private candOrder = new Map<string, number>()
  setLabelOrder(ids: string[]) {
    this.candOrder = new Map(ids.map((id, i) => [id, i]))
  }
}