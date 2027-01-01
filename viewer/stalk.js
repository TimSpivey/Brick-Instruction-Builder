// A curved stem with a thin peg at its foot and a stud at its tip (step 164). The peg goes into a hollow stud, the tip holds a piece,
// and both can be turned to any angle.
import { shape, place, project, layer } from './ldraw-shape.js';
import { body } from './joints.js';
import { overlap } from './overlaps.js';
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
export function bring(from, dir, to, way, deg) {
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
// The bars on any part that can go into a hollow stud, each with the point on it that comes level with the top of the stud.
// The booklet leaves 4 of the bar in sight, or more when the part around it touches the stud first (steps 166, and 18 of booklet 2).
const pegs = new Map();
export function pegsOf(part) {
  if (pegs.has(part)) return pegs.get(part);
  const { bars, allStuds, triangles } = shape(part), points = triangles.flatMap((t) => t.v), along = (o, p) => dot(p.map((v, k) => v - o.at[k]), o.dir);
  const found = bars.flatMap(({ ends: [a, b], long }) => [[a, b], [b, a]].map(([at, end]) => ({ at, dir: end.map((v, k) => (v - at[k]) / long), end, long })))
    .filter((o, i, all) => all.findIndex((q) => String(q.end) === String(o.end)) === i && points.every((p) => along(o, p) < o.long + 0.5) && allStuds.every((s) => Math.hypot(...o.end.map((v, k) => v - s.at[k])) > 10))
    .map((o) => {
      let stop = 4;
      for (const { v } of triangles) for (let a = 0; a <= 12; a++) for (let b = 0; a + b <= 12; b++) { const p = [0, 1, 2].map((j) => (v[0][j] * a + v[1][j] * b + v[2][j] * (12 - a - b)) / 12), t = along(o, p), r = Math.hypot(...p.map((w, j) => w - o.at[j] - t * o.dir[j])); if (r > 4.3 && r < 6.2) stop = Math.max(stop, t); }
      return stop < o.long - 3 ? { at: o.at.map((w, k) => w + stop * o.dir[k]), dir: o.dir } : null;
    }).filter(Boolean);
  pegs.set(part, found);
  return found;
}
// The bars of a unit that are not in one of its own studs already.
export const freePegs = (unit) => { const tops = unit.flatMap((p) => shape(p.part).allStuds.filter((s) => s.hollow).map((s) => place(p.at, s.at.map((v, k) => v - 4 * s.down[k])))); return unit.flatMap((p) => pegsOf(p.part).map((peg) => ({ piece: p, peg }))).filter(({ piece, peg }) => { const at = place(piece.at, peg.at); return !tops.some((t) => Math.hypot(...t.map((v, k) => v - at[k])) < 2); }); };
// Every way a part's bar stands in a hollow stud of a model that points up.
export const inStuds = (model, part) => { const [peg] = pegsOf(part); return !peg ? [] : model.flatMap((p) => shape(p.part).allStuds.filter((s) => s.hollow && spin(p.at, s.down)[1] > 0.999).map((s) => { const [x, y, z] = place(p.at, s.at), top = [x, y - 4, z]; return { top, at: bring(peg.at, peg.dir, top, [0, 1, 0], 0) }; })); };
// A bar in a hollow stud stops where the part around it meets the stud. In a small picture a piece that is 4 too deep looks about the same (step 62 of 21319), so it comes out by that much when nothing is in the way there.
export function outOfStuds(pieces) {
  const list = [...pieces], sunk = (p, others) => others.some((o) => { const c = overlap(p, o, 1); return c.count && c.depth > 2; });
  list.forEach((p, i) => {
    if (!pegsOf(p.part).length) return;
    const others = list.filter((_, k) => k !== i);
    if (!sunk(p, others.filter((o) => shape(o.part).allStuds.some((s) => s.hollow)))) return;
    const out = pegsOf(p.part).map(({ dir }) => { const way = spin(p.at, dir); return { ...p, at: p.at.map((v, k) => (k < 3 ? v - 4 * way[k] : v)) }; }).find((o) => !sunk(o, others));
    if (out) list[i] = out;
  });
  return list;
}
// The placement `p` moved along with the frame `f`.
export const carried = (f, p) => ({ ...p, at: [...place(f, p.at.slice(0, 3)), ...[0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => dot([f[3 + 3 * i], f[4 + 3 * i], f[5 + 3 * i]], [p.at[3 + j], p.at[6 + j], p.at[9 + j]])))].map((v) => Math.round(v * 1e6) / 1e6 || 0) });
// A unit drawn pulled out of the hollow stud that its peg goes into (step 166). `blob` is what was cut out of the page.
// The unit turns freely in that stud, and the piece with the peg turns freely on the single stud that holds it to the rest.
export function plantPulled(built, given, camera, blob, { w, h }) {
  const page = { ...camera, flat: 0 }, base = layer(built, camera, w, h), { piece: stem, peg } = freePegs(given)[0], pivot = shape(stem.part).allStuds.length === 1 && given.length > 1 ? shape(stem.part).allStuds[0] : null, [l, t, r, b] = blob.box, list = [];
  const hosts = built.flatMap((p) => shape(p.part).allStuds.filter((s) => s.hollow).map((s) => { const down = spin(p.at, s.down); return { down, top: place(p.at, s.at).map((v, k) => v - 4 * down[k]) }; })).filter(({ top, down }) => {
    const [px, py, depth] = project(top, camera), x = Math.round(camera.x + px * camera.scale), y = Math.round(camera.y + py * camera.scale), [ux, uy] = project(down.map((v) => -v), page), size = Math.hypot(ux, uy);
    if (!(x > 0 && y > 0 && x < w && y < h) || base.depth[y * w + x] > depth + 6 || size < 0.2) return false;
    const dx = (l + r) / 2 - x, dy = (t + b) / 2 - y;
    return dx * ux + dy * uy > 0 && Math.abs(dx * uy - dy * ux) / size < 60 * camera.scale;
  });
  const own2 = new Set(given.map((p) => p.label)), W = Math.ceil(200 * camera.scale), H = W;
  for (const { top, down } of hosts) {
    const [tx, ty] = project(top, camera), [ux, uy] = project(down.map((v) => -v), page), size = ux * ux + uy * uy;
    const look = (deg, own = 0) => {
      const about = pivot && own ? bring(place(stem.at, pivot.at), spin(stem.at, pivot.down), place(stem.at, pivot.at), spin(stem.at, pivot.down), own) : null, unit = about ? given.map((p) => (p === stem ? carried(about, p) : p)) : given, own1 = unit[given.indexOf(stem)], foot = place(own1.at, peg.at), dir = spin(own1.at, peg.dir);
      const frame = bring(foot, dir, top, down, deg), at0 = bring(foot, dir, [0, 0, 0], down, deg);
      const ids = layer(unit.map((p) => carried(at0, p)), { ...page, x: W / 2, y: H / 2 }, W, H).labels, box = [W, H, 0, 0];
      ids.forEach((v, i) => { if (!v) return; const x = i % W, y = Math.floor(i / W); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); });
      const cx = Math.round((l + r - box[0] - box[2]) / 2), cy = Math.round((t + b - box[1] - box[3]) / 2); // from this drawing to the page
      const dx = cx + W / 2 - camera.x - tx * camera.scale, dy = cy + H / 2 - camera.y - ty * camera.scale, out = (dx * ux + dy * uy) / size / camera.scale, aside = Math.abs(dx * uy - dy * ux) / Math.sqrt(size) / camera.scale;
      let same = 0, all = 0;
      for (let y = Math.min(t, box[1] + cy); y < Math.max(b, box[3] + cy); y++) for (let x = Math.min(l, box[0] + cx); x < Math.max(r, box[2] + cx); x++) {
        const X = x - cx, Y = y - cy, v = X >= 0 && Y >= 0 && X < W && Y < H ? ids[Y * W + X] : 0, a = x >= 0 && y >= 0 && x < w && y < h ? blob.own[y * w + x] : 0, c = v && v !== 65535 ? unit[v - 1].label : v;
        if (!a && !c || c && a && a !== 65535 && !own2.has(a)) continue; // colors of a sticker say nothing
        all++; if (a === c) same++;
      }
      return { frame, deg, own, unit, top, out, aside, score: same / all };
    };
    let tries = (pivot ? Array.from({ length: 12 }, (_, k) => k * 30) : [0]).flatMap((own) => Array.from({ length: 12 }, (_, k) => look(k * 30, own))).sort((a, c) => c.score - a.score);
    const next = tries[1].score;
    tries = tries.slice(0, 5); // all of them at least 30 degrees apart
    for (const by of [15, 7.5, 3.75, 1.875]) tries = [...tries, ...tries.slice(0, by > 10 ? 5 : 2).flatMap((o) => [look(o.deg - by, o.own), look(o.deg + by, o.own), ...(pivot ? [look(o.deg, o.own - by), look(o.deg, o.own + by), look(o.deg - by, o.own + by), look(o.deg + by, o.own - by)] : [])])].sort((a, c) => c.score - a.score);
    // Straight to the model, when the page looks about as much like that.
    const square = look(Math.round(tries[0].deg / 45) * 45, Math.round(tries[0].own / 45) * 45);
    if (square.score > tries[0].score - 0.02) tries.unshift(square);
    list.push(...tries.filter((o) => o.out > 5 && o.aside < 40).slice(0, 1).map((o) => ({ ...o, next })));
  }
  return { list: list.map((o) => ({ ...o, model: o.unit.map((p) => carried(o.frame, p)) })).sort((a, c) => c.score - a.score), hosts: hosts.length };
}
