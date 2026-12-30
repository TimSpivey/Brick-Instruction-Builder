// Where a part can join others, for placing pieces by hand: its studs, the recesses underneath that take a stud, and its pins, bars and holes.
import { shape } from './ldraw-shape.js';
import { undersides } from './joints.js';
import { ends } from './ends.js';
import { pin, mouths } from './pins.js';
import { grips } from './grips.js';
import { plugs } from './plugs.js';
import { recesses, rods, hangs } from './shadow.js';
import { windowPins } from './windows.js';

// The corners of a part, for a piece that no stud holds: { kind: "corner", at, way, show }, "way" pointing out of the piece.
// Only those on its outside count. A round piece has none, so there the middles of its underside and its top stand in for them.
const angles = new Map();
export function corners(part) {
  if (angles.has(part)) return angles.get(part);
  const { triangles, lines } = shape(part), points = triangles.filter((t) => !t.stud).flatMap((t) => t.v), box = [0, 1, 2].map((k) => points.reduce(([a, b], v) => [Math.min(a, v[k]), Math.max(b, v[k])], [Infinity, -Infinity])), mid = box.map(([a, b]) => (a + b) / 2), spots = new Map();
  for (const { ends: [a, b], sides } of lines) {
    if (sides.length || far(a, b) < 3) continue; // short ones are parts of a curve
    const dir = b.map((v, k) => (v - a[k]) / far(a, b));
    for (const p of [a, b]) { const key = p.map((v) => Math.round(v * 2)).join(), s = spots.get(key) ?? { at: p, dirs: [] }; if (!s.dirs.some((d) => Math.abs(dot(d, dir)) > 0.98)) s.dirs.push(dir); spots.set(key, s); }
  }
  const list = [...spots.values()].filter((s) => s.dirs.length > 1 && s.at.filter((v, k) => box[k].some((e) => Math.abs(v - e) < 0.6)).length > 1).map((s) => s.at);
  if (list.length < 4 && points.length) list.push([mid[0], box[1][1], mid[2]], [mid[0], box[1][0], mid[2]]);
  const tidy = (v) => v.map((n) => Math.round(n * 1000) / 1000 + 0);
  const result = list.map((at) => { const out = at.map((v, k) => v - mid[k]), n = Math.hypot(...out) || 1, way = out.map((v) => v / n); return { kind: 'corner', at: tidy(at), way: tidy(way), show: tidy(along(at, way, 0.5)) }; });
  angles.set(part, result);
  return result;
}

// How far a line runs into a hole before something closes it, or how long the hole is when nothing does.
function deep(triangles, at, way, x = 0.31, y = 0.17) {
  let stop = Infinity, end = 0;
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], from = (a, b) => a.map((v, k) => v - b[k]);
  // Slightly beside the middle, as many faces meet there.
  const side = cross(way, Math.abs(way[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]), start = along(along(at, side, x), cross(way, side), y);
  for (const { v: [a, b, c] } of triangles) {
    const u = from(b, a), w = from(c, a), p = cross(way, w), size = dot(u, p);
    if (Math.abs(size) > 1e-9) { const s = from(start, a), m = dot(s, p) / size, q = cross(s, u), n = dot(way, q) / size, d = dot(w, q) / size; if (m >= 0 && n >= 0 && m + n <= 1 && d > 0.5) stop = Math.min(stop, d); }
    for (const v of [a, b, c]) { const d = dot(from(v, at), way); if (far(v, along(at, way, d)) < 7) end = Math.max(end, d); }
  }
  return stop < Infinity ? { open: false, far: stop } : { open: end > 3, far: end };
}

const known = new Map(), along = (p, d, by) => p.map((v, k) => v + d[k] * by), minus = (d) => d.map((v) => -v), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const far = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
// Each one is { kind, at, way, show }. "way" is where the stud or pin points once it is in, so that two that belong together have the same
// "at" and "way". "show" is where it can be seen and clicked.
// kind: "stud", "hollow" (a stud that takes a bar as well), "recess", "tube" (a recess between the squares, half a stud on), "peg" (a pin or a bar), "hole" or
// "clip", which has its "at" in the middle and is listed twice, as a bar can go in from either end. "reach" is how much further than its "at" a bar can go through a clip,
// and how deep a hole is, less 4. A hole that goes right through is listed for both its ends.
export function connectors(part) {
  if (known.has(part)) return known.get(part);
  const { allStuds, axes, clips } = shape(part), list = [];
  const add = (kind, at, way, show, reach) => { if (!list.some((o) => o.kind === kind && far(o.at, at) < 0.5 && dot(o.way, way) > 0.99)) list.push({ kind, at, way, show, reach }); };
  for (const { at, down, hollow } of allStuds) { const n = Math.hypot(...down), way = down.map((v) => -v / n); add(hollow ? 'hollow' : 'stud', at, way, along(at, way, 4.4)); }
  const up = [0, -1, 0], pipe = ends(part), below = pipe.length || (pin(part) && !pin(part).axle) ? { cells: [], between: [] } : undersides(part);
  for (const { at, out } of pipe) add('recess', at, minus(out), along(at, out, 0.4));
  for (const c of below.cells) if (!c[6]) add('recess', c.slice(0, 3), up, [c[0], c[1] + 0.4, c[2]]);
  for (const c of below.between) add('tube', c.slice(0, 3), up, [c[0], c[1] + 0.5, c[2]]);
  // A pin goes in up to its collar, so that is what meets the mouth of the hole.
  const own = pin(part)?.axle ? null : pin(part);
  if (own) for (const e of own.ends) { const way = [Math.sign(e - own.collar), 0, 0]; add('peg', [own.collar, 0, 0], way, along([e, 0, 0], way, 0.4)); }
  for (const { at, dir } of mouths(part)) add('hole', at, dir, along(at, dir, -0.4));
  // Axles, and the holes for them: the two ends of each line.
  for (const a of axes) {
    if (a.round || own) continue;
    const line = axes.filter((b) => b.shaft === a.shaft && !b.round && Math.abs(dot(a.dir, b.dir)) > 0.99 && far(b.at, along(a.at, a.dir, dot(b.at.map((v, k) => v - a.at[k]), a.dir))) < 1).map((b) => dot(b.at.map((v, k) => v - a.at[k]), a.dir));
    for (const [t, way] of [[Math.min(...line), a.dir], [Math.max(...line), minus(a.dir)]]) {
      const at = along(a.at, a.dir, t);
      if (a.shaft) { add('peg', along(at, way, 10), minus(way), along(at, way, -0.4), Math.max(0, Math.max(...line) - Math.min(...line) - 10)); if (list.at(-1).kind === 'peg') list.at(-1).axle = true; } // half a stud in, to be slid on from there
      else if (line.length > 1 || dot(way, a.dir) > 0) add('hole', at, way, along(at, way, -0.4));
    }
  }
  const { bars: found, holes } = plugs(part);
  // The thin pins inside the underside of a brick one stud wide are no bars to hold on to.
  const bars = !recesses(part) ? found : found.filter((b) => !(Math.abs(b.dir[1]) > 0.99 && below.between.some((c) => Math.hypot(c[0] - b.foot[0], c[2] - b.foot[2]) < 1) && Math.max(b.foot[1], b.tip[1]) < Math.max(...below.between.map((c) => c[1])) + 1));
  if (!own) for (const { foot, tip, dir, long } of bars) { const reach = Math.max(0, long - 8); add('peg', along(tip, dir, -4), dir, along(tip, dir, 0.4), reach); add('peg', along(foot, dir, 4), minus(dir), along(foot, dir, -0.4), reach); }
  for (const { tip, dir } of holes) if (!allStuds.some((s) => far(along(s.at, minus(s.down), 4), tip) < 1)) add('hole', tip, minus(dir), along(tip, dir, 0.4));
  // What the connection library knows, and is not found yet.
  const aside = (p, o) => far(p, along(o.at, o.way, dot(p.map((v, k) => v - o.at[k]), o.way))) < 1, there = (kind, points, dir) => list.some((o) => o.kind === kind && Math.abs(dot(o.way, dir)) > 0.98 && points.some((p) => aside(p, o)) && far(o.at, points[0]) < far(points[0], points.at(-1)) + 12);
  if (!own) for (const o of rods(part)) {
    if (o.kind === 'bar' && !there('peg', [o.foot, o.tip], o.dir)) { const reach = Math.max(0, far(o.foot, o.tip) - 8); add('peg', along(o.tip, o.dir, -4), o.dir, along(o.tip, o.dir, 0.4), reach); add('peg', along(o.foot, o.dir, 4), minus(o.dir), along(o.foot, o.dir, -0.4), reach); }
    if (o.kind === 'pin' && !there('peg', [o.collar, o.tip], o.dir)) add('peg', o.collar, o.dir, along(o.tip, o.dir, 0.4));
    if (o.kind === 'hole' && !there('hole', o.ends, o.dir)) for (const [at, dir] of [[o.ends[0], o.dir], [o.ends[1], minus(o.dir)]]) add('hole', at, dir, along(at, dir, -0.4));
    if (o.kind === 'clip' && !clips.some((c) => far(c.at, o.at) < 3 && Math.abs(dot(c.dir, o.dir)) > 0.98)) for (const way of [o.dir, minus(o.dir)]) add('clip', o.at, way, along(o.at, way, -o.long / 2 - 0.4));
  }
  // A tool can be held by what is no plain bar (the jackhammer and the ice axe).
  if (!own) for (const { ends: [a, b], long } of grips(part)) {
    const dir = b.map((v, k) => (v - a[k]) / long);
    if (!there('peg', [a, b], dir)) for (const [end, way] of [[b, dir], [a, minus(dir)]]) add('peg', along(end, way, -4), way, along(end, way, 0.4), Math.max(0, long - 8));
  }
  // Many parts say only at one end that there is a hole. If nothing closes it, something can go in from the other end as well.
  const triangles = shape(part).triangles;
  for (const o of list.filter((c) => c.kind === 'hole')) {
    const end = deep(triangles, o.at, o.way);
    o.reach = Math.max(0, end.far - 4);
    if (end.open && !list.some((c) => c.kind === 'hole' && dot(c.way, o.way) < -0.99 && far(c.at, along(o.at, o.way, dot(c.at.map((v, k) => v - o.at[k]), o.way))) < 1)) { const at = along(o.at, o.way, end.far); add('hole', at, minus(o.way), along(at, o.way, 0.4), o.reach); }
  }
  for (const o of list) if (o.kind === 'hole' && deep(triangles, o.at, o.way).open) o.reach = 1000;
  // An axle can be stopped by a rim that leaves the middle open, as halfway through an axle joiner. Its four ridges are 4.5 from the middle.
  for (const o of list) if (o.kind === 'hole' && axes.some((a) => !a.shaft && !a.round && Math.abs(dot(a.dir, o.way)) > 0.99 && aside(o.at, { at: a.at, way: a.dir }))) {
    const ways = Array.from({ length: 16 }, (_, i) => deep(triangles, o.at, o.way, 4.5 * Math.cos(i * Math.PI / 8), 4.5 * Math.sin(i * Math.PI / 8))), most = ways.reduce((a, b) => (b.open && !a.open || b.open === a.open && b.far > a.far ? b : a));
    if (!most.open && most.far > 6) o.reach = Math.min(o.reach, most.far - 4);
  }
  if (!own) for (const { at, dir, long } of clips) for (const way of [dir, minus(dir)]) add('clip', at, way, along(at, way, -long / 2 - 0.4));
  // A door: its hinge pins at the top and the bottom, which go into the holes of the frame. Then it is in its place, and can still swing.
  for (const { x, y, z, long, whole } of hangs(part).filter((h) => h.group === 'door')) for (const way of [up, minus(up)]) {
    const at = [x, y + way[1] * long / 2, z], near = (o) => (o.kind === 'peg' || o.kind === 'hole') && Math.hypot(o.at[0] - x, o.at[2] - z) < 2 && Math.abs(dot(o.way, up)) > 0.99 && Math.abs(o.at[1] - at[1]) < long / 3;
    for (let i = list.length - 1; i >= 0; i--) if (near(list[i])) list.splice(i, 1); // not found as well as this
    list.push({ kind: whole ? 'peg' : 'hole', at, way, show: along(at, way, whole ? 0.4 : -0.4), ...(whole && { free: true }) }); // "free": its dot shows, and can be clicked, from every side
  }
  // The pins of the glass of a window, and the holes for them in its frame.
  for (const pin of windowPins(part)) {
    const { at } = pin;
    for (let i = list.length - 1; i >= 0; i--) if ((list[i].kind === 'peg' || list[i].kind === 'hole') && far(list[i].at, at) < 8) list.splice(i, 1);
    list.push(pin);
  }
  // Nothing to go by at all: it is taken to stand on studs with the squares it covers.
  if (!list.length) {
    const points = shape(part).triangles.flatMap((t) => t.v), [x, y, z] = [0, 1, 2].map((k) => points.reduce(([a, b], v) => [Math.min(a, v[k]), Math.max(b, v[k])], [Infinity, -Infinity])), line = ([a, b]) => { const n = Math.max(1, Math.round((b - a) / 20)); return Array.from({ length: n }, (_, i) => (a + b) / 2 + (i - (n - 1) / 2) * 20); };
    if (points.length) for (const u of line(x)) for (const v of line(z)) add('recess', [u, y[1], v], up, [u, y[1] + 0.4, v]);
  }
  const tidy = (v) => v.map((n) => Math.round(n * 1000) / 1000 + 0), result = list.map((o) => ({ kind: o.kind, ...(o.axle && { axle: true }), ...(o.free && { free: true }), at: tidy(o.at), way: tidy(o.way), show: tidy(o.show), ...(o.reach !== undefined && { reach: Math.round(o.reach * 1000) / 1000 }) }));
  known.set(part, result);
  return result;
}
