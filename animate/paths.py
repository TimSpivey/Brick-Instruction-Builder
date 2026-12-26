"""Finds a way in for a piece on which it passes through nothing.

The piece is swept along its way in small steps and tested against every piece that already stands there. The last few
units do not count: studs go into tubes there, bars into clips. Physics would not help: it pushes pieces apart instead of
telling which way they go on. Everything is in LDraw units, in the space of the build."""
from mathutils import Vector
from mathutils.bvhtree import BVHTree

STEP, FREE, PIN, INSET = 4, 5, 12, .6   # PIN: how far a pin or a hinge reaches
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
    def way(self, stops, still, free=FREE, tell=False):
        """The first piece it hits along these stops, the last of which is its place, or None."""
        # For a finished build: what it still touches in its place, such as the button of a light brick, may be brushed on the last stretch.
        rest = [s for s in still if self.hits(Vector(), [s])] if free >= PIN and tell else []
        for i in range(len(stops) - 1, 0, -1):
            a, b = stops[i], stops[i - 1]; long = (b - a).length; n = max(1, int(long / STEP + .999))
            for k in range(n + 1):
                by = a.lerp(b, k / n)
                if by.length > free and (hit := self.hits(by, still, rest if by.length <= 24 else ())): return f'{hit} at {[round(v) for v in by]}' if tell else hit

def find(moving, still, first, others, sides, far, hover):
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
    return [first * far, first * hover, Vector()], f'NO CLEAR WAY, hits {blocked}'
