"""
华中农业大学 · 图书馆 精细构件级样板模型（Blender / bpy 脚本）
==============================================================
输入：E:\\zlk-build\\models\\building-input.json（scripts/geo/export-building-input.mjs 导出：真实米制轮廓 + 层数）
输出：
  - E:\\zlk-build\\models\\library.glb          three.js 用（每个构件组带 cat / ex,ey,ez 自定义属性 = 拆解位移）
  - D:\\work\\ziliaoku-architecture\\output\\library-sample\\*.png   效果图（整楼 / 拆解爆炸 / 立面细节）

构件分层（cat）：
  podium 台基 / stair 大台阶 / sign 图书馆标牌 / slab 楼板 / col 柱 / beam 主次梁
  glass 玻璃幕墙 / mullion 竖梃+横梁+层间铝板 / louver 水平遮阳百叶 / roof 屋面板 / parapet 女儿墙
  equipment 屋顶设备 / skylight 天窗 / canopy 入口雨棚 / furniture 室内家具

冷启动：每次全新进程，脚本里完成 建模→材质→灯光→相机→渲染→导出。
"""
import bpy, bmesh, json, math, os
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

IN_PATH = r'E:\zlk-build\models\building-input.json'
OUT_GLB = r'E:\zlk-build\models\library.glb'
OUT_DIR = r'D:\\work\\ziliaoku-architecture\\output\\library-sample'

with open(IN_PATH, 'r', encoding='utf-8') as f:
    INP = json.load(f)

NAME = INP.get('name', '图书馆')
RING = [(float(x), float(y)) for x, y in INP['ring']]
N = int(INP.get('floors', 8))
H = float(INP.get('floorHeight', 3.9))
BASE = 3.6                 # 台基高（大台阶顶到首层地面）
GAP = 6.5                  # 拆解：每层整体上移
SLAB_T = 0.25
ROOF_T = 0.30
GX, GY = 8.4, 8.4          # 柱网
ATRIUM = (-36.0, -16.0, 0.0, 24.0)   # 中庭挑空（x0,x1,y0,y1）：1..N-1 层楼板开洞，首层做中庭花园
STAIR = (-10.0, 4.0, 12.0, 18.0)     # 楼梯核心筒（与屋面楼梯间对齐）

Z = lambda k: BASE + k * H  # 第 k 层地面标高（k=N 为屋面）

# ---------------------------------------------------------------------------
# 0. 场景清空 + 材质
# ---------------------------------------------------------------------------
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
    'col': mat('concrete_col', (0.43, 0.46, 0.52), 0.0, 0.7),
    'beam': mat('concrete_beam', (0.33, 0.36, 0.43), 0.0, 0.7),
    'glass': mat('glass_curtain', (0.05, 0.15, 0.23), 0.45, 0.14),
    'mullion': mat('alu_mullion', (0.86, 0.87, 0.89), 0.35, 0.35),
    'louver': mat('alu_louver', (0.95, 0.96, 0.97), 0.30, 0.4),
    'spandrel': mat('alu_spandrel', (0.88, 0.89, 0.90), 0.25, 0.45),
    'podium': mat('stone_podium', (0.70, 0.67, 0.61), 0.0, 0.8),
    'stair': mat('stone_stair', (0.68, 0.65, 0.59), 0.0, 0.85),
    'roof': mat('roof_deck', (0.30, 0.33, 0.38), 0.05, 0.8),
    'parapet': mat('roof_parapet', (0.90, 0.91, 0.92), 0.0, 0.6),
    'equipment': mat('roof_equip', (0.52, 0.55, 0.61), 0.2, 0.5),
    'skylight': mat('skylight_glass', (0.22, 0.40, 0.50), 0.8, 0.15),
    'sign': mat('sign_white', (0.96, 0.96, 0.95), 0.0, 0.5),
    'text': mat('sign_text', (0.04, 0.04, 0.05), 0.0, 0.6),
    'canopy': mat('canopy', (0.85, 0.86, 0.88), 0.3, 0.35),
    'furn_wood': mat('furniture_wood', (0.82, 0.64, 0.42), 0.0, 0.55),
    'furn_shelf': mat('furniture_shelf', (0.26, 0.16, 0.09), 0.0, 0.6),
    'furn_chair': mat('furniture_chair', (0.78, 0.80, 0.82), 0.0, 0.5),
    'furn_desk': mat('furniture_desk', (0.88, 0.88, 0.86), 0.0, 0.5),
    'furn_screen': mat('furniture_screen', (0.02, 0.04, 0.07), 0.2, 0.2),
    'pot': mat('furniture_pot', (0.74, 0.72, 0.67), 0.0, 0.7),
    'plant': mat('furniture_plant', (0.14, 0.36, 0.16), 0.0, 0.85),
    'book_a': mat('book_crimson', (0.55, 0.13, 0.11), 0.0, 0.7),
    'book_b': mat('book_navy', (0.10, 0.20, 0.40), 0.0, 0.7),
    'book_c': mat('book_cream', (0.82, 0.76, 0.62), 0.0, 0.75),
    'book_d': mat('book_ochre', (0.78, 0.55, 0.14), 0.0, 0.7),
    'wall': mat('wall_paint', (0.87, 0.86, 0.83), 0.0, 0.85),
    'furn_sofa': mat('furniture_sofa', (0.60, 0.65, 0.70), 0.0, 0.8),
    'rug': mat('furniture_rug', (0.55, 0.31, 0.13), 0.0, 0.95),
    'rail_frame': mat('railing_frame', (0.05, 0.05, 0.06), 0.2, 0.4),
    'rail_glass': mat('railing_glass', (0.36, 0.56, 0.64), 0.25, 0.08),
    'soil': mat('planter_soil', (0.16, 0.12, 0.08), 0.0, 0.95),
    'ground': mat('ground_lawn', (0.46, 0.55, 0.42), 0.0, 0.95),
}

COLL = bpy.data.collections.new('LIBRARY')
bpy.context.scene.collection.children.link(COLL)


# ---------------------------------------------------------------------------
# 1. 几何工具（全部直接拼顶点/面，避免几千次 bpy.ops）
# ---------------------------------------------------------------------------
class MB:
    """Mesh builder：轴对齐盒子 + 任意多边形棱柱。"""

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
            # 统一绕向 → 顶面朝上、底面朝下（用有向面积判断朝向）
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

    def empty(self):
        return len(self.v) == 0


OBJS = []


def add_obj(name, mb, cat, ex=0.0, ey=0.0, ez=0.0, story=None, mat_key=None):
    if mb.empty():
        return None
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(mb.v, [], mb.f)
    mesh.validate()
    mesh.update()
    mesh.materials.append(M[mat_key or cat])
    obj = bpy.data.objects.new(name, mesh)
    COLL.objects.link(obj)
    obj['cat'] = cat
    obj['ex'] = float(ex)
    obj['ey'] = float(ey)
    obj['ez'] = float(ez)
    if story is not None:
        obj['story'] = int(story)
    OBJS.append(obj)
    return obj


# 多边形基础量
def signed_area(ring):
    s = 0.0
    for i in range(len(ring)):
        a, b = ring[i], ring[(i + 1) % len(ring)]
        s += a[0] * b[1] - b[0] * a[1]
    return s / 2


def dist_point_seg(px, py, ax, ay, bx, by):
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


def ring_dist(px, py, ring):
    return min(dist_point_seg(px, py, *ring[i], *ring[(i + 1) % len(ring)]) for i in range(len(ring)))


AREA = signed_area(RING)
CCW = AREA > 0  # 逆时针 → 外法线 (dy, -dx)


# 边表：[(a, b, dirx, diry, nx, ny, length, edge_index)]
EDGES = []
for idx in range(len(RING)):
    a = RING[idx]
    b = RING[(idx + 1) % len(RING)]
    dx, dy = b[0] - a[0], b[1] - a[1]
    L = math.hypot(dx, dy)
    if L < 1e-6:
        continue
    ux, uy = dx / L, dy / L
    nx, ny = (uy, -ux) if CCW else (-uy, ux)
    EDGES.append({'i': idx, 'a': a, 'b': b, 'ux': ux, 'uy': uy, 'nx': nx, 'ny': ny, 'L': L})

print(f'DOUBAO_BUILD ring={len(RING)} area={abs(AREA):.0f}m2 ccw={CCW} edges={len(EDGES)} N={N} H={H}')


def edge_box(mb, e, t0, t1, o0, o1, z0, z1):
    """沿边 e 的局部坐标 (t 沿边, o 外法线) 生成轴对齐盒子。"""
    ax, ay = e['a']
    ux, uy, nx, ny = e['ux'], e['uy'], e['nx'], e['ny']
    xs, ys = [], []
    for t, o in ((t0, o0), (t0, o1), (t1, o0), (t1, o1)):
        xs.append(ax + ux * t + nx * o)
        ys.append(ay + uy * t + ny * o)
    mb.box(min(xs), max(xs), min(ys), max(ys), z0, z1)


# ---------------------------------------------------------------------------
# 2. 台基 / 大台阶 / 标牌 / 入口雨棚
# ---------------------------------------------------------------------------
mb = MB()
mb.prism(RING, 0.0, BASE)
add_obj('podium', mb, 'podium')

# 大台阶：南侧长边（y 最小那条边）外扩 60m 宽
south_edge = min(EDGES, key=lambda e: (e['a'][1] + e['b'][1]))
sx0, sx1 = sorted([south_edge['a'][0], south_edge['b'][0]])
step_x0, step_x1 = 8.0, 60.0
STEPS, RISE, TREAD = 20, BASE / 20.0, 0.42
mb = MB()
for i in range(STEPS):
    zt = BASE - i * RISE
    y_hi = south_edge['a'][1] - i * TREAD
    y_lo = y_hi - TREAD
    mb.box(step_x0, step_x1, y_lo, y_hi + 0.02, 0.0, zt)
# 台阶两侧挡墙
for xs in (step_x0 - 0.5, step_x1 + 0.5):
    mb.box(xs, xs + 0.5, south_edge['a'][1] - STEPS * TREAD - 0.3, south_edge['a'][1], 0.0, BASE + 0.35)
add_obj('stairs', mb, 'stair')

# 「图书馆 LIBRARY」白色标牌块（台阶右侧）
sign_y1 = south_edge['a'][1] - STEPS * TREAD + 1.6
sign_y0 = sign_y1 - 4.2
sign_x0, sign_x1 = step_x1 + 2.0, step_x1 + 17.0
mb = MB()
mb.box(sign_x0, sign_x1, sign_y0, sign_y1, 0.0, 4.3)
add_obj('sign_block', mb, 'sign')


def make_text_obj(text, size, loc, name, mat_key='text', extrude=0.08, spacing=1.0):
    """黑体文字 → 转 mesh 放到 -Y 朝向的立面上。"""
    try:
        font = bpy.data.fonts.load(r'C:\Windows\Fonts\simhei.ttf')
        cu = bpy.data.curves.new(name, 'FONT')
        cu.body = text
        cu.font = font
        cu.size = size
        cu.extrude = extrude
        cu.align_x = 'CENTER'
        cu.align_y = 'CENTER'
        cu.space_character = spacing
        ob = bpy.data.objects.new(name, cu)
        COLL.objects.link(ob)
        ob.rotation_euler = (math.radians(90), 0, 0)  # 法线 +Z → -Y
        ob.location = loc
        bpy.context.view_layer.update()
        deps = bpy.context.evaluated_depsgraph_get()
        ev = ob.evaluated_get(deps)
        me = bpy.data.meshes.new_from_object(ev)
        mob = bpy.data.objects.new(name + '_mesh', me)
        COLL.objects.link(mob)
        mob.location = loc
        mob.rotation_euler = (math.radians(90), 0, 0)
        bpy.data.objects.remove(ob, do_unlink=True)
        me.materials.append(M[mat_key])
        mob['cat'] = 'sign'
        mob['ex'] = 0.0
        mob['ey'] = 0.0
        mob['ez'] = 0.0
        OBJS.append(mob)
        return mob
    except Exception as exc:  # 字体转 mesh 失败不影响主体
        print('DOUBAO_WARN text failed:', exc)
        return None


sign_cx = (sign_x0 + sign_x1) / 2
make_text_obj('图书馆', 2.3, (sign_cx, sign_y0 - 0.05, 2.7), 'sign_text_cn', spacing=1.25)
make_text_obj('LIBRARY', 0.85, (sign_cx, sign_y0 - 0.05, 1.05), 'sign_text_en', spacing=1.35)

# 入口雨棚（南立面台阶正上方）
mb = MB()
mb.box(step_x0 - 1.0, step_x1 + 1.0, south_edge['a'][1] - 5.2, south_edge['a'][1] + 0.4, Z(0) + 3.05, Z(0) + 3.35)
add_obj('canopy', mb, 'canopy')

# ---------------------------------------------------------------------------
# 3. 楼板（1..N-1 层 + 屋面 N 层）；楼板在 ATRIUM 处开洞（中庭挑空）
# ---------------------------------------------------------------------------
RING_BLOCKS = [
    (-78.489, 13.081, -8.176, 47.42),     # A 北块（含中庭洞）
    (-78.489, 78.489, -34.339, -8.176),   # B 中带（通长）
    (-39.244, 78.489, -47.42, -34.339),   # C 南条
]


def slab_with_atrium(mb, z0, z1):
    """A 块挖掉中庭矩形洞（4 块拼回），B/C 两块直接拉伸。"""
    hx0, hx1, hy0, hy1 = ATRIUM
    x0, x1, y0, y1 = RING_BLOCKS[0]
    mb.box(x0, x1, y0, hy0, z0, z1)       # 洞南
    mb.box(x0, x1, hy1, y1, z0, z1)       # 洞北
    mb.box(x0, hx0, hy0, hy1, z0, z1)     # 洞西
    mb.box(hx1, x1, hy0, hy1, z0, z1)     # 洞东
    for bx0, bx1, by0, by1 in RING_BLOCKS[1:]:
        mb.box(bx0, bx1, by0, by1, z0, z1)


for k in range(1, N + 1):
    mb = MB()
    th = ROOF_T if k == N else SLAB_T
    zt = Z(k)
    if k == N:
        mb.prism(RING, zt - th, zt)       # 屋面整块（天窗在上面）
        add_obj(f'slab_L{k}_roof', mb, 'roof', ez=N * GAP + 6.0)
    else:
        slab_with_atrium(mb, zt - th, zt)
        add_obj(f'slab_L{k}', mb, 'slab', ez=k * GAP, story=k)

# ---------------------------------------------------------------------------
# 4. 柱网 + 主梁 + 次梁
# ---------------------------------------------------------------------------
xs = []
x = -78.0
while x <= 79.0:
    xs.append(round(x, 2)); x += GX
ys = []
y = -47.0
while y <= 48.0:
    ys.append(round(y, 2)); y += GY
COLS = []
for cx in xs:
    for cy in ys:
        if point_in_ring(cx, cy, RING) and ring_dist(cx, cy, RING) > 1.2:
            if ATRIUM[0] + 0.3 < cx < ATRIUM[1] - 0.3 and ATRIUM[2] + 0.3 < cy < ATRIUM[3] - 0.3:
                continue                      # 中庭挑空里不落柱
            COLS.append((cx, cy))
print(f'DOUBAO_BUILD grid cols={len(COLS)}')

for k in range(N):
    top = Z(k + 1) - (ROOF_T if k == N - 1 else SLAB_T)
    zb = Z(k)
    ex_ez = k * GAP
    # 柱段
    mb = MB()
    for cx, cy in COLS:
        mb.box(cx - 0.3, cx + 0.3, cy - 0.3, cy + 0.3, zb, top)
    add_obj(f'col_S{k}', mb, 'col', ez=ex_ez, story=k)
    # 主梁 + 次梁
    mb = MB()
    colset = set(COLS)
    zt_b = top
    zb_b = top - 0.75
    for cx, cy in COLS:
        px = cx + GX
        if (round(px, 2), cy) in colset:
            mb.box(cx, px, cy - 0.22, cy + 0.22, zb_b, zt_b)
            mb.box(cx, px, cy - 0.11, cy + 0.11, zb_b + 0.45, zt_b)  # 次梁（半跨高）
        py = cy + GY
        if (cx, round(py, 2)) in colset:
            mb.box(cx - 0.22, cx + 0.22, cy, py, zb_b, zt_b)
            mb.box(cx - 0.11, cx + 0.11, cy, py, zb_b + 0.45, zt_b)
    add_obj(f'beam_S{k}', mb, 'beam', ez=ex_ez, story=k)

# ---------------------------------------------------------------------------
# 5. 幕墙系统：玻璃 / 竖梃横梁层间铝板 / 水平遮阳百叶
# ---------------------------------------------------------------------------
GLASS_OUT, MULL_OUT, LOUVER_OUT, SPAN_OUT = 9.0, 14.0, 19.0, 3.0
for k in range(N):
    zb = Z(k)
    zt = Z(k + 1) - (ROOF_T if k == N - 1 else SLAB_T)
    gz0, gz1 = zb + 0.95, zt - 0.10
    for e in EDGES:
        L = e['L']
        np = max(1, int(round(L / 1.6)))
        pw = L / np
        ex, ey = e['nx'] * 0, e['ny'] * 0
        # 玻璃
        mb = MB()
        for i in range(np):
            edge_box(mb, e, i * pw + 0.045, (i + 1) * pw - 0.045, -0.20, -0.14, gz0, gz1)
        add_obj(f'glass_S{k}_E{e["i"]}', mb, 'glass', ex=e['nx'] * GLASS_OUT, ey=e['ny'] * GLASS_OUT, ez=k * GAP, story=k, mat_key='glass')
        # 竖梃 + 横梁 + 层间铝板
        mb = MB()
        for i in range(np + 1):
            t = min(max(i * pw, 0.045), L - 0.045)
            edge_box(mb, e, t - 0.045, t + 0.045, -0.28, -0.10, zb, zt)
        edge_box(mb, e, 0, L, -0.28, -0.12, gz0 - 0.05, gz0)            # 窗台横梁
        edge_box(mb, e, 0, L, -0.28, -0.12, gz1, gz1 + 0.06)            # 顶部横梁
        edge_box(mb, e, 0, L, -0.70, -0.16, zb, zb + 0.95)              # 层间铝板（含楼板边）
        add_obj(f'mullion_S{k}_E{e["i"]}', mb, 'mullion', ex=e['nx'] * MULL_OUT, ey=e['ny'] * MULL_OUT, ez=k * GAP, story=k, mat_key='mullion')
        # 遮阳百叶：每层 3 道白色水平叶片
        mb = MB()
        for lz in (zb + 1.65, zb + 2.25, zb + 2.85):
            edge_box(mb, e, 0.02, L - 0.02, 0.02, 0.50, lz, lz + 0.06)
        add_obj(f'louver_S{k}_E{e["i"]}', mb, 'louver', ex=e['nx'] * LOUVER_OUT, ey=e['ny'] * LOUVER_OUT, ez=k * GAP, story=k, mat_key='louver')

# ---------------------------------------------------------------------------
# 6. 屋面：女儿墙 / 楼梯间 / 空调机组 / 天窗
# ---------------------------------------------------------------------------
zr = Z(N)
mb = MB()
for e in EDGES:
    edge_box(mb, e, 0.0, e['L'], -0.35, 0.0, zr, zr + 1.5)
add_obj('parapet', mb, 'parapet', ez=N * GAP + 8.0)

mb = MB()
mb.box(-10.0, 4.0, 12.0, 20.0, zr, zr + 3.4)       # 楼梯间出屋面
add_obj('roof_penthouse', mb, 'equipment', ez=N * GAP + 11.0)

mb = MB()
for bx, by in ((-55, 25), (-42, 25), (-55, 8), (20, -30), (35, -30)):
    mb.box(bx - 3.2, bx + 3.2, by - 1.8, by + 1.8, zr + 0.5, zr + 2.6)
    for lx in (-2.4, -1.2, 0.0, 1.2, 2.4):
        mb.box(bx + lx - 0.35, bx + lx + 0.35, by - 1.95, by - 1.8, zr + 0.8, zr + 2.3)
add_obj('roof_equipment', mb, 'equipment', ez=N * GAP + 11.0)

mb = MB()
for sx, sy, sw, sd in ((-58, -18, 28, 3.2), (26, -26, 24, 3.2)):
    mb.box(sx, sx + sw, sy, sy + sd, zr, zr + 0.5)
add_obj('roof_skylight', mb, 'skylight', ez=N * GAP + 9.5)

# ---------------------------------------------------------------------------
# 6.5 室内隔墙 + 楼梯核心筒 + 中庭玻璃栏杆（每层，构件级）
# ---------------------------------------------------------------------------
WALL_T = 0.12
WALL_H = 3.15
ROOM_X0, ROOM_X1, ROOM_Y0, ROOM_Y1 = -75.0, 11.0, 41.0, 47.3   # 北侧房间带（办公室/研讨间）
ROOM_W = 6.2
EAST_X0, EAST_X1, EAST_Y0, EAST_Y1 = 70.6, 78.3, -44.0, -11.0  # 东翼房间带
EAST_W = 5.5


def wall_x(mb, x, y0, y1, z0):
    mb.box(x - WALL_T / 2, x + WALL_T / 2, y0, y1, z0, z0 + WALL_H)


def wall_y(mb, y, x0, x1, z0):
    mb.box(x0, x1, y - WALL_T / 2, y + WALL_T / 2, z0, z0 + WALL_H)


for k in range(N):
    z0 = Z(k)
    # --- 隔墙：北侧房间带 + 东翼房间带（都留门洞）+ 楼梯间 ---
    mb = MB()
    n_rooms = int(round((ROOM_X1 - ROOM_X0) / ROOM_W))
    for i in range(n_rooms):
        xa = ROOM_X0 + i * ROOM_W
        xb = xa + ROOM_W
        wall_y(mb, ROOM_Y0, xa, xa + 2.1, z0)                  # 南墙（门洞左）
        wall_y(mb, ROOM_Y0, xa + 3.3, xb, z0)                  # 南墙（门洞右，门宽 1.2m）
        wall_x(mb, xa, ROOM_Y0, ROOM_Y1, z0)                   # 分户墙
    wall_x(mb, ROOM_X1, ROOM_Y0, ROOM_Y1, z0)
    n_east = int(round((EAST_Y1 - EAST_Y0) / EAST_W))
    for i in range(n_east):
        ya = EAST_Y0 + i * EAST_W
        yb = ya + EAST_W
        wall_x(mb, EAST_X0, ya, ya + 1.8, z0)                  # 西墙（门洞左）
        wall_x(mb, EAST_X0, ya + 2.9, yb, z0)                  # 西墙（门洞右）
        wall_y(mb, ya, EAST_X0, EAST_X1, z0)                   # 分户墙
    wall_y(mb, EAST_Y1, EAST_X0, EAST_X1, z0)
    sx0, sx1, sy0, sy1 = STAIR
    wall_y(mb, sy0, sx0, -4.6, z0)                             # 楼梯间南墙（门洞 1.4m）
    wall_y(mb, sy0, -3.2, sx1, z0)
    wall_y(mb, sy1, sx0, sx1, z0)
    wall_x(mb, sx0, sy0, sy1, z0)
    wall_x(mb, sx1, sy0, sy1, z0)
    add_obj(f'wall_S{k}', mb, 'wall', ez=k * GAP, story=k)

    # --- 楼梯：两跑（每跑 10 级）+ 休息平台 ---
    mbs = MB()
    for i in range(10):
        ya = sy0 + 0.8 + i * 0.34
        mbs.box(sx0 + 0.3, sx0 + 2.6, ya, ya + 0.34, z0, z0 + (i + 1) * 0.195)
    mbs.box(sx0 + 0.3, sx0 + 5.4, sy1 - 1.5, sy1 - 0.05, z0 + 1.95, z0 + 2.05)
    for i in range(10):
        ya = sy1 - 1.5 - (i + 1) * 0.34
        mbs.box(sx0 + 3.0, sx0 + 5.3, ya, ya + 0.34, z0, z0 + 2.05 + (i + 1) * 0.175)
    add_obj(f'stair_in_S{k}', mbs, 'stair', ez=k * GAP, story=k)

    # --- 中庭玻璃栏杆（有洞的 1..N-1 层）：黑框 + 玻璃 + 立柱 ---
    if k >= 1:
        mbf, mbg = MB(), MB()
        hx0, hx1, hy0, hy1 = ATRIUM

        def rail_h(xa, xb, y):
            mbg.box(xa, xb, y - 0.015, y + 0.015, z0 + 0.08, z0 + 1.02)
            mbf.box(xa, xb, y - 0.03, y + 0.03, z0 + 1.02, z0 + 1.10)
            n = max(1, int(round((xb - xa) / 1.8)))
            for i in range(n + 1):
                xx = xa + (xb - xa) * i / n
                mbf.box(xx - 0.03, xx + 0.03, y - 0.03, y + 0.03, z0, z0 + 1.10)

        def rail_v(x, ya, yb):
            mbg.box(x - 0.015, x + 0.015, ya, yb, z0 + 0.08, z0 + 1.02)
            mbf.box(x - 0.03, x + 0.03, ya, yb, z0 + 1.02, z0 + 1.10)
            n = max(1, int(round((yb - ya) / 1.8)))
            for i in range(n + 1):
                yy = ya + (yb - ya) * i / n
                mbf.box(x - 0.03, x + 0.03, yy - 0.03, yy + 0.03, z0, z0 + 1.10)

        rail_h(hx0, hx1, hy0)
        rail_h(hx0, hx1, hy1)
        rail_v(hx0, hy0, hy1)
        rail_v(hx1, hy0, hy1)
        add_obj(f'rail_frame_S{k}', mbf, 'rail', ez=k * GAP, story=k, mat_key='rail_frame')
        add_obj(f'rail_glass_S{k}', mbg, 'rail', ez=k * GAP, story=k, mat_key='rail_glass')

# ---------------------------------------------------------------------------
# 7. 室内家具：阅览桌 + 椅子 / 书架 + 书 / 服务台 + 检索机 + 绿植（拆开能看到里面）
# ---------------------------------------------------------------------------
import random
_rng = random.Random(20261222)
BOOK_MATS = ('book_a', 'book_b', 'book_c', 'book_d')


def add_chair(mb, cx, cy, z0, back_dy):
    """一把椅子：座面 + 4 腿 + 靠背 + 2 立柱。back_dy=±1 决定靠背在 cy 的哪一侧。"""
    mb.box(cx - 0.22, cx + 0.22, cy - 0.22, cy + 0.22, z0 + 0.43, z0 + 0.475)          # 座面
    for dx in (-0.19, 0.19):                                                          # 4 条腿
        for dy in (-0.19, 0.19):
            mb.box(cx + dx - 0.018, cx + dx + 0.018, cy + dy - 0.018, cy + dy + 0.018, z0, z0 + 0.43)
    by = cy + back_dy * 0.225
    mb.box(cx - 0.20, cx + 0.20, by - 0.02, by + 0.02, z0 + 0.52, z0 + 0.86)          # 靠背板
    for dx in (-0.17, 0.17):                                                          # 靠背立柱
        mb.box(cx + dx - 0.018, cx + dx + 0.018, by - 0.022, by + 0.022, z0 + 0.43, z0 + 0.86)


def add_table_set(mb_t, mb_c, tx, ty, z0):
    """四人阅览桌 1.8×0.9：桌面 + 4 腿 + 中挡板 + 桌面线盒；南北各 2 把椅子。"""
    mb_t.box(tx - 0.9, tx + 0.9, ty - 0.45, ty + 0.45, z0 + 0.72, z0 + 0.78)           # 桌面
    mb_t.box(tx - 0.84, tx + 0.84, ty - 0.02, ty + 0.02, z0 + 0.24, z0 + 0.72)         # 中挡板
    for dx in (-0.82, 0.82):
        for dy in (-0.38, 0.38):
            mb_t.box(tx + dx - 0.025, tx + dx + 0.025, ty + dy - 0.025, ty + dy + 0.025, z0, z0 + 0.72)
    mb_t.box(tx - 0.32, tx + 0.32, ty - 0.09, ty + 0.09, z0 + 0.78, z0 + 0.81)         # 桌面线盒
    for ox in (-0.48, 0.48):
        add_chair(mb_c, tx + ox, ty - 0.75, z0, -1)                                    # 南侧 2 椅（背朝南）
        add_chair(mb_c, tx + ox, ty + 0.75, z0, +1)                                    # 北侧 2 椅（背朝北）


def add_shelf_unit(mbs, mb_books, sx, sy, z0):
    """双面书架 3.0×0.6×2.15：顶底板/侧板/中隔板/4 层搁板 + 两面 5 格书块（按颜色分段近似）。"""
    w, d, h = 3.0, 0.6, 2.15
    x0, x1, y0, y1 = sx, sx + w, sy, sy + d
    ym = (y0 + y1) / 2
    mbs.box(x0, x1, y0, y1, z0 + h - 0.05, z0 + h)                                     # 顶板
    mbs.box(x0, x1, y0, y1, z0, z0 + 0.07)                                             # 底座
    mbs.box(x0, x1, ym - 0.015, ym + 0.015, z0, z0 + h)                                # 中隔板
    mbs.box(x0, x0 + 0.04, y0, y1, z0, z0 + h)                                         # 左侧板
    mbs.box(x1 - 0.04, x1, y0, y1, z0, z0 + h)                                         # 右侧板
    levels = []
    for i in range(5):
        zb = z0 + 0.07 + i * 0.40
        levels.append(zb)
        if i > 0:                                                                      # 搁板
            mbs.box(x0 + 0.04, x1 - 0.04, y0 + 0.02, y1 - 0.02, zb - 0.035, zb)
    for zb in levels:
        for side in (-1, 1):
            ya, yb = (y0 + 0.03, ym - 0.03) if side < 0 else (ym + 0.03, y1 - 0.03)
            seg = (w - 0.12) / 3.0
            for s in range(3):                                                         # 每格 3 段书
                bx0 = x0 + 0.06 + s * seg
                bw = seg - _rng.uniform(0.05, 0.16)
                bh = _rng.uniform(0.19, 0.30)
                mb_books[_rng.randrange(len(BOOK_MATS))].box(bx0, bx0 + bw, ya, yb, zb, zb + bh)


FUR = {}
BLOCK_RECTS = [
    (-78.6, 13.2, 38.2, 47.6),                                                    # 北侧房间带 + 走廊
    (ATRIUM[0] - 2.6, ATRIUM[1] + 2.6, ATRIUM[2] - 2.6, ATRIUM[3] + 2.6),         # 中庭 + 环廊休息区
    (STAIR[0] - 1.2, STAIR[1] + 1.2, STAIR[2] - 1.2, STAIR[3] + 1.2),             # 楼梯间
    (EAST_X0 - 2.6, 78.6, EAST_Y0 - 1.0, EAST_Y1 + 1.0),                          # 东翼房间带 + 走廊
]


def overlaps_block(x0, x1, y0, y1):
    for bx0, bx1, by0, by1 in BLOCK_RECTS:
        if x0 < bx1 and x1 > bx0 and y0 < by1 and y1 > by0:
            return True
    return False


def round_ring(cx, cy, r, n=12):
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def fur_mb(k, kind):
    key = (k, kind)
    if key not in FUR:
        FUR[key] = MB()
    return FUR[key]


def tables_zone(k, zone):
    """成排四人阅览桌：6.2×4.6m 模数，避开房间带/中庭/楼梯间；每桌加桌面小台灯座。"""
    x0, x1, y0, y1 = zone
    mt, mc, md = fur_mb(k, 'table'), fur_mb(k, 'chair'), fur_mb(k, 'detail')
    nx = max(0, int((x1 - x0) // 6.2))
    ny = max(0, int((y1 - y0) // 4.6))
    for ix in range(nx):
        for iy in range(ny):
            tx, ty = x0 + 3.1 + ix * 6.2, y0 + 2.2 + iy * 4.6
            if overlaps_block(tx - 1.5, tx + 1.5, ty - 1.4, ty + 1.4):
                continue
            add_table_set(mt, mc, tx, ty, Z(k))
            md.box(tx - 0.07, tx + 0.07, ty - 0.07, ty + 0.07, Z(k) + 0.81, Z(k) + 0.87)


def shelves_zone(k, zone):
    x0, x1, y0, y1 = zone
    mbs = fur_mb(k, 'shelf')
    mbk = [fur_mb(k, f'book{i}') for i in range(len(BOOK_MATS))]
    rows = int((y1 - y0) // 3.8)
    for r in range(rows):
        sy = y0 + 1.2 + r * 3.8
        sx = x0 + 1.2
        while sx + 3.0 < x1:
            if not overlaps_block(sx - 0.3, sx + 3.3, sy - 0.3, sy + 0.9):
                add_shelf_unit(mbs, mbk, sx, sy, Z(k))
            sx += 3.45


# --- 首层：总服务台 + 检索机 + 绿植（服务台 = 台面/前板/侧翼/后工作台/显示器/座椅）---
zz = Z(0)
mbd = MB()
mbd.box(26.0, 44.0, -43.0, -41.8, zz, zz + 1.05)                                      # 服务台前柜
mbd.box(25.9, 44.1, -43.08, -41.72, zz + 1.05, zz + 1.11)                             # 台面（挑檐）
mbd.box(26.0, 27.2, -41.8, -38.4, zz, zz + 1.05)                                      # 左侧翼
mbd.box(42.8, 44.0, -41.8, -38.4, zz, zz + 1.05)                                      # 右侧翼
mbd.box(29.0, 41.0, -38.6, -37.8, zz + 0.72, zz + 0.78)                               # 后工作台
for dx in (29.15, 40.85):
    mbd.box(dx - 0.25, dx + 0.25, -38.3, -38.1, zz, zz + 0.72)
for mx in (31.0, 35.0, 39.0):
    mbd.box(mx - 0.3, mx + 0.3, -38.05, -37.95, zz + 0.78, zz + 0.82)                 # 显示器底座
    mbd.box(mx - 0.32, mx + 0.32, -38.02, -37.96, zz + 0.82, zz + 1.22)               # 显示器
mbd.box(32.6, 37.4, -40.2, -39.8, zz, zz + 0.78)                                      # 咨询台小桌
mbc = MB()
add_chair(mbc, 32.0, -38.9, zz, -1)
add_chair(mbc, 38.0, -38.9, zz, -1)
add_chair(mbc, 35.0, -41.0, zz, 1)
# 自助检索机 6 台（x 12..24，y -42.6 一排，屏幕朝北）
for i in range(6):
    ox = 12.0 + i * 2.3
    mbd.box(ox, ox + 0.7, -42.4, -41.9, zz, zz + 0.92)                                # 机柜
    mbd.box(ox + 0.05, ox + 0.65, -42.05, -41.62, zz + 0.92, zz + 1.22)               # 斜面屏体
add_obj('furn_desk_S0', mbd, 'furniture', story=0, mat_key='furn_desk')
add_obj('furn_chair_S0', mbc, 'furniture', story=0, mat_key='furn_chair')
mbs0 = MB()
for mx in (31.0, 35.0, 39.0):
    mbs0.box(mx - 0.28, mx + 0.28, -38.005, -37.97, zz + 0.84, zz + 1.20)             # 工作台屏幕
for i in range(6):
    ox = 12.0 + i * 2.3
    mbs0.box(ox + 0.10, ox + 0.60, -42.0, -41.96, zz + 0.96, zz + 1.20)               # 检索机屏幕
add_obj('furn_screen_S0', mbs0, 'furniture', story=0, mat_key='furn_screen')
mbp = MB()
mbg = MB()
for px, py in ((10.0, -45.6), (18.0, -45.6), (26.0, -45.6), (44.0, -45.6), (52.0, -45.6), (60.0, -45.6), (5.0, -46.6), (70.0, -44.0)):
    mbp.box(px - 0.32, px + 0.32, py - 0.32, py + 0.32, zz, zz + 0.62)                # 花盆
    mbg.box(px - 0.12, px + 0.12, py - 0.12, py + 0.12, zz + 0.62, zz + 1.25)         # 主干
    mbg.box(px - 0.42, px + 0.42, py - 0.42, py + 0.42, zz + 1.05, zz + 1.95)         # 冠层
add_obj('furn_pot_S0', mbp, 'furniture', story=0, mat_key='pot')
add_obj('furn_plant_S0', mbg, 'furniture', story=0, mat_key='plant')

# --- 首层中庭花园（照参考视频的中庭休息区）：橙褐长条地毯 + 花池绿植 + 两组沙发 + 圆几 ---
zz0 = Z(0)
mb_rug, mb_sofa, mb_st, mb_pot, mb_pl, mb_soil = MB(), MB(), MB(), MB(), MB(), MB()
for rx in (-33.0, -26.0, -19.0):
    mb_rug.box(rx - 1.1, rx + 1.1, 2.0, 22.0, zz0, zz0 + 0.035)                       # 地毯
for px, py in ((-34.8, 2.8), (-34.8, 19.6), (-20.6, 2.8), (-20.6, 19.6)):             # 4 个花池
    mb_pot.box(px, px + 3.0, py, py + 1.6, zz0, zz0 + 0.55)
    mb_soil.box(px + 0.14, px + 2.86, py + 0.14, py + 1.46, zz0 + 0.55, zz0 + 0.60)
    for sx_, sy_ in ((px + 0.85, py + 0.8), (px + 2.15, py + 0.8)):
        mb_pl.box(sx_ - 0.55, sx_ + 0.55, sy_ - 0.55, sy_ + 0.55, zz0 + 0.60, zz0 + 1.55)
        mb_pl.box(sx_ - 0.12, sx_ + 0.12, sy_ - 0.12, sy_ + 0.12, zz0 + 0.60, zz0 + 2.30)
for cy_, back_dy in ((6.4, -1), (17.6, 1)):                                           # 南北两组沙发
    b0 = cy_ + back_dy * 0.45
    b1 = cy_ + back_dy * 0.68
    mb_sofa.box(-29.2, -22.8, cy_ - 0.45, cy_ + 0.45, zz0, zz0 + 0.42)                # 座
    mb_sofa.box(-29.2, -22.8, min(b0, b1), max(b0, b1), zz0, zz0 + 0.86)              # 靠背
    for ax in (-29.2, -22.8):
        mb_sofa.box(ax - 0.16, ax + 0.16, min(b0, b1), max(b0, b1), zz0, zz0 + 0.60)  # 扶手
for cy_ in (10.0, 14.0):                                                              # 2 个圆几
    mb_st.prism(round_ring(-26.0, cy_, 0.55), zz0 + 0.38, zz0 + 0.44)
    mb_st.prism(round_ring(-26.0, cy_, 0.10), zz0, zz0 + 0.38)
add_obj('lounge_rug_S0', mb_rug, 'furniture', story=0, mat_key='rug')
add_obj('lounge_sofa_S0', mb_sofa, 'furniture', story=0, mat_key='furn_sofa')
add_obj('lounge_table_S0', mb_st, 'furniture', story=0, mat_key='furn_wood')
add_obj('lounge_pot_S0', mb_pot, 'furniture', story=0, mat_key='pot')
add_obj('lounge_soil_S0', mb_soil, 'furniture', story=0, mat_key='soil')
add_obj('lounge_plant_S0', mb_pl, 'furniture', story=0, mat_key='plant')

# --- 各层分区（统一避开：北侧房间带 / 中庭 / 楼梯间 / 东翼房间带）---
R1 = (-74.0, 10.0, -6.0, 38.0)          # A 北块
R2 = (-74.0, 12.0, -33.5, -10.0)        # B 中带（西+中段）
R4 = (15.0, 66.0, -33.5, -10.0)         # B 中带（东段）
R3 = (-36.0, 66.0, -46.0, -35.6)        # C 南侧窗边自习带

# 首层：主块 / 西下块 / 东翼 阅览桌
for z_ in (R1, R2, R4):
    tables_zone(0, z_)
# 1、2 层：阅览层 + 南侧窗边自习带
for k in (1, 2):
    for z_ in (R1, R2, R4, R3):
        tables_zone(k, z_)
# 3、4、5 层：书库层（R1/R2/R4 书架 + 南侧窗边自习带）
for k in (3, 4, 5):
    for z_ in (R1, R2, R4):
        shelves_zone(k, z_)
    tables_zone(k, R3)
# 6、7 层：高层阅览层
for k in (6, 7):
    for z_ in (R1, R2, R4, R3):
        tables_zone(k, z_)

for (k, kind), mb in FUR.items():
    if kind == 'table':
        mat_key = 'furn_wood'
    elif kind == 'chair':
        mat_key = 'furn_chair'
    elif kind == 'shelf':
        mat_key = 'furn_shelf'
    elif kind == 'detail':
        mat_key = 'furn_screen'
    else:
        mat_key = BOOK_MATS[int(kind[4:])]
    add_obj(f'furn_{kind}_S{k}', mb, 'furniture', ez=k * GAP, story=k, mat_key=mat_key)

# ---------------------------------------------------------------------------
# 8. 地面 / 灯光 / 相机 / 渲染
# ---------------------------------------------------------------------------
# 地面（不导出）
gm = MB()
gm.box(-320, 320, -320, 320, -0.35, -0.02)
gmesh = bpy.data.meshes.new('ground_plane')
gmesh.from_pydata(gm.v, [], gm.f)
gmesh.update()
gmesh.materials.append(M['ground'])
gobj = bpy.data.objects.new('ground_plane', gmesh)
bpy.context.scene.collection.objects.link(gobj)

scene = bpy.context.scene
# 世界背景：浅蓝天空
world = bpy.data.worlds.get('World') or bpy.data.worlds.new('World')
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get('Background')
if bg:
    bg.inputs[0].default_value = (0.50, 0.68, 0.95, 1.0)
    bg.inputs[1].default_value = 0.60

# 太阳
sun_d = bpy.data.lights.new('sun_key', 'SUN')
sun_d.energy = 4.2
sun_d.angle = math.radians(3.0)
sun = bpy.data.objects.new('sun_key', sun_d)
scene.collection.objects.link(sun)
sun.rotation_euler = (math.radians(52), 0.0, math.radians(-38))

# 补光（西南方向弱面光）
fill_d = bpy.data.lights.new('fill', 'SUN')
fill_d.energy = 0.5
fill_d.color = (0.75, 0.85, 1.0)
fill = bpy.data.objects.new('fill', fill_d)
scene.collection.objects.link(fill)
fill.rotation_euler = (math.radians(65), 0.0, math.radians(130))

cam_d = bpy.data.cameras.new('cam')
cam = bpy.data.objects.new('cam', cam_d)
scene.collection.objects.link(cam)
scene.camera = cam


def look_at(obj, loc, target):
    obj.location = loc
    d = Vector(target) - Vector(loc)
    obj.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


# 渲染引擎：5.3 用 BLENDER_EEVEE
engine_items = [i.identifier for i in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
print('DOUBAO_BUILD engines:', engine_items)
scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in engine_items else engine_items[-1]
try:
    scene.eevee.taa_render_samples = 32
except Exception as ex:
    print('DOUBAO_WARN eevee samples:', ex)
try:
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - High Contrast'
    scene.view_settings.exposure = -0.55
except Exception as ex:
    print('DOUBAO_WARN view transform:', ex)
scene.render.resolution_x = 1500
scene.render.resolution_y = 950
scene.render.film_transparent = False
scene.render.image_settings.file_format = 'PNG'
os.makedirs(OUT_DIR, exist_ok=True)


def render_to(path, cam_loc, target, lens=42):
    cam_d.lens = lens
    look_at(cam, cam_loc, target)
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print('DOUBAO_RENDER', path)


# --- 导出 GLB（未拆解状态）---
for o in bpy.context.view_layer.objects:
    o.select_set(False)
for o in OBJS:
    o.select_set(True)
bpy.context.view_layer.objects.active = OBJS[0]
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', use_selection=True,
                          export_extras=True, export_apply=True, export_cameras=False,
                          export_lights=False, export_yup=True)
print('DOUBAO_GLB', OUT_GLB, os.path.getsize(OUT_GLB))

# --- 渲染 1：整楼（未拆解）---
render_to(os.path.join(OUT_DIR, 'library-assembled.png'), (118, -176, 80), (0, -6, 18), lens=36)

# --- 渲染 2：拆解爆炸图 ---
for o in OBJS:
    o.location = (o.get('ex', 0.0), o.get('ey', 0.0), o.get('ez', 0.0))
bpy.context.view_layer.update()
render_to(os.path.join(OUT_DIR, 'library-exploded.png'), (172, -282, 152), (0, -6, 44), lens=38)

# --- 渲染 3：立面细节（恢复未拆解，镜头贴南立面）---
for o in OBJS:
    o.location = (0.0, 0.0, 0.0)
bpy.context.view_layer.update()
render_to(os.path.join(OUT_DIR, 'library-facade.png'), (74, -112, 9), (36, -47, 16), lens=52)

# --- 渲染 4：室内剖切（掀掉 4 层以上 + 3 层幕墙，看 3 层书架阅览区）---
for o in OBJS:
    c = o.get('cat')
    st = o.get('story', None)
    if c in ('roof', 'parapet', 'equipment', 'skylight'):
        o.hide_render = True
    elif st is not None and int(st) >= 4:
        o.hide_render = True
    elif c in ('glass', 'mullion', 'louver') and st is not None and int(st) >= 3:
        o.hide_render = True
render_to(os.path.join(OUT_DIR, 'library-interior.png'), (46, -120, 52), (-22, 2, 16), lens=40)

# --- 渲染 5：三层书库人视内景（站书架过道里看：两侧书架+书+中庭栏杆/阅览区）---
for lx in (-6.0, -26.0, -46.0):
    pl = bpy.data.lights.new(f'aisle_light_{int(-lx)}', 'POINT')
    pl.energy = 300.0
    pl.color = (1.0, 0.95, 0.86)
    pl.shadow_soft_size = 0.6
    plo = bpy.data.objects.new(pl.name, pl)
    scene.collection.objects.link(plo)
    plo.location = (lx, -2.6, Z(3) + 3.1)
render_to(os.path.join(OUT_DIR, 'library-interior-eye.png'), (5.0, -2.6, Z(3) + 1.65), (-40.0, -2.6, Z(3) + 1.45), lens=22)

print('DOUBAO_DONE', len(OBJS), 'objects')