"""Finds a way in for a piece on which it passes through nothing.

The piece is swept along its way in small steps and tested against every piece that already stands there. The last few
units do not count: studs go into tubes there, bars into clips. Physics would not help: it pushes pieces apart instead of
telling which way they go on. Everything is in LDraw units, in the space of the build."""
from mathutils import Vector
from mathutils.bvhtree import BVHTree

STEP, FREE, PIN, HELD, INSET = 4, 5, 12, 44, .6   # HELD: how far a pin reaches
class Still:
    """A piece that stands where it is."""
    def __init__(self, name, at, shape):
        self.name = name; verts = [at @ v for v in shape[0]]; self.tree = BVHTree.FromPolygons(verts, shape[1])
        self.lo = [min(v[k] for v in verts) for k in range(3)]; self.hi = [max(v[k] for v in verts) for k in range(3)]
class Moving:
    """What is on its way: one or more pieces, a hair thinner than they are, so that touching is not hitting."""
    def __init__(self, parts):   # [(place, shape)]
        self.verts, self.polys = [], []
        for at, shape in parts:
            n = len(self.verts); turn = at.to_3x3()
            self.verts += [at @ v - (turn @ w) * INSET for v, w in zip(shape[0], shape[2])]; self.polys += [[n + i for i in p] for p in shape[1]]
        self.lo = [min(v[k] for v in self.verts) for k in range(3)]; self.hi = [max(v[k] for v in self.verts) for k in range(3)]
    def at(self, pivot, turn, by):
        """The same, turned around a point and moved."""
        m = Moving.__new__(Moving); m.polys = self.polys; m.verts = [pivot + turn @ (v - pivot) + by for v in self.verts]
        m.lo = [min(v[k] for v in m.verts) for k in range(3)]; m.hi = [max(v[k] for v in m.verts) for k in range(3)]
        return m
    def hits(self, by, still, but=()):
        near = [s for s in still if s not in but and all(self.lo[k] + by[k] < s.hi[k] and self.hi[k] + by[k] > s.lo[k] for k in range(3))]
        if not near: return None
        tree = BVHTree.FromPolygons([v + by for v in self.verts], self.polys)
        return next((s.name for s in near if tree.overlap(s.tree)), None)
    def rest(self, still):
        """What it still touches in its place."""
        return [s for s in still if self.hits(Vector(), [s])]
    def way(self, stops, still, free=FREE, held=(), tell=False):
        """The first piece it hits along these stops, the last of which is its place, or None. held: pieces it is pinned to
        or pressed against, which it may touch on the last stretch."""
        for i in range(len(stops) - 1, 0, -1):
            a, b = stops[i], stops[i - 1]; long = (b - a).length; n = max(1, int(long / STEP + .999))
            for k in range(n + 1):
                by = a.lerp(b, k / n)
                if by.length > free and (hit := self.hits(by, still, held if by.length <= HELD else ())): return f'{hit} at {[round(v) for v in by]}' if tell else hit

def find(moving, still, first, others, sides, far, hover, pins=()):
    """Stops from far away to the place. first: how it should attach. others: ways to try after that. sides: where it may
    come from when the way straight in is blocked further out. Returns (stops, what is worth telling)."""
    blocked = None
    for free in (FREE, PIN):
        for d in [first, *others]:
            note = '' if d is first else 'attaches from another side than its studs say'
            if free > FREE: note = (note + ', ' if note else '') + 'tight in the last 5 mm'
            if d.y < .5:    # not from below: the table is there
                hit = moving.way([d * far, Vector()], still, free); blocked = blocked or hit
                if not hit: return [d * far, d * hover, Vector()], note
            for h in (hover, 14, 48):
                if moving.way([d * h, Vector()], still, free): continue
                for s in sides:
                    if abs(s.dot(d)) < .3 and not moving.way([d * h + s * far, d * h, Vector()], still, free):
                        return [d * h + s * far, d * h, Vector()], (note + ', ' if note else '') + ('from below' if d.y > .5 else 'from the side, then in')
    held = moving.rest(still)
    for d in pins:
        for h in (hover, 48):
            if moving.way([d * h, Vector()], still, FREE, held): continue
            for a in (d * far, *(d * h + s * far for s in sides if abs(s.dot(d)) < .3)):
                if (a.y < 60 or a.length < 60) and not moving.way([a, d * h, Vector()], still, FREE, held): return [a, d * h, Vector()], 'along its pin'
    for s in sides:   # past something that sticks out a little, then under it
        if abs(s.dot(first)) < .3:
            for a in (5, 9):
                stops = [first * far + s * a, first * 14 + s * a, Vector()]
                if not moving.way(stops, still, PIN): return stops, 'slips in at an angle'
    return [first * far, first * hover, Vector()], f'NO CLEAR WAY, hits {blocked}'

def bring(moving, still, start, ways, pins, near=75):
    """Stops for a finished build, from where it was made to its place: over everything if need be, then in."""
    top = max(0, moving.hi[1] - min(s.lo[1] for s in still)) + 24; held = moving.rest(still); hit = None
    for free, brush, among in ((FREE, (), ways), (PIN, (), ways), (PIN, held, pins)):
        for d in among:
            for h in (near, 150, top):
                if moving.way([d * h, Vector()], still, free, brush): hit = hit or moving.way([d * h, Vector()], still, free, brush, True); continue
                over = Vector((start.x, min(start.y, -top), start.z))   # high enough to clear everything
                for between in ([], [over], [over, Vector((d.x * h, over.y - 30, d.z * h))]):
                    stops = [start, *between, d * h, Vector()]
                    if not moving.way(stops, still, free, brush): return stops, None
    d = ways[0]; sides = [Vector(v) for v in ((1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1))]
    for a in (5, 9, 13):   # past an edge that sticks out over its place, then under it
        for s in sides:
            stops = [start, Vector((start.x, min(start.y, -top), start.z)), d * near + s * a, d * 14 + s * a, Vector()]
            if not moving.way(stops, still, PIN): return stops, 'slips in at an angle'
    return None, f'NO CLEAR WAY for the build, hits {hit}'
