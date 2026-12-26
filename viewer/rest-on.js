// An assembly that no studs hold: it lies on one of its sides on something smooth (step 81's slider, on its side against a gear).
// The red line around it gives the place on the page, and what it rests on gives the height.
import { shape, place, combine, turned, layer, project, DARK } from './ldraw-shape.js';
import { body } from './joints.js';
import { RED, UNSURE } from './page-labels.js';

const box = ({ part, at }, studs) => {
  const v = shape(part).triangles.filter((t) => studs || !t.stud).flatMap((t) => t.v.map((p) => place(at, p)));
  return [0, 1, 2].map((k) => [Math.min(...v.map((p) => p[k])), Math.max(...v.map((p) => p[k]))]);
};
const over = (a, b, by = 1) => a[0] < b[1] - by && a[1] > b[0] + by;
const lying = [[1, 0, 0, 0, 0, -1, 0, 1, 0], [1, 0, 0, 0, 0, 1, 0, -1, 0], [0, 1, 0, -1, 0, 0, 0, 0, 1], [0, -1, 0, 1, 0, 0, 0, 0, 1], [1, 0, 0, 0, 1, 0, 0, 0, 1]];
export function restOn(built, unit, camera, target, clear) {
  const { w, h, labels } = target, reds = [], [l, t, r, b] = [w, h, 0, 0];
  let span = [l, t, r, b];
  labels.forEach((v, i) => { if (v !== RED) return; reds.push(i); const x = i % w, y = Math.floor(i / w); span = [Math.min(span[0], x), Math.min(span[1], y), Math.max(span[2], x), Math.max(span[3], y)]; });
  if (reds.length < 50) return [];
  // What stands in the way: upright pieces by their squares, the rest left out, as their outer size says too little.
  const still = built.filter((p) => p.at[7] > 0.999).flatMap((p) => body(p.part, p.at).cells.map((c) => [[c[0] - 10, c[0] + 10], [c[3], c[1]], [c[2] - 10, c[2] + 10]]));
  const base = layer(built, camera, w, h), list = [], shapes = [];
  for (const turn of lying) for (let q = 0; q < 4; q++) {
    const model = unit.map((p) => ({ ...p, at: combine(combine(turned(q), [0, 0, 0, ...turn]), p.at) })), boxes = model.map((p) => box(p)), sizes = [0, 1, 2].map((k) => [Math.min(...boxes.map((o) => o[k][0])), Math.max(...boxes.map((o) => o[k][1]))]);
    shapes.push({ turn: model, boxes, sizes, at: combine(turned(q), [0, 0, 0, ...turn]) });
  }
  const line = (mask) => { let near = 0; for (const i of reds) if (!mask[i] && [2, 4, 6].some((d) => mask[i + d] || mask[i - d] || mask[i + d * w] || mask[i - d * w])) near++; return near / reds.length; };
  const look = (s, move) => {
    const mask = new Uint16Array(w * h), model = s.turn.map((p) => ({ ...p, at: [...p.at.slice(0, 3).map((v, k) => v + move[k]), ...p.at.slice(3)] })), own = layer(model, camera, w, h);
    let all = 0, same = 0;
    own.labels.forEach((v, i) => {
      if (!v || own.depth[i] <= base.depth[i] + 0.05) return;
      mask[i] = 1;
      const a = labels[i], c = v === DARK ? DARK : model[v - 1].label;
      if (a === RED || a === UNSURE || a === DARK || c === DARK || clear.has(c)) return;
      all++; if (a === c) same++;
    });
    const follows = line(mask), colours = all ? same / all : 0;
    return { move, model, at: [...move, ...s.at.slice(3)], follows, colours, rank: follows + colours };
  };
  // Where the model has to stand for its middle to come out at the middle of the red line, at this height.
  const spot = (s, y) => {
    const mid = s.sizes.map(([a, c]) => (a + c) / 2), goal = [(span[0] + span[2]) / 2, (span[1] + span[3]) / 2];
    let x = 0, z = 0;
    const off = (x, z) => { const [px, py] = project([x + mid[0], y + mid[1], z + mid[2]], camera); return [camera.x + px * camera.scale - goal[0], camera.y + py * camera.scale - goal[1]]; };
    for (let n = 0; n < 12; n++) { const [a, c] = off(x, z), [ax, cx] = off(x + 1, z), [az, cz] = off(x, z + 1), p = ax - a, q = az - a, r = cx - c, u = cz - c, d = p * u - q * r; x -= (a * u - q * c) / d; z -= (p * c - r * a) / d; }
    return [x, z];
  };
  const free = (s, move) => !still.some((o) => s.boxes.some((k) => k.every((v, n) => over([v[0] + move[n], v[1] + move[n]], o[n], 3))));
  const rests = (s, move) => still.some((o) => Math.abs(o[1][0] - s.sizes[1][1] - move[1]) < 1 && s.boxes.some((k) => Math.abs(k[1][1] - s.sizes[1][1]) < 1 && over([k[0][0] + move[0], k[0][1] + move[0]], o[0]) && over([k[2][0] + move[2], k[2][1] + move[2]], o[2])));
  for (const s of shapes) for (const top of new Set(still.map((o) => o[1][0]))) {
    const y = top - s.sizes[1][1], [cx, cz] = spot(s, y);
    // The visible part can be off the middle, so the spots around it count too.
    for (let dx = -30; dx <= 30; dx += 10) for (let dz = -30; dz <= 30; dz += 10) {
      const move = [Math.round((cx + dx) / 10) * 10, y, Math.round((cz + dz) / 10) * 10];
      if (rests(s, move) && free(s, move)) list.push({ s, move });
    }
  }
  const seen = list.map(({ s, move }) => ({ s, ...look(s, move) })).sort((a, b) => b.rank - a.rank), fine = [];
  // It can stand anywhere along its way, so the best few are moved by small bits.
  for (const o of seen.slice(0, 4)) {
    let best = o;
    for (const by of [5, 2]) for (let n = 0; n < 6; n++) {
      const next = [[by, 0], [-by, 0], [0, by], [0, -by]].map(([dx, dz]) => [best.move[0] + dx, best.move[1], best.move[2] + dz]).filter((m) => rests(o.s, m) && free(o.s, m)).map((m) => ({ s: o.s, ...look(o.s, m) })).sort((a, b) => b.rank - a.rank)[0];
      if (!next || next.rank <= best.rank) break;
      best = next;
    }
    fine.push(best);
  }
  return [...fine, ...seen.slice(4)].sort((a, b) => b.rank - a.rank);
}
