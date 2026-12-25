import { describe, expect, it } from 'vitest'
import { CAMPUS_PLACE_SHAPES } from './campusMap'
import {
  BUILDING_COUNT_3D, buildCampus3DGeometry, buildSelected3DGeometry, cameraEye, defaultOrbitCamera,
  mapPointToWorld, orbitViewProjection, projectWorldPoint, triangulatePolygon,
  type ScenePalette,
} from './campus3d'

const PALETTE: ScenePalette = {
  教学: { roof: [0.9, 0.94, 1], wall: [0.86, 0.9, 0.96] },
  食堂: { roof: [0.95, 0.93, 0.9], wall: [0.92, 0.9, 0.88] },
  宿舍: { roof: [0.94, 0.94, 0.95], wall: [0.9, 0.9, 0.92] },
  运动: { roof: [0.88, 0.94, 1], wall: [0.9, 0.94, 0.98] },
  服务: { roof: [0.92, 0.92, 0.94], wall: [0.88, 0.88, 0.9] },
  科研: { roof: [0.85, 0.92, 1], wall: [0.88, 0.92, 0.97] },
  其他: { roof: [0.86, 0.86, 0.86], wall: [0.82, 0.82, 0.82] },
}

describe('校园 3D 建模（WebGL 几何）', () => {
  it('真实建筑轮廓三角剖分：矩形 2 个三角形，退化环不崩', () => {
    const tris = triangulatePolygon([[0, 0], [10, 0], [10, 6], [0, 6]])
    expect(tris).toHaveLength(2)
    expect(triangulatePolygon([[0, 0], [1, 0]])).toEqual([])
    const concave = triangulatePolygon([[0, 0], [6, 0], [6, 6], [3, 2], [0, 6]])
    expect(concave.length).toBe(3)
  })

  it('423 栋真实建筑全部挤出成三角网格（含屋顶与墙体）', () => {
    expect(BUILDING_COUNT_3D).toBe(423)
    const mesh = buildCampus3DGeometry(PALETTE)
    expect(mesh.vertexCount).toBeGreaterThan(15000)
    expect(mesh.triangleCount * 3).toBe(mesh.vertexCount)
    expect(mesh.positions.length).toBe(mesh.vertexCount * 3)
    expect(mesh.normals.length).toBe(mesh.vertexCount * 3)
    expect(mesh.bands.length).toBe(mesh.vertexCount)
    expect(mesh.colors.length).toBe(mesh.vertexCount * 3)
    // 有大量楼层线（band >= 0）和屋顶（band = -1）
    let roofs = 0
    for (const band of mesh.bands) if (band < 0) roofs += 1
    expect(roofs).toBeGreaterThan(1500)
    // 坐标都在合理世界范围内，y 有真实高度
    let maxY = 0
    for (let i = 1; i < mesh.positions.length; i += 3) maxY = Math.max(maxY, mesh.positions[i])
    expect(maxY).toBeGreaterThan(0.5)
    expect(maxY).toBeLessThan(5)
  })

  it('选中真实轮廓可单独生成高亮网格', () => {
    const shapes = CAMPUS_PLACE_SHAPES.library || []
    expect(shapes.length).toBeGreaterThan(0)
    const mesh = buildSelected3DGeometry(shapes, 7, [0.18, 0.48, 0.91])
    expect(mesh.vertexCount).toBeGreaterThan(24)
    expect(mesh.colors[0]).toBeCloseTo(0.18, 4)
  })

  it('相机与投影：世界原点落在画面中心，相机距离等于设定值', () => {
    expect(mapPointToWorld(500, 344, 0)).toEqual([0, 0, 0])
    expect(mapPointToWorld(500, 344, 5)[1]).toBeCloseTo(0.5, 5)
    const cam = defaultOrbitCamera()
    const eye = cameraEye(cam)
    expect(Math.hypot(eye[0] - cam.tx, eye[1], eye[2] - cam.tz)).toBeCloseTo(cam.distance, 4)
    const { vp } = orbitViewProjection(cam, 390 / 268)
    const pt = projectWorldPoint([0, 0, 0], vp, 390, 268)
    expect(pt.visible).toBe(true)
    expect(pt.x).toBeGreaterThan(170)
    expect(pt.x).toBeLessThan(220)
    expect(pt.y).toBeGreaterThan(80)
    expect(pt.y).toBeLessThan(200)
  })
})