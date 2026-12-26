# Turns a sticker drawn as simple shapes into LDraw geometry, with Blender doing the cutting up:
#   blender -b --factory-startup -P viewer/draw-sticker.py -- <drawing.json> <output folder>
#
# The drawing lists shapes from back to front, in the units of its own "size": "poly" is a filled outline, "line" a
# stroke with a width, "taper" a stroke that narrows to its ends. Where shapes overlap the front one wins, so the result is
# one flat layer in which nothing overlaps.
#
# It writes <name>.dat, an ordinary LDraw sticker part, <name>-real-size.blend to look at in Blender, and <name>-studio-test.ldr for
# BrickLink Studio. Studio skips triangles written in a model file and shows only parts from its library; it turns and
# stretches those but drops any slant, and it swaps shapes that belong to a circle, down to the lone triangles, for finer
# curved ones. What does come through whole is slopetexnull.dat, a plain square without an outline. So there the sticker is
# built from rectangles: strokes as they were drawn, anything else in thin strips, each colour change a little higher than
# the one before. Drawings hold LEGO's designs, so they and the results stay out of the repository.
import bpy, bmesh, json, math, os, sys
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

source, folder = sys.argv[sys.argv.index('--') + 1:][:2]
art = json.load(open(source, encoding='utf8'))
width, height = art['size']
scale = art['width'] / width
THICK = 0.25


def stroke(points, w, taper=False):
    pts = [Vector(p) for p in points]
    left, right = [], []
    for i, p in enumerate(pts):
        before = (p - pts[i - 1]).normalized() if i else None
        after = (pts[i + 1] - p).normalized() if i + 1 < len(pts) else None
        along = ((before or after) + (after or before)).normalized()
        across = Vector((-along.y, along.x))
        d = after or before
        half = w / 2 / max(0.5, across.dot(Vector((-d.y, d.x))))
        if taper and i in (0, len(pts) - 1):
            half *= 0.3
        left.append(p + across * half)
        right.append(p - across * half)
    return left + right[::-1]


def rounded(r, n=5):
    out = []
    for cx, cy, start in ((width - r, height - r, 0), (r, height - r, 90), (r, r, 180), (width - r, r, 270)):
        for i in range(n + 1):
            a = math.radians(start + 90 * i / n)
            out.append(Vector((cx + r * math.cos(a), cy + r * math.sin(a))))
    return out


def inside(p, poly):
    hit = False
    for a, b in zip(poly, poly[1:] + poly[:1]):
        if (a.y > p.y) != (b.y > p.y) and p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x:
            hit = not hit
    return hit


outline = rounded(art['corner'])
layers = [(art['colour'], outline)]
for s in art['shapes']:
    kind = next(k for k in ('poly', 'line', 'taper') if k in s)
    pts = s[kind]
    layers.append((s['colour'], [Vector(p) for p in pts] if kind == 'poly' else stroke(pts, s['w'], kind == 'taper')))

verts, edges = [], []
for _, poly in layers:
    n = len(verts)
    verts += poly
    edges += [(n + i, n + (i + 1) % len(poly)) for i in range(len(poly))]
points, _, faces, *_ = delaunay_2d_cdt(verts, edges, [], 0, 1e-4)


def colour_at(p):
    return next((c for c, poly in reversed(layers) if inside(p, poly)), None) if inside(p, outline) else None


# Drawing units become LDraw units here: x to the right, z away from the reader, seen from above.
def place(p):
    return Vector(((p.x - width / 2) * scale, (height / 2 - p.y) * scale))


colours = sorted({c for c, _ in layers})
bm = bmesh.new()
bv = [bm.verts.new((*place(p), 0)) for p in points]
for f in faces:
    c = colour_at(sum((points[i] for i in f), Vector((0, 0))) / 3)
    if c is not None:
        bm.faces.new([bv[i] for i in f]).material_index = colours.index(c)
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
area = sum(f.calc_area() for f in bm.faces)
bmesh.ops.dissolve_limit(bm, angle_limit=0.02, verts=bm.verts[:], edges=bm.edges[:], delimit={'MATERIAL'})
bmesh.ops.triangulate(bm, faces=bm.faces[:])
slivers = [f for f in bm.faces if f.calc_area() < 1e-5]
assert abs(sum(f.calc_area() for f in bm.faces) - area) < 0.02 * area, 'the cut changed the shape'

top, sides = [], []
for f in bm.faces:
    if f in slivers:
        continue
    p = [v.co.xy for v in f.verts]
    if (p[1] - p[0]).cross(p[2] - p[0]) < 0:
        p.reverse()
    top.append((colours[f.material_index], p))
    for e in f.edges:
        if len(e.link_faces) == 1:
            a, b = (v.co.xy for v in e.verts)
            if (b - a).cross(f.calc_center_median().xy - a) < 0:
                a, b = b, a
            sides.append((colours[f.material_index], a, b))

num = lambda v: f'{v:.4f}'.rstrip('0').rstrip('.').replace('-0', '0') if abs(v) < 5e-5 else f'{v:.4f}'.rstrip('0').rstrip('.')
row = lambda *v: ' '.join(num(x) for x in v)
title, name = art['title'], art['name']
head = lambda file, text: [f'0 {text}', f'0 Name: {file}', '0 Author: Brick Instruction Builder', '0 !LDRAW_ORG Unofficial_Part', '0 BFC CERTIFY CCW', '']

# Counter-clockwise from above is x towards z here, as in the library's own rect.dat.
part = head(f'{name}.dat', title)
part += [f'3 {c} ' + ' '.join(row(q.x, -THICK, q.y) for q in p) for c, p in top]
part += [f'3 16 ' + ' '.join(row(q.x, 0, q.y) for q in reversed(p)) for _, p in top]
part += [f'4 {c} {row(a.x, 0, a.y)} {row(b.x, 0, b.y)} {row(b.x, -THICK, b.y)} {row(a.x, -THICK, a.y)}' for c, a, b in sides]

def rectangle(colour, middle, along, across, up):
    """along and across run from the middle to the edges; up is the way it faces"""
    if up.dot(across.cross(along)) > 0:
        across = -across
    numbers = (*middle, *(v[k] for k in range(3) for v in (along, -up, across)))
    return f'1 {colour} ' + ' '.join(f'{v:.6f}'.rstrip('0').rstrip('.') for v in numbers) + ' slopetexnull.dat'


def flat(colour, middle, along, across, level):
    m = place(middle)
    return rectangle(colour, Vector((m.x, -level, m.y)), Vector((along.x, 0, -along.y)) * scale, Vector((across.x, 0, -across.y)) * scale, Vector((0, -1, 0)))


def bar(colour, a, b, w, level):
    along = (b - a) / 2
    return flat(colour, (a + b) / 2, along, Vector((-along.y, along.x)).normalized() * (w / 2), level)


def crossings(poly, y):
    xs = sorted(a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y) for a, b in zip(poly, poly[1:] + poly[:1]) if (a.y > y) != (b.y > y))
    return list(zip(xs[::2], xs[1::2]))


# Level strips of a shape, kept inside the sticker's outline. Neighbours that come out alike become one.
def strips(colour, poly, level, step=0.5):
    out, open_ = [], []
    low, high = max(0, min(p.y for p in poly)), min(height, max(p.y for p in poly))
    count = max(1, math.ceil((high - low) / step))
    tall = (high - low) / count
    for i in range(count + 1):
        y, now = low + tall * i, []
        if i < count:
            for x0, x1 in crossings(poly, y + tall / 2):
                for e0, e1 in crossings(outline, y + tall / 2):
                    if min(x1, e1) - max(x0, e0) > 0.05:
                        now.append((max(x0, e0), min(x1, e1)))
        kept = []
        for run in open_:
            same = next((n for n in now if abs(n[0] - run[0]) < 0.15 and abs(n[1] - run[1]) < 0.15), None)
            if same:
                now.remove(same)
                kept.append(run)
            else:
                x0, x1, start = run
                out.append(flat(colour, Vector(((x0 + x1) / 2, (start + y) / 2)), Vector(((x1 - x0) / 2, 0)), Vector((0, (y - start) / 2 + 0.05)), level))
        open_ = kept + [(x0, x1, y) for x0, x1 in now]
    return out


# A stroke is one rectangle for each stretch, drawn out at the bends until the outer edges meet.
def bars(colour, points, w, level, taper):
    pts, out = [Vector(p) for p in points], []
    if taper:
        length = sum((b - a).length for a, b in zip(pts, pts[1:]))
        done = 0
        for a, b in zip(pts, pts[1:]):
            n = max(2, round((b - a).length / 2))
            for i in range(n):
                p, q = a.lerp(b, i / n), a.lerp(b, (i + 1) / n)
                t = (done + (b - a).length * (i + 0.5) / n) / length
                over = (q - p).normalized() * 0.15
                out.append(bar(colour, p - over, q + over, w * min(1, 0.3 + 2.8 * min(t, 1 - t)), level))
            done += (b - a).length
        return out
    ways = [(b - a).normalized() for a, b in zip(pts, pts[1:])]
    reach = [0] + [w / 2 * math.tan(a.angle(b) / 2) for a, b in zip(ways, ways[1:])] + [0]
    if any(a.angle(b) > math.radians(89) for a, b in zip(ways, ways[1:])):
        return None
    return [bar(colour, a - v * reach[i], b + v * reach[i + 1], w, level) for i, (a, b, v) in enumerate(zip(pts, pts[1:], ways))]


test, on = f'{name}-studio-test.ldr', art['on']
studio = [f'0 FILE {test}', f'0 {title}, drawn, for BrickLink Studio', f'0 Name: {test}', '0 Author: Brick Instruction Builder',
          f'1 {on["colour"]} 0 0 0 1 0 0 0 1 0 0 0 1 {name}-on-piece.dat', '',
          f'0 FILE {name}-on-piece.dat', *head(f'{name}-on-piece.dat', f'{title} on its piece'),
          f'1 16 0 0 0 1 0 0 0 1 0 0 0 1 {on["part"]}']
level = THICK
studio += strips(art['colour'], outline, level)
for i, s in enumerate(art['shapes']):
    if s['colour'] != (art['shapes'][i - 1]['colour'] if i else art['colour']):
        level += 0.04
    made = None if 'poly' in s else bars(s['colour'], s.get('line') or s['taper'], s['w'], level, 'taper' in s)
    studio += made or strips(s['colour'], layers[i + 1][1], level)
for c, a, b in sides:
    a, b = Vector((a.x, 0, a.y)), Vector((b.x, 0, b.y))
    studio.append(rectangle(c, (a + b) / 2 + Vector((0, -level / 2, 0)), (b - a) / 2, Vector((0, level / 2, 0)), Vector((b.z - a.z, 0, a.x - b.x)).normalized()))

os.makedirs(folder, exist_ok=True)
for file, lines in ((f'{name}.dat', part), (test, studio)):
    with open(os.path.join(folder, file), 'w', encoding='utf8', newline='') as out:
        out.write('\r\n'.join(lines) + '\r\n')
print(f'{title}: {len(top)} triangles on top, {len(sides)} sides, {len(slivers)} slivers left out')

# The same sticker as a Blender file to look at: the finished sign on a plain block, and below it the shapes it was drawn
# from, one object each, before the overlaps were cut away.
# Real size: an LDraw unit is 0.4 mm, and the scene counts in millimetres.
SIZE = 0.4
RGB = {0: '05131D', 4: 'C91A09', 19: 'E4CD9E'}
for old in list(bpy.data.objects):
    bpy.data.objects.remove(old)
stage = bpy.data.collections[0]


def material(c):
    m = bpy.data.materials.get(f'LDraw {c}')
    if not m:
        m = bpy.data.materials.new(f'LDraw {c}')
        srgb = [int(RGB.get(c, '9BA19D')[i:i + 2], 16) / 255 for i in (0, 2, 4)]
        m.diffuse_color = (*((v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in srgb), 1)
        m.use_nodes = True
        m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = m.diffuse_color
        m.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.6
    return m


def add(label, faces, group):
    """faces: (colour, corners in LDraw units with the height last)"""
    used, mesh, index, corners, polys = sorted({c for c, _ in faces}), bpy.data.meshes.new(label), {}, [], []
    for _, f in faces:
        for q in f:
            if index.setdefault(tuple(q), len(index)) == len(corners):
                corners.append([v * SIZE for v in q])
        polys.append([index[tuple(q)] for q in f])
    mesh.from_pydata(corners, [], polys)
    for c in used:
        mesh.materials.append(material(c))
    for poly, (c, _) in zip(mesh.polygons, faces):
        poly.material_index = used.index(c)
    thing = bpy.data.objects.new(label, mesh)
    group.objects.link(thing)
    return thing


def group(label):
    made = bpy.data.collections.new(label)
    bpy.context.scene.collection.children.link(made)
    return made


sign = group('Finished sticker')
add(name, [(c, [(*q, THICK) for q in p]) for c, p in top] + [(c, [(*a, 0), (*b, 0), (*b, THICK), (*a, THICK)]) for c, a, b in sides], sign)
w, h = art['width'] / 2 + 1.84, height * scale / 2 + 0.41
low, high = [(-w, -h), (w, -h), (w, h), (-w, h)], []
add('Block under it', [(on['colour'], [(*q, -0.02) for q in low]), (on['colour'], [(*q, -8) for q in reversed(low)])]
    + [(on['colour'], [(*a, -8), (*b, -8), (*b, -0.02), (*a, -0.02)]) for a, b in zip(low, low[1:] + low[:1])], sign)
for thing in sign.objects:
    thing.location.z = 8 * SIZE
drawn, down = group('Shapes it was drawn from'), Vector((0, -height * scale - 9))
for i, (c, poly) in enumerate(layers):
    pts = [place(p) + down for p in poly]
    if sum(a.cross(b) for a, b in zip(pts, pts[1:] + pts[:1])) < 0:
        pts.reverse()
    add(f'{i:02d} shape', [(c, [(*q, 0.05 + 0.02 * i) for q in pts])], drawn)

middle = Vector((0, down.y / 2 * SIZE, 0))
camera = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera'))
camera.data.type, camera.data.ortho_scale = 'ORTHO', art['width'] * SIZE * 1.15
camera.location = middle + Vector((0, -30, 80))
camera.rotation_euler = (middle - camera.location).to_track_quat('-Z', 'Y').to_euler()
sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
sun.data.energy, sun.rotation_euler = 3, (0.5, 0.3, 0)
sun.location = (0, 0, 60)
for o in (camera, sun):
    bpy.context.scene.collection.objects.link(o)
bpy.data.collections.remove(stage)
scene = bpy.context.scene
scene.camera = camera
sun.hide_set(True)
scene.unit_settings.system, scene.unit_settings.scale_length, scene.unit_settings.length_unit = 'METRIC', 0.001, 'MILLIMETERS'
scene.render.resolution_x, scene.render.resolution_y = 1600, 1000
scene.view_settings.view_transform = 'Standard'
for screen in bpy.data.screens:
    for space in (s for a in screen.areas for s in a.spaces if s.type == 'VIEW_3D'):
        space.shading.type, space.shading.color_type = 'SOLID', 'MATERIAL'
        space.overlay.show_floor = space.overlay.show_axis_x = space.overlay.show_axis_y = True
        space.clip_start, space.clip_end = 0.1, 1000
        space.region_3d.view_perspective = 'CAMERA'
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(os.path.join(folder, f'{name}-real-size.blend')), compress=True)
