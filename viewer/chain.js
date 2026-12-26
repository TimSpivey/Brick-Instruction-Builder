// A chain between two posts (step 92). The parts library shows it straight, 100 between its two rings.
// Here its own links hang in a curve: each ring over a post, the arms towards each other, and the links sagging between them.
import { shape, place, partLines } from './ldraw-shape.js';
import { redFit } from './hang.js';

const PITCH = 13.333, ARM = 16.667, EYE = 1.5; // from one link to the next, from a ring to its eye, and how far down the eye is
export const isChain = (part) => Boolean(part) && partLines(part).filter((l) => /k02\.dat$/i.test(l.file)).length > 2 && partLines(part).filter((l) => /k01\.dat$/i.test(l.file)).length === 2;
// Where the ends of the links come, hanging from a to b.
function sag(a, b, count) {
  const points = Array.from({ length: count + 1 }, (_, i) => a.map((v, k) => v + (b[k] - v) * i / count + (k === 1 ? 20 * Math.sin(Math.PI * i / count) : 0)));
  for (let n = 0; n < 4000; n++) {
    for (let i = 1; i < count; i++) points[i][1] += 0.02 * (1 - n / 4000);
    for (let i = 0; i < count; i++) {
      const p = points[i], q = points[i + 1], d = q.map((v, k) => v - p[k]), long = Math.hypot(...d), by = (long - PITCH) / long, first = i === 0, last = i === count - 1;
      d.forEach((v, k) => { if (!first) p[k] += v * by * (last ? 1 : 0.5); if (!last) q[k] -= v * by * (first ? 1 : 0.5); });
    }
  }
  return points;
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export function hangChain(built, piece, camera, target) {
  const lines = partLines(piece.part), ring = lines.find((l) => /k01\.dat$/i.test(l.file)).file.replace(/\.dat$/i, ''), links = lines.filter((l) => /k02\.dat$/i.test(l.file)), link = links[0].file.replace(/\.dat$/i, '');
  const fit = redFit(built, camera, target), posts = fit.bars.filter((b) => b.out[1] < -0.99).filter((b, i, all) => all.findIndex((o) => Math.hypot(...o.tip.map((v, k) => v - b.tip[k])) < 1) === i), list = [];
  // The ring goes over the bar either way up, with its body or its stud resting on the post.
  const ways = [{ up: 1, seat: shape(ring).bottom }, { up: -1, seat: -Math.min(...shape(ring).triangles.flatMap((t) => t.v.map((v) => v[1]))) }];
  for (const { up, seat } of ways) for (const [i, a] of posts.entries()) for (const b of posts.slice(i + 1)) {
    const [p, q] = [a, b].map((o) => [o.tip[0], o.tip[1] + o.long - seat, o.tip[2]]), flat = Math.hypot(q[0] - p[0], q[2] - p[2]);
    if (flat < 20) continue;
    const u = [(q[0] - p[0]) / flat, 0, (q[2] - p[2]) / flat], start = [p[0] + ARM * u[0], p[1] + EYE * up, p[2] + ARM * u[2]], end = [q[0] - ARM * u[0], q[1] + EYE * up, q[2] - ARM * u[2]];
    if (Math.hypot(...end.map((v, k) => v - start[k])) > PITCH * links.length) continue;
    const points = sag(start, end, links.length), ends = [[p, u], [q, u.map((v) => -v)]].map(([o, z]) => ({ ...piece, part: ring, at: [...o, up * z[2], 0, z[0], 0, up, 0, -up * z[0], 0, z[2]] }));
    const flatSide = [u[2], 0, -u[0]], between = points.slice(1).map((e, n) => {
      const s = points[n], y = e.map((v, k) => (v - s[k]) / Math.hypot(...e.map((v, k) => v - s[k]))), over = cross(flatSide, y);
      // Each link is turned a quarter against the one before. Its middle lies 4.5 before its own point.
      const [x, z] = n % 2 ? [flatSide, over] : [over, flatSide.map((v) => -v)], middle = s.map((v, k) => (v + e[k]) / 2 + 4.5 * y[k]);
      return { ...piece, part: link, at: [...middle, x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]] };
    });
    const model = [ends[0], ...between, ends[1]], o = fit.look(model);
    if (o) { const lines = fit.lined(model, ends); list.push({ ...o, up, lines, rank: o.rank + lines }); }
  }
  return list.sort((a, b) => b.rank - a.rank);
}
