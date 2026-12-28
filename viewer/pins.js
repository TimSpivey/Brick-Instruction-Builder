// Technic pins: round, with a collar that stops them. An end goes into a round hole up to the collar (step 125).
import { shape, place } from './ldraw-shape.js';
import { rods, stopped } from './shadow.js';

const known = new Map();
// A pin's ends along x, and where its collar is. Pins are drawn along x, 16 thick at the collar and thinner elsewhere.
export function pin(part) {
  if (known.has(part)) return known.get(part);
  const points = /pin/i.test(shape(part).title) && /technic/i.test(shape(part).title) ? shape(part).triangles.flatMap((t) => t.v) : [], xs = points.map((p) => p[0]), a = Math.min(...xs), b = Math.max(...xs);
  const collar = points.filter((p) => p[0] > a + 4 && p[0] < b - 4 && Math.hypot(p[1], p[2]) > 7).map((p) => p[0]);
  // Half a pin has a stud instead of its other end, and its collar right behind that (step 16 of booklet 2).
  const wide = points.filter((p) => Math.hypot(p[1], p[2]) > 7).map((p) => p[0]), half = points.length && b - a > 20 && b - a <= 30 && wide.length && points.every((p) => Math.hypot(p[1], p[2]) < 9) && (Math.min(...wide) > b - 7 ? { ends: [a], span: [a, b], collar: Math.max(...wide) } : Math.max(...wide) < a + 7 ? { ends: [b], span: [a, b], collar: Math.min(...wide) } : null);
  // A pin with a ball at its other end: only the pin goes into a hole.
  const ball = points.length && /towball/i.test(shape(part).title) && b > 15 ? { ends: [b], span: [a, b], collar: 0 } : null;
  const found = ball ? ball : half ? half : points.length && b - a > 30 && points.every((p) => Math.hypot(p[1], p[2]) < 9) && collar.length ? { ends: [a, b], span: [a, b], collar: (Math.min(...collar) + Math.max(...collar)) / 2 } : stopped(part);
  known.set(part, found);
  return found;
}
// The mouths of the round holes that go right through a part, each with the way in and how long the hole is.
export function mouths(part) {
  // The connection library knows which openings in a beam are holes and which are only hollows.
  const told = rods(part).filter((o) => o.kind === 'hole');
  if (told.length) return told.flatMap(({ ends: [a, b], dir }) => [[a, dir], [b, dir.map((v) => -v)]].map(([at, way]) => ({ at, dir: way.map((v) => v || 0), long: Math.hypot(...a.map((v, k) => v - b[k])) })));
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
const freeHoles = (model) => { const all = tips(model); return holes(model).filter((h, _, list) => !list.some((o) => dot(o.dir, h.dir) < -0.99 && Math.hypot(...o.at.map((v, k) => v - h.at[k])) < 1) && !all.some((t) => slots(t, 20).some((d) => onSlot(t, h, d)))); };
// Where a unit, turned as it is, goes onto the pins of a model or puts its own pins into the model's holes. `way` is how it gets there.
export function pinSpots(model, unit) {
  const list = [], there = holes(model), own = holes(unit), add = (tip, hole, sign, busy) => {
    if (dot(tip.dir, hole.dir) < 0.99) return;
    const deep = slots(tip, 20).find((d) => !taken(tip, busy, d));
    if (deep === undefined) return;
    const seat = hole.at.map((v, k) => v + hole.dir[k] * deep), move = seat.map((v, k) => Math.round((v - tip.at[k]) * sign * 100) / 100 || 0);
    if (!list.some((o) => String(o.move) === String(move))) list.push({ move, way: hole.dir.map((v) => v * sign), deep, at: (sign > 0 ? hole : tip).at });
  };
  for (const t of freeTips(unit)) for (const h of freeHoles(model)) add(t, h, 1, own);
  for (const t of freeTips(model)) for (const h of freeHoles(unit)) add(t, h, -1, there);
  return list;
}
// A thin rod, or a tube that a rod goes into: its length lies along one axis. `thick` is how far it reaches from that axis.
const longs = new Map();
export function long(part) {
  if (longs.has(part)) return longs.get(part);
  const all = shape(part).triangles.flatMap((t) => t.v), span = [0, 1, 2].map((k) => [Math.min(...all.map((v) => v[k])), Math.max(...all.map((v) => v[k]))]), axis = [0, 1, 2].sort((a, b) => span[b][1] - span[b][0] - span[a][1] + span[a][0])[0];
  const thick = Math.max(...all.map((v) => Math.hypot(...v.filter((_, k) => k !== axis)))), [a, b] = span[axis], dir = [0, 1, 2].map((k) => (k === axis ? 1 : 0));
  const rod = thick < 4.5, tube = thick < 10 && [a, b].every((end) => shape(part).axes.some((o) => Math.abs(o.at[axis] - end) < 1 && o.at.every((v, k) => k === axis || Math.abs(v) < 0.5)));
  const found = b - a > 30 && !pin(part) && (rod || tube) ? { rod, dir, ends: [a, b] } : null;
  longs.set(part, found);
  return found;
}
// Rods go through hollow pins, and tubes go over rods (steps 153 and 154). Every place along the line, 10 apart, that nothing else on it takes.
export function threadSpots(model, part) {
  const own = long(part), list = [];
  if (!own) return list;
  const lines = model.flatMap((p) => { const o = pin(p.part) ? { ends: pin(p.part).span, dir: [1, 0, 0], pin: true } : long(p.part); return o ? [{ ...o, at: place(p.at, o.dir.map((v) => v * (o.ends[0] + o.ends[1]) / 2)), way: spin(p.at, o.dir), half: (o.ends[1] - o.ends[0]) / 2 }] : []; });
  const half = (own.ends[1] - own.ends[0]) / 2, middle = own.dir.map((v) => v * (own.ends[0] + own.ends[1]) / 2);
  for (const host of lines.filter((l) => (own.rod ? l.pin : l.rod))) {
    const same = lines.map((l) => { const d = l.at.map((v, k) => v - host.at[k]), t = dot(d, host.way); return { ...l, t, off: Math.hypot(...d.map((v, k) => v - host.way[k] * t)) }; }).filter((l) => l.off < 1 && Math.abs(dot(l.way, host.way)) > 0.99);
    for (let t = -(half + host.half - 10); t <= half + host.half - 10; t += 10) {
      if (same.some((l) => (own.rod ? l.rod : !l.rod) && Math.abs(l.t - t) < l.half + half - 1)) continue;
      // Turned so that its own length lies along the line.
      const y = host.way, x = Math.abs(y[1]) > 0.9 ? [1, 0, 0] : [y[2], 0, -y[0]], n = Math.hypot(...x), u = x.map((v) => v / n), w = [u[1] * y[2] - u[2] * y[1], u[2] * y[0] - u[0] * y[2], u[0] * y[1] - u[1] * y[0]];
      const k = own.dir.indexOf(1), cols = [[y, u, w], [u, y, w], [u, w, y]][k], turn = [0, 1, 2].flatMap((r) => cols.map((c) => c[r]));
      if (turn[0] * (turn[4] * turn[8] - turn[5] * turn[7]) - turn[1] * (turn[3] * turn[8] - turn[5] * turn[6]) + turn[2] * (turn[3] * turn[7] - turn[4] * turn[6]) < 0) for (const r of [0, 1, 2]) { const c = k === 0 ? 1 : 0; turn[r * 3 + c] *= -1; }
      const shift = place([0, 0, 0, ...turn], middle), at = host.at.map((v, i) => Math.round((v + y[i] * t - shift[i]) * 100) / 100);
      if (!list.some((o) => Math.hypot(...at.map((v, i) => v - o[i])) < 1)) list.push([...at, ...turn.map((v) => v || 0)]);
    }
  }
  return list;
}
// How far the holes of a unit are from being in line with the holes, rods and tubes of a model, leaving out the line it already turns about.
export function outOfLine(model, unit, about) {
  const lines = (m) => [...holes(m), ...m.flatMap((p) => { const o = long(p.part); return o ? [{ at: place(p.at, o.dir.map((v) => v * o.ends[0])), dir: spin(p.at, o.dir) }] : []; })];
  const gap = (a, b) => { const d = a.at.map((v, k) => v - b.at[k]), t = dot(d, b.dir); return Math.hypot(...d.map((v, k) => v - b.dir[k] * t)); }, there = lines(model);
  return Math.min(Infinity, ...lines(unit).filter((o) => !about || gap(o, about) > 5).flatMap((o) => there.filter((l) => Math.abs(dot(l.dir, o.dir)) > 0.99).map((l) => gap(o, l))));
}
