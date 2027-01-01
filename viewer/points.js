// Every connection point of a part has a name that never changes: "stud 0", "recess 3". The number comes from where the point is in the part's own coordinates,
// so the same part gets the same numbers in every step, set and run.
import { connectors } from './connectors.js';
import { shape, place, combine, inverse } from './ldraw-shape.js';
import { meet, slots, atSlot, fromMany, moveConnector } from './public/hand-math.js';

const less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], size = (v) => Math.hypot(...v);
const known = new Map();
// The library of a part: { name, kind, n, at, way, reach … } in the part's own coordinates, numbered per kind from the top down, then back to front, then left to right.
export function points(part) {
  if (!known.has(part)) {
    const count = {}, order = (a, b) => [1, 2, 0].map((k) => Math.round((a.at[k] - b.at[k]) * 10)).find((v) => v) ?? [0, 1, 2].map((k) => Math.round((a.way[k] - b.way[k]) * 100)).find((v) => v) ?? 0;
    known.set(part, connectors(part).map((c) => ({ ...c, group: c.kind === 'hollow' ? 'stud' : c.kind })).sort(order).map((c) => { const n = (count[c.group] = (count[c.group] ?? -1) + 1); return { ...c, n, name: `${c.group} ${n}` }; }));
  }
  return known.get(part);
}
// The fewest points that fix how a piece stands: of each group that lies in one plane and points one way, the ones at its outer corners, four at most.
const outer = new Map();
export function cornerPoints(part) {
  if (!outer.has(part)) {
    const groups = Map.groupBy(points(part), (p) => `${p.group} ${p.way.map((v) => Math.round(v * 20))} ${Math.round(dot(p.at, p.way))}`), out = [];
    for (const g of groups.values()) {
      if (g.length <= 2) { out.push(...g); continue; }
      const far = (from) => g.reduce((a, b) => (from(b) > from(a) + 0.01 ? b : a)), mid = [0, 1, 2].map((k) => g.reduce((s, p) => s + p.at[k], 0) / g.length);
      const a = far((p) => size(less(p.at, mid))), b = far((p) => size(less(p.at, a.at))), u = less(b.at, a.at), off = (p) => { const d = less(p.at, a.at), t = dot(d, u) / dot(u, u), r = less(d, u.map((v) => v * t)), [x, y, z] = p.way; return dot(r, [u[1] * z - u[2] * y, u[2] * x - u[0] * z, u[0] * y - u[1] * x]); };
      const c = far(off), d = far((p) => -off(p));
      out.push(...new Set([a, b, ...(off(c) > 0.01 * size(u) ? [c] : []), ...(off(d) < -0.01 * size(u) ? [d] : [])]));
    }
    outer.set(part, out);
  }
  return outer.get(part);
}
// The points of a piece where it stands in the model.
export const placed = (p) => points(p.part).map((c) => ({ ...moveConnector(p.at, c), piece: p }));
// Whether two points are joined: at one place, pointing one way. A bar can be anywhere in a clip or a hole.
export function meets(a, b) {
  const m = meet(a, b); if (!m) return false;
  const [x, y] = m, turn = dot(x.way, y.way), clip = x.kind === 'clip' || y.kind === 'clip';
  if (clip ? Math.abs(turn) < 0.999 : turn < 0.999) return false;
  const peg = m.find((c) => c.kind === 'peg');
  if (peg?.reach !== undefined) { const other = m.find((c) => c !== peg), d = less(other.at, peg.at), t = dot(d, peg.way); return size(less(d, peg.way.map((v) => v * t))) < 0.6 && t < 0.6 && t > -peg.reach - (clip ? 0.6 : 4.6); }
  return slots(peg ?? x).some((by) => { const [p, q] = atSlot(m, by); return size(less(p.at, q.at)) < 0.6; });
}
// All connections of a model: { a, aPoint, b, bPoint }, "piece a, recess 0 to piece b, stud 0", where a and b are indexes in the list.
export function connections(model, only = null) {
  const all = model.map(placed), cells = new Map(), cell = (v) => v.map((c) => Math.floor(c / 24)), out = [];
  all.forEach((list, i) => list.forEach((c) => { const k = cell(c.at).join(); if (!cells.has(k)) cells.set(k, []); cells.get(k).push({ i, c }); }));
  all.forEach((list, i) => { if (only && !only(i)) return; for (const c of list) { const [x, y, z] = cell(c.at), r = c.reach > 24 && c.reach < 500 ? Math.ceil(c.reach / 24) : 1; for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) for (const o of cells.get(`${x + dx},${y + dy},${z + dz}`) ?? []) if ((only && !only(o.i) ? o.i !== i : o.i > i) && meets(c, o.c)) out.push({ a: i, aPoint: c.name, b: o.i, bPoint: o.c.name }); } });
  return out;
}
export const say = (model, c) => `${model[c.a].part} (${c.a}), ${c.aPoint} to ${model[c.b].part} (${c.b}), ${c.bPoint}`;
// Where a piece stands when these points of it meet those points of the model: [[point of the piece, point in the model], …].
export const fromPoints = (pairs) => fromMany(pairs.map(([m, t]) => meet(m, t)));
export { shape, place, combine, inverse };
