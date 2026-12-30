// A hinge that swings sideways divides a model in two halves, and a booklet draws them at another angle on some pages than on others: the corner of a
// house stands open on one page and is folded further on the next. A model has one angle for all steps, so the half that swings is turned to the
// page's angle for looking at that page and placing the new pieces, and put back afterwards. A new piece goes back with the half that it sits on.
import { DARK, combine, inverse, layer, middle, place, project, shape } from './ldraw-shape.js';
import { body, near } from './joints.js';
import { settle } from './closeup.js';

const BASE = '3831', TOP = '3830', STILL = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const boxOf = ({ part, at }) => { const v = shape(part).triangles.flatMap((t) => t.v.map((p) => place(at, p))); return [0, 1, 2].map((k) => v.reduce(([a, b], p) => [Math.min(a, p[k]), Math.max(b, p[k])], [Infinity, -Infinity])); };
const holds = (a, b) => [[a, b], [b, a]].some(([up, low]) => (up.takes ?? up.cells).some((c) => low.studs.some((s) => Math.abs(c[1] - s[1]) < 1.2 && near(c, s))));
const gap = (a, b) => Math.hypot(...a.map(([l, h], k) => Math.max(0, b[k][0] - h, l - b[k][1])));

// The half that swings, as the numbers of its pieces, and the axis [x, z] it swings about. Null when nothing swings.
export function halves(model) {
  const pairs = model.flatMap((p, i) => (p.part !== BASE || p.at[7] < 0.999 ? [] : model.flatMap((o, k) => (o.part === TOP && Math.hypot(...[0, 1, 2].map((n) => o.at[n] - p.at[n])) < 1 ? [[i, k]] : []))));
  if (!pairs.length) return null;
  const [x, , z] = model[pairs[0][0]].at;
  if (!pairs.every(([i]) => Math.hypot(model[i].at[0] - x, model[i].at[2] - z) < 2)) return null; // hinges beside each other hold it still
  const bodies = model.map((p) => body(p.part, p.at)), group = model.map((_, i) => i), top = (i) => { while (group[i] !== i) i = group[i]; return i; };
  for (let i = 0; i < model.length; i++) for (let k = 0; k < i; k++) if (top(i) !== top(k) && holds(bodies[i], bodies[k])) group[top(i)] = top(k);
  // What is held in another way, by a clip, a pin or a stud on the side, goes with what is closest to it.
  const a = new Set(pairs.map(([i]) => i)), b = new Set(pairs.map(([, k]) => k)), boxes = model.map(boxOf), side = new Map();
  for (const i of a) side.set(top(i), 0);
  for (const k of b) { if (side.get(top(k)) === 0) return null; side.set(top(k), 1); }
  for (;;) {
    let best = null;
    for (let i = 0; i < model.length; i++) if (!side.has(top(i))) for (let k = 0; k < model.length; k++) if (side.has(top(k))) { const far = gap(boxes[i], boxes[k]); if (!best || far < best.far) best = { far, i, k }; }
    if (!best) break;
    side.set(top(best.i), side.get(top(best.k)));
  }
  const swings = model.flatMap((_, i) => (side.get(top(i)) === 1 ? [i] : []));
  return swings.length < 2 || swings.length > model.length - 2 ? null : { swings: new Set(swings), axis: [x, z] };
}
// How far the hinge stands open: the upper half against the lower one, in degrees.
export function hingeAngle(model, { swings }) {
  const base = model.find((p, i) => p.part === BASE && !swings.has(i)), top = model.find((p, i) => p.part === TOP && swings.has(i)), a = combine(inverse(base.at), top.at);
  return Math.atan2(a[5], a[3]) * 180 / Math.PI;
}
export const turnAbout = ([x, z], degrees) => { const r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return combine(combine([x, 0, z, 1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 0, c, 0, s, 0, 1, 0, -s, 0, c]), [-x, 0, -z, 1, 0, 0, 0, 1, 0, 0, 0, 1]); };

// Points along the long lines of some of the pieces, where nothing hides them when the model stands like this.
function shownPoints(page, camera, model, which) {
  const { w, h } = page, { depth } = layer(model, camera, w, h), list = [];
  model.forEach(({ part, at }, i) => {
    if (!which(i)) return;
    for (const { ends, sides } of shape(part).lines) {
      if (sides.length) continue;
      const [a, b] = ends.map((v) => place(at, v)), [p, q] = [a, b].map((v) => land(v, camera)), length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (length < 12) continue; // studs and curves, of which there are too many alike
      const n = Math.round(length / 6);
      for (let k = 1; k < n; k++) {
        const v = a.map((c, m) => c + (b[m] - c) * k / n), [x, y, z] = land(v, camera), X = Math.floor(x), Y = Math.floor(y), j = Y * w + X;
        if (X < 1 || Y < 1 || X >= w - 1 || Y >= h - 1 || z < Math.min(depth[j], depth[j - 1], depth[j + 1], depth[j - w], depth[j + w]) - 1) continue;
        list.push({ v, to: b });
      }
    }
  });
  return list;
}
const land = (v, camera) => { const q = project(v, camera); return [q[0] * camera.scale + camera.x, q[1] * camera.scale + camera.y, q[2]]; };
// The share of those points that lies on a printed line, when they are turned.
function onLines({ w, h, labels }, camera, points, turn) {
  let found = 0;
  for (const { v, to } of points) {
    const [x, y] = land(place(turn, v), camera), [X, Y] = land(place(turn, to), camera), size = Math.hypot(X - x, Y - y) || 1, nx = -(Y - y) / size, ny = (X - x) / size;
    if (x < 3 || y < 3 || x >= w - 3 || y >= h - 3) continue;
    if ([0, 1.5, -1.5].some((d) => labels[Math.floor(y + d * ny) * w + Math.floor(x + d * nx)] === DARK)) found++;
  }
  return found / Math.max(1, points.length);
}

// How far one half is turned on this page, from where it is in the model. Whichever half has more of its lines on the page is the one that stays, and
// "swings" are the numbers of the other one's pieces. from(half, turned, wide) gives the views to begin with: near that of the step before, turned by quarters, or some way round from it. "sure" when the lines tell it well.
export function swingOnPage(page, model, { swings, axis }, from) {
  const other = new Set(model.flatMap((_, i) => (swings.has(i) ? [] : [i]))), aim = middle(model);
  const fit = (turned, wide) => [swings, other].flatMap((turns) => { const half = model.filter((_, i) => !turns.has(i)); return from(half, turned, wide).map((c) => ({ turns, ...settle(page, { ...c, aim }, half) })); }).sort((a, b) => b.share - a.share)[0];
  let best = fit(false);
  if (best.share < 0.45) { const next = fit(true); if (next.share > best.share + 0.1) best = next; } // the page can show the model from another side
  // The step before can have been laid over its page a few degrees off, as neither half fits when the hinge stands differently (step 62 of the same build).
  if (best.share < 0.45) { const next = fit(false, true); if (next.share > best.share + 0.1) best = next; }
  let { camera: at, share: stays, turns } = best;
  const pose = (degrees) => { const t = turnAbout(axis, degrees); return model.map((p, i) => (turns.has(i) ? { ...p, at: combine(t, p.at) } : p)); };
  // What hides what hardly changes over a few degrees, so it is drawn again only once the angle is about known.
  const sweep = (from, reach, step) => {
    const back = turnAbout(axis, -from), points = shownPoints(page, at, pose(from), (i) => turns.has(i)).map(({ v, to }) => ({ v: place(back, v), to: place(back, to) })), list = [];
    for (let k = -Math.round(reach / step); k <= Math.round(reach / step); k++) list.push({ degrees: from + k * step, share: onLines(page, at, points, turnAbout(axis, from + k * step)) });
    return { list, points };
  };
  const top = (list) => list.reduce((a, b) => (b.share > a.share ? b : a)), first = sweep(0, 60, 0.25), about = top(first.list), rough = top(sweep(about.degrees, 2, 0.05).list);
  // Both halves together show better how the model stands, and then the angle can be told better.
  const both = settle(page, at, pose(rough.degrees));
  if (both.share > 0.4 && Math.abs(both.camera.up - at.up) < 2) at = both.camera;
  const fine = sweep(rough.degrees, 2, 0.05), now = top(fine.list);
  const was = onLines(page, at, fine.points, STILL), next = Math.max(...first.list.filter((o) => Math.abs(o.degrees - now.degrees) > 2).map((o) => o.share));
  return { swings: turns, degrees: now.degrees, camera: at, stays, was, now: now.share, next, sure: stays > 0.4 && fine.points.length > 200 && now.share > 0.4 && now.share > was + 0.1 && now.share > next + 0.1 };
}

// The page's angle is measured to a few tenths of a degree, so what goes back can lie that far off the studs it is on: the small turn and move that
// puts it on them exactly.
function seat(unit, model) {
  const own = unit.map((p) => body(p.part, p.at)), all = model.map((p) => body(p.part, p.at)), pairs = [];
  const add = (up, low, mine) => { for (const c of up.takes ?? up.cells) for (const s of low.studs) if (Math.abs(c[1] - s[1]) < 1.2 && Math.hypot(c[0] - s[0], c[2] - s[2]) < 2.5) pairs.push(mine ? [c, s] : [s, c]); };
  for (const a of own) for (const b of all) { add(a, b, true); add(b, a, false); }
  if (pairs.length < 2) return STILL;
  const mean = (k, i) => pairs.reduce((sum, p) => sum + p[k][i], 0) / pairs.length, from = [mean(0, 0), mean(0, 2)], to = [mean(1, 0), mean(1, 2)];
  let turn = 0, size = 0;
  for (const [a, b] of pairs) { const [x, z, u, w] = [a[0] - from[0], a[2] - from[1], b[0] - to[0], b[2] - to[1]]; turn += z * u - x * w; size += x * u + z * w; }
  const degrees = Math.atan2(turn, size) * 180 / Math.PI;
  if (!(size > 0) || Math.abs(degrees) > 2) return STILL;
  return combine([to[0] - from[0], 0, to[1] - from[1], 1, 0, 0, 0, 1, 0, 0, 0, 1], turnAbout(from, degrees));
}

// Turns the half that swings to the page's angle, and back again.
export function posed(model, { swings, axis }, degrees) {
  const t = turnAbout(axis, degrees), put = (p) => ({ ...p, at: combine(t, p.at), ...(p.assembly && { assembly: { ...p.assembly, at: combine(t, p.assembly.at) } }) });
  const turned = model.map((p, i) => (swings.has(i) ? put(p) : p)), bodies = turned.map((p) => body(p.part, p.at)), boxes = turned.map(boxOf), back = turnAbout(axis, -degrees);
  // How a new unit goes back: with the half it sits on, or else the one it is closest to. Null when it holds both.
  const home = (unit) => {
    const own = unit.map((p) => body(p.part, p.at)), on = new Set(bodies.flatMap((b, i) => (own.some((o) => holds(o, b)) ? [swings.has(i)] : [])));
    if (on.size > 1) return null;
    if (!on.size) { const mine = unit.map(boxOf), [near] = boxes.map((b, i) => ({ i, far: Math.min(...mine.map((m) => gap(m, b))) })).sort((a, b) => a.far - b.far); on.add(swings.has(near.i)); }
    return [...on][0] ? combine(seat(unit.map((p) => ({ ...p, at: combine(back, p.at) })), model), back) : STILL;
  };
  return { model: turned, home };
}
