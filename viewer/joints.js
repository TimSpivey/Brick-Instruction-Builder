// Where pieces can join: studs of one piece in the underside of another. Only upright pieces, no drawing needed.
import { shape, place, layer, combine, inverse } from './ldraw-shape.js';

export const near = (p, q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 1;
const known = new Map();
// The stud-sized squares a part covers, seen from above: [x, underside, z, top]. Its underside is taken to hold a stud in each.
// The underside is not at the same height everywhere: a bracket or an arch reaches further down beside it.
function cells(part) {
  if (known.has(part)) return known.get(part);
  const { triangles, studs, bottom } = shape(part), box = [Infinity, Infinity, -Infinity, -Infinity];
  // A stud on the side does not count.
  for (const t of triangles) if (!t.stud) for (const [x, , z] of t.v) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z); }
  const reach = Math.ceil(Math.max(...box.map(Math.abs))) + 2, size = 2 * reach;
  const from = (up) => layer([{ part, at: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }], { around: 0, up, scale: 1, x: reach, y: reach }, size, size);
  const { labels: seen, depth: above } = from(90), { depth: below } = from(-90);
  // Squares 20 apart. Where the outline is a little off, as on wedges, the studs say where they really are.
  const line = (from, to, k) => {
    const n = Math.max(1, Math.round((to - from) / 20)), first = (from + to) / 2 - (n - 1) * 10, off = studs.length ? ((first - studs[0][k]) % 20 + 30) % 20 - 10 : 0;
    return Array.from({ length: n }, (_, i) => Math.round(first - (Math.abs(off) < 5 ? off : 0) + i * 20));
  };
  const list = [];
  for (const x of line(box[0], box[2], 0)) for (const z of line(box[1], box[3], 2)) {
    let full = 0, high = Infinity, low = -Infinity;
    for (let i = -9; i < 9; i++) for (let j = -9; j < 9; j++) {
      const over = (reach - z + i) * size + reach + x + j, under = (reach + z + i) * size + reach + x + j;
      if (seen[over]) { full++; high = Math.min(high, -above[over]); }
      low = Math.max(low, below[under]);
    }
    const stud = studs.find((s) => near(s, [x, 0, z]));
    if (full > 0.75 * 324 || stud) list.push([x, low > bottom - 4 || !Number.isFinite(low) ? bottom : Math.round(low), z, stud ? stud[1] : Math.round(high)]);
  }
  for (const s of studs) if (!list.some((c) => near(c, s))) list.push([s[0], bottom, s[2], s[1]]);
  known.set(part, list);
  return list;
}
export function body(part, at) {
  const { studs, bottom } = shape(part);
  // Tilted pieces, as on a hinge, neither join nor get in the way here.
  if (at[7] < 0.999) return { studs: [], cells: [], top: at[1], bottom: at[1] };
  return { studs: studs.map((s) => place(at, s)), cells: cells(part).map((c) => [...place(at, c), at[1] + c[3]]), top: at[1], bottom: at[1] + bottom };
}
// The same for a model with tilted pieces: whatever goes on a tilted piece is placed in that piece's own frame,
// where it stands upright again, and so tilts along with it.
export function joinSpotsOn(model, unit) {
  const fresh = unit.map((p) => body(p.part, p.at)), list = joinSpots(model.map((p) => body(p.part, p.at)), fresh), done = [];
  for (const { at: frame } of model.filter((p) => p.at[7] < 0.999)) {
    const back = inverse(frame), own = model.map((p) => combine(back, p.at)), square = (at) => at[7] > 0.999;
    if (done.some((d) => square(combine(back, d)))) continue;
    done.push(frame);
    const straight = (at) => at.map((v, k) => (k < 3 ? v : Math.round(v)));
    list.push(...joinSpots(own.map((at, i) => (square(at) ? body(model[i].part, straight(at)) : { studs: [], cells: [], top: at[1], bottom: at[1] })), fresh).map((o) => ({ ...o, frame })));
  }
  return list;
}
// Every move that joins the new bodies to the built ones without two pieces filling the same space.
export function joinSpots(built, fresh) {
  const list = [], tried = new Set();
  const joined = (upper, lower, up, low) => lower.studs.filter((s) => upper.cells.some((c) => Math.abs(c[1] + up[1] - s[1] - low[1]) < 1
    && near([c[0] + up[0], 0, c[2] + up[2]], [s[0] + low[0], 0, s[2] + low[2]]))).map((s) => [s[0] + low[0], s[2] + low[2]]);
  const still = [0, 0, 0];
  for (const p of built) for (const f of fresh) for (const level of ['on top', 'underneath']) {
    const [fixed, moving] = level === 'on top' ? [p.studs, f.cells] : [p.cells, f.studs];
    for (const s of fixed) for (const t of moving) {
      const move = s.slice(0, 3).map((v, k) => v - t[k]).map((v) => Math.round(v) || 0);
      if (tried.has(move.join())) continue;
      tried.add(move.join());
      const clash = fresh.some((n) => built.some((o) => n.cells.some((c) => o.cells.some((d) => c[3] + move[1] < d[1] - 1 && c[1] + move[1] > d[3] + 1
        && Math.abs(c[0] + move[0] - d[0]) < 19 && Math.abs(c[2] + move[2] - d[2]) < 19))));
      if (clash) continue;
      const covers = built.flatMap((o, i) => fresh.flatMap((n) => joined(n, o, move, still)).map((at) => ({ piece: i + 1, at })));
      const holds = built.flatMap((o, i) => fresh.flatMap((n) => joined(o, n, still, move)).map((at) => ({ piece: i + 1, at })));
      list.push({ level, move, y: move[1], covers, holds });
    }
  }
  return list;
}
