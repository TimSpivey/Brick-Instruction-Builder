// node overlaps.js <set> <booklet.pdf> [step] [--least <LDraw units>] [--joins]
// Lists pieces that go into each other in a step's model (the last one without a number). --joins: only pieces of different booklets.
// Points on the surface of one piece are tested against the other: a point is in its plastic when a line in every direction
// meets the piece. From the hollow underside a line gets out, so studs that fit do not count. The depth is how far the
// point is from the nearest surface, so touching is 0, and through a wall 4 thick it is at most 2.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { shape, combine, place, inverse } from './ldraw-shape.js';
import { readPlacements, readPlacement, splitSections, stepFiles } from './placements.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EYE = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const ways = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], ...[1, -1].flatMap((x) => [1, -1].flatMap((y) => [1, -1].map((z) => [x, y, z])))].map((v) => { const w = [v[0] + 0.0013, v[1] + 0.0021, v[2] - 0.0017], n = Math.hypot(...w); return w.map((c) => c / n); });

const boxOf = (points) => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const p of points) for (let k = 0; k < 3; k++) { if (p[k] < b[k]) b[k] = p[k]; if (p[k] > b[k + 3]) b[k + 3] = p[k]; } return b; };
const known = new Map();
function solid(part) {
  if (!known.has(part)) {
    const faces = shape(part).triangles.map(({ v: [a, b, c] }) => ({ a, p: less(b, a), q: less(c, a), v: [a, b, c] })), points = new Map();
    for (const { a, p, q } of faces) {
      const n = Math.min(24, Math.ceil(Math.max(Math.hypot(...p), Math.hypot(...q), Math.hypot(...less(p, q))) / 3));
      for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++) { const v = a.map((c, k) => c + (p[k] * i + q[k] * j) / n); points.set(v.map((c) => Math.round(c * 2)).join(), v); }
    }
    known.set(part, { faces, points: [...points.values()], box: boxOf(faces.flatMap((f) => f.v)) });
  }
  return known.get(part);
}
// The faces that a line in one of those ways can meet: seen along it, each face lies over a few squares of a grid.
const CELL = 4, grids = new Map();
function facesAlong(part, n, point) {
  const key = `${part} ${n}`;
  if (!grids.has(key)) {
    const d = ways[n], u = cross(d, Math.abs(d[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0]), v = cross(d, u), cells = new Map();
    for (const f of solid(part).faces) {
      const a = f.v.map((p) => dot(p, u)), b = f.v.map((p) => dot(p, v)), at = (c) => Math.floor(c / CELL);
      for (let i = at(Math.min(...a) - 0.01); i <= at(Math.max(...a) + 0.01); i++) for (let j = at(Math.min(...b) - 0.01); j <= at(Math.max(...b) + 0.01); j++) { const k = i * 65536 + j; if (cells.has(k)) cells.get(k).push(f); else cells.set(k, [f]); }
    }
    grids.set(key, { u, v, cells });
  }
  const { u, v, cells } = grids.get(key);
  return cells.get(Math.floor(dot(point, u) / CELL) * 65536 + Math.floor(dot(point, v) / CELL)) ?? [];
}
function inside(part, point, least) {
  let near = Infinity;
  for (const [n, d] of ways.entries()) {
    let first = Infinity;
    for (const { a, p, q } of facesAlong(part, n, point)) {
      const h = cross(d, q), det = dot(p, h); if (Math.abs(det) < 1e-9) continue;
      const s = less(point, a), u = dot(s, h) / det; if (u < -1e-6 || u > 1 + 1e-6) continue;
      const w = cross(s, p), v = dot(d, w) / det; if (v < -1e-6 || u + v > 1 + 1e-6) continue;
      const t = dot(q, w) / det; if (t > -1e-6 && t < first) first = t;
    }
    if (first === Infinity || first < least) return 0;
    near = Math.min(near, first);
  }
  return near;
}
// How deep the surface of one goes into the other, how many of its points do, and the deepest one.
// Whether two placements (lines of a model) are against each other, or nearly: the box of each reaches the box of the other, seen along the sides of both.
const boxes = new Map();
export function touches(one, other) {
  const [a, b] = [one, other].map((line) => { const { part, place: at } = readPlacement(line), name = part.replace(/\.dat$/, ''); if (!boxes.has(name)) boxes.set(name, boxOf(shape(name).triangles.flatMap((t) => t.v))); return { at, box: boxes.get(name) }; });
  const reaches = (p, q) => { const m = combine(inverse(p.at), q.at), c = boxOf(Array.from({ length: 8 }, (_, i) => place(m, [0, 1, 2].map((k) => q.box[k + (i >> k & 1) * 3])))); return [0, 1, 2].every((k) => c[k] < p.box[k + 3] + 0.5 && c[k + 3] > p.box[k] - 0.5); };
  return reaches(a, b) && reaches(b, a);
}
export function overlap(a, b, least) {
  let most = 0, where = null, count = 0;
  for (const [one, other] of [[a, b], [b, a]]) {
    const box = solid(other.part).box, back = combine(inverse(other.at), one.at);
    for (const v of solid(one.part).points) {
      const p = place(back, v); if (p.some((c, k) => c < box[k] + least || c > box[k + 3] - least)) continue;
      const d = inside(other.part, p, least); if (!d) continue;
      count++; if (d > most) { most = d; where = place(other.at, p); }
    }
  }
  return { depth: most, where, count };
}
const meet = (a, b) => [0, 1, 2].every((k) => a[k] < b[k + 3] && b[k] < a[k + 3]);
export function overlaps(pieces, least = 1, wanted = () => true) {
  const boxes = pieces.map((p) => { const b = solid(p.part).box; return boxOf([0, 3].flatMap((x) => [1, 4].flatMap((y) => [2, 5].map((z) => place(p.at, [b[x], b[y], b[z]]))))); }), out = [];
  pieces.forEach((a, i) => { for (let j = i + 1; j < pieces.length; j++) { const b = pieces[j]; if (!meet(boxes[i], boxes[j]) || !wanted(a, b)) continue; const d = overlap(a, b, least); if (d.count) out.push({ a, b, ...d }); } });
  return out.sort((a, b) => b.depth - a.depth);
}
// The pieces of a model, each with the booklet and step it came with. A joined booklet is a submodel with its name.
export async function pieces(set, booklet, step = null) {
  const folder = (b) => path.join(ROOT, 'models', set, b), files = await stepFiles(folder(booklet)), last = step ?? [...files.keys()].at(-1);
  const sections = new Map(splitSections(await fsp.readFile(files.get(last), 'utf8'), 'main').map((s) => [s.name, s.lines])), out = [];
  const joined = [...sections.values()][0].map((l) => /^0 !ONTO (\S+)/.exec(l)?.[1]).find(Boolean), first = joined ? '6619357' : booklet;
  const walk = (name, at, colour, own, inside) => { for (const l of sections.get(name)) {
    const t = l.trim().split(/\s+/); if (t[0] !== '1') continue;
    const child = t.slice(14).join(' ').toLowerCase(), m = t.slice(2, 14).map(Number), c = t[1] === '16' ? colour : t[1];
    const starts = /^\d{7}\.ldr$/.test(child), mine = starts ? EYE : combine(inside, m), whole = combine(at, m);
    if (sections.has(child)) walk(child, whole, c, starts ? child.slice(0, 7) : own, mine);
    else out.push({ part: child.replace(/\.dat$/, ''), colour: c, at: whole, inside: mine, booklet: own });
  } };
  walk([...sections.keys()][0], EYE, '16', first, EYE);
  for (const b of new Set(out.map((p) => p.booklet))) {
    const steps = [];
    for (const [n, f] of await stepFiles(folder(b))) if (b !== booklet || n <= last) if (!/join-booklets\.js/.test(await fsp.readFile(f, 'utf8'))) steps.push([n, (await readPlacements(f)).map(readPlacement)]);
    for (const p of out.filter((o) => o.booklet === b)) { p.step = null; for (const [n, all] of steps.reverse().slice()) { if (!all.some((o) => o.part === p.part + '.dat' && o.place.every((v, k) => Math.abs(v - p.inside[k]) < (k < 3 ? 0.2 : 0.02)))) break; p.step = n; } steps.reverse(); }
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [set, booklet, step] = process.argv.slice(2), at = process.argv.indexOf('--least'), all = await pieces(set, booklet.replace(/\.pdf$/, ''), /^\d+$/.test(step ?? '') ? Number(step) : null);
  const name = (p) => `${p.booklet}/${p.step ?? '?'} ${p.part} c${p.colour} at ${p.at.slice(0, 3).map((v) => v.toFixed(1)).join(' ')}`, found = overlaps(all, at > 0 ? Number(process.argv[at + 1]) : 1, process.argv.includes('--joins') ? (a, b) => a.booklet !== b.booklet : undefined);
  for (const o of found) console.log(`${o.depth.toFixed(1)} (${o.count})  ${name(o.a)}  |  ${name(o.b)}`);
  console.log(`${all.length} pieces, ${found.length} pairs go into each other`);
}
