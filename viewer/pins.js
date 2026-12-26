// Technic pins: round, with a collar that stops them. An end goes into a round hole up to the collar (step 125).
import { shape, place } from './ldraw-shape.js';

const known = new Map();
// A pin's ends along x, and where its collar is. Pins are drawn along x, 16 thick at the collar and thinner elsewhere.
export function pin(part) {
  if (known.has(part)) return known.get(part);
  const points = /pin/i.test(shape(part).title) && /technic/i.test(shape(part).title) ? shape(part).triangles.flatMap((t) => t.v) : [], xs = points.map((p) => p[0]), a = Math.min(...xs), b = Math.max(...xs);
  const collar = points.filter((p) => p[0] > a + 4 && p[0] < b - 4 && Math.hypot(p[1], p[2]) > 7).map((p) => p[0]);
  const found = points.length && b - a > 30 && points.every((p) => Math.hypot(p[1], p[2]) < 9) && collar.length ? { ends: [a, b], collar: (Math.min(...collar) + Math.max(...collar)) / 2 } : null;
  known.set(part, found);
  return found;
}
// The mouths of the round holes that go right through a part, each with the way in and how long the hole is.
export function mouths(part) {
  const holes = shape(part).axes.filter((a) => a.round), along = (a, b) => b.at.reduce((sum, v, k) => sum + (v - a.at[k]) * a.dir[k], 0), inLine = (a, b) => { const t = along(a, b); return Math.hypot(...b.at.map((v, k) => v - a.at[k] - t * a.dir[k])) < 1; };
  // Some holes are drawn in halves that meet in the middle, so only the outermost ends count.
  return holes.filter((a) => !holes.some((b) => inLine(a, b) && along(a, b) < -1)).map((a) => ({ at: a.at, dir: a.dir, long: Math.max(0, ...holes.filter((b) => inLine(a, b)).map((b) => along(a, b))) })).filter((o) => o.long > 5)
    .filter((o, i, all) => all.findIndex((p) => String(p.at.map(Math.round)) === String(o.at.map(Math.round))) === i);
}
// Every way a pin can sit in a part's holes, seen from that part: either end first, and turned a quarter about its own line or not.
export const pinned = (host, part) => {
  const p = pin(part);
  if (!p) return [];
  return mouths(host).flatMap((m) => p.ends.flatMap((end, k) => [0, 1].map((roll) => {
    // The end that goes in first points the way of the hole.
    const x = m.dir.map((v) => v * Math.sign(end)), up = Math.abs(x[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0], side = [x[1] * up[2] - x[2] * up[1], x[2] * up[0] - x[0] * up[2], x[0] * up[1] - x[1] * up[0]];
    const y = roll ? side : up, z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    const deep = Math.abs(p.collar - end), at = m.at.map((v, i) => v + m.dir[i] * (deep - Math.abs(end)));
    return { at: [...at, x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]].map((v) => v || 0), dir: m.dir, end: k, roll, deep };
  })));
};

const spin = (at, v) => place([0, 0, 0, ...at.slice(3)], v), dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0);
// The ends of pins, each with its way out and how far it goes in, and the holes in a model.
const tips = (model) => model.flatMap((p) => { const o = pin(p.part); return o ? o.ends.map((e) => ({ at: place(p.at, [e, 0, 0]), dir: spin(p.at, [Math.sign(e), 0, 0]), reach: Math.abs(o.collar - e) })) : []; });
const holes = (model) => model.flatMap((p) => mouths(p.part).map((m) => ({ at: place(p.at, m.at), dir: spin(p.at, m.dir), long: m.long })));
// A pin goes in up to its collar. When it is longer than what is on it, more can go on after that: slots 20 apart, counted from the collar.
const slots = (tip, long) => Array.from({ length: Math.max(1, Math.floor((tip.reach - long) / 20 + 1.01)) }, (_, k) => tip.reach - 20 * k);
const onSlot = (tip, hole, deep) => dot(tip.dir, hole.dir) > 0.99 && Math.hypot(...tip.at.map((v, k) => v - hole.at[k] - hole.dir[k] * deep)) < 1;
const taken = (tip, holesThere, deep) => holesThere.some((h) => onSlot(tip, h, deep));
export const freeTips = (model) => { const all = holes(model); return tips(model).filter((t) => slots(t, 20).some((d) => !taken(t, all, d))); };
const freeHoles = (model) => { const all = tips(model); return holes(model).filter((h) => !all.some((t) => slots(t, 20).some((d) => onSlot(t, h, d)))); };
// Where a unit, turned as it is, goes onto the pins of a model or puts its own pins into the model's holes. `way` is how it gets there.
export function pinSpots(model, unit) {
  const list = [], there = holes(model), own = holes(unit), add = (tip, hole, sign, busy) => {
    if (dot(tip.dir, hole.dir) < 0.99) return;
    const deep = slots(tip, 20).find((d) => !taken(tip, busy, d));
    if (deep === undefined) return;
    const seat = hole.at.map((v, k) => v + hole.dir[k] * deep), move = seat.map((v, k) => Math.round((v - tip.at[k]) * sign * 100) / 100 || 0);
    if (!list.some((o) => String(o.move) === String(move))) list.push({ move, way: hole.dir.map((v) => v * sign), deep });
  };
  for (const t of freeTips(unit)) for (const h of freeHoles(model)) add(t, h, 1, own);
  for (const t of freeTips(model)) for (const h of freeHoles(unit)) add(t, h, -1, there);
  return list;
}
