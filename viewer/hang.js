// Pieces that hang on a bar: a hollow stud slides over it, such as step 84's branches on the bars that stick out of the wall.
// The bar gives the line. How it is turned, and how far on it goes, shows in the red line around it.
import { outlines, shape, place, combine, layer, project, DARK } from './ldraw-shape.js';
import { RED, UNSURE } from './page-labels.js';

const spin = (m, [x, y, z]) => [m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z, m[9] * x + m[10] * y + m[11] * z];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// The free ends of the bars in a model, and which way each points.
function tips(model) {
  return model.flatMap((p) => (shape(p.part).bars ?? []).flatMap(({ ends, long }) => [[0, 1], [1, 0]].map(([a, b]) => {
    const tip = place(p.at, ends[b]), from = place(p.at, ends[a]);
    return { tip, out: tip.map((v, k) => (v - from[k]) / long), long };
  })));
}
// How well pieces fit the page: how much of their outer edge has the red line beside it, and how much of their color is right.
export function redFit(built, camera, target) {
  const { w, h, labels } = target, base = layer(built, camera, w, h);
  const red = (i) => { for (const d of [1, 2, 3, 4, 5]) if (labels[i + d] === RED || labels[i - d] === RED || labels[i + d * w] === RED || labels[i - d * w] === RED) return true; return false; };
  const span = [w, h, 0, 0];
  labels.forEach((v, i) => { if (v !== RED) return; const x = i % w, y = Math.floor(i / w); span[0] = Math.min(span[0], x); span[1] = Math.min(span[1], y); span[2] = Math.max(span[2], x); span[3] = Math.max(span[3], y); });
  // Only a bar whose end is in sight on the model before, within the red line, can hold a new piece.
  const bars = tips(built).filter(({ tip }) => {
    const [px, py, depth] = project(tip, camera), x = Math.round(camera.x + px * camera.scale), y = Math.round(camera.y + py * camera.scale);
    return x > span[0] && x < span[2] && y > span[1] && y < span[3] && base.depth[y * w + x] < depth + 6;
  });
  // `dark`: a black piece has few colors to go by, so its outline alone will do.
  const look = (model, dark = false) => {
    const own = layer(model, camera, w, h), mask = new Uint16Array(w * h);
    let all = 0, same = 0, rim = 0, on = 0;
    own.labels.forEach((v, i) => {
      if (!v || own.depth[i] <= base.depth[i] + 0.05) return;
      mask[i] = 1;
      const a = labels[i], c = v === DARK ? DARK : model[v - 1].label;
      if (a === UNSURE || a === RED || c === DARK || a === DARK) return;
      all++; if (a === c) same++;
    });
    if (all < 40 && !dark) return null;
    mask.forEach((v, i) => { if (!v || (mask[i - 1] && mask[i + 1] && mask[i - w] && mask[i + w])) return; rim++; if (red(i)) on++; });
    if (rim < 20) return null;
    return { model, follows: on / rim, colours: all ? same / all : 0, rank: on / rim + (all ? same / all : 0) };
  };
  // How much of the lines of some new pieces is printed, and how much of what is printed on them is theirs: this tells a piece from itself upside down.
  const lined = (model, some) => {
    const all = [...built, ...model], { labels: seen, depth } = layer(all, camera, w, h), own = outlines(some, camera, w, h, depth), ids = new Set(some.map((p) => all.indexOf(p) + 1));
    const near = (list, i, is) => { for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (is(list[i + y * w + x])) return true; return false; };
    let mine = 0, on = 0, printed = 0, met = 0;
    for (let i = w + 1; i < w * h - w - 1; i++) {
      if (own[i]) { mine++; if (near(labels, i, (v) => v === DARK || v === RED)) on++; }
      if (ids.has(seen[i]) && labels[i] === DARK) { printed++; if (near(own, i, (v) => v)) met++; }
    }
    return on / Math.max(1, mine) + met / Math.max(1, printed);
  };
  return { look, bars, lined };
}
export function hangOn(built, units, camera, target) {
  const fit = redFit(built, camera, target), { bars } = fit, list = [];
  const look = (unit, frame) => { const o = fit.look(unit.map((p) => ({ ...p, at: combine(frame, p.at) }))); return o && { frame, ...o }; };
  units.forEach((unit, u) => {
    const holes = unit.flatMap((p) => shape(p.part).allStuds.map((s) => ({ at: place(p.at, s.at), down: spin(p.at, s.down) })));
    for (const [b, { tip, out, long }] of bars.entries()) {
      const y = out.map((v) => -v), side = Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], x0 = cross(side, y), n = Math.hypot(...x0), x1 = x0.map((v) => v / n), z1 = cross(x1, y);
      const at = (hole, deg, on, up) => {
        // The studs' way down runs along the bar, towards where the bar comes from.
        const a = deg * Math.PI / 180, x = x1.map((v, k) => v * Math.cos(a) + z1[k] * Math.sin(a)), t = y.map((v) => v * up), z = cross(x, t), m = [0, 0, 0, x[0], t[0], z[0], x[1], t[1], z[1], x[2], t[2], z[2]];
        const own = spin(m, hole.at), goal = tip.map((v, k) => v - out[k] * on);
        return [...goal.map((v, k) => v - own[k]), ...m.slice(3)];
      };
      // The stud can face the end of the bar, or the piece can go on the other way up.
      for (const hole of holes) for (const up of [1, -1]) {
        if (Math.abs(hole.down[1]) < 0.99) continue;
        let best = null;
        const test = (deg, on) => { const o = look(unit, at(hole, deg, on, up)); if (o && (!best || o.rank > best.rank)) best = { ...o, u, b, deg, on, up }; };
        for (let deg = 0; deg < 360; deg += 30) test(deg, 4);
        if (!best || best.rank < 0.6) continue;
        for (const by of [15, 5]) { const { deg } = best; test(deg + by, 4); test(deg - by, 4); }
        for (let on = 0; on <= Math.min(long, 20); on += 2) test(best.deg, on);
        const placed = unit.map((p) => ({ ...p, at: combine(best.frame, p.at) })), lines = fit.lined(placed, placed);
        list.push({ ...best, lines, rank: best.rank + lines });
      }
    }
  });
  list.sort((a, b) => b.rank - a.rank);
  // One unit to a bar, the clearest first.
  const chosen = [];
  for (const o of list) if (!chosen.some((c) => c.u === o.u || c.b === o.b)) chosen.push({ ...o, next: list.find((q) => q.u === o.u && q !== o && (q.b !== o.b || Math.hypot(...q.frame.slice(0, 3).map((v, k) => v - o.frame[k])) > 8))?.rank ?? 0 });
  return chosen.sort((a, b) => a.u - b.u);
}
