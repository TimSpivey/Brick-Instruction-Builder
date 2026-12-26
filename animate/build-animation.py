# Usage: blender -b --factory-startup -P animate/build-animation.py -- <set> <booklet> <first step> <last step> [--frames folder part/parts] [--join folder out.mp4] [--stills folder] [--photo out.png frame] [--blend out.blend]
# Builds a Blender scene from the step models in models\<set>\<booklet> and animates every step from <first> to <last>.
# What stood before <first> is there from the start. 
# --frames renders a share of the frames as pictures, so several can run at once and a stopped render can go on; --join makes
# the clip from them. It gets a list of landings (.csv) and click sounds (.wav) beside it.
#
# Pieces come in along the way they attach: down onto the studs, whichever way the piece is turned, or along an axle.
# A separate build ("!APART" in the step models) is built beside the model and brought in whole when it is joined.
# The camera takes the booklet's own angle for a step, and leaves it only when the new pieces are hidden from there.
# motions.json holds what the models cannot tell: the way in of a slide, or a full turn around a finished build.
#
# LDraw: 1 unit is 0.4 mm and Y points down. Everything hangs under one empty that turns that into Blender's space,
# where 100 LDraw units are 1.
import bpy, sys, os, re, json, math, random, csv
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
args = sys.argv[sys.argv.index('--') + 1:]
SET, BOOKLET, FIRST, LAST = args[0], args[1], int(args[2]), int(args[3])
def option(name, count=1):
    if name not in args: return None
    i = args.index(name); got = args[i + 1:i + 1 + count]
    return got[0] if count == 1 else got
MOTIONS = json.load(open(os.path.join(ROOT, 'animate', 'motions.json'), encoding='utf8')).get(f'{SET}/{BOOKLET}', {})
FPS = 24
S = 0.01

# ---------- LDraw parts ----------
FOLDERS = [os.path.join(ROOT, *f.split('/')) for f in ('ldraw/parts', 'ldraw/p', 'ldraw-unofficial/parts', 'ldraw-unofficial/p')]
def find(name):
    for f in FOLDERS:
        p = os.path.join(f, *name.replace('\\', '/').split('/'))
        if os.path.exists(p): return p
    raise SystemExit(f'No LDraw file {name}')

def matrix(t):
    x, y, z, a, b, c, d, e, f, g, h, i = map(float, t)
    return Matrix(((a, b, c, x), (d, e, f, y), (g, h, i, z), (0, 0, 0, 1)))

faces_of = {}
def faces(name):
    """The faces of a part file, as (colour, points), counterclockwise from outside where the file says which way they face."""
    name = name.lower().replace('\\', '/')
    if name in faces_of: return faces_of[name]
    out, ccw, invert = [], True, False
    for line in open(find(name), encoding='utf8', errors='replace'):
        t = line.split()
        if not t: continue
        if t[0] == '0':
            if len(t) > 2 and t[1] == 'BFC':
                if 'INVERTNEXT' in t: invert = True
                if 'CW' in t: ccw = False
                if 'CCW' in t: ccw = True
            continue
        if t[0] == '1':
            m = matrix(t[2:14]); flip = invert != (m.determinant() < 0)
            for colour, pts in faces(' '.join(t[14:])):
                pts = [m @ p for p in pts]
                out.append((t[1] if colour == '16' else colour, pts[::-1] if flip else pts))
        elif t[0] in '34':
            n = int(t[0]); v = list(map(float, t[2:2 + n * 3]))
            pts = [Vector(v[i:i + 3]) for i in range(0, n * 3, 3)]
            out.append((t[1], pts if ccw else pts[::-1]))
        invert = False
    faces_of[name] = out
    return out

COLOURS = {}
for line in open(os.path.join(ROOT, 'ldraw', 'LDConfig.ldr'), encoding='utf8', errors='replace'):
    m = re.match(r'0 !COLOUR (\S+)\s+CODE\s+(\d+)\s+VALUE #(\w{6}).*?(?:ALPHA\s+(\d+))?(?:\s|$)', line)
    if m: COLOURS[m[2]] = (m[1], m[3], int(re.search(r'ALPHA\s+(\d+)', line)[1]) if 'ALPHA' in line else 255, 'RUBBER' in line)
def linear(h):
    return [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))]

def material(code):
    name = f'LDraw {code}'
    if name in bpy.data.materials: return bpy.data.materials[name]
    if code.startswith('0x2'): label, value, alpha, rubber = code, code[3:], 255, False
    else: label, value, alpha, rubber = COLOURS.get(code, COLOURS['71'])
    mat = bpy.data.materials.new(name); mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    b = nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*linear(value), 1)
    b.inputs['Roughness'].default_value = .6 if rubber else .22
    b.inputs['IOR'].default_value = 1.54
    if alpha < 255: b.inputs['Transmission Weight'].default_value = 1; b.inputs['Roughness'].default_value = .03
    elif not rubber:
        # Light goes a little way into the plastic
        b.inputs['Subsurface Weight'].default_value = .12
        b.inputs['Subsurface Radius'].default_value = (1, .7, .5); b.inputs['Subsurface Scale'].default_value = .02
    bevel = nodes.new('ShaderNodeBevel'); bevel.samples = 4; bevel.inputs['Radius'].default_value = .005 # 0.2 mm, Cycles only
    links.new(bevel.outputs['Normal'], b.inputs['Normal'])
    return mat

meshes = {}
def mesh(part, colour):
    if (part, colour) in meshes: return meshes[part, colour]
    verts, polys, slots, index, used = [], [], [], {}, []
    for c, pts in faces(part):
        c = colour if c == '16' else c
        if c not in used: used.append(c)
        ids = []
        for p in pts:
            k = (round(p.x, 2), round(p.y, 2), round(p.z, 2))
            if k not in index: index[k] = len(verts); verts.append(k)
            if index[k] not in ids: ids.append(index[k])
        if len(ids) > 2: polys.append(ids); slots.append(used.index(c))
    me = bpy.data.meshes.new(f'{part} {colour}'); me.from_pydata(verts, [], polys); me.validate()
    for c in used: me.materials.append(material(c))
    if len(me.polygons) == len(slots): me.polygons.foreach_set('material_index', slots)
    # A hair smaller than drawn, so that neighbours show the seam that real bricks have
    lo = [min(v[k] for v in verts) for k in range(3)]; hi = [max(v[k] for v in verts) for k in range(3)]
    for v in me.vertices:
        for k in range(3):
            mid = (lo[k] + hi[k]) / 2; v.co[k] = mid + (v.co[k] - mid) * max(.9, 1 - .3 / max(hi[k] - lo[k], .1))
    me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(35)); me.update()
    meshes[part, colour] = me
    return me

# ---------- Step models ----------
class Item:
    """A line of a model: a piece, or a small assembly with items of its own."""
    def __init__(self, colour, at, name, items):
        self.colour, self.at, self.name, self.items, self.obj, self.build = colour, at, name, items, None, None
    def pieces(self, above=Matrix()):
        at = above @ self.at
        if self.items is None: yield self, at
        else:
            for i in self.items: yield from i.pieces(at)
    def key(self): return keys([self])
def keys(items, above=Matrix()):
    return tuple(sorted((p.name, p.colour, *(round(v, 1) + 0. for row in at[:3] for v in row)) for i in items for p, at in i.pieces(above)))

def read(step):
    path = os.path.join(ROOT, 'models', SET, BOOKLET, f'step-{step:03}.ldr')
    sections, current, first = {}, None, None
    for line in open(path, encoding='utf-8-sig'):
        m = re.match(r'0 FILE (.+)', line.strip())
        if m: current = m[1].strip().lower(); sections[current] = []; first = first or current
        elif current is None: current = first = 'main'; sections[current] = [line]
        else: sections[current].append(line)
    def items(name, colour):
        out = []
        for line in sections[name]:
            t = line.split()
            if not t or t[0] != '1': continue
            part, c = ' '.join(t[14:]).lower(), colour if t[1] == '16' else t[1]
            out.append(Item(c, matrix(t[2:14]), part, items(part, c) if part in sections else None))
        return out
    text = ''.join(sections[first])
    apart = re.search(r'0 !APART ([\d ,]+)', text); printed = re.search(r'0 !PRINTED (\S+) (\S+) (\S+)', text)
    return items(first, '16'), [int(n) for n in re.findall(r'\d+', apart[1])] if apart else [], (float(printed[2]), float(printed[3])) if printed else None

# ---------- Scene ----------
scene = bpy.context.scene
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
def empty(name, parent, at=Matrix()):
    o = bpy.data.objects.new(name, None); scene.collection.objects.link(o); o.empty_display_size = 10
    o.parent = parent; o.matrix_local = at; return o
WORLD = Matrix(((S, 0, 0, 0), (0, 0, S, 0), (0, -S, 0, 0), (0, 0, 0, 1)))
root = empty('Model', None, WORLD)

class Build:
    def __init__(self, number): self.number, self.items, self.root, self.steps, self.offset, self.above = number, [], None, [], Vector(), Matrix()

def create(item, parent):
    if item.items is None:
        o = bpy.data.objects.new(item.name, mesh(item.name, item.colour)); scene.collection.objects.link(o)
        o.parent = parent; o.matrix_local = item.at
    else:
        o = empty(item.name, parent, item.at)
        if item.build: item.build.root.parent = o
        else:
            for i in item.items: create(i, o)
    item.obj = o

# First which build every step belongs to and what is new in it, then the objects, then the movement.
plan, waiting, count = [], [], 1
current = Build(1); current.root = empty('Build 1', root)
for step in range(FIRST - 1, LAST + 1):
    if step < 1: continue
    items, apart, printed = read(step)
    joined = None
    if step == FIRST - 1: waiting = []; base = len(apart)
    elif step - 1 in apart:
        waiting.append(current); count += 1; current = Build(count); current.root = empty(f'Build {count}', root)
    elif len(apart) - base < len(waiting): joined = current; current = waiting.pop()
    old, kept, fresh = {}, [], []
    for i in current.items: old.setdefault(i.key(), []).append(i)
    for i in items:
        same = old.get(i.key())
        if same: kept.append(same.pop())
        else: fresh.append(i)
    lost = [i for l in old.values() for i in l]
    if lost: print(f'WARNING step {step}: {len(lost)} pieces of the step before changed place: {[i.name for i in lost]}')
    if joined:
        mine = [i for i in fresh if i.items is not None and keys(i.items) == keys(joined.items)]
        if not mine: raise SystemExit(f'Step {step} does not hold the build that should be joined')
        mine[0].build = joined; joined.above = mine[0].at
    for i in fresh: create(i, current.root)
    current.items = kept + fresh
    if step >= FIRST: plan.append(dict(step=step, build=current, before=list(kept), fresh=fresh, joined=joined, printed=printed)); current.steps.append(step)
print('STEPS', [(p['step'], p['build'].number, [i.name for i in p['fresh']]) for p in plan])

# ---------- Movement ----------
def show(item, frame):
    objs = [p.obj for p, _ in item.pieces() if p.obj]
    for o in objs:
        for f, hidden in ((0, True), (frame, False)):
            o.hide_render = o.hide_viewport = hidden
            o.keyframe_insert('hide_render', frame=f); o.keyframe_insert('hide_viewport', frame=f)

def move(obj, final, stops):
    """stops: (frame, offset, how it leaves that stop)"""
    for frame, offset, way, ease in stops:
        obj.location = final + offset; obj.keyframe_insert('location', frame=frame)
    for curve in obj.animation_data.action.fcurves:
        if curve.data_path != 'location': continue
        for key in curve.keyframe_points:
            for frame, _, way, ease in stops:
                if abs(key.co.x - frame) < .5: key.interpolation = way; key.easing = ease

def axis(at): return at.to_3x3().col[0].normalized()   # an axle lies along its own X; 24316 has its stop at the + end
def threaded(item, axles):
    """The direction to the stop of the axle that runs through this item, and on which side of the axle's middle it sits."""
    ps = [at for _, at in item.pieces()]
    for a in axles:
        d = axis(a); r = item.at.translation - a.translation
        if (r - d * r.dot(d)).length < 11 and all(((at.translation - a.translation) - d * (at.translation - a.translation).dot(d)).length < 11 for at in ps): return d, r.dot(d)
HEADED = ('24316.dat',)
def order(fresh, before):
    """What goes on when. A stopped axle goes through what sits at its head, and what sits at its tail goes on after it."""
    new = [i for i in fresh if i.name in HEADED]
    if not new: return fresh
    d = axis(new[0].at); tail = [i for i in fresh if i.name not in HEADED and (t := threaded(i, [new[0].at])) and t[1] < 0 and fresh.index(i) > 1]
    return [i for i in fresh if i not in new and i not in tail] + new + tail
def approach(item, before, group):
    """The way an item comes from, as a direction in the space of its build."""
    if item.name in HEADED: return axis(item.at)
    axles = [at for b in before for p, at in b.pieces() if p.name in HEADED]
    t = threaded(item, axles)
    if t: return -t[0]
    t = threaded(item, [g.at for g in group if g.name in HEADED]) if before else None
    if t and t[1] > 0 and abs(axis([g for g in group if g.name in HEADED][0].at).dot(Vector((0, -1, 0)))) > .9 and item.name != before[0].name: return t[0]
    return -item.at.to_3x3().col[1].normalized()

IN, SNAP, GAP = 11, 5, 7       # frames: on the way in, the last press, and between two pieces of a step
FAR, HOVER, WAIT = 260, 26, 60  # LDraw units; a small assembly is put together WAIT away from its place
landings = []
def land(frame, item, kind): landings.append(dict(frame=frame, time=round((frame - 1) / FPS, 3), step=p['step'], piece=item.name, kind=kind))
def drop(item, before, group, start, far=FAR):
    land(start + IN + SNAP, item, 'piece' if before else 'first')
    d = approach(item, before, group); show(item, start)
    move(item.obj, item.at.translation, [(start, d * far, 'CUBIC', 'EASE_OUT'), (start + IN, d * HOVER, 'QUAD', 'EASE_IN'), (start + IN + SNAP, Vector(), 'CONSTANT', 'AUTO')])
    return start + IN + SNAP

def points(items, above=Matrix()):
    return [above @ at @ Vector(v.co) for i in items for p, at in i.pieces() for v in mesh(p.name, p.colour).vertices]

# Where a separate build stands while it is made: beside its place, on the side it comes in from.
for p in plan:
    b = p['joined']
    if not b: continue
    m = MOTIONS.get(str(p['step']), {})
    b.offset = Vector(m.get('beside', [150, 0, -60])); b.parent = p['build']
def space(b):
    """From a build's own space to the root, while it stands beside its place."""
    m = Matrix()
    while True:
        m = b.above @ Matrix.Translation(b.offset) @ m
        if not hasattr(b, 'parent'): return m
        b = b.parent

def seen(p, around, up):
    a, e = math.radians(around), math.radians(up)
    to = Vector((math.sin(a) * math.cos(e), -math.sin(e), -math.cos(a) * math.cos(e)))
    if not p['fresh']: return 1  # a step without new pieces
    pts = points(p['fresh']); rnd = random.Random(1); pts = rnd.sample(pts, min(150, len(pts)))
    free = sum(p['tree'].ray_cast(v + to * .6, to)[0] is None for v in pts)
    return free / len(pts)
def tree(items):
    v, f = [], []
    for i in items:
        for q, at in i.pieces():
            me = mesh(q.name, q.colour); n = len(v); v += [at @ x.co for x in me.vertices]; f += [[n + k for k in g.vertices] for g in me.polygons]
    return BVHTree.FromPolygons(v, f)

def frame(pts, turns, up):
    """A shot that keeps these points in the picture from all these angles, as large as fits."""
    rnd = random.Random(1); pts = [WORLD @ v for v in (rnd.sample(pts, 3000) if len(pts) > 3000 else pts)]
    middle = sum((Vector([f(v[k] for v in pts) for k in range(3)]) for f in (min, max)), Vector()) / 2; far = 0
    for turn in turns:
        a, e = math.radians(turn), math.radians(up)
        back = Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))); right = Vector((math.cos(a), math.sin(a), 0)); top = back.cross(right)
        if turns[0] == turns[-1]:
            for way in (right, top): d = [(v - middle).dot(way) for v in pts]; middle += way * (min(d) + max(d)) / 2
        for v in pts: v = v - middle; far = max(far, abs(v.dot(right)) / (TAN * .72) + v.dot(back), abs(v.dot(top)) / (TAN * 9 / 16 * .74) + v.dot(back))
    return dict(aim=WORLD.inverted() @ middle, size=far, turn=turns[0], up=up)
TAN = 18 / 70
shots, now = [], 6
for p in plan:
    b, step, m = p['build'], p['step'], MOTIONS.get(str(p['step']), {})
    around, up = p['printed'] or (-57.5, 35)
    p['tree'] = tree(p['before'] + p['fresh'])
    here = seen(p, around, up)
    options = [(seen(p, around + d, u), -abs(d), d, u) for d in (0, 30, -30, 60, -60, 90, -90, 125, -125, 160) for u in (up, 20)]
    best = max(options, key=lambda o: (o[0] + o[1] / 900))
    swing = best[2] if here < .55 * best[0] else 0
    if swing: up = best[3]
    if 'swing' in m: swing = m['swing']
    print(f'STEP {step}: {here:.0%} of the new pieces shows from the booklet angle' + (f', turning {swing} degrees shows {seen(p, around + swing, up):.0%}' if swing else ''))
    above = space(b)
    # The angle in the space of the whole model: a build can lie turned in it
    a = math.radians(around + swing); to = above.to_3x3() @ Vector((math.sin(a), 0, -math.cos(a)))
    world = math.degrees(math.atan2(to.x, -to.z))
    if shots: world += 360 * round((shots[-1]['turn'] - world) / 360)
    whole = [q for q in plan if q['build'] is b]
    view = points(whole[-1]['before'] + whole[-1]['fresh'], above)
    if m.get('see_both'):
        view = points(p['before'], above) + points(p['joined'].items, space(p['joined']))
    for i in p['fresh']:   # room for a small assembly waiting above its place
        if i.items and not i.build:
            away = above.to_3x3() @ (approach(i, p['before'], p['fresh']) * WAIT); view = view + [v + away for v in points([i], above)]
    span = m.get('orbit', 0); shot = frame(view, [world + span * k / 12 for k in range(13)] if span and not m.get('see_both') else [world], up)
    changed = not shots or abs(shot['turn'] - shots[-1]['turn']) > 5 or (shot['aim'] - shots[-1]['aim']).length > 20 or abs(shot['size'] / shots[-1]['size'] - 1) > .1
    begin = now
    if changed and shots:
        far = abs(shot['turn'] - shots[-1]['turn']); length = int(max(14, min(26, 10 + far / 8)))
        shots.append(dict(shots[-1], frame=now)); now += length; shots.append(dict(shot, frame=now)); now -= 5
    elif not shots: shots.append(dict(shot, frame=0))
    before, group = list(p['before']), order(p['fresh'], p['before'])
    p['start'] = begin
    for item in group:
        if item.build:   # A finished build, brought in from beside the model
            j = item.build; r = j.root; way = Vector(m['from']) if 'from' in m else Vector((0, -1, 0))
            show_at = now + 2
            if m.get('slide'): stops = [(show_at, j.offset, 'CUBIC', 'EASE_IN_OUT'), (show_at + 26, way * 40, 'QUAD', 'EASE_IN'), (show_at + 33, Vector(), 'CONSTANT', 'AUTO')]
            else: stops = [(show_at, j.offset, 'CUBIC', 'EASE_IN_OUT'), (show_at + 15, way * 75, 'CUBIC', 'EASE_IN'), (show_at + 23, Vector(), 'CONSTANT', 'AUTO')]
            r.location = j.offset; move(r, Vector(), stops); now = stops[-1][0]; land(now, item, 'sub-build')
        elif item.items is not None:   # A small assembly, put together just before its place
            d = approach(item, before, group); wait = d * WAIT; done = []; inner = order(item.items, [])
            t = now
            item.obj.location = item.at.translation + wait; ends = t
            for i in inner: ends = drop(i, done, inner, t, 200); t += GAP + (4 if len(inner) > 2 else 0); done.append(i)
            ends += 3
            move(item.obj, item.at.translation, [(0, wait, 'CONSTANT', 'AUTO'), (ends, wait, 'CUBIC', 'EASE_IN'), (ends + 12, Vector(), 'CONSTANT', 'AUTO')]); now = ends + 12; land(now, item, 'sub-build')
        else:
            end = drop(item, before, group, now); now = now + GAP if item is not group[-1] else end
            if item in group[:-1] and group[group.index(item) + 1].name in HEADED: now = end + 2
        before.append(item)
    now += m.get('hold', 7)
    if m.get('see_both'):  # then closer, on the joined model
        shots.append(dict(shot, frame=now)); shot = frame(points(p['before'] + p['fresh'], above), [world + span * k / 12 for k in range(13)], up)
        now += 12; shots.append(dict(shot, frame=now)) if not m.get('orbit') else None
    if m.get('orbit'):
        if not m.get('see_both'): shots.append(dict(shot, frame=now))
        now += m.get('orbit_frames', 34)
        shot = dict(shot, turn=shot['turn'] + m['orbit']); shots.append(dict(shot, frame=now)); now += 6
    p['end'] = now
END = now + 14
scene.frame_start, scene.frame_end, scene.render.fps = 1, END, FPS
print(f'LENGTH {END} frames, {END / FPS:.1f} s')

# ---------- Camera, light, floor ----------
aim = empty('Camera aim', None); aim.rotation_mode = 'XYZ'
cam_data = bpy.data.cameras.new('Camera'); cam = bpy.data.objects.new('Camera', cam_data); scene.collection.objects.link(cam); cam.parent = aim; scene.camera = cam
cam_data.lens = 70; cam_data.clip_end = 500
for s in shots:
    f = max(s['frame'], 0)
    aim.location = WORLD @ s['aim']; aim.rotation_euler = (math.radians(90 - s['up']), 0, math.radians(s['turn']))
    cam.location = (0, 0, s['size'])
    aim.keyframe_insert('location', frame=f); aim.keyframe_insert('rotation_euler', frame=f); cam.keyframe_insert('location', frame=f)
for o in (aim, cam):
    for c in o.animation_data.action.fcurves:
        for k in c.keyframe_points: k.interpolation = 'QUART'; k.easing = 'EASE_IN_OUT'
cam_data.dof.use_dof = bool(option('--photo', 2)); cam_data.dof.focus_object = aim; cam_data.dof.aperture_fstop = 1.2

everything = [i for p in plan if p['build'].number == 1 for i in p['before'] + p['fresh']]
floor = WORLD @ Vector((0, max(v.y for v in points(everything)) if everything else 32, 0))
low = max(v.y for q in plan for v in points(q['before'] + q['fresh'], space(q['build']))); floor = min(floor.z, -low * S)
def plain(name, value, rough=.55):
    mat = bpy.data.materials.new(name); mat.use_nodes = True; b = mat.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*linear(value), 1); b.inputs['Roughness'].default_value = rough; return mat
me = bpy.data.meshes.new('Floor'); me.from_pydata([(-200, -200, floor), (200, -200, floor), (200, 200, floor), (-200, 200, floor)], [], [(0, 1, 2, 3)])
me.materials.append(plain('Floor', 'AEB4BB')); scene.collection.objects.link(bpy.data.objects.new('Floor', me))
w = bpy.data.worlds.new('Room'); scene.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (.78, .86, 1, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .3
# Suns, so that the light is the same wherever a build stands. A wide angle gives the soft shadows of a studio lamp.
for name, where, wide, power, tint in (('Key', (5, -5, 8), 22, 3.4, (1, .95, .88)), ('Fill', (-7, -3, 5), 60, .9, (.85, .92, 1)), ('Rim', (-2, 8, 6), 30, 1.3, (1, 1, 1))):
    l = bpy.data.lights.new(name, 'SUN'); l.angle = math.radians(wide); l.energy = power; l.color = tint; o = bpy.data.objects.new(name, l); scene.collection.objects.link(o)
    o.rotation_euler = (-Vector(where)).to_track_quat('-Z', 'Y').to_euler()

ink = bpy.data.materials.new('Label'); ink.use_nodes = True; n = ink.node_tree.nodes; n.clear()
e = n.new('ShaderNodeEmission'); e.inputs[0].default_value = (.02, .025, .03, 1); ink.node_tree.links.new(e.outputs[0], n.new('ShaderNodeOutputMaterial').inputs[0])
for p in plan:
    c = bpy.data.curves.new(f'Step {p["step"]}', 'FONT'); c.body = str(p['step']); c.size = .045; c.materials.append(ink)
    o = bpy.data.objects.new(c.name, c); scene.collection.objects.link(o); o.parent = cam; o.location = (-.235, .095, -1); o.visible_shadow = False
    for f, hidden in ((0, p is not plan[0]), (p['start'], False), (p['end'], p is not plan[-1])):
        o.hide_render = hidden; o.keyframe_insert('hide_render', frame=f)
    if option('--photo', 2): o.scale = (0, 0, 0)

# ---------- Output ----------
r = scene.render; r.resolution_x, r.resolution_y = 1280, 720
scene.view_settings.view_transform = 'AgX'; scene.view_settings.look = 'AgX - Medium High Contrast'
r.engine = 'BLENDER_EEVEE_NEXT'; scene.eevee.taa_render_samples = 24; scene.eevee.use_shadows = True; scene.eevee.use_raytracing = True
if option('--blend'): bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(option('--blend')))
if option('--stills'):
    r.resolution_percentage = 50
    for p in plan:
        for tag, f in (('a', (p['start'] + p['end']) // 2), ('b', p['end'] - 1)):
            scene.frame_set(f); r.filepath = os.path.join(os.path.abspath(option('--stills')), f'{p["step"]:03}{tag}.png'); bpy.ops.render.render(write_still=True)
    r.resolution_percentage = 100
if option('--frames', 2):
    folder, share = option('--frames', 2); part, parts = map(int, share.split('/'))
    r.use_motion_blur = True; r.motion_blur_shutter = .35; r.use_overwrite = False; r.use_placeholder = False
    scene.frame_start, scene.frame_end = 1 + END * (part - 1) // parts, END * part // parts
    r.image_settings.file_format = 'JPEG'; r.image_settings.quality = 95
    r.filepath = os.path.join(os.path.abspath(folder), '####'); bpy.ops.render.render(animation=True)
if option('--join', 2):
    folder, clip = map(os.path.abspath, option('--join', 2)); name = os.path.splitext(clip)[0]
    missing = [f for f in range(1, END + 1) if not os.path.exists(os.path.join(folder, f'{f:04}.jpg'))]
    if missing: raise SystemExit(f'{len(missing)} frames are not rendered yet, first {missing[0]}')
    landings.sort(key=lambda l: l['frame'])
    with open(name + '-landings.csv', 'w', newline='', encoding='utf8') as f:
        rows = csv.DictWriter(f, ['frame', 'time', 'step', 'piece', 'kind']); rows.writeheader(); rows.writerows(landings)
    sys.path.insert(0, os.path.join(ROOT, 'animate')); import clicks
    clicks.write(landings, END / FPS, name + '-clicks.wav')
    strips = scene.sequence_editor_create().sequences
    pictures = strips.new_image('Frames', os.path.join(folder, '0001.jpg'), 2, 1)
    for f in range(2, END + 1): pictures.elements.append(f'{f:04}.jpg')
    pictures.frame_final_duration = END
    strips.new_sound('Clicks', name + '-clicks.wav', 1, 1)
    scene.view_settings.view_transform = 'Standard'; scene.view_settings.look = 'None'
    r.image_settings.file_format = 'FFMPEG'; r.ffmpeg.format = 'MPEG4'; r.ffmpeg.codec = 'H264'; r.ffmpeg.constant_rate_factor = 'HIGH'; r.ffmpeg.gopsize = 24
    r.ffmpeg.audio_codec = 'AAC'; r.ffmpeg.audio_bitrate = 192
    r.filepath = clip; bpy.ops.render.render(animation=True)
if option('--photo', 2):
    import time
    out, frame = option('--photo', 2); r.engine = 'CYCLES'; c = scene.cycles; c.device = 'GPU'
    prefs = bpy.context.preferences.addons['cycles'].preferences; prefs.compute_device_type = 'OPTIX'; prefs.get_devices()
    for d in prefs.devices: d.use = d.type == 'OPTIX'
    c.samples = 256; c.use_adaptive_sampling = True; c.adaptive_threshold = .02; c.use_denoising = True; c.denoiser = 'OPTIX'; r.use_persistent_data = True
    r.resolution_x, r.resolution_y = 1920, 1080; r.image_settings.file_format = 'PNG'
    for k, f in enumerate((int(frame), int(frame) - 1, int(frame) - 2)):
        scene.frame_set(f); r.filepath = os.path.abspath(out) if not k else os.path.join(bpy.app.tempdir, 't.png')
        t = time.time(); bpy.ops.render.render(write_still=True); print(f'PHOTO frame {f}: {time.time() - t:.1f} s')
