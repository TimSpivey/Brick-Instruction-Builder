# Turns a sticker drawn as simple shapes into LDraw geometry, with Blender doing the cutting up:
#   blender -b --factory-startup -P viewer/draw-sticker.py -- <drawing.json> <output folder>
#
# The drawing lists shapes from back to front, in the units of its own "size": "poly" is a filled outline, "line" a
# stroke with a width, "taper" a stroke that narrows to its ends. Where shapes overlap the front one wins, so the result is
# one flat layer in which nothing overlaps.
#
# "on" says what it goes on: a flat "part" and its "colour", and for the outside of a quarter cylinder like 30987.dat also
# "curve": its radius, how far the sticker's middle is from the middle of the wall ("shift", along the curve) and where its
# top comes ("top"). Such a sticker is cut where the wall's flat faces meet and lies on them; its own middle is the cylinder's axis.
# For a flat sticker that is not on the top of its piece, "at" is its place and turn there, as in an LDraw line.
#
# It writes <name>.dat, an ordinary LDraw sticker part, <name>-real-size.blend to look at in Blender, and <name>.io for
# BrickLink Studio, with the sticker on its piece. Studio skips triangles written in a model file, but an .io file is a zip
# that can carry parts of its own in CustomParts, and those it shows as they are. Drawings hold LEGO's designs, so they and
# the results stay out of the repository.
import bpy, bmesh, json, math, os, sys, zipfile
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


# An outline of its own: corners with the radius each is rounded by.
def cornered(points, n=6):
    out = []
    for i, (x, y, r) in enumerate(points):
        p, a, b = Vector((x, y)), Vector(points[i - 1][:2]), Vector(points[(i + 1) % len(points)][:2])
        u, v = p + (a - p).normalized() * r, p + (b - p).normalized() * r
        k = [j / n for j in range(n + 1)] if r else [0]
        out += [u * (1 - t) ** 2 + p * 2 * t * (1 - t) + v * t * t if r else p for t in k]
    return out


outline = cornered(art['outline']) if 'outline' in art else rounded(art['corner'])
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
curve = art['on'].get('curve')
if curve:
    facet = curve['radius'] * math.pi / 24  # LDraw's fine curves turn 7.5 degrees at a time
    along = lambda p: (p.x - width / 2) * scale + curve['shift']
    for k in range(math.ceil((curve['shift'] - art['width'] / 2) / facet), math.floor((curve['shift'] + art['width'] / 2) / facet) + 1):
        x = (k * facet - curve['shift']) / scale + width / 2
        verts += [Vector((x, -1)), Vector((x, height + 1))]
        edges.append((len(verts) - 2, len(verts) - 1))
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
    middle = sum((points[i] for i in f), Vector((0, 0))) / 3
    c = colour_at(middle)
    if c is not None:
        side = math.floor(along(middle) / facet) + 24 if curve else 0
        bm.faces.new([bv[i] for i in f]).material_index = colours.index(c) + len(colours) * side
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
area = sum(f.calc_area() for f in bm.faces)
bmesh.ops.dissolve_limit(bm, angle_limit=0.02, verts=bm.verts[:], edges=bm.edges[:], delimit={'MATERIAL'})
bmesh.ops.triangulate(bm, faces=bm.faces[:])
slivers = [f for f in bm.faces if f.calc_area() < 1e-4]
assert abs(sum(f.calc_area() for f in bm.faces) - area) < 0.02 * area, 'the cut changed the shape'

top, sides = [], []
for f in bm.faces:
    if f in slivers:
        continue
    p = [v.co.xy for v in f.verts]
    if (p[1] - p[0]).cross(p[2] - p[0]) < 0:
        p.reverse()
    top.append((colours[f.material_index % len(colours)], p))
    for e in f.edges:
        if len(e.link_faces) == 1:
            a, b = (v.co.xy for v in e.verts)
            if (b - a).cross(f.calc_center_median().xy - a) < 0:
                a, b = b, a
            sides.append((colours[f.material_index % len(colours)], a, b))

num = lambda v: f'{v:.4f}'.rstrip('0').rstrip('.').replace('-0', '0') if abs(v) < 5e-5 else f'{v:.4f}'.rstrip('0').rstrip('.')
row = lambda *v: ' '.join(num(x) for x in v)
title, name = art['title'], art['name']
head = lambda file, text: [f'0 {text}', f'0 Name: {file}', '0 Author: Brick Instruction Builder', '0 !LDRAW_ORG Unofficial_Part', '0 BFC CERTIFY CCW', '']

# Where a point of the sticker comes, "up" from its underside.
def at(q, up, face):
    if not curve:
        return q.x, -up, q.y
    x, r = q.x + curve['shift'], curve['radius'] + up
    k = min(max(math.floor(face / facet), -6), 5)
    a, b = (Vector((math.cos(t), math.sin(t))) * r for t in (math.pi / 4 - n * math.pi / 24 for n in (k, k + 1)))
    p = a.lerp(b, x / facet - k)
    return p.x, height * scale / 2 - q.y, -p.y


# Counter-clockwise from above is x towards z here, as in the library's own rect.dat.
def corners(points, up):
    face = sum(q.x for q in points) / len(points) + curve['shift'] if curve else 0
    return [at(q, u, face) for q, u in zip(points, up)]


part = head(f'{name}.dat', title)
solid = [(c, corners(p, [THICK] * 3)) for c, p in top] + [(16, corners(p[::-1], [0] * 3)) for _, p in top]
solid += [(c, corners([a, b, b, a], [0, 0, THICK, THICK])) for c, a, b in sides]
part += [f'{len(p)} {c} ' + ' '.join(row(*q) for q in p) for c, p in solid]

on = art['on']
model = '\ufeff' + '\r\n'.join([f'0 FILE {name}', '0 Untitled Model', f'0 Name:  {name}', '0 Author:  ', '0 CustomBrick',
                                 *(f'1 {colour} {place} {file}' for colour, file, place in ((on['colour'], on['part'], '0 0 0 1 0 0 0 1 0 0 0 1'), (on['colour'], f'{name}.dat', on.get('at', f'0 {curve["top"] if curve else 0} 0 1 0 0 0 1 0 0 0 1')))), '0 STEP', '0 NOFILE', ''])

os.makedirs(folder, exist_ok=True)
text = '\r\n'.join(part) + '\r\n'
with open(os.path.join(folder, f'{name}.dat'), 'w', encoding='utf8', newline='') as out:
    out.write(text)
# Studio 2.26 opened a file packed like this. The part is in both places because it is not known which one Studio reads.
with zipfile.ZipFile(os.path.join(folder, f'{name}.io'), 'w', zipfile.ZIP_DEFLATED) as pack:
    for file, content in (('model.ldr', model), ('model2.ldr', model), (f'CustomParts/parts/{name}.dat', text), (f'CustomParts/{name}.dat', text),
                          ('errorPartList.err', '[]'), ('.info', json.dumps({'version': '2.25.11_3', 'total_parts': 2, 'parts_db_version': 200}))):
        pack.writestr(file, content)
print(f'{title}: {len(top)} triangles on top, {len(sides)} sides, {len(slivers)} slivers left out')

# The same sticker as a Blender file to look at: the finished sign on a plain block, and below it the shapes it was drawn
# from, one object each, before the overlaps were cut away.
# Real size: an LDraw unit is 0.4 mm, and the scene counts in millimetres.
SIZE = 0.4
RGB = {}
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'ldraw', 'LDConfig.ldr'), encoding='utf8') as config:
    for words in (l.split() for l in config if l.startswith('0 !COLOUR')):
        RGB[int(words[words.index('CODE') + 1])] = words[words.index('VALUE') + 1].lstrip('#')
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
if curve:
    bent = add(f'{name} on its wall', [(c, [(x, z, -y) for x, y, z in p]) for c, p in solid if c != 16], group('Bent to the wall'))
    bent.location, bent.rotation_euler = ((art['width'] + 10) * SIZE, 0, 0), (math.pi / 2, 0, 0)
drawn, down = group('Shapes it was drawn from'), Vector((0, -height * scale - 9))
for i, (c, poly) in enumerate(layers):
    pts = [place(p) + down for p in poly]
    if sum(a.cross(b) for a, b in zip(pts, pts[1:] + pts[:1])) < 0:
        pts.reverse()
    add(f'{i:02d} shape', [(c, [(*q, 0.05 + 0.02 * i) for q in pts])], drawn)

middle = Vector((0, down.y / 2 * SIZE, 0))
camera = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera'))
camera.data.type, camera.data.ortho_scale = 'ORTHO', max(art['width'], height * scale * 3.4) * SIZE * 1.15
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
