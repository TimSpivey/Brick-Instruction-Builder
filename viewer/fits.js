// Pieces that go into an opening of another piece, with no stud between them: a pane that lies against the ledge of a window hole,
// and a door leaf whose hinge pins stand in the holes at the top and bottom of its frame.
import { shape, partLines, combine, turned } from './ldraw-shape.js';
import { hangs } from './shadow.js';
import { windowOf } from './windows.js';

const size = (part) => { const v = shape(part).triangles.flatMap((t) => t.v); return [0, 1, 2].map((k) => [Math.min(...v.map((c) => c[k])), Math.max(...v.map((c) => c[k]))]); };
const mid = ([a, b]) => (a + b) / 2, long = ([a, b]) => b - a;

// Where a line along z through x, y meets the part.
function through(triangles, x, y) {
  const out = [];
  for (const { v: [p, q, r] } of triangles) {
    const d = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]);
    if (Math.abs(d) < 1e-9) continue;
    const s = ((x - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (y - p[1])) / d, t = ((q[0] - p[0]) * (y - p[1]) - (x - p[0]) * (q[1] - p[1])) / d;
    if (s >= 0 && t >= 0 && s + t <= 1) out.push(p[2] + s * (q[2] - p[2]) + t * (r[2] - p[2]));
  }
  return out;
}

// The biggest hole right through a part along z, as [[x from, to], [y from, to]].
const known = new Map();
function opening(part) {
  if (known.has(part)) return known.get(part);
  const { triangles } = shape(part), [X, Y] = size(part), w = Math.ceil(long(X)), h = Math.ceil(long(Y)), open = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) open[i] = through(triangles, X[0] + (i % w) + 0.53, Y[0] + Math.floor(i / w) + 0.53).length ? 0 : 1;
  let best = null;
  for (let i = 0; i < w * h; i++) {
    if (open[i] !== 1) continue;
    const list = [i], box = [w, 0, h, 0]; let edge = false; open[i] = 2;
    for (let n = 0; n < list.length; n++) {
      const x = list[n] % w, y = Math.floor(list[n] / w);
      box[0] = Math.min(box[0], x); box[1] = Math.max(box[1], x + 1); box[2] = Math.min(box[2], y); box[3] = Math.max(box[3], y + 1);
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      for (const [a, b] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) if (a >= 0 && b >= 0 && a < w && b < h && open[b * w + a] === 1) { open[b * w + a] = 2; list.push(b * w + a); }
    }
    if (!edge && list.length > (best?.dots ?? 100)) best = { dots: list.length, at: [[X[0] + box[0], X[0] + box[1]], [Y[0] + box[2], Y[0] + box[3]]] };
  }
  known.set(part, best?.at ?? null);
  return best?.at ?? null;
}

// Upright round pins and holes, by their middle: those found near the top as well as near the bottom of the part.
function hinges(part) {
  const list = [];
  (function walk(name, at, deep) {
    for (const l of partLines(name)) {
      const here = combine(at, l.at), file = l.file.toLowerCase().replace(/\.dat$/, '');
      if (/^(48\\)?\d+-\d+cyl/.test(file)) {
        const wide = Math.hypot(here[3], here[9]), level = Math.hypot(here[4], here[10]);
        if (level < 0.01 && wide > 1.9 && wide < 4.2) list.push({ x: here[0], z: here[2], y: here[1] });
      } else if (deep < 4 && !/^(stud|\d+-\d|48|box|rect|ring)/.test(file)) walk(file, here, deep + 1);
    }
  })(part, turned(0), 0);
  const Y = size(part)[1], spots = [];
  for (const c of list) {
    if (spots.some((s) => Math.hypot(s.x - c.x, s.z - c.z) < 0.1)) continue;
    const same = list.filter((o) => Math.hypot(o.x - c.x, o.z - c.z) < 0.1).map((o) => o.y);
    if (Math.min(...same) < Y[0] + 0.15 * long(Y) && Math.max(...same) > Y[1] - 0.15 * long(Y)) spots.push({ x: c.x, z: c.z });
  }
  return spots;
}

// How a leaf hangs, as seen from its frame: the line it swings about, its top and bottom, which way it lies when shut, and the side it swings out to.
const hinge = (at, own, well) => ({ x: well.x, z: well.z, y: own[1].map((v) => v + at[1]), shut: [Math.sign(at[3] * (own[0][0] + own[0][1]) / 2 + at[0] - well.x) || 1, 0], out: [0, Math.sign(well.z) || 1] });

// Every way `guest` goes into `host`: its place as seen from the host.
export function fits(host, guest) {
  const hole = opening(host), own = size(guest), wide = size(host);
  if (!hole) return [];
  if (windowOf(host, guest)) return [{ kind: 'pane', at: turned(0) }];
  const list = [], over = [0, 1].map((k) => long(own[k]) - long(hole[k]));
  // A pane is a little larger than the hole, and rests on the ledge around it.
  if (over.every((o) => o > -1 && o < 9) && long(own[2]) < 8) {
    const { triangles } = shape(host), faces = [], X = [mid(hole[0]) - long(own[0]) / 2 + 0.6, mid(hole[0]) + long(own[0]) / 2 - 0.6];
    for (const x of X) for (const f of [0.3, 0.4, 0.6, 0.7]) { const z = through(triangles, x, hole[1][0] + f * long(hole[1])); if (z.length) faces.push([Math.min(...z), Math.max(...z)]); }
    if (faces.length > 4) {
      const low = Math.min(...faces.map((f) => f[0])), high = Math.max(...faces.map((f) => f[1])), front = low - wide[2][0] > wide[2][1] - high;
      const z = front ? low - own[2][1] : high - own[2][0];
      list.push({ kind: 'pane', at: combine([mid(hole[0]) - mid(own[0]), mid(hole[1]) - mid(own[1]), z, 1, 0, 0, 0, 1, 0, 0, 0, 1], turned(0)) });
    }
  }
  // A leaf fills the opening, with its pins in the holes on one side of it.
  if (over.every((o) => Math.abs(o) < 8)) {
    // The connection library knows where the hinge of a door goes in its frame.
    const hung = hangs(host).flatMap((well) => hangs(guest).filter((pin) => pin.group === well.group && pin.radius === well.radius && pin.long === well.long && Math.abs(pin.x - mid(own[0])) > 0.35 * long(own[0])).flatMap((pin) => [0, 2].flatMap((q) => {
      const t = turned(q), at = [well.x - t[3] * pin.x - t[5] * pin.z, well.y - pin.y, well.z - t[9] * pin.x - t[11] * pin.z, ...t.slice(3)], ends = own[0].map((v) => t[3] * v + at[0]);
      return Math.min(...ends) > hole[0][0] - 3 && Math.max(...ends) < hole[0][1] + 3 ? [{ kind: 'leaf', q, at, hinge: hinge(at, own, well) }] : [];
    })));
    if (hung.length) return [...list, ...hung];
    for (const pin of hinges(guest)) for (const well of hinges(host)) for (const q of [0, 2]) {
    const t = turned(q), x = t[3] * pin.x + t[5] * pin.z, z = t[9] * pin.x + t[11] * pin.z, at = [well.x - x, mid(hole[1]) - mid(own[1]), well.z - z, ...t.slice(3)];
    const ends = own[0].map((v) => t[3] * v + at[0]);
    if (Math.min(...ends) > hole[0][0] - 3 && Math.max(...ends) < hole[0][1] + 3) list.push({ kind: 'leaf', q, at, hinge: hinge(at, own, well) });
    }
  }
  return list;
}
