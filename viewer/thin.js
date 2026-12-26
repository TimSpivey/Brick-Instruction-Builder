// Thin stalks, 4 thick, such as the foot of a feather, and the holes for them (step 28 of booklet 2). They turn freely.
import { shape, place } from './ldraw-shape.js';
import { bring } from './stalk.js';

const known = new Map(), spin = (at, v) => place([0, 0, 0, ...at.slice(3)], v);
function thin(part) {
  if (known.has(part)) return known.get(part);
  const { thins = [], triangles } = shape(part), points = triangles.flatMap((t) => t.v), out = { stalk: null, holes: [] };
  for (const [a, b] of thins.flatMap(([a, b]) => [[a, b], [b, a]])) {
    const long = Math.hypot(...b.map((v, k) => v - a[k])), dir = b.map((v, k) => (v - a[k]) / long);
    const near = points.map((p) => { const d = p.map((v, k) => v - b[k]), t = d.reduce((sum, v, k) => sum + v * dir[k], 0); return [t, Math.hypot(...d.map((v, k) => v - t * dir[k]))]; });
    const wall = near.some(([t, r]) => Math.abs(t) < 0.1 && r > 3 && r < 8), beyond = Math.max(...near.map(([t]) => t));
    if (wall && !near.some(([t, r]) => t > 0.1 && r < 12)) out.holes.push({ at: b, dir: dir.map((v) => -v) });
    else if (!wall && beyond < 2.5) out.stalk ??= { at: a, dir };
  }
  // The same opening can be drawn more than once.
  out.holes = out.holes.filter((h, i, all) => all.findIndex((o) => Math.hypot(...o.at.map((v, k) => v - h.at[k])) < 0.5) === i);
  known.set(part, out);
  return out;
}
export const thinStalk = (part) => thin(part).stalk;
export const inHoles = (built, part, step = 15) => built.flatMap((p) => thin(p.part).holes.flatMap((h) => { const at = place(p.at, h.at), dir = spin(p.at, h.dir); return Array.from({ length: 360 / step }, (_, k) => ({ deg: k * step, foot: at, at: bring(thinStalk(part).at, thinStalk(part).dir, at, dir, k * step) })); }));
