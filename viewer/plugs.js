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
