// Technic axles: gears, bricks and wheels slide along an axle until they touch what is on it already (steps 68 to 70).
import { shape, place, combine, inverse, project } from './ldraw-shape.js';

const SHAFT = 6.5; // an axle is 12 thick
const spin = (m, [x, y, z]) => [m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z, m[9] * x + m[10] * y + m[11] * z];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const known = new Map();
// The lines that an axle, or a hole that an axle fits in, runs along: a point, a direction and whether it is the axle itself.
export function axes(part) {
  if (known.has(part)) return known.get(part);
  const list = [];
  for (const { at, dir, shaft } of shape(part).axes) {
    if (list.some((o) => { const d = at.map((v, k) => v - o.at[k]), t = dot(d, o.dir); return Math.abs(dot(dir, o.dir)) > 0.99 && Math.hypot(...d.map((v, k) => v - t * o.dir[k])) < 1; })) continue;
    list.push({ at, dir, shaft });
  }
  known.set(part, list);
  return list;
}
const axesOf = (pieces) => pieces.flatMap((p) => axes(p.part).map((a) => ({ at: place(p.at, a.at), dir: spin(p.at, a.dir), shaft: a.shaft })));
// A placement in which a part's axle line stands upright.
export function upright(part) {
  const [x, , z] = axes(part)[0].dir;
  return Math.abs(x) > 0.9 ? [0, 0, 0, 0, -1, 0, 1, 0, 0, 0, 0, 1] : Math.abs(z) > 0.9 ? [0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1, 0] : [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
}
export const isShaft = (part) => axes(part).some((a) => a.shaft);
export const onAxle = (unit) => unit.some((p) => axes(p.part).length);
// Frames in which an axle stands upright, either way up.
export function axleFrames(model) {
  const frames = [];
  for (const { at, dir, shaft } of axesOf(model)) if (shaft) for (const by of [1, -1]) {
    const down = dir.map((v) => Math.round(v * by * 1e4) / 1e4 || 0);
    if (frames.some((f) => dot([f.at[4], f.at[7], f.at[10]], down) > 0.999)) continue;
    const side = [[1, 0, 0], [0, 0, 1], [0, 1, 0]].find((v) => Math.abs(dot(v, down)) < 0.01);
    if (!side) continue;
    const third = [side[1] * down[2] - side[2] * down[1], side[2] * down[0] - side[0] * down[2], side[0] * down[1] - side[1] * down[0]];
    frames.push({ at: [...at, ...[0, 1, 2].flatMap((k) => [side[k], down[k], third[k]])] });
  }
  return frames;
}
// How far a shape reaches along a direction, per square across it. Whatever lies within the axle itself does not count.
function face(pieces, axis, u, v, way) {
  const reach = new Map();
  for (const p of pieces) for (const t of shape(p.part).triangles) {
    const [a, b, c] = t.v.map((q) => { const d = place(p.at, q).map((x, k) => x - axis.at[k]); return [dot(d, u), dot(d, v), dot(d, axis.dir)]; });
    const n = Math.ceil(Math.max(Math.hypot(...a.map((x, k) => x - b[k])), Math.hypot(...a.map((x, k) => x - c[k])), Math.hypot(...b.map((x, k) => x - c[k])))) + 1;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const [x, y, z] = [0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * i + (c[k] - a[k]) * j) / n);
      if (Math.hypot(x, y) < SHAFT) continue;
      const key = `${Math.floor(x)},${Math.floor(y)}`, was = reach.get(key);
      if (was === undefined || (z - was) * way > 0) reach.set(key, z);
    }
  }
  return reach;
}
// Every way the unit, already turned as `pieces`, slides onto an axle of the model or takes the model's hole on its own axle.
// With `holes`, a hole can also be lined up with a hole, before the axle goes through both.
// Returns moves for the unit, sliding from where the page shows it (its origin at `seen`), nearest to that line first.
export function slides(model, pieces, camera, seen, holes = false) {
  const list = [], land = (p) => { const [x, y] = project(p, camera); return [camera.x + x * camera.scale, camera.y + y * camera.scale]; };
  const origin = [0, 0, 0];
  for (const fixed of axesOf(model)) for (const own of axesOf(pieces)) {
    if ((holes ? fixed.shaft || own.shaft : fixed.shaft === own.shaft) || Math.abs(dot(fixed.dir, own.dir)) < 0.99) continue;
    const d = fixed.at.map((v, k) => v - own.at[k]), along = dot(d, fixed.dir), move = d.map((v, k) => v - along * fixed.dir[k]); // on the line, wherever along it
    const [x, y] = land(move), end = land(move.map((v, k) => v + 20 * fixed.dir[k])), ux = (end[0] - x) / 20, uy = (end[1] - y) / 20, size = ux * ux + uy * uy;
    const t = ((seen.x - x) * ux + (seen.y - y) * uy) / size, aside = Math.abs((seen.x - x) * uy - (seen.y - y) * ux) / Math.sqrt(size) / camera.scale;
    const u = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].find((v) => Math.abs(dot(v, fixed.dir)) < 0.1), v = [u[1] * fixed.dir[2] - u[2] * fixed.dir[1], u[2] * fixed.dir[0] - u[0] * fixed.dir[2], u[0] * fixed.dir[1] - u[1] * fixed.dir[0]];
    const middle = (ps) => { const ts = ps.flatMap((p) => shape(p.part).triangles.map((q) => dot(place(p.at, q.v[0]).map((w, k) => w - fixed.at[k]), fixed.dir))); return (Math.min(...ts) + Math.max(...ts)) / 2; };
    const at = pieces.map((p) => ({ ...p, at: [...p.at.slice(0, 3).map((w, k) => w + move[k]), ...p.at.slice(3)] }));
    const way = Math.sign(middle(at) + t - middle(model)) || 1; // the side it comes from
    // Something that closes the hole on that side, like a tile on a wheel, keeps the axle out.
    const hole = fixed.shaft ? at : model, facing = fixed.shaft ? -way : way, half = middle(hole);
    if (hole.some((p) => !axes(p.part).length && shape(p.part).triangles.some((s) => s.v.some((c, k) => [0, 0.25, 0.5, 0.75].some((f) => { const e = s.v[(k + 1) % 3], g = place(p.at, c.map((w, j) => w + f * (e[j] - w))).map((w, j) => w - fixed.at[j]); return (dot(g, fixed.dir) - half) * facing > 0 && Math.hypot(dot(g, u), dot(g, v)) < 4; }))))) continue;
    const still = face(model, fixed, u, v, way), coming = face(at, fixed, u, v, -way);
    let stop = -Infinity;
    for (const [key, z] of coming) if (still.has(key)) stop = Math.max(stop, (still.get(key) - z) * way);
    if (stop === -Infinity) continue;
    list.push({ move: move.map((w, k) => Math.round((w + stop * way * fixed.dir[k]) * 100) / 100), aside, far: Math.abs(t - stop * way) });
  }
  return list.sort((a, b) => a.aside - b.aside);
}
