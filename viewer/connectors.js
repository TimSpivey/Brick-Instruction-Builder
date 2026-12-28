// Where a part can join others, for placing pieces by hand: its studs, the recesses underneath that take a stud, and its pins, bars and holes.
import { shape } from './ldraw-shape.js';
import { undersides } from './joints.js';
import { ends } from './ends.js';
import { pin, mouths } from './pins.js';
import { plugs } from './plugs.js';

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

const known = new Map(), along = (p, d, by) => p.map((v, k) => v + d[k] * by), minus = (d) => d.map((v) => -v), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const far = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
// Each one is { kind, at, way, show }. "way" is where the stud or pin points once it is in, so that two that belong together have the same
// "at" and "way". "show" is where it can be seen and clicked.
// kind: "stud", "hollow" (a stud that takes a bar as well), "recess", "tube" (a recess between the squares, half a stud on), "peg" (a pin or a bar), "hole" or
// "clip", which has its "at" in the middle and is listed twice, as a bar can go in from either end. "reach" is how much further than its "at" a bar can go through a clip.
export function connectors(part) {
  if (known.has(part)) return known.get(part);
  const { allStuds, axes, clips } = shape(part), list = [];
  const add = (kind, at, way, show, reach) => { if (!list.some((o) => o.kind === kind && far(o.at, at) < 0.5 && dot(o.way, way) > 0.99)) list.push({ kind, at, way, show, reach }); };
  for (const { at, down, hollow } of allStuds) { const n = Math.hypot(...down), way = down.map((v) => -v / n); add(hollow ? 'hollow' : 'stud', at, way, along(at, way, 4.4)); }
  const up = [0, -1, 0], pipe = ends(part), below = pipe.length || pin(part) ? { cells: [], between: [] } : undersides(part);
  for (const { at, out } of pipe) add('recess', at, minus(out), along(at, out, 0.4));
  for (const c of below.cells) if (!c[6]) add('recess', c.slice(0, 3), up, [c[0], c[1] + 0.4, c[2]]);
  for (const c of below.between) add('tube', c.slice(0, 3), up, [c[0], c[1] + 0.5, c[2]]);
  // A pin goes in up to its collar, so that is what meets the mouth of the hole.
  const own = pin(part);
  if (own) for (const e of own.ends) { const way = [Math.sign(e - own.collar), 0, 0]; add('peg', [own.collar, 0, 0], way, along([e, 0, 0], way, 0.4)); }
  for (const { at, dir } of mouths(part)) add('hole', at, dir, along(at, dir, -0.4));
  // Axles, and the holes for them: the two ends of each line.
  for (const a of axes) {
    if (a.round || own) continue;
    const line = axes.filter((b) => b.shaft === a.shaft && !b.round && Math.abs(dot(a.dir, b.dir)) > 0.99 && far(b.at, along(a.at, a.dir, dot(b.at.map((v, k) => v - a.at[k]), a.dir))) < 1).map((b) => dot(b.at.map((v, k) => v - a.at[k]), a.dir));
    for (const [t, way] of [[Math.min(...line), a.dir], [Math.max(...line), minus(a.dir)]]) {
      const at = along(a.at, a.dir, t);
      if (a.shaft) add('peg', along(at, way, 10), minus(way), along(at, way, -0.4)); // half a stud in, to be moved from there
      else if (line.length > 1 || dot(way, a.dir) > 0) add('hole', at, way, along(at, way, -0.4));
    }
  }
  const { bars, holes } = plugs(part);
  if (!own) for (const { foot, tip, dir, long } of bars) { const reach = Math.max(0, long - 8); add('peg', along(tip, dir, -4), dir, along(tip, dir, 0.4), reach); add('peg', along(foot, dir, 4), minus(dir), along(foot, dir, -0.4), reach); }
  for (const { tip, dir } of holes) if (!allStuds.some((s) => far(along(s.at, minus(s.down), 4), tip) < 1)) add('hole', tip, minus(dir), along(tip, dir, 0.4));
  if (!own) for (const { at, dir, long } of clips) for (const way of [dir, minus(dir)]) add('clip', at, way, along(at, way, -long / 2 - 0.4));
  // Nothing to go by at all: it is taken to stand on studs with the squares it covers.
  if (!list.length) {
    const points = shape(part).triangles.flatMap((t) => t.v), [x, y, z] = [0, 1, 2].map((k) => points.reduce(([a, b], v) => [Math.min(a, v[k]), Math.max(b, v[k])], [Infinity, -Infinity])), line = ([a, b]) => { const n = Math.max(1, Math.round((b - a) / 20)); return Array.from({ length: n }, (_, i) => (a + b) / 2 + (i - (n - 1) / 2) * 20); };
    if (points.length) for (const u of line(x)) for (const v of line(z)) add('recess', [u, y[1], v], up, [u, y[1] + 0.4, v]);
  }
  const tidy = (v) => v.map((n) => Math.round(n * 1000) / 1000 + 0), result = list.map((o) => ({ kind: o.kind, at: tidy(o.at), way: tidy(o.way), show: tidy(o.show), ...(o.reach !== undefined && { reach: Math.round(o.reach * 1000) / 1000 }) }));
  known.set(part, result);
  return result;
}
