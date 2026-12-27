# Usage: blender -b <last booklet>.blend --factory-startup -P animate/tour.py -- <out.blend> [--stills folder [seconds,...]]
# A camera tour of the finished Luna Lovegood's house (76467), from the scene that build-animation.py --real --blend saved.
# Nothing is built any more: the camera goes from feature to feature, and a few things move, as they do in the set: the kitchen
# furniture comes out, and the knob slides the four pictures of the Deathly Hallows past the light, which throws them on the wall.
# The .blend is rendered with render-frames.py. Beside it: <out>.json with the length and the moments for click sounds.
# <out folder>\quibbler.png and strip.png come from tour-pictures.mjs.
#
# House: the rooms open to +x, the front door is at -y, the painted wall at -x. 100 LDraw units are 1.
import bpy, sys, os, json, math
from mathutils import Matrix, Vector
args = sys.argv[sys.argv.index('--') + 1:]; OUT = os.path.abspath(args[0]); HERE = os.path.dirname(OUT)
FPS = 30; scene = bpy.context.scene; D = bpy.data; scene.frame_set(scene.frame_end)

# ---------- Freeze the finished house ----------
still = [(o, o.matrix_basis.copy(), o.hide_render) for o in D.objects]
for o, at, hidden in still:
    o.animation_data_clear()
    if o.data and getattr(o.data, 'animation_data', None): o.data.animation_data_clear()
    if o.rotation_mode != 'QUATERNION': o.rotation_mode = 'QUATERNION'
    o.matrix_basis = at; o.hide_render = o.hide_viewport = hidden
bpy.context.view_layer.update()
def under(o):
    while o: yield o.name; o = o.parent
def pieces(*names): return [o for o in D.objects if o.type == 'MESH' and any(n in names for n in under(o))]
def middle(o): return sum((o.matrix_world @ Vector(v) for v in o.bound_box), Vector()) / 8

# ---------- Moving things ----------
def ease(u): u = min(1, max(0, u)); return u * u * u * (u * (6 * u - 15) + 10)
def between(t, a, b): return ease((t - a) / (b - a))
def group(name, objects, at):
    """An empty in world space at <at> that carries these objects."""
    e = D.objects.new(name, None); scene.collection.objects.link(e); e.location = at; e.rotation_mode = 'XYZ'; bpy.context.view_layer.update()
    for o in objects:
        w = o.matrix_world.copy(); o.parent = e; o.matrix_parent_inverse = Matrix.Translation(-Vector(at)); o.matrix_basis = w
    return e
def animate(thing, path, value, first, last):
    """value(seconds) at every frame from first to last (seconds)."""
    for f in range(round(first * FPS) + 1, round(last * FPS) + 2):
        v = value((f - 1) / FPS); setattr(thing, path, v); thing.keyframe_insert(path, frame=f)

# Moments, in seconds
FURNITURE, DIM, LIGHT, TURNS, UP, EVENING, END = 38.6, 41.2, 42.6, (45.2, 48.2, 51.2), 54.2, 84, 100
clicks = [LIGHT]

table = pieces('6619357-step-118-assembly.ldr'); chairs = [pieces('6619357-step-117-assembly.ldr'), pieces('6619357-step-117-assembly-2.ldr')]
for k, things in enumerate((table, *chairs)):
    home = middle(things[0]); e = group(f'Furniture {k}', things, home); a = FURNITURE + (0, .5, .75)[k]; clicks.append(a + .05)
    target = (Vector((.7, 2.2)), Vector((.4, 1.6)), Vector((.4, 2.8)))[k]; goal = (Vector((1.85, 1.05)), Vector((1.8, .45)), Vector((1.8, 1.65)))[k] - target
    def way(t, a=a, home=home, goal=goal):
        if t > UP + 6: return home   # put back while nobody looks
        out, side = between(t, a + .15, a + 1.5), between(t, a + 1.0, a + 1.9)
        return home + Vector((goal.x * out, goal.y * side, .12 * between(t, a, a + .25) * (1 - side) - 1.13 * between(t, a + 1.15, a + 2)))
    animate(e, 'location', way, 0, UP + 7)

BEAM, STEP = 2.2, .4   # where the light goes, and from one picture to the next
strip = pieces('6619357-step-081-assembly.ldr'); first = BEAM - next(middle(o).y for o in strip if o.name.startswith('hallows'))
def slide(t): return first + STEP * sum(between(t, a, a + .9) for a in TURNS)
e = group('Slides', strip, (0, 0, 0)); animate(e, 'location', lambda t: Vector((0, slide(t), 0)), 0, UP)
def piece(name): return D.objects[name]
e = group('Knob', [piece(n) for n in ('14769.dat', '92947.dat', '24316.dat', '6589.dat')], (.8, 2.6, .3)); animate(e, 'rotation_euler', lambda t: (slide(t) / .15, 0, 0), 0, UP)
e = group('Pinion', [piece(n) for n in ('24316.dat.001', '6589.dat.001', '32270.dat')], (.4, 2.6, .5)); animate(e, 'rotation_euler', lambda t: (0, 0, -slide(t) / .15), 0, UP)
e = group('Press wheel', [piece('16091.dat')], middle(piece('16091.dat'))); animate(e, 'rotation_euler', lambda t: (-2 * math.pi * 1.5 * between(t, UP + .6, UP + 5.5), 0, 0), UP, UP + 6)
kite = pieces('6619359-step-015-assembly.ldr', '6619359-step-015-assembly-2.ldr'); e = group('Kite', kite, (0, .15, 4.75))
animate(e, 'rotation_euler', lambda t: (math.radians(1.6 * math.sin(t * 2.3) + .8 * math.sin(t * 3.7)), math.radians(1.2 * math.sin(t * 1.7)), math.radians(2.4 * math.sin(t * 1.3))), 0, END)

# ---------- The Quibbler on the press ----------
def picture_material(name, file):
    m = D.materials.new(name); m.use_nodes = True; n = m.node_tree.nodes; b = n['Principled BSDF']; b.inputs['Roughness'].default_value = .25
    i = n.new('ShaderNodeTexImage'); i.image = D.images.load(os.path.join(HERE, file)); i.image.pack(); m.node_tree.links.new(i.outputs['Color'], b.inputs['Base Color']); return m
tile = piece('26603.dat'); turn = tile.matrix_world.to_3x3()
def toward(v): return max((Vector(k) for k in ((1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1))), key=lambda k: (turn @ k).normalized().dot(Vector(v)))
top, left = toward((0, -1, 0)) * 29.3, toward((1, 0, 0)) * 19.3; up = Vector((0, -.12, 0))
me = D.meshes.new('Quibbler'); me.from_pydata([top + left + up, top - left + up, -top - left + up, -top + left + up], [], [(0, 1, 2, 3)])
uv = me.uv_layers.new(); [setattr(uv.data[k], 'uv', c) for k, c in enumerate(((0, 1), (1, 1), (1, 0), (0, 0)))]
me.materials.append(picture_material('Quibbler', 'quibbler.png')); q = D.objects.new('Quibbler', me); scene.collection.objects.link(q); q.parent = tile

# ---------- Light ----------
def lamp(name, at, power, radius=.25, colour=(1, .74, .46)):
    l = D.lights.new(name, 'POINT'); l.energy = power; l.shadow_soft_size = radius; l.color = colour; l.specular_factor = 0; o = D.objects.new(name, l); o.location = at; o.visible_camera = o.visible_glossy = False; scene.collection.objects.link(o); return l
def dark(t): return between(t, DIM, DIM + 1.2) * (1 - between(t, UP - 1.2, UP + .3))
def evening(t): return between(t, EVENING - 1, EVENING + 2.5)
rooms = [lamp('Kitchen', (.55, 2.2, 2.2), 16), lamp('Workshop', (.55, 2.75, 4.2), 16), lamp('Bedroom', (.7, 3.1, 6.1), 9), lamp('Window', (0, 1.0, 3.6), 6)]
for l in rooms:
    p = l.energy; own = .985 if l.name == 'Kitchen' else .9
    animate(l, 'energy', lambda t: p * (1 - own * dark(t)) * (1 + 1.2 * evening(t)), 0, END)
for name in ('Key', 'Fill', 'Rim'):
    l = D.objects[name].data; p = l.energy; animate(l, 'energy', lambda t: p * (1 - .86 * dark(t)) * (1 - .64 * evening(t)), 0, END)
sky = scene.world.node_tree.nodes['Background'].inputs[1]; p = sky.default_value
for f in range(1, END * FPS + 1):
    t = (f - 1) / FPS; sky.default_value = p * (1 - .82 * dark(t)) * (1 - .6 * evening(t)); sky.keyframe_insert('default_value', frame=f)

# The light brick: a lamp in the base that only the kitchen wall receives. The picture on the wall is straight, because the slides
# stand parallel to it. In the lamp's own space it looks along -z, so direction / -z is a place on the wall.
source = Vector((.32, BEAM, .38)); wide = .42   # the slides are this far from the lamp
l = D.lights.new('Light brick', 'SPOT'); l.spot_size = math.radians(170); l.spot_blend = 0; l.shadow_soft_size = 0; l.color = (1, .86, .55); o = D.objects.new('Light brick', l); scene.collection.objects.link(o)
o.location = source; o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = Matrix(((0, 0, 1), (1, 0, 0), (0, 1, 0))).to_quaternion()   # x is the house's y, y is up
animate(l, 'energy', lambda t: 3200 * between(t, LIGHT, LIGHT + .12) * (1 - between(t, UP - 1.2, UP - .6)), LIGHT - 1, UP)
l.use_nodes = True; n = l.node_tree.nodes; link = l.node_tree.links.new; emit = n['Emission']
def maths(op, a, b=None):
    m = n.new('ShaderNodeMath'); m.operation = op
    for k, v in enumerate((a, b)):
        if v is None: continue
        if isinstance(v, (int, float)): m.inputs[k].default_value = v
        else: link(v, m.inputs[k])
    return m.outputs[0]
way = n.new('ShaderNodeTexCoord'); split = n.new('ShaderNodeSeparateXYZ'); link(way.outputs['Normal'], split.inputs[0])
ahead = maths('ABSOLUTE', split.outputs[2]); across = maths('MULTIPLY', maths('DIVIDE', split.outputs[0], ahead), wide); high = maths('MULTIPLY', maths('DIVIDE', split.outputs[1], ahead), wide)
shift = n.new('ShaderNodeValue'); shift.name = 'Slide'
for f in range(1, round(UP * FPS) + 2): shift.outputs[0].default_value = slide((f - 1) / FPS) - first; shift.outputs[0].keyframe_insert('default_value', frame=f)
# strip.png: cloak, stone, wand, hallows from left to right in the house's y, seen from the room; 4 pictures of .4 by .48
u = maths('DIVIDE', maths('ADD', maths('SUBTRACT', across, shift.outputs[0]), 3.5 * STEP), 4 * STEP); v = maths('DIVIDE', maths('SUBTRACT', high, .33), .48)
join = n.new('ShaderNodeCombineXYZ'); link(u, join.inputs[0]); link(v, join.inputs[1])
image = n.new('ShaderNodeTexImage'); image.image = D.images.load(os.path.join(HERE, 'strip.png')); image.image.pack(); image.extension = 'CLIP'; link(join.outputs[0], image.inputs[0])
def edge(value, half, soft):   # 1 inside, 0 outside, soft in between: the hole in the floor lets only one picture through
    m = n.new('ShaderNodeMapRange'); m.interpolation_type = 'SMOOTHSTEP'; link(maths('ABSOLUTE', value), m.inputs[0]); m.inputs[1].default_value = half - soft; m.inputs[2].default_value = half + soft; m.inputs[3].default_value = 1; m.inputs[4].default_value = 0; return m.outputs[0]
mask = maths('MULTIPLY', edge(across, .205, .02), edge(maths('SUBTRACT', high, .57), .24, .02))
mixed = n.new('ShaderNodeMix'); mixed.data_type = 'RGBA'; mixed.blend_type = 'MULTIPLY'; mixed.inputs[0].default_value = 1; link(image.outputs['Color'], mixed.inputs[6]); link(mask, mixed.inputs[7]); link(mixed.outputs[2], emit.inputs['Color'])
wall = D.collections.new('Kitchen wall'); nothing = D.collections.new('No shadow'); ghost = D.objects.new('Ghost', D.meshes.new('Ghost')); nothing.objects.link(ghost)
for w in D.objects:
    if w.type == 'MESH' and not w.name.startswith('Floor'):
        c = middle(w)
        if c.x < -.55 and 1.2 < c.z < 2.7 and 1.2 < c.y < 3.6: wall.objects.link(w)
o.light_linking.receiver_collection = wall; o.light_linking.blocker_collection = nothing
glow = lamp('Projector glow', (.1, BEAM, 1.75), 1, .3, (1, .8, .5)); animate(glow, 'energy', lambda t: 3 * between(t, LIGHT, LIGHT + .15) * (1 - between(t, UP - 1.2, UP - .6)), LIGHT - 1, UP)

# ---------- Studio wall, so that the floor has no end ----------
floor = D.objects['Floor']; z = max(v.co.z for v in floor.data.vertices); near, bow, high_ = 22, 16, 40; ring = []
for k in range(17): a = k / 16 * math.pi / 2; ring.append((near + bow * math.sin(a), z + bow * (1 - math.cos(a))))
ring.append((near + bow, z + high_)); N = 96
verts = [(r_ * math.cos(2 * math.pi * i / N), 2 + r_ * math.sin(2 * math.pi * i / N), h) for r_, h in ring for i in range(N)]
me = D.meshes.new('Studio wall'); me.from_pydata(verts, [], [(j * N + i, j * N + (i + 1) % N, (j + 1) * N + (i + 1) % N, (j + 1) * N + i) for j in range(len(ring) - 1) for i in range(N)]); me.shade_smooth()
me.materials.append(floor.data.materials[0]); o = D.objects.new('Studio wall', me); scene.collection.objects.link(o); o.visible_shadow = o.visible_diffuse = o.visible_glossy = o.visible_transmission = False

# ---------- Camera ----------
# from, to (seconds), eye and aim at both ends, lens. It drifts at a stop and swings around the house from one to the next.
STOPS = [
    (0, 6.2, (-11, -10, 6.4), (-9, -10.5, 4.6), (0, 1.4, 3.4), (0, 1.4, 3.35), 37),          # the house
    (8, 11.4, (-2.8, -6.4, 1.9), (-1.7, -6.1, 2.1), (-.2, .2, 1.65), (-.2, .2, 1.7), 50),       # front door
    (12.6, 16, (-4.2, -2.5, 1.5), (-4.2, -1.7, 1.6), (-.9, .7, 1.25), (-.9, .75, 1.3), 52),     # keep off the Dirigible Plums
    (17.2, 21, (-4.7, -.1, 2), (-4.7, .8, 2.1), (-.7, 1.25, 1.75), (-.7, 1.4, 1.95), 52),       # Luna's paintings on the wall
    (22, 25, (-4.6, 2, 1.25), (-4.2, 2.8, 1.15), (-.9, 2.35, .95), (-.9, 2.38, .93), 52),       # sunflower window
    (27, 31, (-4.6, -4, 6.1), (-3, -5, 6), (0, -.35, 5.1), (0, -.35, 5.1), 50),                 # kite
    (33.4, 37.6, (5.4, 1.1, 2.5), (5.1, 2, 2.35), (.2, 2.25, 1.6), (.2, 2.25, 1.6), 50),         # kitchen
    (38.8, 53.6, (7.2, 2.7, 2), (6, 2.1, 1.8), (.2, 2.1, 1.0), (.2, 2.1, 1.05), 47),         # projector
    (55.6, 60, (3.9, 3.9, 4.5), (3, 3.6, 4.35), (-.3, 2.65, 3.4), (-.35, 2.68, 3.3), 52),       # printing press
    (61, 64.6, (3.9, 2.1, 3.9), (3.5, 2.8, 3.95), (-.4, 2.65, 3.9), (-.4, 2.65, 3.92), 58),      # Erumpent horn
    (66.4, 70, (4.8, 2, 6.2), (4.4, 2.8, 6.05), (0, 3.1, 5.6), (0, 3.1, 5.6), 50),              # Luna's bedroom
    (71, 74.4, (2.9, 3.5, 5.85), (2.5, 3.2, 5.8), (-.35, 2.75, 5.72), (-.35, 2.78, 5.7), 52),   # Spectrespecs
    (75.4, 78.6, (2.9, 1.5, 6.05), (2.6, 1.8, 5.95), (0, 3.5, 5.35), (0, 3.55, 5.33), 55),       # the Thestral
    (79.6, 82.6, (2, 2.7, 5.1), (1.7, 3, 5.12), (-.2, 3, 6.0), (-.2, 3, 6.05), 48),           # five friends on the ceiling
    (85, 100, (13, 4, 4.6), (12.8, -3.6, 4.4), (0, 1.6, 3.3), (0, 1.6, 3.3), 34)]                # evening, once around
AXIS = Vector((0, 2))
def round_(p): d = Vector(p[:2]) - AXIS; return Vector((d.length, math.atan2(d.y, d.x), p[2]))
shots = []; last = None
for a, b, e0, e1, a0, a1, lens in STOPS:
    r0, r1 = round_(e0), round_(e1)
    for v in (r0, r1):
        while last is not None and v.y - last > math.pi: v.y -= 2 * math.pi
        while last is not None and v.y - last < -math.pi: v.y += 2 * math.pi
        last = v.y
    if a == STOPS[-1][0]: r1.y -= 2 * math.pi
    shots.append((a, b, r0, r1, Vector(a0), Vector(a1), lens))
def drift(s, t):
    a, b, r0, r1, a0, a1, lens = s; u = (t - a) / (b - a)
    if s is shots[-1]: u = 1 - (1 - min(1, max(-.05, u))) ** 2 if u > 0 else 2 * u   # comes to rest
    return r0.lerp(r1, u), a0.lerp(a1, u), lens
def camera(t):
    i = max((k for k, s in enumerate(shots) if t >= s[0]), default=0); r_, aim, lens = drift(shots[i], t)
    if t > shots[i][1] and i + 1 < len(shots):
        u = ease((t - shots[i][1]) / (shots[i + 1][0] - shots[i][1])); r2, aim2, lens2 = drift(shots[i + 1], t); far = abs(r2.y - r_.y)
        r_ = r_.lerp(r2, u); aim = aim.lerp(aim2, u); lens += (lens2 - lens) * u; r_.x += 1.6 * max(0, far - .5) * math.sin(math.pi * u) ** 2
    return Vector((AXIS.x + r_.x * math.cos(r_.y), AXIS.y + r_.x * math.sin(r_.y), r_.z)), aim, lens
cd = D.cameras.new('Tour'); co = D.objects.new('Tour', cd); scene.collection.objects.link(co); scene.camera = co; co.rotation_mode = 'QUATERNION'; cd.dof.use_dof = True; cd.dof.aperture_fstop = .9; q = None
bpy.context.view_layer.update(); deps = bpy.context.evaluated_depsgraph_get()
for f in range(1, END * FPS + 1):
    eye, aim, lens = camera((f - 1) / FPS); q2 = (aim - eye).to_track_quat('-Z', 'Y')
    if q and q.dot(q2) < 0: q2.negate()
    q = q2; co.location, co.rotation_quaternion, cd.lens, cd.dof.focus_distance = eye, q, lens, (aim - eye).length
    co.keyframe_insert('location', frame=f); co.keyframe_insert('rotation_quaternion', frame=f); cd.keyframe_insert('lens', frame=f); cd.dof.keyframe_insert('focus_distance', frame=f)
    if f % 5 == 1:
        hit = min(((eye - scene.ray_cast(deps, eye, Vector((math.cos(a), math.sin(a), 0)))[1]).length if scene.ray_cast(deps, eye, Vector((math.cos(a), math.sin(a), 0)))[0] else 99) for a in [k * math.pi / 8 for k in range(16)])
        if hit < 1: print(f'CLOSE {f / FPS:.1f} s: {hit:.2f}')
for a in D.actions:
    for c in a.fcurves:
        for k in c.keyframe_points: k.interpolation = 'LINEAR'
scene.frame_start, scene.frame_end = 1, END * FPS; scene.render.fps = FPS; scene.render.use_persistent_data = True
json.dump(dict(frames=END * FPS, landings=[dict(time=round(t, 3), kind='piece') for t in sorted(clicks)]), open(OUT[:-6] + '.json', 'w'))
bpy.ops.wm.save_as_mainfile(filepath=OUT); print('TOUR', END * FPS, 'frames')
if '--stills' in args:
    i = args.index('--stills'); folder = os.path.abspath(args[i + 1]); r = scene.render; r.resolution_percentage = 50; scene.cycles.samples = 48; r.image_settings.file_format = 'JPEG'
    p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'OPTIX'; p.get_devices()
    for d in p.devices: d.use = d.type == 'OPTIX'
    times = [float(x) for x in args[i + 2].split(',')] if len(args) > i + 2 else [x for a, b, *_ in STOPS for x in (a + .2, b - .1)]
    for t in times: scene.frame_set(round(t * FPS) + 1); r.filepath = os.path.join(folder, f'{t:05.1f}.jpg'); bpy.ops.render.render(write_still=True)
