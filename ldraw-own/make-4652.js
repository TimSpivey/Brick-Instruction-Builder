// Writes parts/4652.dat, the hood of set 60447 (LEGO ID 6528238), which the LDraw libraries do not have yet.
// Change a size here and run: node ldraw-own/make-4652.js
// Units are LDraw's: 20 = one stud, 8 = one plate, Y points down. Top of the studs' plate is y 0, the studs are at z 0, the front is at z -90.
// The part is seen from above as flat cells. Each cell is a pile of solid layers, and the surface around all of them is what gets written.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { ShapeUtils, Vector2 } = await import(new URL('../viewer/node_modules/three/build/three.module.js', import.meta.url));

// ---- Sizes read off the booklet's drawings (within about 0.5)
const BACK = 10, FRONT = -90, SIDE = 60, CORNER = -80, RIM = 8, BOTTOM = 16;
const HOLE = 36, HOLE_BACK = -10, HOLE_FRONT = -70;  // the opening: 72 x 60
const LEDGE = 3, LEDGE_TOP = 8, LEDGE_LOW = 11, LEDGE_END = 23; // what the closed panel's hinge rests on
const PIN = 4, PIN_R = 2;                            // the hinge's middle is 4 below the top and 4 from the opening's end
// The line where the flat middle meets the sloping side: [z, x, y], with the point of the rim (z) it is joined to.
const CURVE = 29;                                    // radius of the nose, which starts at HOLE_FRONT
const nose = (z) => z >= HOLE_FRONT ? 0 : CURVE - Math.sqrt(CURVE ** 2 - (z - HOLE_FRONT) ** 2);
const CREASE = [[10, 50, 10], [-30, 48.4, -20], [-40, 47.5, -35], [-50, 46.5, -45], [-60, 45.6, -55], [-70, 44.4, -63], [-75, 43.5, -69], [-80, 42.5, -74], [-85, 41.4, -78], [-90, 40, -80]].map(([z, x, rim]) => ({ z, x, y: z === FRONT ? RIM : nose(z), rim }));
// ---- Sizes estimated from part 45677, as the booklet never shows them
const TOP = 4, WALL = 4;                             // thickness of the top and of the outer walls
const NOTCH = 11.1;                                  // top of the notch in the front corners (this one does show)

const at = (tri, x, z) => { const [a, b, c] = tri, d = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]); const u = ((x - a[0]) * (c[2] - a[2]) - (z - a[2]) * (c[0] - a[0])) / -d, v = ((b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0])) / -d; return a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]); };
const flatInside = (poly, x, z) => { let s = 0; return poly.every((a, i) => { const b = poly[(i + 1) % poly.length], c = (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]); if (Math.abs(c) < 1e-9) return true; if (!s) s = Math.sign(c); return Math.sign(c) === s; }); };
const over = (tri, x, z) => flatInside(tri.map((p) => [p[0], p[2]]), x, z);

const wing = [];
CREASE.slice(1).forEach((b, i) => { const a = CREASE[i]; wing.push([[a.x, a.y, a.z], [SIDE, RIM, a.rim], [SIDE, RIM, b.rim]], [[a.x, a.y, a.z], [b.x, b.y, b.z], [SIDE, RIM, b.rim]]); });
const steps = [BACK, HOLE_FRONT, -75, -80, -85, FRONT], heightAt = (z) => z === FRONT ? RIM : nose(z);
const middle = steps.slice(1).map((b, i) => [[0, heightAt(steps[i]), steps[i]], [1, heightAt(steps[i]), steps[i]], [0, heightAt(b), b]]);
const strip = (list, z) => list[Math.max(0, steps.slice(1).findIndex((b) => z >= b))];
const top = (x, z) => { const t = wing.find((w) => over(w, x, z)); return t ?? strip(middle, z); };

// The hollow under the sides, 12 wide: a stud fits in it. Its roof comes down to the notch at the front.
const IN = 44, OUT = SIDE - WALL, KINK = 48, Z1 = -60, Z2 = -78;
const roofs = [
  [[IN, TOP, 0], [KINK, TOP, 0], [IN, TOP, -1]], [[KINK, TOP, 0], [OUT, 8, 0], [KINK, TOP, -1]],
  [[IN, TOP, Z1], [KINK, TOP, Z1], [IN, NOTCH, Z2]], [[KINK, TOP, Z1], [OUT, 8, Z1], [OUT, NOTCH, Z2]], [[KINK, TOP, Z1], [KINK, NOTCH, Z2], [OUT, NOTCH, Z2]],
  [[0, NOTCH, 0], [1, NOTCH, 0], [0, NOTCH, 1]]];
const roof = (x, z) => z > Z1 ? (x < KINK ? roofs[0] : roofs[1]) : z < Z2 ? roofs[5] : x < KINK ? roofs[2] : over(roofs[3], x, z) ? roofs[3] : roofs[4];
const HOLLOW = [[IN, 6], [OUT, 6], [OUT, -82], [46.1, -86.95], [IN, -80]];      // up to the notch
const NOSE = [[0, -74], [41, -74], [41, -81], [42.4, -84.8], [40, -86], [0, -86]]; // under the front
const noseRoof = [[0, 4.5, -74], [1, 4.5, -74], [0, 10, -86]];
const level = (y) => [[0, y, 0], [1, y, 0], [0, y, 1]];
const ARCH = Array.from({ length: 9 }, (_, i) => [PIN_R * Math.cos(i * Math.PI / 8), PIN - PIN_R * Math.sin(i * Math.PI / 8)]);
const SLOTS = [HOLE_BACK - PIN, HOLE_FRONT + PIN], SIDEWAYS = 32, DEEP = 2;

// Solid layers under a point, from the top down: [upper surface, lower surface].
function layers(x, z) {
  const all = (low) => [[top(x, z), Array.isArray(low) ? low : level(low)]], shelf = [level(LEDGE_TOP), level(LEDGE_LOW)];
  const slot = (d, turn) => { const i = ARCH.findIndex(([v], k) => ARCH[k + 1] && d <= v && d >= ARCH[k + 1][0]); const p = ([v, y], o) => turn === 'z' ? [o, y, v] : [v, y, o]; return i < 0 ? null : [p(ARCH[i], 0), p(ARCH[i + 1], 0), p(ARCH[i], 1)]; };
  const move = (tri, dx, dz) => tri.map(([a, b, c]) => [a + dx, b, c + dz]);
  if (x < HOLE && z < HOLE_BACK && z > HOLE_FRONT) {
    const end = z > HOLE_BACK - LEDGE || z < HOLE_FRONT + LEDGE;
    return x > HOLE - LEDGE || (end && x > LEDGE_END) ? [shelf] : [];
  }
  if (z > 6) return all(x < 20 ? 8 : BOTTOM);
  if (z > -6) return x < 20 ? all(TOP) : x < 24 ? all(BOTTOM) : x < IN ? all(TOP) : x < OUT ? all(roof(x, z)) : all(BOTTOM);
  const nearEnd = (z > HOLE_BACK && z < HOLE_BACK + DEEP) || (z < HOLE_FRONT && z > HOLE_FRONT - DEEP);
  if (nearEnd && Math.abs(x - SIDEWAYS) < PIN_R) return [[top(x, z), move(slot(x - SIDEWAYS, 'x'), SIDEWAYS, 0)], shelf];
  if (z > HOLE_BACK) { if (x < 20) return all(8); if (x < 30) return all(BOTTOM); if (x < 41) return all(LEDGE_LOW); }
  if (z < HOLE_FRONT && z > -74 && x < 41) return all(x < LEDGE_END ? 8 : LEDGE_LOW);
  if (flatInside(NOSE, x, z)) return all(noseRoof);
  if (flatInside(HOLLOW, x, z)) return all(roof(x, z));
  if (z < HOLE_BACK && z > HOLE_FRONT && x < 41) {
    const c = SLOTS.find((s) => Math.abs(z - s) < PIN_R);
    return c !== undefined && x < HOLE + DEEP ? [[top(x, z), move(slot(z - c, 'z'), 0, c)], shelf] : all(LEDGE_LOW);
  }
  return all(BOTTOM);
}

// ---- Cut the outline into cells along every line where something changes
const turn = (p) => Math.sign(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0));
let cells = [[[0, BACK], [SIDE, BACK], [SIDE, CORNER], [40, FRONT], [0, FRONT]]];
const cuts = [], line = (a, b) => cuts.push([a, b, false]), cut = (a, b) => cuts.push([a, b, true]), along = (poly) => poly.forEach((p, i) => cut(p, poly[(i + 1) % poly.length]));
for (const x of [20, LEDGE_END, 24, 30, HOLE - LEDGE, HOLE, HOLE + DEEP, 41, IN, KINK, OUT]) line([x, 0], [x, 1]);
for (const z of [6, -6, HOLE_BACK, HOLE_BACK + DEEP, HOLE_BACK - LEDGE, HOLE_FRONT + LEDGE, HOLE_FRONT, HOLE_FRONT - DEEP, -74, Z1, Z2, ...steps.slice(2, -1)]) line([0, z], [1, z]);
for (const [v] of ARCH) {
  for (const z of [HOLE_BACK, HOLE_FRONT - DEEP]) cut([SIDEWAYS + v, z], [SIDEWAYS + v, z + DEEP]);
  for (const s of SLOTS) cut([HOLE, s + v], [HOLE + DEEP, s + v]);
}
for (const w of [...wing, ...roofs.slice(3, 5)]) along(w.map((p) => [p[0], p[2]]));
along(HOLLOW); along(NOSE);
const NEAR = 1e-6;
for (const [[ax, az], [bx, bz], short] of cuts) {
  const long = Math.hypot(bx - ax, bz - az), side = (p) => ((bx - ax) * (p[1] - az) - (bz - az) * (p[0] - ax)) / long, next = [];
  for (const c of cells) {
    const s = c.map(side);
    if (Math.max(...s) < NEAR || Math.min(...s) > -NEAR) { next.push(c); continue; }
    if (short) { // only cells that the stretch itself runs through
      let from = 0, to = 1;
      c.forEach((p, i) => { const q = c[(i + 1) % c.length], d = (r) => ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) * turn(c), u = d([ax, az]), v = d([bx, bz]); if (u < 0 && v < 0) to = -1; else if (u < 0) from = Math.max(from, u / (u - v)); else if (v < 0) to = Math.min(to, u / (u - v)); });
      if ((to - from) * long < 0.01) { next.push(c); continue; }
    }
    const one = [], two = [];
    c.forEach((p, i) => {
      const q = c[(i + 1) % c.length], t = s[(i + 1) % c.length], u = Math.abs(s[i]) < NEAR ? 0 : s[i], w = Math.abs(t) < NEAR ? 0 : t;
      if (u >= 0) one.push(p); if (u <= 0) two.push(p);
      if (u * w < 0) { const m = [p[0] + (q[0] - p[0]) * u / (u - w), p[1] + (q[1] - p[1]) * u / (u - w)]; one.push(m); two.push(m); }
    });
    next.push(one, two);
  }
  cells = next;
}
const area = (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
cells = cells.filter((c) => c.length > 2 && Math.abs(area(c)) > 1e-4).map((c) => area(c) < 0 ? c.reverse() : c);

// ---- The surface around the solid layers, as flat faces
const spots = []; // corners that lie on top of each other become one
const spot = (p) => { let i = spots.findIndex((q) => Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) + Math.abs(q[2] - p[2]) < 0.01); if (i < 0) i = spots.push(p) - 1; return i; };
const faces = [], face = (list) => { const p = list.map(spot).filter((v, i, l) => v !== l[(i + 1) % l.length]); if (new Set(p).size > 2) faces.push(p); };
const flats = [];
const flat = (p) => { let i = flats.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.02); if (i < 0) i = flats.push(p) - 1; return i; };
for (const c of cells) { const m = [0, 1].map((k) => c.reduce((s, p) => s + p[k], 0) / c.length); c.solid = layers(...m); c.ids = c.map(flat).filter((v, i, l) => v !== l[(i + 1) % l.length]); }
const lies = (i, a, b) => { const p = flats[i], q = flats[a], r = flats[b], l = Math.hypot(r[0] - q[0], r[1] - q[1]), t = ((p[0] - q[0]) * (r[0] - q[0]) + (p[1] - q[1]) * (r[1] - q[1])) / l; return t > 1e-3 && t < l - 1e-3 && Math.abs((r[0] - q[0]) * (p[1] - q[1]) - (r[1] - q[1]) * (p[0] - q[0])) / l < 0.02 ? t : 0; };
for (const c of cells) c.ids = c.ids.flatMap((a, i) => { const b = c.ids[(i + 1) % c.ids.length]; return [a, ...flats.map((_, k) => [lies(k, a, b), k]).filter(([t]) => t).sort((x, y) => x[0] - y[0]).map(([, k]) => k)]; });
const sides = new Map();
for (const c of cells) {
  const up = (t, i) => [flats[i][0], at(t, ...flats[i]), flats[i][1]];
  for (const [t, u] of c.solid) { face(c.ids.map((i) => up(t, i))); face(c.ids.map((i) => up(u, i)).reverse()); }
  c.ids.forEach((a, i) => sides.set(`${a} ${c.ids[(i + 1) % c.ids.length]}`, c));
}
// Upright walls: solid on this side of the edge and not on the other.
for (const [key, c] of sides) {
  const [a, b] = key.split(' ').map(Number), other = sides.get(`${b} ${a}`);
  if (!other && flats[a][0] < 1e-6 && flats[b][0] < 1e-6) continue; // the middle, where the mirrored half goes on
  const cols = (s) => s.map(([t, u]) => [at(t, ...flats[a]), at(t, ...flats[b]), at(u, ...flats[a]), at(u, ...flats[b])]);
  const mine = cols(c.solid), theirs = cols(other?.solid ?? []);
  const levels = [...mine, ...theirs].flatMap(([p, q, r, s]) => [[p, q], [r, s]]).sort((m, n) => (m[0] + m[1]) - (n[0] + n[1]));
  const within = (list, y) => list.some(([p, q, r, s]) => y > (p + q) / 2 && y < (r + s) / 2);
  for (let i = 1; i < levels.length; i++) {
    const [p, q] = levels[i - 1], [r, s] = levels[i], y = (p + q + r + s) / 4;
    if (r + s - p - q < 2e-3 || !within(mine, y) || within(theirs, y)) continue;
    const P = (k, h) => [flats[k][0], h, flats[k][1]];
    face([P(a, p), P(a, r), P(b, s), P(b, q)]);
  }
}
// The other half.
for (const f of faces.slice()) face(f.map((i) => [-spots[i][0], spots[i][1], spots[i][2]]).reverse());

// ---- Join faces that lie in one plane, and drop corners nobody needs
const sub = (a, b) => a.map((v, i) => v - b[i]), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const normal = (f) => { let n = [0, 0, 0]; f.forEach((a, i) => { n = cross(spots[a], spots[f[(i + 1) % f.length]]).map((v, k) => v + n[k]); }); const l = Math.hypot(...n); return l < 1e-6 ? null : n.map((v) => v / l); };
const good = faces.map((f) => ({ f, n: normal(f) })).filter((g) => g.n);
// Edges may have more corners on one side than on the other: give both the same.
for (const g of good) g.f = g.f.flatMap((a, i) => { const b = g.f[(i + 1) % g.f.length], d = sub(spots[b], spots[a]), l = Math.hypot(...d); return [a, ...spots.map((p, k) => { const t = dot(sub(p, spots[a]), d) / l; return [t, k, t > 2e-3 && t < l - 2e-3 && Math.hypot(...cross(sub(p, spots[a]), d)) / l < 3e-3]; }).filter((v) => v[2]).sort((x, y) => x[0] - y[0]).map((v) => v[1])]; });
const spikes = (f) => { for (let i = 0; i < f.length && f.length > 2;) { if (f[i] === f[(i + 2) % f.length]) { const n = f.length; f = f.filter((_, k) => k !== (i + 1) % n && k !== (i + 2) % n); i = 0; } else i++; } return f; }; // there and straight back
for (const g of good) g.f = spikes(g.f);
const edges = new Map(); good.forEach((g, i) => g.f.forEach((a, k) => { const key = `${a} ${g.f[(k + 1) % g.f.length]}`; if (edges.has(key)) (edges.twice ??= []).push(key); edges.set(key, i); }));
const group = good.map((_, i) => i), root = (i) => group[i] === i ? i : (group[i] = root(group[i]));
let open = 0;
const other = (key) => edges.get(key.split(' ').reverse().join(' '));
for (const [key, i] of edges) { const j = other(key); if (j === undefined) { open++; continue; } if (dot(good[i].n, good[j].n) > 0.99999) group[root(i)] = root(j); }
const borders = new Map(), use = new Map();
for (const [key, i] of edges) { const j = other(key); if (j !== undefined && root(i) === root(j)) continue; const [a, b] = key.split(' ').map(Number), r = root(i); if (!borders.has(r)) borders.set(r, new Map()); const m = borders.get(r); if (!m.has(a)) m.set(a, []); m.get(a).push(b); for (const v of [a, b]) { if (!use.has(v)) use.set(v, new Set()); use.get(v).add(v === a ? b : a); } }
const needed = (v) => { const n = [...use.get(v)]; if (n.length !== 2) return true; const [p, q] = n.map((i) => sub(spots[i], spots[v])); return dot(p, q) / Math.hypot(...p) / Math.hypot(...q) > -0.99999; };
const out = [], triangles = [];
for (const [r, m] of borders) {
  const n = good[r].n, u = Math.abs(n[1]) > 0.7 ? [1, 0, 0] : [0, 1, 0], e = cross(u, n).map((v, _, l) => v / Math.hypot(...l)), w = cross(n, e), two = (i) => new Vector2(dot(spots[i], e), dot(spots[i], w));
  const loops = [];
  while (m.size) { const start = [...m.keys()][0], loop = []; let v = start; do { loop.push(v); const l = m.get(v), prev = loop.at(-2); let k = 0; if (l.length > 1 && prev !== undefined) { const back = two(prev).sub(two(v)).angle(); let best = -1; l.forEach((q, i) => { const turn = (back - two(q).sub(two(v)).angle() + 4 * Math.PI) % (2 * Math.PI); if (turn > best) { best = turn; k = i; } }); } const [q] = l.splice(k, 1); if (!l.length) m.delete(v); v = q; } while (v !== start && m.has(v)); loops.push(loop.filter(needed)); }
  const flatLoops = loops.map((l) => l.map(two)), sizes = flatLoops.map((l) => ShapeUtils.area(l));
  const holes = loops.map((_, i) => i).filter((i) => sizes[i] < 0);
  loops.forEach((l, i) => {
    if (sizes[i] <= 0) return;
    const inside = holes.filter((h) => { const p = flatLoops[h][0]; let c = false; flatLoops[i].forEach((a, k, L) => { const b = L[(k + 1) % L.length]; if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c; }); return c; });
    const ids = [l, ...inside.map((h) => loops[h])].flat();
    for (const t of ShapeUtils.triangulateShape(flatLoops[i].slice(), inside.map((h) => flatLoops[h].slice()))) triangles.push({ t: t.map((k) => ids[k]), r, n });
  });
}
// ---- LDraw text. Coordinates with three decimals are precise enough.
const num = (v) => String(Math.round(v * 1000) / 1000 + 0), P = (i) => spots[i].map(num).join(' ');
const quads = [], left = new Set(triangles);
const byEdge = new Map(); for (const t of triangles) t.t.forEach((a, k) => byEdge.set(`${a} ${t.t[(k + 1) % 3]}`, t));
for (const t of triangles) {
  if (!left.has(t)) continue;
  let best = null;
  t.t.forEach((a, k) => { const b = t.t[(k + 1) % 3], c = t.t[(k + 2) % 3], o = byEdge.get(`${b} ${a}`); if (!o || !left.has(o) || o.r !== t.r) return; const d = o.t.find((v) => v !== a && v !== b), q = [a, d, b, c]; const bends = q.map((v, i) => { const x = sub(spots[q[(i + 1) % 4]], spots[v]), y = sub(spots[q[(i + 3) % 4]], spots[v]); return dot(cross(x, y), t.n) / Math.hypot(...x) / Math.hypot(...y); }); const s = Math.min(...bends); if (s > 0.03 && (!best || s > best.s)) best = { s, q, o }; });
  left.delete(t);
  if (best) { left.delete(best.o); quads.push(best.q); } else quads.push(t.t);
}
for (const q of quads) out.push(`${q.length} 16 ${q.map(P).join(' ')}`);
const isCrease = (a, b) => spots[a][0] * spots[b][0] > 0 && [a, b].every((i) => CREASE.some((c) => Math.abs(Math.abs(spots[i][0]) - c.x) + Math.abs(spots[i][1] - c.y) + Math.abs(spots[i][2] - c.z) < 0.01));
let hard = 0, soft = 0, loose = 0;
for (const [key, t] of byEdge) {
  const [a, b] = key.split(' ').map(Number), o = byEdge.get(`${b} ${a}`);
  if (!o) { loose++; continue; }
  if (a > b || o.r === t.r) continue;
  const third = (x) => x.t.find((v) => v !== a && v !== b);
  const outside = Math.max(t.n[1], o.n[1]) < -0.3 && [a, b].every((i) => spots[i][1] <= RIM) && Math.min(...[a, b].map((i) => Math.abs(spots[i][0]))) >= 40; // the sloping side is one smooth surface
  if (isCrease(a, b) || (!outside && dot(t.n, o.n) < Math.cos(32 * Math.PI / 180))) { hard++; out.push(`2 24 ${P(a)} ${P(b)}`); }
  else { soft++; out.push(`5 24 ${P(a)} ${P(b)} ${P(third(t))} ${P(third(o))}`); }
}
out.sort((a, b) => 'x4325'.indexOf(a[0]) - 'x4325'.indexOf(b[0]));
const studs = [-30, -10, 10, 30].map((x) => `1 16 ${x} 0 0 1 0 0 0 1 0 0 0 1 stud.dat`);
const head = `0 Wedge  5 x  6 x  0.667 Curved with  4 x  3 Opening
0 Name: 4652.dat
0 Author: [Author name to be chosen]
0 !LDRAW_ORG Unofficial_Part
0 !LICENSE Licensed under CC BY 4.0 : see CAreadme.txt

0 BFC CERTIFY CCW

0 !KEYWORDS car, engine hood, bonnet, Set 60447

0 // Not measured from a real part. Sizes seen from above come from the booklet of set 60447,
0 // and the underside is an estimate based on 45677.dat.
`;
fs.writeFileSync(new URL('parts/4652.dat', import.meta.url), [...head.split('\n'), ...studs, '', ...out, ''].join('\r\n'));
console.log({ cells: cells.length, faces: triangles.length, lines: out.length, hard, soft, open, loose, twice: edges.twice?.length ?? 0 });
