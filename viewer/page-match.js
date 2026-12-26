// Finds a step's new pieces where the booklet does not outline them: the page is compared with the model so far.
// Tim's rule: between a step and the next picture only the new pieces may differ, and the parts box says which and how many.
// So every way to add them is judged by how well the whole drawing, its lines above all, then explains the page.
// What is drawn where the page is bare is wrong for certain, as new pieces hide things but never take any away.
import { shape, place, turned, inverse, layer, outlines, project, middle, DARK } from './ldraw-shape.js';
import { RED, UNSURE } from './page-labels.js';
import { body, joinSpotsOn, useHalves } from './joints.js';
import { landing, moved } from './place-units.js';
import { settle } from './closeup.js';

const LINE = 65531, SOFT = 65530, GLASS = 65529; // a printed line; right beside one, where a pixel may be either; clear plastic
const KEEP = 8;      // ways to go on with after each piece
const spread = (m, w, by) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (v || m[i - 1] || m[i + 1] || m[i - w] || m[i + w] ? 1 : 0)); return m; };
const isClear = (p) => p.colour > 32 && p.colour < 58;

// `slack`: how many pixels a line may lie off.
export function evidence(page, slack) {
  return { ...page, slack, near: spread(Uint8Array.from(page.labels, (v) => (v === DARK ? 1 : 0)), page.w, slack) };
}
// How well a drawn pixel explains the printed one.
function good(e, v, i) {
  const a = e.labels[i];
  if (a === RED || a === UNSURE || v === GLASS) return 0;
  if (!v) return a ? (a === DARK ? -0.5 : -1) : 0;
  if (v === LINE) return e.near[i] ? 2 : -2;
  if (!a) return v === SOFT ? -1 : -2;
  if (v === SOFT) return 0;
  if (v === DARK) return e.near[i] ? 1 : -1;
  return a === v ? 1 : a === DARK ? -0.7 : -1;
}
// Pieces with their lines. Black pieces are printed with pale lines, which say little.
function sketch(pieces, camera, w, h, slack) {
  const { labels, depth } = layer(pieces, camera, w, h), lines = outlines(pieces, camera, w, h, depth), beside = spread(lines, w, slack), out = new Uint16Array(w * h);
  const black = (i) => labels[i] && labels[i] !== DARK && pieces[labels[i] - 1].label === DARK;
  for (let i = 0; i < out.length; i++) {
    const v = labels[i];
    if (lines[i] && v) out[i] = black(i) ? SOFT : LINE;
    else if (v) out[i] = beside[i] ? SOFT : v === DARK ? DARK : isClear(pieces[v - 1]) ? GLASS : pieces[v - 1].label;
  }
  return { labels: out, depth };
}
const total = (e, labels) => { let sum = 0; for (let i = 0; i < labels.length; i++) sum += good(e, labels[i], i); return sum; };

// Where what is built stands on the page. The angles and the size are given, so only the place is open.
export function findView(e, built, cameras) {
  const list = cameras.map((c) => {
    const reach = 24, start = { ...c, x: 0, y: 0 }, points = built.flatMap((p) => shape(p.part).triangles.flatMap((t) => t.v.map((v) => project(place(p.at, v), start))));
    const low = [0, 1].map((k) => Math.floor(points.reduce((m, p) => Math.min(m, p[k]), Infinity) * c.scale)), high = [0, 1].map((k) => Math.ceil(points.reduce((m, p) => Math.max(m, p[k]), -Infinity) * c.scale));
    const w = high[0] - low[0] + 8, h = high[1] - low[1] + 8, { labels } = sketch(built, { ...c, x: 4 - low[0], y: 4 - low[1] }, w, h, e.slack), dots = [];
    labels.forEach((v, i) => { if (v) dots.push([i % w, Math.floor(i / w), v]); });
    // What the new pieces hide says nothing: only lines that are there, and pieces where the page is bare, count.
    const at = (dx, dy, every) => {
      let sum = 0;
      for (let n = dy & 1; n < dots.length; n += every) {
        const [x, y, v] = dots[n], X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= e.w || Y >= e.h) { sum -= 2; continue; }
        const i = Y * e.w + X, a = e.labels[i];
        if (!a) sum -= v === GLASS ? 0 : 2; else if (v === LINE) sum += e.near[i] ? 2 : 0; else if (a === v) sum += 0.5;
      }
      return sum / (dots.length / every);
    };
    let best = [];
    for (let dy = -reach; dy <= e.h - h + reach; dy += 3) for (let dx = -reach; dx <= e.w - w + reach; dx += 3) best.push({ dx, dy, score: at(dx, dy, 13) });
    best = best.sort((a, b) => b.score - a.score).slice(0, 40).map((o) => ({ ...o, score: at(o.dx, o.dy, 3) })).sort((a, b) => b.score - a.score).slice(0, 6);
    for (const o of best) for (let by = 2; by >= 1; by--) for (const [x, y] of [[-by, 0], [by, 0], [0, -by], [0, by], [-by, -by], [by, by], [-by, by], [by, -by]]) { const score = at(o.dx + x, o.dy + y, 2); if (score > o.score) Object.assign(o, { dx: o.dx + x, dy: o.dy + y, score }); }
    const o = best.sort((a, b) => b.score - a.score)[0];
    return { score: o?.score ?? -9, camera: { ...c, x: 4 - low[0] + (o?.dx ?? 0), y: 4 - low[1] + (o?.dy ?? 0) } };
  });
  return list.sort((a, b) => b.score - a.score);
}

// Red arrows: where each one ends, and which way it points.
export function arrows(e, unit) {
  const { w, h, labels } = e, seen = new Uint8Array(w * h), list = [];
  for (let s = 0; s < w * h; s++) {
    if (labels[s] !== RED || seen[s]) continue;
    const dots = [s]; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const j = dots[n] + y * w + x; if (labels[j] === RED && !seen[j]) { seen[j] = 1; dots.push(j); } }
    const xy = dots.map((i) => [i % w, Math.floor(i / w)]), m = [0, 1].map((k) => xy.reduce((a, p) => a + p[k], 0) / xy.length);
    let xx = 0, yy = 0, both = 0; for (const [x, y] of xy) { xx += (x - m[0]) ** 2; yy += (y - m[1]) ** 2; both += (x - m[0]) * (y - m[1]); }
    const a = Math.atan2(2 * both, xx - yy) / 2, d = [Math.cos(a), Math.sin(a)], along = xy.map((p) => (p[0] - m[0]) * d[0] + (p[1] - m[1]) * d[1]), aside = xy.map((p) => Math.abs((p[1] - m[1]) * d[0] - (p[0] - m[0]) * d[1]));
    const low = Math.min(...along), high = Math.max(...along);
    if (high - low < 8 * unit) continue; // no longer than half a stud: a speck
    const wide = (from, to) => Math.max(0, ...aside.filter((_, i) => along[i] >= from && along[i] <= to)), third = (high - low) / 3, front = wide(high - third, high) >= wide(low, low + third);
    const tip = front ? high : low, way = front ? 1 : -1;
    list.push({ tip: [m[0] + d[0] * tip, m[1] + d[1] * tip], way: d.map((v) => v * way), long: high - low });
  }
  return list;
}

// The space a piece fills, however it was turned to get there.
export const solid = (p) => [...new Set(shape(p.part).triangles.flatMap((t) => t.v.map((v) => place(p.at, v).map((c) => Math.round(c * 2 + 0.013) / 2 || 0).join())))].sort().join(' ');
const looks = new Map(), known = (p) => { const key = `${p.part} ${p.at.map((v) => Math.round(v * 20)).join()}`; if (!looks.has(key)) looks.set(key, `${p.label} ${solid(p)}`); return looks.get(key); };

// All ways to add the units, best first. `whole` is the large picture for the last look, and toWhole and toSmall go between the two.
export function placeOnPage({ page, whole, camera, toWhole, built, units }) {
  const e = evidence(page, 1), { w, h } = e, level = { ...camera, flat: 0 }, aim = camera.aim ? project(camera.aim, level)[2] : 0, pointed = arrows(e, camera.scale);
  const kindOf = (u) => u.map((p) => [p.part, p.label, ...p.at].join()).join(';'), sprites = new Map();
  function sprite(unit, q, move, frame) {
    const tilt = frame && [0, 0, 0, ...frame.slice(3)], heart = place(landing(q, move, tilt), unit[0].at.slice(0, 3)), size1 = Math.round(50 / (1 - (camera.flat ?? 0) * (project(heart, level)[2] - aim))) / 50;
    const key = `${kindOf(unit)}/${q}/${size1}/${tilt ?? ''}`, near = { ...level, scale: camera.scale * size1 };
    if (sprites.has(key)) return sprites.get(key);
    const pieces = moved(unit, q, [0, 0, 0], tilt), centre = place(pieces[0].at, [0, 0, 0]);
    const reach = Math.ceil(Math.max(...pieces.flatMap((p) => shape(p.part).triangles.flatMap((t) => t.v.map((v) => Math.hypot(...place(p.at, v)))))) * near.scale) + 4, size = 2 * reach;
    const { labels, depth } = sketch(pieces, { ...near, x: reach, y: reach }, size, size, 1), own = [];
    labels.forEach((v, i) => { if (v) own.push([i % size - reach, Math.floor(i / size) - reach, v, depth[i]]); });
    const s = { own, centre, scale: near.scale, from: project(centre, near) };
    sprites.set(key, s);
    return s;
  }
  const at = (s, move) => { const [x, y, z] = project(s.centre.map((v, k) => v + move[k]), camera), [x0, y0, z0] = s.from; return [Math.round(camera.x + x * camera.scale - x0 * s.scale), Math.round(camera.y + y * camera.scale - y0 * s.scale), z - z0]; };
  const gainOf = (s, [ox, oy, z], state, every) => {
    let gain = 0;
    for (let n = 0; n < s.own.length; n += every) {
      const [dx, dy, v, d] = s.own[n], X = ox + dx, Y = oy + dy;
      if (X < 0 || Y < 0 || X >= w || Y >= h) { gain -= 2; continue; }
      const i = Y * w + X;
      if (d + z <= state.depth[i] + 0.05) continue;
      gain += good(e, v, i) - state.worth[i];
    }
    return gain * every;
  };
  const worthOf = (labels) => Float32Array.from(labels, (v, i) => good(e, v, i));
  const first = sketch(built, camera, w, h, 1);
  let states = [{ labels: first.labels, depth: first.depth, worth: worthOf(first.labels), gain: 0, placed: [], model: built, left: units.map((_, i) => i) }], tried = 0;
  // A piece can be drawn lifted off, with arrows that end where it goes.
  function raised(unit, q, o) {
    if (!pointed.length) return [];
    const up = o.frame ? [-o.frame[4], -o.frame[7], -o.frame[10]] : [0, -1, 0], side = o.level === 'underneath' ? -1 : 1, off = up.map((v) => v * side), [sx, sy] = project(off, level), long = Math.hypot(sx, sy);
    if (long < 0.3) return [];
    const spots = moved(unit, q, o.move, o.frame).flatMap((p) => { const b = body(p.part, turned(0)); return (side > 0 ? b.cells.map((c) => c.slice(0, 3)) : b.studs).map((c) => project(place(p.at, c), camera)); }).map(([x, y]) => [camera.x + x * camera.scale, camera.y + y * camera.scale]);
    const mine = pointed.filter((a) => (-a.way[0] * sx - a.way[1] * sy) / long > 0.97 && spots.some(([x, y]) => Math.hypot(x - a.tip[0], y - a.tip[1]) < 9 * camera.scale));
    if (!mine.length) return [];
    const least = Math.min(...mine.map((a) => a.long)) / camera.scale / long;
    return Array.from({ length: 24 }, (_, k) => least + (k - 3) * 2).filter((d) => d > 8).map((d) => ({ by: off.map((v) => v * d), arrows: mine.length }));
  }
  for (let round = 0; round < units.length; round++) {
    const next = [];
    for (const state of states) {
      const kinds = new Set();
      for (const u of state.left) {
        const unit = units[u], kind = kindOf(unit);
        if (kinds.has(kind)) continue;
        kinds.add(kind);
        for (let q = 0; q < 4; q++) for (const o of joinSpotsOn(state.model, moved(unit, q, [0, 0, 0]))) {
          const shift = o.frame ? place(o.frame, o.move) : o.move, s = sprite(unit, q, o.frame ? place(inverse([0, 0, 0, ...o.frame.slice(3)]), shift) : shift, o.frame), spot = at(s, shift);
          tried++;
          next.push({ from: state, u, q, o, s, spot, gain: state.gain + gainOf(s, spot, state, 7) });
          for (const r of raised(unit, q, o)) { const high = at(s, shift.map((v, k) => v + r.by[k])); next.push({ from: state, u, q, o, s, spot: high, lift: r.by, gain: state.gain + gainOf(s, high, state, 7) }); }
        }
      }
    }
    if (!next.length) return { list: [], tried };
    next.sort((a, b) => b.gain - a.gain);
    const kept = new Map();
    for (const n of next.slice(0, 500).map((n) => ({ ...n, gain: n.from.gain + gainOf(n.s, n.spot, n.from, 1) })).sort((a, b) => b.gain - a.gain)) {
      const pieces = moved(units[n.u], n.q, n.o.move, n.o.frame), key = [...n.from.placed.flatMap((p) => p.pieces), ...pieces].map(known).sort().join('\n');
      if (kept.has(key)) continue;
      kept.set(key, { ...n, pieces });
      if (kept.size >= (round === units.length - 1 ? 2 : 1) * KEEP) break;
    }
    states = [...kept.values()].map((n) => {
      const labels = n.from.labels.slice(), depth = n.from.depth.slice(), worth = n.from.worth.slice();
      for (const [dx, dy, v, d] of n.s.own) {
        const X = n.spot[0] + dx, Y = n.spot[1] + dy, i = Y * w + X;
        if (X >= 0 && Y >= 0 && X < w && Y < h && d + n.spot[2] > depth[i] + 0.05) { depth[i] = d + n.spot[2]; labels[i] = v; worth[i] = good(e, v, i); }
      }
      return { labels, depth, worth, gain: n.gain, placed: [...n.from.placed, { unit: n.u, q: n.q, ...n.o, pieces: n.pieces, lift: n.lift }], left: n.from.left.filter((u) => u !== n.u), model: [...n.from.model, ...n.pieces] };
    });
  }
  // The last look: on the large picture, seen the way the booklet does, with its camera aimed at the finished model.
  const big = evidence(whole, 2), views = new Map(), shown = (s) => [...built, ...s.placed.flatMap((p) => p.pieces.map((m) => (p.lift ? { ...m, at: [...m.at.slice(0, 3).map((v, k) => v + p.lift[k]), ...m.at.slice(3)] } : m)))];
  const list = states.map((s) => {
    const model = shown(s), centre = middle(model), key = centre.map(Math.round).join();
    if (!views.has(key)) {
      const from = toWhole({ ...camera, aim: centre }), fit = settle(whole, from, model);
      views.set(key, fit.share > 0.5 && Math.abs(fit.camera.around - from.around) < 2 && Math.abs(fit.camera.up - from.up) < 2 ? fit.camera : from);
    }
    const c = views.get(key), drawn = sketch(model, c, whole.w, whole.h, 2).labels;
    return { ...s, view: c, drawn, rank: total(big, drawn) };
  }).sort((a, b) => b.rank - a.rank);
  // How much of what the best answer draws is right, and the same for the lines and faces of its new pieces only.
  const [best] = list, before = sketch(built, best.view, whole.w, whole.h, 2).labels;
  const share = (labels, on) => { let right = 0, all = 0; labels.forEach((v, i) => { const g = good(big, v, i); if (!g || !on(i)) return; all += Math.abs(g); if (g > 0) right += g; }); return right / Math.max(1, all); };
  best.score = share(best.drawn, () => true); best.fresh = share(best.drawn, (i) => best.drawn[i] !== before[i]);
  // Where two answers draw something different, how much better the best one explains it.
  for (const o of list.slice(1)) {
    let mine = 0, theirs = 0, differ = 0;
    best.drawn.forEach((v, i) => { const t = o.drawn[i]; if (v === t) return; const a = good(big, v, i), b = good(big, t, i); if (a === b) return; differ++; mine += a; theirs += b; });
    o.differ = differ; o.lead = (mine - theirs) / Math.max(1, differ); o.score = share(o.drawn, () => true);
  }
  for (const o of list) { delete o.drawn; delete o.labels; delete o.depth; delete o.worth; }
  return { list, tried };
}
export { useHalves };
