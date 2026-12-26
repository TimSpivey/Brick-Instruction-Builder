// Something that stands on a single stud can be turned to any angle (the chairs of step 117), as long as no other stud is beside that one.
import { shape, combine, turned } from './ldraw-shape.js';
import { body, useHalves } from './joints.js';
import { redFit } from './hang.js';

const about = ([x, z], deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), t = Math.sin(a); return [x - c * x - t * z, 0, z + t * x - c * z, c, 0, t, 0, 1, 0, -t, 0, c]; };
// Studs that stand alone with nothing on them.
function alone(built) {
  const bodies = built.map((p) => body(p.part, p.at)), studs = bodies.flatMap((b) => b.studs), cells = bodies.flatMap((b) => b.cells);
  return studs.filter((s, i) => !studs.some((o, k) => k !== i && Math.abs(o[1] - s[1]) < 1 && Math.hypot(o[0] - s[0], o[2] - s[2]) < 21)
    && !cells.some((c) => c[3] < s[1] - 1 && c[1] > s[1] - 7 && Math.abs(c[0] - s[0]) < 9 && Math.abs(c[2] - s[2]) < 9));
}
export function swivelOn(built, units, camera, target) {
  const fit = redFit(built, camera, target), hosts = alone(built), kinds = units.map((u) => u.map((p) => `${p.element} ${p.at}`).join()), known = new Map(), list = [];
  units.forEach((unit, u) => {
    if (!known.has(kinds[u])) {
      const found = [], low = Math.max(...unit.map((p) => p.at[1] + shape(p.part).bottom)), feet = unit.filter((p) => p.at[7] > 0.999 && Math.abs(p.at[1] + shape(p.part).bottom - low) < 1);
      // It can stand on a stud with any of its own squares, or with the middle between four of them.
      useHalves(true);
      const points = feet.flatMap((p) => { const b = body(p.part, p.at); return [...b.cells, ...b.pins]; });
      useHalves(false);
      for (const [h, s] of hosts.entries()) for (const point of points) {
        const at = (deg) => combine([s[0] - point[0], s[1] - point[1], s[2] - point[2], 1, 0, 0, 0, 1, 0, 0, 0, 1], about([point[0], point[2]], deg));
        const look = (deg) => { const frame = at(deg), o = fit.look(unit.map((p) => ({ ...p, at: combine(frame, p.at) }))); return o && { ...o, h, deg, frame }; };
        let tries = Array.from({ length: 12 }, (_, k) => look(k * 30)).filter(Boolean).sort((a, b) => b.rank - a.rank);
        if (!tries.length || tries[0].rank < 0.5) continue;
        for (const by of [15, 7.5, 3.75, 1.875]) tries = [...tries.slice(0, 3), ...tries.slice(0, by > 10 ? 3 : 1).flatMap((t) => [look(t.deg - by), look(t.deg + by)]).filter(Boolean)].sort((a, b) => b.rank - a.rank);
        const placed = unit.map((p) => ({ ...p, at: combine(tries[0].frame, p.at) })), lines = fit.lined(placed, placed);
        found.push({ ...tries[0], lines, rank: tries[0].rank + lines });
      }
      known.set(kinds[u], found.sort((a, b) => b.rank - a.rank));
    }
    list.push(...known.get(kinds[u]).map((o) => ({ ...o, u })));
  });
  list.sort((a, b) => b.rank - a.rank);
  const chosen = [];
  for (const o of list) if (!chosen.some((c) => c.u === o.u || c.h === o.h)) chosen.push({ ...o, next: list.find((q) => kinds[q.u] === kinds[o.u] && (q.h !== o.h || Math.abs(((q.deg - o.deg + 540) % 360) - 180) > 20) && !chosen.some((c) => c.h === q.h))?.rank ?? 0 });
  return { found: chosen.sort((a, b) => a.u - b.u), hosts: hosts.length };
}
