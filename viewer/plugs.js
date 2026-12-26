// Bars and the holes they go into, on parts without studs between them: step 91's posts go down over the pins of their bases.
import { shape, place, combine } from './ldraw-shape.js';

const known = new Map();
// Each bar with its foot and tip, and each hole with its bottom and mouth. Both are round and 8 thick; around a hole there is more of the part.
export function plugs(part) {
  if (known.has(part)) return known.get(part);
  const { bars, triangles } = shape(part), points = triangles.flatMap((t) => t.v), out = { bars: [], holes: [] };
  const reach = (from, dir) => Math.max(...points.map((p) => p.reduce((sum, v, k) => sum + (v - from[k]) * dir[k], 0)));
  for (const { ends: [a, b], long } of bars) {
    const dir = b.map((v, k) => (v - a[k]) / long), along = (p) => p.reduce((sum, v, k) => sum + (v - a[k]) * dir[k], 0), aside = (p) => Math.hypot(...p.map((v, k) => v - a[k] - along(p) * dir[k]));
    // Walls run past the hole, from before its bottom to its mouth, so their corners need not lie between the two.
    const wall = triangles.some((t) => { const s = t.v.map(along), r = t.v.map(aside); return Math.min(...r) > 4.5 && Math.min(...r) < 12 && Math.min(...s) < long * 0.4 && Math.max(...s) > long * 0.6; });
    const [foot, tip] = reach(b, dir) < 0.5 ? [a, b] : [b, a], list = wall ? out.holes : out.bars;
    if (!list.some((o) => Math.hypot(...o.tip.map((v, k) => v - tip[k])) < 0.5)) list.push({ foot, tip, long, dir: tip.map((v, k) => (v - foot[k]) / long) });
  }
  // A hollow stud around the mouth makes the hole that much deeper (the cones of step 31 of booklet 4).
  for (const o of out.holes) if (shape(part).allStuds.some((s) => s.hollow && Math.hypot(...s.at.map((v, k) => v - o.tip[k])) < 0.5 && s.down.reduce((sum, v, k) => sum + v * o.dir[k], 0) < -0.99)) { o.tip = o.tip.map((v, k) => v + 4 * o.dir[k]); o.long += 4; }
  known.set(part, out);
  return out;
}
const WAYS = [[1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, -1, 0, 0, 0, -1]];
const spin = (m, v) => place([0, 0, 0, ...m], v);
// All ways to stand one part on another with a bar in a hole, both upright. `upper` is where that one goes, seen from `lower`.
export function pluggedPairs(lower, upper) {
  const list = [];
  for (const a of WAYS) for (const b of WAYS) for (const [mine, theirs] of [['bars', 'holes'], ['holes', 'bars']]) {
    for (const x of plugs(lower)[mine]) for (const y of plugs(upper)[theirs]) {
      if (spin(a, x.dir)[1] > -0.99 || spin(b, y.dir)[1] < 0.99) continue;
      // The bar goes in until its foot meets the mouth, or its tip the bottom.
      const at = spin(a, mine === 'bars' ? x.foot : x.tip), own = spin(b, mine === 'bars' ? y.tip : y.foot), deep = Math.max(0, mine === 'bars' ? x.long - y.long : y.long - x.long);
      list.push({ lower: [0, 0, 0, ...a], upper: [at[0] - own[0], at[1] - own[1] - deep, at[2] - own[2], ...b] });
    }
  }
  return list;
}
const rises = (model) => model.flatMap((p) => plugs(p.part).bars.map((b) => ({ foot: place(p.at, b.foot), long: b.long, dir: spin(p.at.slice(3), b.dir) }))).filter((b) => b.dir[1] < -0.99);
// Where a part with a hole in its underside stands on the pins of a model that point up.
export const standsOn = (model, part) => rises(model).flatMap((x) => WAYS.flatMap((b) => plugs(part).holes.filter((y) => spin(b, y.dir)[1] > 0.99).map((y) => {
  const own = spin(b, y.tip), deep = Math.max(0, x.long - y.long);
  return [x.foot[0] - own[0], x.foot[1] - own[1] - deep, x.foot[2] - own[2], ...b];
})));
// Where a part goes over such a pin with one of its hollow studs, whichever way that turns it: four ways round for each stud.
export const overPin = (model, part) => rises(model).flatMap((x) => shape(part).allStuds.filter((s) => s.hollow).flatMap((s) => {
  // The stud's way into the part has to run up.
  const y = s.down, side = Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], z = [y[1] * side[2] - y[2] * side[1], y[2] * side[0] - y[0] * side[2], y[0] * side[1] - y[1] * side[0]];
  return [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([c, t]) => {
    // side goes to (c, 0, t), the stud to straight up, and z to what is square to both.
    const to = [[c, 0, t], [0, -1, 0]], third = [to[1][1] * to[0][2] - to[1][2] * to[0][1], to[1][2] * to[0][0] - to[1][0] * to[0][2], to[1][0] * to[0][1] - to[1][1] * to[0][0]];
    const m = [0, 1, 2].flatMap((r) => [0, 1, 2].map((k) => to[0][r] * side[k] + to[1][r] * y[k] + third[r] * z[k])), end = spin(m, s.at.map((v, k) => v - 4 * y[k]));
    return { foot: x.foot, tip: x.foot.map((v, k) => v + x.dir[k] * x.long), at: [...x.foot.map((v, k) => v - end[k]), ...m] };
  });
}));
// Every way to stack parts on their pins, from the lowest up: one kind for each shape on the page, `cost(kind, at, i)` being how badly it fits shape i.
// `under` is what stands there already, and is shape 0 then.
export function pinStacks(kinds, count, cost, under = null) {
  let list = under ? [{ made: [], last: under, left: kinds, far: 0 }] : kinds.flatMap((k) => WAYS.map((w) => ({ made: [{ kind: k, at: [0, 0, 0, ...w] }], last: { part: k.part, at: [0, 0, 0, ...w] }, left: kinds.filter((o) => o !== k), far: cost(k, [0, 0, 0, ...w], 0) })));
  for (let i = 1; i < count; i++) list = list.flatMap((o) => o.left.filter((k, n) => o.left.findIndex((p) => p.element === k.element) === n).flatMap((k) => pluggedPairs(o.last.part, k.part).filter((j) => j.lower.slice(3).every((v, n) => Math.abs(v - o.last.at[n + 3]) < 0.01)).map((j) => {
    const at = [...j.upper.slice(0, 3).map((v, n) => v + o.last.at[n]), ...j.upper.slice(3)];
    return { made: [...o.made, { kind: k, at }], last: { part: k.part, at }, left: o.left.filter((p) => p !== k), far: o.far + cost(k, at, i) };
  })));
  const told = new Set();
  return list.sort((a, b) => a.far - b.far).filter((o) => { const id = o.made.map((m) => `${m.kind.element} ${m.at}`).join(); return !told.has(id) && told.add(id); });
}
