"""
华中农业大学 · 轻量精模试点（Blender / bpy 脚本）
=====================================================
从 423 栋里随机抽 6 栋中等体量建筑，只保留「外观层」构件（玻璃带 + 层间墙带 + 女儿墙 + 屋面板 + 屋面设备），
按材质全局合并成 6 个 mesh，并开启 Draco 压缩导出，目标是压进 ~100KB 以内、draw call 个位数。
输入：E:\\zlk-build\\models\\campus-buildings.json
输出：E:\\zlk-build\\models\\campus-lite.glb
"""
import bpy, json, math, os
from mathutils.geometry import tessellate_polygon

IN_PATH = r'E:\zlk-build\models\campus-buildings.json'
OUT_GLB = r'E:\zlk-build\models\campus-lite.glb'
PICK = {265, 311, 381, 403, 308, 318}     # 固定随机种子 20261222 从 423 栋里抽的 6 栋
H = 3.9

with open(IN_PATH, 'r', encoding='utf-8') as f:
    BLD = [b for b in json.load(f)['buildings'] if b['idx'] in PICK]
assert len(BLD) == len(PICK), f'picked {len(BLD)}'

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
    'glass': mat('glass_curtain', (0.05, 0.15, 0.23), 0.45, 0.14),
    'roof': mat('roof_deck', (0.30, 0.33, 0.38), 0.05, 0.8),
    'parapet': mat('roof_parapet', (0.90, 0.91, 0.92), 0.0, 0.6),
    'equipment': mat('roof_equip', (0.52, 0.55, 0.61), 0.2, 0.5),
    'wall0': mat('wall_cream', (0.88, 0.86, 0.82), 0.0, 0.7),
    'wall1': mat('wall_sand', (0.80, 0.76, 0.68), 0.0, 0.75),
    'wall2': mat('wall_brick', (0.64, 0.45, 0.36), 0.0, 0.8),
    'wall3': mat('wall_grayblue', (0.72, 0.74, 0.78), 0.0, 0.6),
}
WALL_FOR = [0, 1, 3, 0]

COLL = bpy.data.collections.new('CAMPUS_LITE')
bpy.context.scene.collection.children.link(COLL)


class MB:
    def __init__(self):
        self.v = []
        self.f = []

    def prism(self, ring, z0, z1):
        n = len(ring)
        tris = tessellate_polygon([[__import__('mathutils').Vector((x, y, 0.0)) for x, y in ring]])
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

    def box(self, x0, x1, y0, y1, z0, z1):
        self.prism4([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], z0, z1)


def ebox(mb, e, t0, t1, o0, o1, z0, z1):
    ax, ay, ux, uy, nx, ny = e['ax'], e['ay'], e['ux'], e['uy'], e['nx'], e['ny']
    mb.prism4([(ax + ux * t + nx * o, ay + uy * t + ny * o) for t, o in ((t0, o0), (t1, o0), (t1, o1), (t0, o1))], z0, z1)


BUCKETS = {}


def bk(key):
    if key not in BUCKETS:
        BUCKETS[key] = MB()
    return BUCKETS[key]


BOXES = 0
for b in BLD:
    ring = [(float(x), float(y)) for x, y in b['ring']]
    N = int(b['floors'])
    kind, tone = int(b['kind']), int(b['tone'])
    area = float(b['areaM2'])
    wk = f'wall{WALL_FOR[tone % 4] if kind != 2 else [2, 1, 0, 3][tone % 4]}'
    EDGES = []
    for i in range(len(ring)):
        a, c = ring[i], ring[(i + 1) % len(ring)]
        dx, dy = c[0] - a[0], c[1] - a[1]
        L = math.hypot(dx, dy)
        if L < 0.5:
            continue
        ux, uy = dx / L, dy / L
        EDGES.append({'ax': a[0], 'ay': a[1], 'ux': ux, 'uy': uy, 'nx': uy, 'ny': -ux, 'L': L})
    gx = sum(p[0] for p in ring) / len(ring)
    gy = sum(p[1] for p in ring) / len(ring)
    # 屋面 + 女儿墙 + 屋面设备
    bk('roof').prism(ring, N * H - 0.30, N * H); BOXES += 1
    for e in EDGES:
        ebox(bk('parapet'), e, 0.0, e['L'], -0.30, 0.0, N * H, N * H + 1.0); BOXES += 1
    if area >= 150:
        bk('equipment').box(gx - 1.6, gx + 1.6, gy - 0.9, gy + 0.9, N * H + 0.45, N * H + 2.0); BOXES += 1
    # 每层：层间墙带 + 玻璃带
    for k in range(N):
        zb, zt = k * H, (k + 1) * H
        ms, mg = bk(wk), bk('glass')
        for e in EDGES:
            L = e['L']
            ebox(ms, e, 0.0, L, -0.50, -0.10, zb, zb + 0.85); BOXES += 1
            ebox(mg, e, 0.0, L, -0.28, -0.22, zb + 0.85, zt - 0.08); BOXES += 1

OBJS = []
for key, mb in sorted(BUCKETS.items()):
    name = f'lite_{key}'
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(mb.v, [], mb.f)
    mesh.validate()
    mesh.update()
    mesh.materials.append(M[key])
    obj = bpy.data.objects.new(name, mesh)
    COLL.objects.link(obj)
    obj['cat'] = key
    OBJS.append(obj)
print(f'DOUBAO_LITE buildings={len(BLD)} boxes={BOXES} objects={len(OBJS)}')

scene = bpy.context.scene
for o in scene.objects:
    try:
        o.select_set(False)
    except Exception:
        pass
for o in OBJS:
    o.select_set(True)
bpy.context.view_layer.objects.active = OBJS[0]

# 先导未压缩，再导 Draco 压缩
raw = OUT_GLB.replace('.glb', '-raw.glb')
bpy.ops.export_scene.gltf(filepath=raw, export_format='GLB', use_selection=True, export_extras=True,
                          export_apply=True, export_cameras=False, export_lights=False, export_yup=True)
print('DOUBAO_LITE raw', raw, os.path.getsize(raw))
try:
    bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', use_selection=True, export_extras=True,
                              export_apply=True, export_cameras=False, export_lights=False, export_yup=True,
                              export_draco_mesh_compression_enable=True,
                              export_draco_mesh_compression_level=7,
                              export_draco_position_quantization=14,
                              export_draco_normal_quantization=10,
                              export_draco_texcoord_quantization=12,
                              export_draco_generic_quantization=12)
    print('DOUBAO_LITE draco', OUT_GLB, os.path.getsize(OUT_GLB))
except Exception as ex:
    print('DOUBAO_LITE draco_fail', repr(ex))
print('DOUBAO_DONE')