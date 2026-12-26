// A curved stem with a thin peg at its foot and a stud at its tip (step 164). The peg goes into a hollow stud, the tip holds a piece,
// and both can be turned to any angle.
import { shape, place, project, layer } from './ldraw-shape.js';
import { body } from './joints.js';
import { redFit } from './hang.js';
import { RED } from './page-labels.js';

const dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const spin = (at, v) => place([0, 0, 0, ...at.slice(3)], v), known = new Map();
// The foot of the peg with the way it points, and the stud at the tip.
export function stalk(part) {
  if (known.has(part)) return known.get(part);
  const { bars, allStuds, triangles, studs } = shape(part), points = triangles.flatMap((t) => t.v);
  const pegs = studs.length || allStuds.length !== 1 ? [] : bars.flatMap(({ ends: [a, b], long }) => [[a, b], [b, a]].map(([at, end]) => ({ at, dir: end.map((v, k) => (v - at[k]) / long), end })))
    .filter((o) => points.every((p) => dot(p.map((v, k) => v - o.end[k]), o.dir) < 0.5) && Math.hypot(...o.end.map((v, k) => v - allStuds[0].at[k])) > 20);
  const found = pegs.length ? { peg: pegs[0], tip: allStuds[0] } : null;
  known.set(part, found);
  return found;
}
// The placement that brings `from` with direction `dir` to `to` with direction `way`, turned by `deg` about it.
function bring(from, dir, to, way, deg) {
  const base = (d) => { const u = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], x = cross(u, d), n = Math.hypot(...x), a = x.map((v) => v / n); return [a, d, cross(a, d)]; };
  const [a1, d1, c1] = base(dir), [a2, d2, c2] = base(way), r = deg * Math.PI / 180, a3 = a2.map((v, k) => v * Math.cos(r) + c2[k] * Math.sin(r)), c3 = c2.map((v, k) => v * Math.cos(r) - a2[k] * Math.sin(r));
  const m = [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a3[i] * a1[j] + d2[i] * d1[j] + c3[i] * c1[j])), at = place([0, 0, 0, ...m], from);
  return [...to.map((v, k) => v - at[k]), ...m].map((v) => Math.round(v * 1e6) / 1e6 || 0);
}
// Every way a stem holds what is there: its tip under one of the feet of a piece.
export const underFeet = (built, part, step = 15) => built.filter((p) => p.at[7] > 0.999).flatMap((p) => body(p.part, p.at).cells).filter((c, _, all) => !all.some((o) => o !== c && Math.abs(o[3] - c[1]) < 1 && Math.hypot(o[0] - c[0], o[2] - c[2]) < 9))
  .flatMap((c) => Array.from({ length: 360 / step }, (_, k) => ({ deg: k * step, foot: c, at: bring(stalk(part).tip.at, stalk(part).tip.down, [c[0], c[1], c[2]], [0, 1, 0], k * step) })));
// Where a unit with a stem goes on the model: the peg in each stud in sight near the red line.
export function plant(built, unit, camera, target) {
  const { w, h, labels } = target, fit = redFit(built, camera, target), base = layer(built, camera, w, h), stem = unit.find((p) => stalk(p.part)), { peg } = stalk(stem.part), foot = place(stem.at, peg.at), dir = spin(stem.at, peg.dir);
  const span = [w, h, 0, 0], list = [];
  labels.forEach((v, i) => { if (v !== RED) return; const x = i % w, y = Math.floor(i / w); span[0] = Math.min(span[0], x); span[1] = Math.min(span[1], y); span[2] = Math.max(span[2], x); span[3] = Math.max(span[3], y); });
  const hosts = built.flatMap((p) => shape(p.part).allStuds.map((s) => { const down = spin(p.at, s.down); return { down, top: place(p.at, s.at).map((v, k) => v - 4 * down[k]) }; })).filter(({ top }) => {
    const [px, py, depth] = project(top, camera), x = Math.round(camera.x + px * camera.scale), y = Math.round(camera.y + py * camera.scale);
    return x > span[0] - 5 && x < span[2] + 5 && y > span[1] - 5 && y < span[3] + 5 && base.depth[y * w + x] < depth + 6;
  });
  for (const [n, { top, down }] of hosts.entries()) {
    const look = (deg) => { const frame = bring(foot, dir, top, down, deg), o = fit.look(unit.map((p) => ({ ...p, at: [...place(frame, p.at.slice(0, 3)), ...[0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => dot([frame[3 + 3 * i], frame[4 + 3 * i], frame[5 + 3 * i]], [p.at[3 + j], p.at[6 + j], p.at[9 + j]])))] }))); return o && { ...o, deg, frame, n, top }; };
    let tries = Array.from({ length: 12 }, (_, k) => look(k * 30)).filter(Boolean).sort((a, b) => b.rank - a.rank);
    if (!tries.length) continue;
    for (const by of [15, 7.5, 3.75, 1.875]) tries = [...tries.slice(0, 3), ...tries.slice(0, by > 10 ? 3 : 1).flatMap((t) => [look(t.deg - by), look(t.deg + by)]).filter(Boolean)].sort((a, b) => b.rank - a.rank);
    list.push(tries[0]);
  }
  return { list: list.sort((a, b) => b.rank - a.rank), hosts: hosts.length };
}
