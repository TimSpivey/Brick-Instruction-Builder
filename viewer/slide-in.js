// A finished model that is pushed into an opening, along a dashed yellow arrow (step 78). No studs hold it.
// The page shows the direction and, for every height it could have, the line it slides along.
import { project } from './ldraw-shape.js';
import { body } from './joints.js';

// What a model fills, square by square. Pieces at a tilt or on their side are left out: their outer size says too little.
function filled(model) {
  return model.filter((p) => p.at[7] > 0.999).flatMap((p) => body(p.part, p.at).cells.map((c) => ({ x: [c[0] - 10, c[0] + 10], z: [c[2] - 10, c[2] + 10], y: [c[3], c[1]] })));
}
const over = (a, b, by = 0) => a[0] + by < b[1] - 1 && a[1] + by > b[0] + 1;
// Every free spot along the way in where the model stands on something, for each height that fits the page.
// The step after shows it in place, so that picture tells which of them it is.
export function slideIn(model, unit, camera, seen) {
  const still = filled(model), own = filled(unit), list = [];
  const low = Math.max(...still.map((s) => s.y[1])), high = Math.min(...still.map((s) => s.y[0]));
  for (let y = Math.ceil((high - 100) / 8) * 8; y < low; y += 8) {
    // Where at this height it is drawn. The camera's slight perspective matters here: it stands well away from the model.
    const start = { x: 0, z: 0 }, off = (x, z) => { const [px, py] = project([x, y, z], camera); return [camera.x + px * camera.scale - seen.x, camera.y + py * camera.scale - seen.y]; };
    for (let n = 0; n < 20; n++) {
      const [a, b] = off(start.x, start.z), [ax, bx] = off(start.x + 1, start.z), [az, bz] = off(start.x, start.z + 1), p = ax - a, q = az - a, r = bx - b, s = bz - b, det = p * s - q * r;
      start.x -= (a * s - q * b) / det; start.z -= (p * b - r * a) / det;
    }
    for (const [axis, across] of [['x', 'z'], ['z', 'x']]) {
      const side = Math.round(start[across] / 10) * 10, aside = Math.abs(side - start[across]);
      for (const way of [1, -1]) {
        const from = Math.round(start[axis] / 10) * 10, hits = (t) => still.some((s) => own.some((o) => over(o[axis], s[axis], t) && over(o[across], s[across], side) && over(o.y, s.y, y)));
        for (let t = from; Math.abs(t - from) < 600 && !hits(t); t += way * 10) {
          const under = own.filter((o) => still.some((s) => Math.abs(s.y[0] - o.y[1] - y) < 1 && over(o[axis], s[axis], t) && over(o[across], s[across], side))).length;
          if (under && t !== from) list.push({ move: axis === 'x' ? [t, y, side] : [side, y, t], far: Math.abs(t - from), aside, under, blocked: hits(t + way * 10), axis: `${way > 0 ? '+' : '-'}${axis}` });
        }
      }
    }
  }
  return list;
}
