// Pipes: the open end of a pipe takes a stud, as the underside of a round plate does, and round things sit flush against it (step 79 of booklet 2).
import { shape } from './ldraw-shape.js';

const known = new Map(), dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0);
// Each open end: the middle of its rim, and the way it faces. Only for parts without studs whose ends face different ways.
export function ends(part) {
  if (!known.has(part)) {
    const { axes, triangles, allStuds } = shape(part), points = triangles.flatMap((t) => t.v), list = [];
    for (const { at, dir, shaft } of allStuds.length ? [] : axes) {
      if (shaft) continue;
      const out = dir.map((v) => -v), far = Math.max(...points.map((p) => dot(p, out))), deep = far - dot(at, out), rim = at.map((v, k) => v + out[k] * deep);
      const ring = points.filter((p) => dot(p, out) > far - 0.1).map((p) => Math.hypot(...p.map((v, k) => v - rim[k])));
      // The rim is round, as wide as a round plate, with a hollow the size of a stud.
      if (deep < 3.5 || deep > 4.5 || Math.abs(Math.min(...ring) - 6) > 0.5 || Math.abs(Math.max(...ring) - 10) > 0.5) continue;
      if (!list.some((e) => dot(e.out, out) > 0.99)) list.push({ at: rim, out });
    }
    known.set(part, list.length === 2 && Math.abs(dot(list[0].out, list[1].out)) < 0.01 ? list : []);
  }
  return known.get(part);
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const whole = (at) => at.map((v) => Math.round(v * 1e6) / 1e6 + 0);
// The four ways a pipe stands on one end, and where its other end then is.
export function standing(part) {
  const [foot, open] = ends(part);
  if (!foot) return [];
  const third = cross(foot.out, open.out);
  return [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]].map((to) => {
    // Turn: foot.out to down, open.out to `to`.
    const side = cross([0, 1, 0], to), turn = [0, 1, 2].flatMap((row) => [0, 1, 2].map((k) => [0, 1, 0][row] * foot.out[k] + to[row] * open.out[k] + side[row] * third[k]));
    const spin = (v) => [0, 1, 2].map((r) => dot(turn.slice(r * 3, r * 3 + 3), v));
    return { at: whole([0, 0, 0, ...turn]), end: whole(spin(open.at)), out: to };
  });
}
// What is round and sits flush against an open end, with its own top facing outward.
export function against(part, { end, out }) {
  const { bottom } = shape(part), side = cross(out, [0, 1, 0]), down = out.map((v) => -v), third = cross(side, down);
  return whole([...end.map((v, k) => v + out[k] * bottom), ...[0, 1, 2].flatMap((k) => [side[k], down[k], third[k]])]);
}
