// Clips hold a bar from the side, and the bar turns freely in them (the tusk of step 23 of booklet 2).
import { shape, place } from './ldraw-shape.js';
import { bring, carried, freePegs } from './stalk.js';

const spin = (at, v) => place([0, 0, 0, ...at.slice(3)], v);
// The short bars of a piece, with a wider part right behind them that stops at the side of the clip.
const known = new Map();
export function clipBars(part) {
  if (!known.has(part)) {
    const { bars, triangles } = shape(part), points = triangles.flatMap((t) => t.v);
    // A longer plain handle can be held anywhere along it (the brush of step 21 of booklet 4). Turning a round piece about its handle shows nothing.
    const handles = bars.filter((b) => b.long > 12 && points.every((p) => { const [a, c] = b.ends, d = c.map((v, k) => (v - a[k]) / b.long), t = p.reduce((sum, v, k) => sum + (v - a[k]) * d[k], 0); return Math.hypot(...p.map((v, k) => v - a[k] - t * d[k])) < 6; }))
      .flatMap(({ ends: [a, b], long }) => { const dir = b.map((v, k) => (v - a[k]) / long); return Array.from({ length: Math.floor((long - 8) / 2) + 1 }, (_, n) => ({ at: a.map((v, k) => v + dir[k] * 2 * n), dir, long, site: n, plain: true })); });
    known.set(part, handles.length ? handles : bars.filter((b) => b.long <= 12).flatMap(({ ends: [a, b], long }) => [[a, b], [b, a]].map(([at, end]) => ({ at, dir: end.map((v, k) => (v - at[k]) / long), long })))
      .filter((o, i, all) => all.findIndex((q) => String(q.at) === String(o.at) && String(q.dir) === String(o.dir)) === i && points.every((p) => p.reduce((sum, v, k) => sum + (v - o.at[k]) * o.dir[k], 0) < o.long + 0.5)));
  }
  return known.get(part);
}
export const clipsIn = (model) => model.flatMap((p, i) => (shape(p.part).clips ?? []).map((c) => ({ piece: i, half: c.long / 2, at: place(p.at, c.at), dir: spin(p.at, c.dir) })));
// Every way `part` sits in a clip, turned by `deg` about its bar.
export const inClip = (clip, part, deg) => clipBars(part).flatMap((bar) => [1, -1].map((side) => {
  const dir = clip.dir.map((v) => v * side);
  return { side, site: bar.site ?? 0, plain: bar.plain, at: bring(bar.at, bar.dir, clip.at.map((v, k) => v - dir[k] * clip.half), dir, deg) };
}));
// A tool is held at `t` units from one end of a handle, whatever is at its ends (see grips.js).
export const atHandle = (clip, { ends: [a, b], long }, t, side, deg) => { const dir = b.map((v, k) => (v - a[k]) / long); return bring(a.map((v, k) => v + dir[k] * t), dir, clip.at, clip.dir.map((v) => v * side), deg); };
// The piece with the clip can stand in a hollow stud with a bar of its own. Then it turns there: how it is turned by `deg` about that bar.
export function rolled(model, i, deg) {
  const bars = shape(model[i].part).bars, others = model.filter((_, k) => k !== i), free = new Set(freePegs(model).filter((o) => o.piece === model[i]).map((o) => String(o.peg.at)));
  const held = freePegs([model[i]]).find((o) => !free.has(String(o.peg.at)));
  if (!bars.length || !others.length || !held) return deg ? null : model;
  const at = place(model[i].at, held.peg.at), dir = spin(model[i].at, held.peg.dir);
  return model.map((p, k) => (k === i ? carried(bring(at, dir, at, dir, deg), p) : p));
}
