// Mirror images: what is built on one side of a model often comes back on the other side, such as wheels.
// A placement stays a real turn and never becomes a reflection. A piece that is the same on both sides is only turned round, and a piece that
// comes in a left and a right version (29119 and 29120) has the other one as its image. A piece with neither has no image.
import { combine, inverse, place, shape } from './ldraw-shape.js';
import { overlap } from './overlaps.js';

const NEAR = 0.6; // LDraw units that two parts may differ and still be each other's image
const flat = new Map(), images = new Map(), turns = new Map();
const span = (list) => [0, 1, 2].map((k) => { let a = Infinity, b = -Infinity; for (const p of list) { a = Math.min(a, p[k]); b = Math.max(b, p[k]); } return [a, b]; });
// The corners of a part, without its studs, and where those are.
export function outline(part) {
  if (!flat.has(part)) {
    const s = shape(part), unique = (list) => [...new Map(list.map((v) => [v.map((c) => Math.round(c * 4)).join(), v])).values()], body = unique(s.triangles.filter((t) => !t.stud).flatMap((t) => t.v));
    const points = body.length ? body : unique(s.triangles.flatMap((t) => t.v)), box = span(points);
    flat.set(part, { points, studs: s.allStuds.flatMap(({ at, down }) => [at, at.map((v, k) => v + 4 * down[k])]), box, middle: box.map(([a, b]) => (a + b) / 2) });
  }
  return flat.get(part);
}
// Wheels and tyres turn round, so the holes and the tread do not have to match: how far their corners are from the axle does. The library has the axle along z.
const rolls = (part) => /^0 [~=_]?(Wheel|Tyre)\b/i.test(shape(part).title);
const seen = (part, list) => (rolls(part) ? list.map(([x, y, z]) => [Math.hypot(x, y), z, 0]) : list);
export const middleOf = (p) => place(p.at, outline(p.part).middle);

// The 24 ways to turn a piece in steps of 90 degrees, the smallest turns first.
const TURNS = [];
for (const [x, y, z] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) for (const a of [1, -1]) for (const b of [1, -1]) for (const c of [1, -1]) {
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0]; m[x] = a; m[3 + y] = b; m[6 + z] = c;
  if (m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) > 0) TURNS.push(m);
}
TURNS.sort((a, b) => b[4] - a[4] || b[0] + b[8] - a[0] - a[8]); // studs stay up where that is possible

const grid = (list) => { const cells = new Map(); for (const p of list) { const k = p.map((v) => Math.floor(v / 2)).join(); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(p); } return cells; };
const near = (cells, [x, y, z]) => { const c = [x, y, z].map((v) => Math.floor(v / 2)); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const q of cells.get(`${c[0] + i},${c[1] + j},${c[2] + k}`) ?? []) if (Math.hypot(q[0] - x, q[1] - y, q[2] - z) < NEAR) return true; return false; };
const covers = (list, cells, share) => { let miss = Math.floor(list.length * (1 - share)); for (const p of list) if (!near(cells, p) && --miss < 0) return false; return true; };

// How part `b` has to be turned and moved to be part `a` with its left and right swapped, or null when it cannot.
function imageOf(a, b) {
  const key = `${a} ${b}`;
  if (images.has(key)) return images.get(key);
  let found = null;
  const flip = ([x, y, z]) => [-x, y, z], A = outline(a), B = outline(b), want = A.points.map(flip), box = span(want), cells = grid(seen(a, want)), studs = A.studs.map(flip), studCells = grid(studs);
  if (A.studs.length === B.studs.length) for (const t of TURNS) {
    const turn = [0, 0, 0, ...t], own = span(B.points.map((p) => place(turn, p)));
    if (rolls(b) && Math.abs(t[8]) < 0.5) continue;
    if (own.some(([l, h], k) => Math.abs(h - l - (box[k][1] - box[k][0])) > NEAR)) continue;
    const at = [...own.map(([l, h], k) => Math.round(((box[k][0] + box[k][1]) / 2 - (l + h) / 2) * 100) / 100 || 0), ...t], put = (p) => place(at, p), mine = B.points.map(put), mineStuds = B.studs.map(put);
    if (covers(mineStuds, studCells, 1) && covers(studs, grid(mineStuds), 1) && covers(seen(b, mine), cells, 0.97) && covers(seen(a, want), grid(seen(b, mine)), 0.97)) { found = at; break; }
  }
  images.set(key, found);
  return found;
}

// The image of a placed piece across the plane where x (axis 0) or z (axis 2) is `at`, made with `part`. Null when that part is not its image.
export function mirrored(p, { axis, at }, part = p.part) {
  const own = imageOf(p.part, part);
  if (!own) return null;
  const m = [...p.at];
  m[axis] = 2 * at - m[axis];
  for (const k of [3, 4, 5]) m[k + axis * 3] *= -1; // the world's side is swapped
  for (const k of [3, 6, 9]) m[k] *= -1; // and the piece's own, so that it is a turn again
  return { ...p, part, at: combine(m, own).map((v) => Math.round(v * 1e4) / 1e4 || 0) };
}

// Whether two pieces look the same where they are: turning a round or an even piece changes nothing.
export function alike(a, b, far = 1) {
  if (a.part !== b.part || a.colour !== b.colour) return false;
  const p = middleOf(a), q = middleOf(b);
  if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > far) return false;
  if (a.at.every((v, k) => Math.abs(v - b.at[k]) < (k < 3 ? 0.5 : 0.01))) return true;
  // It only depends on how the one is turned as seen from the other.
  const turn = combine(inverse([0, 0, 0, ...a.at.slice(3)]), [0, 0, 0, ...b.at.slice(3)]).slice(3), key = `${a.part} ${turn.map((v) => Math.round(v * 100) || 0).join()}`;
  if (!turns.has(key)) {
    const { points, studs, middle } = outline(a.part), about = (v) => { const [x, y, z] = place([0, 0, 0, ...turn], v.map((c, k) => c - middle[k])); return [x + middle[0], y + middle[1], z + middle[2]]; };
    turns.set(key, covers(studs.map(about), grid(studs), 1) && (!rolls(a.part) || Math.abs(turn[8]) > 0.99) && covers(seen(a.part, points.map(about)), grid(seen(a.part, points)), 0.97));
  }
  return turns.get(key);
}

// The planes that a model is the same on both sides of, the best first: { axis, at, pairs, self }. "pairs" are pieces that have their image across it.
export function planesOf(pieces) {
  const spots = pieces.map(middleOf), found = new Map();
  for (const axis of [0, 2]) {
    // Only pieces of one color that are straight across from each other can be a pair.
    const across = 2 - axis, rows = Map.groupBy(pieces.keys(), (i) => `${pieces[i].colour} ${Math.round(spots[i][1])}`);
    for (const row of rows.values()) for (const i of row) for (const j of row) {
      if (j < i || Math.abs(spots[i][across] - spots[j][across]) > 1 || Math.abs(spots[i][1] - spots[j][1]) > 1 || i !== j && Math.abs(spots[i][axis] - spots[j][axis]) < 2) continue;
      const at = Math.round(spots[i][axis] + spots[j][axis]) / 2, image = mirrored(pieces[i], { axis, at }, pieces[j].part);
      if (!image || !alike(image, pieces[j])) continue;
      const key = `${axis} ${at}`, plane = found.get(key) ?? { axis, at, pairs: 0, self: 0 };
      if (i === j) plane.self++; else plane.pairs += 2;
      found.set(key, plane);
    }
  }
  return [...found.values()].sort((a, b) => b.pairs + b.self / 2 - a.pairs - a.self / 2);
}

// How much of a model is the same on both sides of a plane, from 0 to 1. A vehicle is mostly over 0.7, a house mostly under 0.3.
export const evenness = (plane, pieces) => (pieces.length ? Math.min(1, (plane.pairs + plane.self) / pieces.length) : 0);
// Below this a mirrored place is hardly ever the right one (7% of 293, in sets 60447, 60494, 60500 and 76467). Above it, the first of mirroredPlaces is right in 85% of 282.
export const EVEN = 0.6;

const EYE = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], own = new Map();
// The turns after which a part looks the same, as placements in its own space.
function sameTurns(part) {
  if (!own.has(part)) {
    const { middle } = outline(part), piece = { part, colour: 0, at: EYE };
    own.set(part, TURNS.map((t) => { const at = [0, 0, 0, ...t], m = place(at, middle); return [...middle.map((v, k) => v - m[k]), ...t]; }).filter((at) => alike(piece, { ...piece, at })));
  }
  return own.get(part);
}
const reach = (p) => Math.hypot(...outline(p.part).box.map(([a, b]) => b - a)) / 2 + 4;
const close = (a, b) => { const p = middleOf(a), q = middleOf(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < reach(a) + reach(b); };

// Where a piece or small assembly would mirror one that stands on the other side, and nothing stands yet: placements, the most likely first.
// mine: its pieces, as they are when it is at the origin. others: what is in the model, in the order it was placed.
// Only what was placed lately counts, as the other side mostly follows at once.
export function mirroredPlaces(mine, others, { lately = 20, most = 3 } = {}) {
  if (!mine.length || mine.length > 30 || !others.length) return [];
  const planes = planesOf(others), best = planes[0] && planes[0].pairs + planes[0].self / 2;
  if (!planes.length || evenness(planes[0], others) < EVEN) return [];
  const found = [], [first] = mine, back = inverse(first.at);
  const from = others.map((p, i) => ({ p, i })).slice(-(lately + mine.length - 1)).reverse().filter(({ p }) => p.colour === first.colour);
  for (const plane of planes.filter((o) => o.pairs + o.self / 2 >= best / 2)) for (const { p, i } of from) {
    const image = mirrored(p, plane, first.part);
    if (!image) continue;
    for (const turn of sameTurns(first.part)) {
      const at = combine(combine(image.at, turn), back).map((v) => Math.round(v * 1e4) / 1e4 || 0), unit = mine.map((m) => ({ ...m, at: combine(at, m.at) }));
      // Every piece of it has to have its image, and to be missing itself.
      if (!unit.every((u) => others.some((o) => o.colour === u.colour && [mirrored(o, plane, u.part)].some((m) => m && alike(m, u))))) continue;
      if (unit.some((u) => others.some((o) => alike(o, u))) || found.some((f) => unit.every((u, k) => alike(u, f.unit[k])))) break;
      found.push({ at, unit, plane, even: evenness(plane, others), age: others.length - i });
      break;
    }
  }
  const free = [];
  for (const f of found.sort((a, b) => b.even - a.even || a.age - b.age)) {
    if (free.length === most) break;
    // What stands there just as it does on the first side is not in its way.
    const paired = (o) => others.some((q) => { const m = q.colour === o.colour && mirrored(o, f.plane, q.part); return m && alike(m, q); });
    if (!f.unit.some((u) => others.some((o) => close(u, o) && !paired(o) && overlap(u, o, 1).depth > 1.5))) free.push({ at: f.at, even: f.even, age: f.age });
  }
  return free;
}
