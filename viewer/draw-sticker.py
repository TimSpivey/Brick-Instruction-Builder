# Turns a sticker drawn as simple shapes into LDraw geometry, with Blender doing the cutting up:
#   blender -b --factory-startup -P viewer/draw-sticker.py -- <drawing.json> <output folder>
#
# The drawing lists shapes from back to front, in the units of its own "size": "poly" is a filled outline, "line" a
# stroke with a width, "taper" a stroke that narrows to its ends. Where shapes overlap the front one wins, so the result is
# one flat layer in which nothing overlaps.
#
# It writes two files. <name>.dat is an ordinary LDraw sticker part. <name>-studio-test.ldr is for BrickLink Studio, which
# skips triangles written in a model file and shows only parts from its library: there each triangle is the library's
# 1-16disc.dat, a lone triangle, stretched into place. (triangle.dat would bring an outline along with every triangle.) Drawings hold LEGO's designs, so they and the results stay out of the repository.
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
flat = [f for f in bm.faces if f.calc_area() < 1e-5]
assert abs(sum(f.calc_area() for f in bm.faces) - area) < 0.02 * area, 'the cut changed the shape'

top, sides = [], []
for f in bm.faces:
    if f in flat:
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

# Counter-clockwise from above is x towards z here, as in the library's own 1-16disc.dat.
part = head(f'{name}.dat', title)
part += [f'3 {c} ' + ' '.join(row(q.x, -THICK, q.y) for q in p) for c, p in top]
part += [f'3 16 ' + ' '.join(row(q.x, 0, q.y) for q in reversed(p)) for _, p in top]
part += [f'4 {c} {row(a.x, 0, a.y)} {row(b.x, 0, b.y)} {row(b.x, -THICK, b.y)} {row(a.x, -THICK, a.y)}' for c, a, b in sides]

# 1-16disc.dat has its corners at (0, 0, 0), (1, 0, 0) and (0.9239, 0, 0.3827).
def triangle(colour, corner, u, v, y):
    w = [(q - 0.9239 * p) / 0.3827 for p, q in zip(u, v)]
    return f'1 {colour} {row(*corner, *(n for k in range(3) for n in (u[k], y[k], w[k])))} 1-16disc.dat'


test, on = f'{name}-studio-test.ldr', art['on']
studio = [f'0 FILE {test}', f'0 {title}, drawn, for BrickLink Studio', f'0 Name: {test}', '0 Author: Brick Instruction Builder',
          f'1 {on["colour"]} 0 0 0 1 0 0 0 1 0 0 0 1 {name}-on-piece.dat', '',
          f'0 FILE {name}-on-piece.dat', *head(f'{name}-on-piece.dat', f'{title} on its piece'),
          f'1 16 0 0 0 1 0 0 0 1 0 0 0 1 {on["part"]}']
for c, (a, b, d) in top:
    u, v = b - a, d - a
    studio.append(triangle(c, (a.x, -THICK, a.y), (u.x, 0, u.y), (v.x, 0, v.y), (0, 1, 0)))
for c, a, b in sides:
    # Two triangles for each side; the middle column only has to point away from the face.
    n = Vector(((b - a).y, -(b - a).x)).normalized()
    for o, u, v in (((a.x, 0, a.y), (b.x - a.x, 0, b.y - a.y), (0, -THICK, 0)), ((b.x, -THICK, b.y), (a.x - b.x, 0, a.y - b.y), (0, THICK, 0))):
        studio.append(triangle(c, o, u, v, (-n.x, 0, -n.y)))

os.makedirs(folder, exist_ok=True)
for file, lines in ((f'{name}.dat', part), (test, studio)):
    with open(os.path.join(folder, file), 'w', encoding='utf8', newline='') as out:
        out.write('\r\n'.join(lines) + '\r\n')
print(f'{title}: {len(top)} triangles on top, {len(sides)} sides, {len(flat)} slivers left out')
