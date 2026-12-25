"""
华中农业大学 · 全校建筑批量精模（Blender / bpy 脚本）
=====================================================
输入：E:\\zlk-build\\models\\campus-buildings.json（scripts/geo/export-campus-buildings.mjs 导出：422 栋真实轮廓 + 层数 + 类别）
输出：E:\\zlk-build\\models\\campus.glb + D:\\work\\ziliaoku-architecture\\output\\campus-sample\\*.png

分档（facadeM2 = 周长 × 层数 × 3.6m）：
  A 精模（>=12500） 幕墙单块玻璃(2.4m分格)+竖梃+层间铝板+三道遮阳百叶+女儿墙+屋面设备+楼梯间+雨棚+楼板
  B 中模（>=5000）  每层玻璃带+层间铝板+竖梃(3.2m分格)+女儿墙+屋面设备+雨棚+屋面板
  C 简模（其余）    每层玻璃带+层间铝板+女儿墙+屋面板+少量屋面设备
合并：按 4×3 地理瓦片 × 材质分桶合并成对象（~百余个 draw call），可整校区秒开。
图书馆（idx=1）已有 hand-made 精模 library.glb，此处跳过。
"""
import bpy, json, math, os
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

IN_PATH = r'E:\zlk-build\models\campus-buildings.json'
OUT_GLB = r'E:\zlk-build\models\campus.glb'
OUT_DIR = r'D:\work\ziliaoku-architecture\output\campus-sample'
SKIP = {1}                 # 图书馆：单独精模
H = 3.9
COLS, ROWS = 4, 3

with open(IN_PATH, 'r', encoding='utf-8') as f:
    DATA = json.load(f)
BLD = DATA['buildings']

# ---------- 0. 清场 + 材质 ----------
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)


def mat(name, rgb, metallic=0.0, roughness=0.6):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (rgb[0], rgb[1], rgb[2], 1.0)
    b.inputs['Metallic'].default_value = metallic
    b.inputs['Roughness'].default_value = roughness
    return m


M = {
    'slab': mat('concrete_slab', (0.60, 0.62, 0.66), 0.0, 0.75),
    'glass': mat('glass_curtain', (0.05, 0.15, 0.23), 0.45, 0.14),
    'mullion': mat('alu_mullion', (0.86, 0.87, 0.89), 0.35, 0.35),
    'louver': mat('alu_louver', (0.95, 0.96, 0.97), 0.30, 0.4),
    'roof': mat('roof_deck', (0.30, 0.33, 0.38), 0.05, 0.8),
    'parapet': mat('roof_parapet', (0.90, 0.91, 0.92), 0.0, 0.6),
    'equipment': mat('roof_equip', (0.52, 0.55, 0.61), 0.2, 0.5),
    'canopy': mat('canopy', (0.85, 0.86, 0.88), 0.3, 0.35),
    # 4 套外墙色（层间铝板用同色，整栋统一）
    'wall0': mat('wall_cream', (0.88, 0.86, 0.82), 0.0, 0.7),
    'wall1': mat('wall_sand', (0.80, 0.76, 0.68), 0.0, 0.75),
    'wall2': mat('wall_brick', (0.64, 0.45, 0.36), 0.0, 0.8),
    'wall3': mat('wall_grayblue', (0.72, 0.74, 0.78), 0.0, 0.6),
}
WALL_FOR = {}
for kind in range(7):
    for tone in range(4):
        if kind == 2:   # 宿舍：红砖 / 沙 / 米白 / 灰蓝
            WALL_FOR[(kind, tone)] = [2, 1, 0, 3][tone]
        else:           # 教学科研食堂等：米白 / 沙 / 灰蓝 / 米白
            WALL_FOR[(kind, tone)] = [0, 1, 3, 0][tone]

COLL = bpy.data.collections.new('CAMPUS')
bpy.context.scene.collection.children.link(COLL)


class MB:
    """Mesh builder：轴对齐盒子 + 任意多边形棱柱 + 任意四边形柱。"""

    def __init__(self):
        self.v = []
        self.f = []

    def box(self, x0, x1, y0, y1, z0, z1):
        if x1 < x0: x0, x1 = x1, x0
        if y1 < y0: y0, y1 = y1, y0
        if z1 < z0: z0, z1 = z1, z0
        i = len(self.v)
        self.v += [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
                   (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
        self.f += [(i, i + 3, i + 2, i + 1), (i + 4, i + 5, i + 6, i + 7),
                   (i, i + 1, i + 5, i + 4), (i + 1, i + 2, i + 6, i + 5),
                   (i + 2, i + 3, i + 7, i + 6), (i + 3, i, i + 4, i + 7)]

    def prism(self, ring, z0, z1):
        """任意简单多边形（凹也行）沿 Z 拉伸成实体。"""
        n = len(ring)
        if n < 3:
            return
        tris = tessellate_polygon([[Vector((x, y, 0.0)) for x, y in ring]])
        if not tris:
            return
        i = len(self.v)
        for x, y in ring:
            self.v.append((x, y, z0))
        for x, y in ring:
            self.v.append((x, y, z1))
        for a, b, c in tris:
            area2 = (ring[b][0] - ring[a][0]) * (ring[c][1] - ring[a][1]) - (ring[b][1] - ring[a][1]) * (ring[c][0] - ring[a][0])
            if area2 > 0:
                self.f.append((i + n + a, i + n + b, i + n + c))
                self.f.append((i + a, i + c, i + b))
            else:
                self.f.append((i + n + a, i + n + c, i + n + b))
                self.f.append((i + a, i + b, i + c))
        for k in range(n):
            a, b = k, (k + 1) % n
            self.f.append((i + a, i + b, i + n + b, i + n + a))

    def prism4(self, pts, z0, z1):
        """任意四边形（自动修正绕向）拉伸。"""
        s = 0.0
        for k in range(4):
            a, b = pts[k], pts[(k + 1) % 4]
            s += a[0] * b[1] - b[0] * a[1]
        ps = pts if s > 0 else pts[::-1]
        i = len(self.v)
        for x, y in ps:
            self.v.append((x, y, z0))
        for x, y in ps:
            self.v.append((x, y, z1))
        self.f += [(i, i + 3, i + 2, i + 1), (i + 4, i + 5, i + 6, i + 7),
                   (i, i + 1, i + 5, i + 4), (i + 1, i + 2, i + 6, i + 5),
                   (i + 2, i + 3, i + 7, i + 6), (i + 3, i, i + 4, i + 7)]

    def empty(self):
        return len(self.v) == 0


def ebox(mb, e, t0, t1, o0, o1, z0, z1):
    """沿边 e 的局部坐标 (t 沿边, o 外法线) 生成定向方盒。"""
    ax, ay, ux, uy, nx, ny = e['ax'], e['ay'], e['ux'], e['uy'], e['nx'], e['ny']
    pts = []
    for t, o in ((t0, o0), (t1, o0), (t1, o1), (t0, o1)):
        pts.append((ax + ux * t + nx * o, ay + uy * t + ny * o))
    mb.prism4(pts, z0, z1)


def pdist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    l2 = dx * dx + dy * dy
    if l2 == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def point_in_ring(px, py, ring):
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > py) != (yj > py) and px < (xj - xi) * (py - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


# ---------- 瓦片分桶 ----------
xs = [p[0] for b in BLD for p in b['ring']]
ys = [p[1] for b in BLD for p in b['ring']]
X0, X1, Y0, Y1 = min(xs), max(xs), min(ys), max(ys)
TW, TH = (X1 - X0) / COLS + 1e-6, (Y1 - Y0) / ROWS + 1e-6
BUCKETS = {}   # (tile, mat_key) -> MB


def bucket(cx, cy, key):
    c = min(COLS - 1, max(0, int((cx - X0) / TW)))
    r = min(ROWS - 1, max(0, int((cy - Y0) / TH)))
    k = (r * COLS + c, key)
    mb = BUCKETS.get(k)
    if mb is None:
        mb = MB()
        BUCKETS[k] = mb
    return mb


BOXES = 0
TIER_N = {'A': 0, 'B': 0, 'C': 0}

for b in BLD:
    if b['idx'] in SKIP:
        continue
    ring = [(float(x), float(y)) for x, y in b['ring']]
    N = int(max(2, min(13, b['floors'])))
    kind, tone, seed = int(b['kind']), int(b['tone']), float(b['seed'])
    area, per, fac = float(b['areaM2']), float(b['perimeterM']), float(b['facadeM2'])
    wall_key = f'wall{WALL_FOR[(kind, tone)]}'
    tier = 'A' if fac >= 12500 else ('B' if fac >= 5000 else 'C')
    TIER_N[tier] += 1
    # 重心（顶点均值，够用）
    gx = sum(p[0] for p in ring) / len(ring)
    gy = sum(p[1] for p in ring) / len(ring)
    # 边表（逆时针 → 外法线 (uy, -ux)）
    EDGES = []
    for idx in range(len(ring)):
        a = ring[idx]
        c = ring[(idx + 1) % len(ring)]
        dx, dy = c[0] - a[0], c[1] - a[1]
        L = math.hypot(dx, dy)
        if L < 0.5:
            continue
        ux, uy = dx / L, dy / L
        EDGES.append({'ax': a[0], 'ay': a[1], 'ux': ux, 'uy': uy, 'nx': uy, 'ny': -ux, 'L': L})
    if len(EDGES) < 3:
        continue
    Z = lambda k: k * H

    # ---- 屋面 + 女儿墙 + 屋面设备 ----
    mb = bucket(gx, gy, 'roof')
    mb.prism(ring, Z(N) - 0.30, Z(N)); BOXES += 1
    mbr = bucket(gx, gy, 'parapet')
    for e in EDGES:
        ebox(mbr, e, 0.0, e['L'], -0.32, 0.0, Z(N), Z(N) + 1.15); BOXES += 1
    # 屋面设备（远离边界）
    cnt_eq = 0
    if area >= 150:
        want = 1 if tier == 'C' else (2 if tier == 'B' else min(5, 1 + int(area / 1200)))
        cands = [(0, 0)]
        for d in (8, 14, 20, 28, 36):
            for ang in (0.6, 2.0, 3.6, 5.0, 1.2, 4.4):
                cands.append((math.cos(ang + seed * 6) * d, math.sin(ang + seed * 6) * d))
        mbe = bucket(gx, gy, 'equipment')
        for dx, dy in cands:
            if cnt_eq >= want:
                break
            px, py = gx + dx, gy + dy
            if not point_in_ring(px, py, ring):
                continue
            if min(pdist(px, py, *ring[i], *ring[(i + 1) % len(ring)]) for i in range(len(ring))) < 4.2:
                continue
            mbe.box(px - 1.6, px + 1.6, py - 0.9, py + 0.9, Z(N) + 0.45, Z(N) + 2.2); BOXES += 1
            cnt_eq += 1
        if tier == 'A':
            # 楼梯间出屋面
            for dx, dy in cands:
                px, py = gx + dx * 0.5, gy + dy * 0.5
                if point_in_ring(px, py, ring) and min(pdist(px, py, *ring[i], *ring[(i + 1) % len(ring)]) for i in range(len(ring))) > 4.5:
                    mbe.box(px - 2.5, px + 2.5, py - 1.9, py + 1.9, Z(N), Z(N) + 3.2); BOXES += 1
                    break
    # 入口雨棚（最长边，面宽 >= 12m）
    if tier in ('A', 'B') and EDGES:
        e = max(EDGES, key=lambda q: q['L'])
        if e['L'] >= 12:
            mid = e['L'] / 2
            ebox(bucket(gx, gy, 'canopy'), e, mid - 3.2, mid + 3.2, 0.0, 3.6, H - 0.75, H - 0.45); BOXES += 1

    # ---- 逐层立面 ----
    for k in range(N):
        zb, zt = Z(k), Z(k + 1)
        ms = bucket(gx, gy, wall_key)
        # 楼板（A/B 出薄板，C 仅顶层已出屋面，跳过）
        if tier != 'C' and k > 0:
            bucket(gx, gy, 'slab').prism(ring, zb - 0.22, zb); BOXES += 1
        if tier == 'A':
            mg = bucket(gx, gy, 'glass')
            mm = bucket(gx, gy, 'mullion')
            ml = bucket(gx, gy, 'louver')
            gz0, gz1 = zb + 0.95, zt - 0.10
            for e in EDGES:
                L = e['L']
                np = max(1, int(round(L / 2.4)))
                pw = L / np
                for i in range(np):
                    ebox(mg, e, i * pw + 0.05, (i + 1) * pw - 0.05, -0.20, -0.14, gz0, gz1); BOXES += 1
                for i in range(np + 1):
                    t = min(max(i * pw, 0.05), L - 0.05)
                    ebox(mm, e, t - 0.05, t + 0.05, -0.28, -0.10, zb, zt); BOXES += 1
                ebox(mm, e, 0, L, -0.28, -0.12, gz0 - 0.05, gz0); BOXES += 1      # 窗台梁
                ebox(mm, e, 0, L, -0.28, -0.12, gz1, gz1 + 0.06); BOXES += 1      # 顶梁
                for lz in (zb + 1.65, zb + 2.25, zb + 2.85):
                    ebox(ml, e, 0.02, L - 0.02, 0.02, 0.50, lz, lz + 0.06); BOXES += 1
        elif tier == 'B':
            mg = bucket(gx, gy, 'glass')
            mm = bucket(gx, gy, 'mullion')
            for e in EDGES:
                L = e['L']
                ebox(ms, e, 0.0, L, -0.52, -0.10, zb, zb + 0.90); BOXES += 1      # 层间墙带
                ebox(mg, e, 0.0, L, -0.28, -0.22, zb + 0.90, zt - 0.10); BOXES += 1
                np = max(1, int(round(L / 3.2)))
                for i in range(np + 1):
                    t = min(max(i * (L / np), 0.05), L - 0.05)
                    ebox(mm, e, t - 0.05, t + 0.05, -0.32, -0.18, zb + 0.90, zt - 0.10); BOXES += 1
        else:
            mg = bucket(gx, gy, 'glass')
            for e in EDGES:
                L = e['L']
                ebox(ms, e, 0.0, L, -0.50, -0.10, zb, zb + 0.85); BOXES += 1      # 层间墙带
                ebox(mg, e, 0.0, L, -0.28, -0.22, zb + 0.85, zt - 0.08); BOXES += 1

# ---------- 生成对象 ----------
OBJS = []
for (tile, key), mb in sorted(BUCKETS.items()):
    if mb.empty():
        continue
    name = f'c{tile:02d}_{key}'
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(mb.v, [], mb.f)
    mesh.validate()
    mesh.update()
    mesh.materials.append(M[key])
    obj = bpy.data.objects.new(name, mesh)
    COLL.objects.link(obj)
    obj['cat'] = key
    obj['tile'] = int(tile)
    OBJS.append(obj)
print(f'DOUBAO_BUILD tiers={TIER_N} boxes={BOXES} objects={len(OBJS)}')
print(f'DOUBAO_BUILD bbox=({X0:.0f},{Y0:.0f})..({X1:.0f},{Y1:.0f}) tiles={COLS}x{ROWS}')

# ---------- 地面 / 灯光 / 相机（不导出） ----------
scene = bpy.context.scene
world = bpy.data.worlds.get('World') or bpy.data.worlds.new('World')
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get('Background')
if bg:
    bg.inputs[0].default_value = (0.50, 0.68, 0.95, 1.0)
    bg.inputs[1].default_value = 0.60

gm = MB()
gm.box(X0 - 400, X1 + 400, Y0 - 400, Y1 + 400, -0.4, -0.02)
gmesh = bpy.data.meshes.new('ground_plane')
gmesh.from_pydata(gm.v, [], gm.f)
gmesh.update()
gmesh.materials.append(mat('ground_lawn', (0.46, 0.55, 0.42), 0.0, 0.95))
gobj = bpy.data.objects.new('ground_plane', gmesh)
scene.collection.objects.link(gobj)

sun_d = bpy.data.lights.new('sun_key', 'SUN')
sun_d.energy = 4.2
sun_d.angle = math.radians(3.0)
sun = bpy.data.objects.new('sun_key', sun_d)
scene.collection.objects.link(sun)
sun.rotation_euler = (math.radians(52), 0.0, math.radians(-38))
fill_d = bpy.data.lights.new('fill', 'SUN')
fill_d.energy = 0.5
fill_d.color = (0.75, 0.85, 1.0)
fill = bpy.data.objects.new('fill', fill_d)
scene.collection.objects.link(fill)
fill.rotation_euler = (math.radians(65), 0.0, math.radians(130))

cam_d = bpy.data.cameras.new('cam')
cam_d.clip_start = 2.0
cam_d.clip_end = 30000.0
cam = bpy.data.objects.new('cam', cam_d)
scene.collection.objects.link(cam)
scene.camera = cam


def look_at(obj, loc, target):
    obj.location = loc
    d = Vector(target) - Vector(loc)
    obj.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


engine_items = [i.identifier for i in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in engine_items else engine_items[-1]
try:
    scene.eevee.taa_render_samples = 24
except Exception:
    pass
try:
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - High Contrast'
    scene.view_settings.exposure = -0.55
except Exception:
    pass
scene.render.resolution_x = 1500
scene.render.resolution_y = 950
scene.render.image_settings.file_format = 'PNG'
os.makedirs(OUT_DIR, exist_ok=True)


def render_to(path, cam_loc, target, lens=42):
    cam_d.lens = lens
    look_at(cam, cam_loc, target)
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print('DOUBAO_RENDER', path)


# 导出 GLB
try:
    bpy.ops.object.select_all(action='DESELECT')
except Exception as ex:
    print('DOUBAO_WARN deselect:', ex)
for o in scene.objects:
    try:
        o.select_set(False)
    except Exception:
        pass
for o in OBJS:
    o.select_set(True)
bpy.context.view_layer.objects.active = OBJS[0]
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', use_selection=True,
                          export_extras=True, export_apply=True, export_cameras=False,
                          export_lights=False, export_yup=True)
print('DOUBAO_GLB', OUT_GLB, os.path.getsize(OUT_GLB))

# 渲染 1：全校航拍
render_to(os.path.join(OUT_DIR, 'campus-aerial.png'), (-380, -1850, 1150), (-40, 40, 0), lens=30)
# 渲染 2：教学楼群近景（第三/第四教学楼、荟园）
render_to(os.path.join(OUT_DIR, 'campus-cluster.png'), (690, -520, 175), (500, -40, 14), lens=40)
print('DOUBAO_DONE', len(OBJS), 'objects')