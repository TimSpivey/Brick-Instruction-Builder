// A pole with an axle end and a hole across it: a bar goes through the hole, with something round sitting on it at either side,
// such as two flags, and a clip can hold on to the pole below (step 15 of booklet 3). All of these can be turned to any angle.
import { shape, place, partLines } from './ldraw-shape.js';
import { plugs } from './plugs.js';
import { bring, carried } from './stalk.js';
import { redFit } from './hang.js';

const dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0), spin = (at, v) => place([0, 0, 0, ...at.slice(3)], v), points = (part) => shape(part).triangles.flatMap((t) => t.v);
const onto = (p, by, d) => p.map((v, k) => v + by * d[k]), known = new Map();
// The axle end (where it begins, and which way it points), the hole across, and the slim places a clip can hold.
export function pole(part) {
  if (known.has(part)) return known.get(part);
  const { axes } = shape(part), { holes, bars } = plugs(part), all = points(part);
  let found = null;
  for (const { at, dir } of holes.length === 1 ? axes : []) for (const way of [dir, dir.map((v) => -v)]) {
    // Everything within an axle's length of this end is no thicker than an axle, so it is an axle and no hole.
    const far = Math.max(...all.map((p) => dot(p, way))), end = onto(at, far - dot(at, way), way), near = all.filter((p) => dot(p, way) > far - 15);
    if (near.every((p) => Math.hypot(...onto(p.map((v, k) => v - end[k]), -dot(p.map((v, k) => v - end[k]), way), way)) < 6.6)) found ??= { axle: { from: onto(end, -20, way), dir: way }, hole: { at: holes[0].foot.map((v, k) => (v + holes[0].tip[k]) / 2), dir: holes[0].dir, half: holes[0].long / 2 }, grips: bars.filter((b) => b.long <= 12).map((b) => ({ at: b.foot.map((v, k) => (v + b.tip[k]) / 2), dir: b.dir })) };
  }
  known.set(part, found);
  return found;
}
// The clip of a part: its middle, and the way the bar in it runs.
const clip = (part) => partLines(part).filter((l) => /(^|\\)clip\d+\.dat$/.test(l.file)).map((l) => ({ at: l.at.slice(0, 3), dir: spin(l.at, [0, 1, 0]) }))[0] ?? null;
// Which of a step's pieces go on the pole, or null when there is none.
export function onThePole(pieces) {
  const main = pieces.find((p) => pole(p.part));
  if (!main) return null;
  const rod = pieces.find((p) => p !== main && plugs(p.part).bars.some((b) => b.long >= 40) && !plugs(p.part).holes.length), round = pieces.filter((p) => p !== main && p !== rod && plugs(p.part).holes.length === 1);
  return rod && round.length && round.length <= 2 ? { main, rod, round } : null;
}
// The pieces around the pole, with each of the round ones turned to its own angle.
export function dressed({ main, rod, round }, angles) {
  const { hole } = pole(main.part), long = plugs(rod.part).bars[0];
  return [{ ...main, at: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] },
    { ...rod, at: bring(long.foot.map((v, k) => (v + long.tip[k]) / 2), long.dir, hole.at, hole.dir, 0) },
    ...round.map((p, i) => { const side = i ? -1 : 1, { bottom } = shape(p.part), deep = Math.max(bottom, ...points(p.part).filter((v) => Math.hypot(v[0], v[2]) < 9).map((v) => v[1])); return { ...p, at: bring([0, deep, 0], [0, 1, 0], onto(hole.at, side * hole.half, hole.dir), hole.dir.map((v) => -side * v), angles[i]) }; })];
}
// Where the pole stands with its axle end in an axle hole of the model, and how all that is on it is turned.
export function raise(built, kit, clipped, camera, target, log) {
  const fit = redFit(built, camera, target), { axle, grips } = pole(kit.main.part), hosts = [];
  for (const p of built) for (const { at, dir, round } of shape(p.part).axes) {
    if (round || pole(p.part)) continue;
    const far = (way) => Math.max(...points(p.part).filter((v) => Math.hypot(...onto(v.map((c, k) => c - at[k]), -dot(v.map((c, k) => c - at[k]), dir), dir)) < 9).map((v) => dot(v, way)));
    for (const way of [dir, dir.map((v) => -v)]) { const mouth = onto(at, far(way) - dot(at, way), way), host = { at: place(p.at, mouth), out: spin(p.at, way), part: p.part }; if (!hosts.some((h) => Math.hypot(...h.at.map((v, k) => v - host.at[k])) < 1)) hosts.push(host); }
  }
  const put = (frame, unit) => unit.map((p) => carried(frame, p)), best = (list) => list.filter((o) => o.seen).sort((a, b) => b.seen.rank - a.seen.rank);
  const poses = hosts.flatMap((h) => [0, 90, 180, 270].map((deg) => ({ h, deg, frame: bring(axle.from, axle.dir, h.at, h.out.map((v) => -v), deg) })));
  const firsts = best(poses.map((o) => ({ ...o, seen: fit.look(put(o.frame, dressed(kit, [0, 0]).slice(0, 2))) })));
  log(`  Pole: ${hosts.length} axle holes, ${firsts.slice(0, 3).map((o) => `${o.h.part} turned ${o.deg} ${o.seen.rank.toFixed(3)}`).join(', ')}`);
  const list = firsts.slice(0, 4).map((o) => {
    const look = (angles) => ({ ...o, angles, seen: fit.look(put(o.frame, dressed(kit, angles))) }), some = Array.from({ length: 18 }, (_, k) => k * 20);
    let tries = best(kit.round.length > 1 ? some.flatMap((a) => some.map((b) => look([a, b]))) : some.map((a) => look([a])));
    for (const by of [10, 5, 2.5]) tries = best([...tries.slice(0, 3), ...tries.slice(0, 3).flatMap((t) => t.angles.flatMap((_, i) => [-by, by].map((d) => look(t.angles.map((v, k) => (k === i ? v + d : v))))))]);
    // Two of the same part are drawn side by side, so they point the same way unless the page clearly says otherwise.
    if (kit.round.length > 1 && kit.round[0].part === kit.round[1].part) {
      const way = (angles) => dressed(kit, angles).slice(2).map((p) => spin(p.at, [0, 0, 1])), same = (angles) => { const [a, b] = way(angles); return dot(a, b) > 0.9999; };
      const twin = best(Array.from({ length: 144 }, (_, k) => k * 2.5).flatMap((a) => { const b = Array.from({ length: 144 }, (_, k) => k * 2.5).find((d) => same([a, d])); return b === undefined ? [] : [look([a, b])]; }))[0];
      log(`  On the pole ${tries[0].angles.join(' and ')}: ${tries[0].seen.rank.toFixed(3)}, the same way ${twin?.angles.join(' and ')}: ${twin?.seen.rank.toFixed(3)}`);
      if (twin && twin.seen.rank > tries[0].seen.rank - 0.1) tries = [twin];
    }
    const top = tries[0], body = dressed(kit, top.angles), grip = clipped && grips.length && clipped.map((p) => ({ p, c: clip(p.part) })).find((q) => q.c);
    if (!grip) return top;
    const spot = place(grip.p.at, grip.c.at), dir = spin(grip.p.at, grip.c.dir);
    const hold = (g, side, deg) => { const frame = bring(spot, dir, g.at, g.dir.map((v) => side * v), deg), held = put(frame, clipped); return { ...top, held, seen: fit.look(put(o.frame, [...body, ...held])), by: deg, side, g }; };
    let around = best(grips.flatMap((g) => [1, -1].flatMap((side) => Array.from({ length: 24 }, (_, k) => hold(g, side, k * 15)))));
    for (const by of [7.5, 3.75]) around = best([...around.slice(0, 3), ...around.slice(0, 3).flatMap((t) => [-by, by].map((d) => hold(t.g, t.side, t.by + d)))]);
    return around[0];
  });
  return best(list).map((o) => ({ ...o, unit: dressed(kit, o.angles) }));
}
