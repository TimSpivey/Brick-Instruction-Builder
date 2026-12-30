// Finds a step's new pieces where the booklet does not outline them: the page is compared with the model so far.
// Tim's rule: between a step and the next picture only the new pieces may differ, and the parts box says which and how many.
// So every way to add them is judged by how well the whole drawing, its lines above all, then explains the page.
// What is drawn where the page is bare is wrong for certain, as new pieces hide things but never take any away.
import { shape, place, turned, inverse, layer, outlines, project, middle, DARK } from './ldraw-shape.js';
import { RED, UNSURE } from './page-labels.js';
import { body, joinSpotsOn, useHalves } from './joints.js';
import { landing, moved } from './place-units.js';
import { settle } from './closeup.js';
import { pin, mouths, pinSpots } from './pins.js';
import { plugs } from './plugs.js';
import { clipsIn } from './clip.js';

const LINE = 65531, SOFT = 65530, GLASS = 65529, PALE = 65528, STUCK = 60000; // PALE: a line on a black piece // a printed line; right beside one, where a pixel may be either; clear plastic
const KEEP = 8;      // ways to go on with after each piece
const spread = (m, w, by) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (v || m[i - 1] || m[i + 1] || m[i - w] || m[i + w] ? 1 : 0)); return m; };
const isClear = (p) => p.colour > 32 && p.colour < 58;

// `slack`: how many pixels a line may lie off.
export function evidence(page, slack) {
  return { ...page, slack, fine: slack > 1, near: spread(Uint8Array.from(page.labels, (v) => (v === DARK ? 1 : 0)), page.w, slack), pale: spread(Uint8Array.from(page.labels, (v) => (v && v !== DARK && v !== RED && v !== UNSURE ? 1 : 0)), page.w, 1) };
}
// How well a drawn pixel explains the printed one.
function good(e, v, i) {
  const a = e.labels[i];
  if (a === RED || a === UNSURE || v === GLASS) return 0;
  if (v === PALE) return e.pale[i] ? 1 : a ? -0.7 : 0;
  if (v >= STUCK && v < PALE) return a === v - STUCK ? 1 : a ? 0 : -2; // a sticker can have any color, so only its piece's edges count
  if (!v) return a ? (a === DARK ? -0.5 : -1) : 0;
  if (v === LINE) return e.near[i] ? 2 : -2;
  if (!a) return v === SOFT ? -1 : -2;
  if (v === SOFT) return 0;
  if (v === DARK) return a === DARK ? 1 : e.near[i] ? (e.fine ? -0.3 : 1) : -1; // a pale line on a black piece that the drawing does not have
  return a === v ? 1 : a === DARK ? -0.7 : -1;
}
// Pieces with their lines. Black pieces are printed with pale lines.
function sketch(pieces, camera, w, h, slack) {
  const { labels, depth } = layer(pieces, camera, w, h), lines = outlines(pieces, camera, w, h, depth), beside = spread(lines, w, slack), out = new Uint16Array(w * h);
  const black = (i) => labels[i] && labels[i] !== DARK && pieces[labels[i] - 1].label === DARK;
  for (let i = 0; i < out.length; i++) {
    const v = labels[i];
    if (lines[i] && v) out[i] = black(i) ? PALE : LINE;
    else if (v) out[i] = beside[i] ? SOFT : v === DARK ? DARK : isClear(pieces[v - 1]) ? GLASS : pieces[v - 1].sticker ? STUCK + pieces[v - 1].label : pieces[v - 1].label;
  }
  return { labels: out, depth };
}
const total = (e, labels) => { let sum = 0; for (let i = 0; i < labels.length; i++) sum += good(e, labels[i], i); return sum; };

// Where what is built stands on the page. The angles and the size are given, so only the place is open.
export function findView(e, built, cameras, others = false) {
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
        if (X < 0 || Y < 0 || X >= e.w || Y >= e.h) { sum -= e.cut && Y >= e.h ? 0 : 2; continue; } // cut: the picture runs off the bottom of the page
        const i = Y * e.w + X, a = e.labels[i];
        if (!a) sum -= v === GLASS ? 0 : 2; else if (v === LINE) sum += e.near[i] ? 2 : 0; else if (a === v) sum += 0.5;
      }
      return sum / (dots.length / every);
    };
    let best = [];
    for (let dy = -reach; dy <= (e.cut ? Math.max(e.h - h, e.h - 0.6 * h) : e.h - h) + reach; dy += 3) for (let dx = -reach; dx <= e.w - w + reach; dx += 3) best.push({ dx, dy, score: at(dx, dy, 13) });
    best = best.sort((a, b) => b.score - a.score).slice(0, others ? 120 : 40).map((o) => ({ ...o, score: at(o.dx, o.dy, 3) })).sort((a, b) => b.score - a.score);
    best = (others ? best.filter((p, i) => !best.slice(0, i).some((q) => Math.hypot(p.dx - q.dx, p.dy - q.dy) < 6)) : best).slice(0, 6);
    for (const o of best) for (let by = 2; by >= 1; by--) for (const [x, y] of [[-by, 0], [by, 0], [0, -by], [0, by], [-by, -by], [by, by], [-by, by], [by, -by]]) { const score = at(o.dx + x, o.dy + y, 2); if (score > o.score) Object.assign(o, { dx: o.dx + x, dy: o.dy + y, score }); }
    const o = best.sort((a, b) => b.score - a.score)[0];
    const seen = (o) => ({ score: o?.score ?? -9, camera: { ...c, x: 4 - low[0] + (o?.dx ?? 0), y: 4 - low[1] + (o?.dy ?? 0) } });
    // `others`: places on the page that fit less well, for a small model that the new pieces mostly hide.
    return { ...seen(o), others: others ? best.filter((p, i) => i && !best.slice(0, i).some((q) => Math.hypot(p.dx - q.dx, p.dy - q.dy) < 6)).map(seen) : [] };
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

// The space a piece fills, however it was turned to get there. How far a pin is turned about itself makes no difference.
export const solid = (p) => [...new Set(shape(p.part).triangles.flatMap((t) => t.v.map((v) => place(p.at, v).map((c) => Math.round(c * 2 + 0.013) / 2 || 0).join())))].sort().join(' ');
const twins = new Map(), sameEnds = (part) => {
  if (!twins.has(part)) { const from = (s) => [...new Set(shape(part).triangles.flatMap((t) => t.v.map((v) => `${Math.round(v[0] * s) || 0} ${Math.round(Math.hypot(v[1], v[2]))}`)))].sort().join(); twins.set(part, from(1) === from(-1)); }
  return twins.get(part);
};
const looks = new Map(), known = (p) => { const key = `${p.part} ${p.at.map((v) => Math.round(v * 20)).join()}`; if (!looks.has(key)) looks.set(key, `${p.label} ${pin(p.part) ? `${p.part} ${p.at.slice(0, 3).map(Math.round)} ${[3, 6, 9].map((k) => Math.round(p.at[k] * 2)).map((v, _, all) => (sameEnds(p.part) && all.find((o) => o) < 0 ? -v : v) || 0)}` : solid(p)}`); return looks.get(key); };

// Which way a piece faces, wherever it stands.
export const facing = (p) => `${p.part} ${solid({ ...p, at: [0, 0, 0, ...p.at.slice(3)] })}`;
// How many of the new pieces have a mirror image of themselves straight across the model.
const corners = (p, flip = -1) => [...new Set(shape(p.part).triangles.flatMap((t) => t.v.map((v) => place([0, 0, 0, ...p.at.slice(3)], v).map((c, k) => Math.round((k === flip ? -c : c) * 2 + 0.013) / 2 || 0).join())))].sort().join(' ');
const even = (fresh, model) => fresh.filter((p) => [0, 2].some((k) => { const mine = corners(p, k); return model.some((o) => o !== p && o.part === p.part && o.label === p.label && [0, 1, 2].every((n) => (Math.abs(o.at[n] - p.at[n]) < 0.5) === (n !== k)) && corners(o) === mine); })).length;
// A picture that shows one piece on its own: which one, and turned which way. Its size is its own, so that is measured.
export function pictured(crop, pieces, { around, up }) {
  const { w, h, labels } = crop, box = [w, h, 0, 0], list = [], kinds = new Set();
  labels.forEach((v, i) => { if (!v || v === RED || v === UNSURE) return; const x = i % w, y = Math.floor(i / w); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); });
  const e = evidence(crop, 2), wide = box[2] - box[0], high = box[3] - box[1];
  if (wide < 8 || high < 8) return [];
  for (const p of pieces) for (let q = 0; q < 4; q++) {
    const piece = { ...p, at: moved([{ ...p, at: turned(0) }], q, [0, 0, 0])[0].at }, key = `${facing(piece)} ${p.label}`;
    if (kinds.has(key)) continue;
    kinds.add(key);
    const dots = shape(p.part).triangles.flatMap((t) => t.v.map((v) => project(place(piece.at, v), { around, up }))), low = [0, 1].map((k) => dots.reduce((m, d) => Math.min(m, d[k]), Infinity)), size = [0, 1].map((k) => dots.reduce((m, d) => Math.max(m, d[k]), -Infinity) - low[k]);
    const scale = Math.sqrt(((wide - 2) / size[0]) * ((high - 2) / size[1])), camera = { around, up, scale, x: (box[0] + box[2]) / 2 - (low[0] + size[0] / 2) * scale, y: (box[1] + box[3]) / 2 - (low[1] + size[1] / 2) * scale };
    const drawn = sketch([piece], camera, w, h, 2).labels;
    let right = 0, all = 0; drawn.forEach((v, i) => { const g = good(e, v, i); all += Math.abs(g); if (g > 0) right += g; });
    list.push({ piece, q, scale, score: right / Math.max(1, all) });
  }
  return list.sort((a, b) => b.score - a.score);
}

// Turns that lay a piece on its side: with four quarter turns each, every way it can stand square to the model.
const SIDES = [[1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, -1, 0, 0, 0, -1], [1, 0, 0, 0, 0, -1, 0, 1, 0], [1, 0, 0, 0, 0, 1, 0, -1, 0], [0, -1, 0, 1, 0, 0, 0, 0, 1], [0, 1, 0, -1, 0, 0, 0, 0, 1]].map((r) => [0, 0, 0, ...r]);
const hasPin = (pieces) => pieces.some((p) => pin(p.part)), hasHole = (pieces) => pieces.some((p) => mouths(p.part).length);
// Bars in clips, anywhere along the bar, and bars in holes, as deep as they go. The piece that holds or is held there may overlap its partner.
const spinBy = (at, v) => place([0, 0, 0, ...at.slice(3)], v), dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0), plus = (a, b, t) => a.map((v, k) => v + b[k] * t);
const barsIn = (model, kind) => model.flatMap((p, piece) => plugs(p.part)[kind].map((b) => ({ piece, foot: place(p.at, b.foot), tip: place(p.at, b.tip), long: b.long, dir: spinBy(p.at, b.dir) })));
// A hollow stud takes a bar as well, up to where the bar gets thicker.
const holesIn = (model) => [...barsIn(model, 'holes'), ...model.flatMap((p, piece) => shape(p.part).allStuds.filter((s) => s.hollow).map((s) => { const tip = place(p.at, plus(s.at, s.down, -4)); return { piece, foot: tip, tip, long: 1000, dir: spinBy(p.at, s.down).map((v) => -v) }; }))];
// Axles, each with where its shaft starts and ends, and the middle of each hole that can go on one.
const shaftsOf = (model) => model.flatMap((p, piece) => { const list = shape(p.part).axes.filter((a) => a.shaft && !a.round); if (!list.length) return []; const { at, dir } = list[0], t = list.map((a) => dot(a.at.map((v, k) => v - at[k]), dir)); return [{ piece, from: place(p.at, plus(at, dir, Math.min(...t))), dir: spinBy(p.at, dir), long: Math.max(...t) - Math.min(...t) }]; });
const boresOf = (model) => model.flatMap((p, piece) => { const all = shape(p.part).axes.filter((a) => !a.shaft), lines = []; for (const a of all) if (!lines.some((l) => Math.abs(dot(l.dir, a.dir)) > 0.99 && Math.hypot(...a.at.map((v, k) => v - l.at[k] - dot(a.at.map((c, n) => c - l.at[n]), l.dir) * l.dir[k])) < 1)) lines.push(a);
  return lines.map((l) => { const t = all.filter((a) => Math.abs(dot(l.dir, a.dir)) > 0.99 && Math.hypot(...a.at.map((v, k) => v - l.at[k] - dot(a.at.map((c, n) => c - l.at[n]), l.dir) * l.dir[k])) < 1).map((a) => dot(a.at.map((v, k) => v - l.at[k]), l.dir)); return { piece, middle: place(p.at, plus(l.at, l.dir, (Math.min(...t) + Math.max(...t)) / 2)), dir: spinBy(p.at, l.dir) }; }); });
const onBars = (pieces) => pieces.some((p) => plugs(p.part).bars.length || plugs(p.part).holes.length || shape(p.part).clips.length || shape(p.part).axes.length || shape(p.part).allStuds.some((s) => s.hollow));
function barSpots(model, unit) {
  const list = [], add = (to, from, way, host) => { const move = to.map((v, k) => Math.round((v - from[k]) * 100) / 100 || 0); if (!list.some((o) => String(o.move) === String(move))) list.push({ move, way, at: to, host }); };
  const seats = (b) => Array.from({ length: Math.max(1, Math.floor((b.long - 8) / 5) + 1) }, (_, k) => plus(b.foot, b.dir, 4 + 5 * k));
  // A bar that reaches two clips in one line goes in both, and sits in the middle of them.
  const clips = clipsIn(model), both = clips.flatMap((c, i) => clips.slice(i + 1).flatMap((d) => { const gap = d.at.map((v, k) => v - c.at[k]), far = dot(gap, c.dir); return c.piece !== d.piece && Math.abs(dot(c.dir, d.dir)) > 0.99 && Math.abs(far) > 15 && Math.hypot(...plus(gap, c.dir, -far)) < 1 ? [{ c, d, far: Math.abs(far) }] : []; }));
  for (const { c, d, far } of both) for (const b of barsIn(unit, 'bars')) if (Math.abs(dot(c.dir, b.dir)) > 0.99 && b.long > far + 4) add(c.at.map((v, k) => (v + d.at[k]) / 2), plus(b.foot, b.dir, b.long / 2), b.dir, [c.piece, d.piece]);
  for (const c of clips) for (const b of barsIn(unit, 'bars')) if (Math.abs(dot(c.dir, b.dir)) > 0.99 && !both.some((o) => (o.c === c || o.d === c) && b.long > o.far + 4)) for (const s of seats(b)) add(c.at, s, b.dir, c.piece);
  for (const c of clipsIn(unit)) for (const b of barsIn(model, 'bars')) if (Math.abs(dot(c.dir, b.dir)) > 0.99) for (const s of seats(b)) add(s, c.at, b.dir.map((v) => -v), b.piece);
  const along = (s) => Array.from({ length: Math.max(0, Math.round(s.long / 10) - 1) }, (_, k) => plus(s.from, s.dir, 10 * (k + 1)));
  for (const s of shaftsOf(model)) for (const b of boresOf(unit)) if (Math.abs(dot(s.dir, b.dir)) > 0.99) for (const to of along(s)) add(to, b.middle, s.dir, s.piece);
  for (const s of shaftsOf(unit)) for (const b of boresOf(model)) if (Math.abs(dot(s.dir, b.dir)) > 0.99) for (const from of along(s)) add(b.middle, from, s.dir, b.piece);
  for (const h of holesIn(model)) for (const b of barsIn(unit, 'bars')) if (dot(h.dir, b.dir) < -0.99) add(b.long > h.long ? h.foot : h.tip, b.long > h.long ? b.tip : b.foot, b.dir, h.piece);
  for (const h of holesIn(unit)) for (const b of barsIn(model, 'bars')) if (dot(h.dir, b.dir) < -0.99) add(b.long > h.long ? b.tip : b.foot, b.long > h.long ? h.foot : h.tip, h.dir, b.piece);
  return list;
}
// Pins into holes, and pieces with holes onto pins, from any side.
function onPins(model, unit) {
  const pins = hasPin(unit) && hasHole(model) || hasHole(unit) && hasPin(model), bars = onBars(unit) && onBars(model);
  if (!pins && !bars) return [];
  return SIDES.flatMap((frame, n) => [0, 1, 2, 3].flatMap((q) => { const own = moved(unit, q, [0, 0, 0], frame), onPin = pins ? pinSpots(model, own) : []; return [...onPin, ...(bars && !onPin.length ? barSpots(model, own) : [])].map((o) => ({ q, o: { level: o.host === undefined ? 'on a pin' : 'on a bar', host: o.host, move: place(inverse(frame), o.move).map((v) => Math.round(v * 100) / 100 || 0), frame: n ? frame : undefined, way: o.way, mouth: o.at, y: o.move[1], covers: [], holds: [] } })); }))
    .filter(({ q, o }) => clear(model.filter((_, i) => ![o.host].flat().includes(i)), moved(unit, q, o.move, o.frame)));
}
// Two pieces may touch, or a pin may be in a hole, but their middles must not fill the same space.
const inner = new Map(), blockOf = (p) => {
  const key = `${p.part} ${p.at.join()}`;
  if (!inner.has(key)) { const v = shape(p.part).triangles.filter((t) => !t.stud).flatMap((t) => t.v.map((c) => place(p.at, c))); inner.set(key, [0, 1, 2].map((k) => [v.reduce((m, c) => Math.min(m, c[k]), Infinity) + 2, v.reduce((m, c) => Math.max(m, c[k]), -Infinity) - 2])); }
  return inner.get(key);
};
const clear = (model, unit) => unit.every((a) => pin(a.part) || model.every((b) => pin(b.part) || blockOf(a).some(([l, h], k) => { const [l2, h2] = blockOf(b)[k]; return h <= l2 || h2 <= l; })));

// All ways to add the units, best first. `whole` is the large picture for the last look, and toWhole and toSmall go between the two.
export function placeOnPage({ page, whole, camera, toWhole, built, units, shown: closeups = [], some = false, rests, many = false }) {
  const e = evidence(page, 1), { w, h } = e, level = { ...camera, flat: 0 }, aim = camera.aim ? project(camera.aim, level)[2] : 0, pointed = pointers();
  // The arrows are read from the large picture, as their thin shafts get lost in the small one.
  function pointers() {
    const big = toWhole(camera), f = big.scale / camera.scale;
    return arrows(whole, big.scale).map((a) => ({ ...a, tip: [camera.x + (a.tip[0] - big.x) / f, camera.y + (a.tip[1] - big.y) / f], long: a.long / f }));
  }
  const kindOf = (u) => u.map((p) => [p.part, p.label, p.sticker ?? '', ...p.at].join()).join(';'), sprites = new Map();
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
      if (X < 0 || Y < 0 || X >= w || Y >= h) { gain -= e.cut && Y >= h ? 0 : 2; continue; }
      const i = Y * w + X;
      if (d + z <= state.depth[i] + 0.05) continue;
      gain += good(e, v, i) - state.worth[i];
    }
    return gain * every;
  };
  const worthOf = (labels) => Float32Array.from(labels, (v, i) => good(e, v, i));
  const first = sketch(built, camera, w, h, 1);
  // How far the arrows end from where a lifted piece goes, in LDraw units. Every arrow that starts at the piece counts.
  // The model may hide the end of an arrow, but the longer the hidden part would be, the less likely that is.
  function missOf(p, depth) {
    const by = p.lift, long = Math.hypot(...by), [sx, sy] = project(by.map((v) => v / long), level), flat = Math.hypot(sx, sy), dots = p.pieces.flatMap((m) => { const b = body(m.part, turned(0)); return [...b.cells.map((c) => c.slice(0, 3)), ...b.studs].map((c) => place(m.at, c)); });
    const onPage = (v) => { const [x, y, z] = project(v, camera); return [camera.x + x * camera.scale, camera.y + y * camera.scale, z]; }, ends = dots.map(onPage), starts = dots.map((v) => onPage(v.map((c, k) => c + by[k])));
    const across = (a, [x, y]) => Math.abs((x - a.tip[0]) * a.way[1] - (y - a.tip[1]) * a.way[0]) / camera.scale;
    const mine = pointed.filter((a) => (-a.way[0] * sx - a.way[1] * sy) / flat > 0.97 && starts.some((s) => across(a, s) < 6 && Math.hypot(s[0] - a.tip[0] + a.way[0] * a.long, s[1] - a.tip[1] + a.way[1] * a.long) < 25 * camera.scale));
    if (!mine.length) return null;
    return mine.map((a) => Math.min(...ends.map((s) => { const t = ((s[0] - a.tip[0]) * a.way[0] + (s[1] - a.tip[1]) * a.way[1]) / camera.scale, i = Math.round(s[1]) * w + Math.round(s[0]), hidden = t > 0 && t < 80 && s[0] >= 0 && s[1] >= 0 && s[0] < w && s[1] < h && depth[i] > s[2] + 2; return hidden ? across(a, s) + t / 10 : Math.hypot(t, across(a, s)); }))).reduce((x, v) => x + v, 0) / mine.length;
  }
  let states = [{ labels: first.labels, depth: first.depth, worth: worthOf(first.labels), gain: 0, placed: [], model: built, left: units.map((_, i) => i) }], tried = 0;
  const ended = []; // with `some`, not every unit has to be there
  // A piece can be drawn lifted off, with arrows that end where it goes.
  function raised(unit, q, o, state) {
    if (!pointed.length) return [];
    const up = rests ? [0, -1, 0] : o.way ? o.way.map((v) => -v) : o.frame ? [-o.frame[4], -o.frame[7], -o.frame[10]] : [0, -1, 0], side = o.level === 'underneath' ? -1 : 1, off = up.map((v) => v * side), [sx, sy] = project(off, level), long = Math.hypot(sx, sy);
    if (long < 0.3) return [];
    const spots = o.way || rests ? [rests ? moved(unit, q, o.move, o.frame)[0].at.slice(0, 3) : o.mouth].map((p) => { const [x, y] = project(p, camera); return [camera.x + x * camera.scale, camera.y + y * camera.scale]; }) : moved(unit, q, o.move, o.frame).flatMap((p) => { const b = body(p.part, turned(0)); return (side > 0 ? b.cells.map((c) => c.slice(0, 3)) : b.studs).map((c) => project(place(p.at, c), camera)); }).map(([x, y, z]) => [camera.x + x * camera.scale, camera.y + y * camera.scale, z]);
    // An arrow to the far side of the model stops where the model hides the rest of it.
    const past = (a) => { if (o.way || rests) return 0; let far = Infinity; for (const [x, y, z] of spots) { const t = (x - a.tip[0]) * a.way[0] + (y - a.tip[1]) * a.way[1], i = Math.round(y) * w + Math.round(x); if (t > 0 && t < 80 * camera.scale && Math.abs((x - a.tip[0]) * a.way[1] - (y - a.tip[1]) * a.way[0]) < 3.5 * camera.scale && x >= 0 && y >= 0 && x < w && y < h && state.depth[i] > z + 2) far = Math.min(far, t); } return far; };
    const mine = pointed.filter((a) => (-a.way[0] * sx - a.way[1] * sy) / long > 0.97 && spots.some(([x, y]) => rests ? Math.abs(x - a.tip[0]) < 30 * camera.scale : o.way ? Math.abs((x - a.tip[0]) * a.way[1] - (y - a.tip[1]) * a.way[0]) < 4 * camera.scale && Math.hypot(x - a.tip[0], y - a.tip[1]) < 40 * camera.scale : Math.hypot(x - a.tip[0], y - a.tip[1]) < 9 * camera.scale) || (-a.way[0] * sx - a.way[1] * sy) / long > 0.97 && past(a) < Infinity);
    if (!mine.length) return [];
    const least = Math.min(...mine.map((a) => a.long + (o.way || rests || spots.some(([x, y]) => Math.hypot(x - a.tip[0], y - a.tip[1]) < 9 * camera.scale) ? 0 : past(a)))) / camera.scale / long;
    return Array.from({ length: rests ? 60 : 24 }, (_, k) => least + (k - 3) * 2).filter((d) => d > 8).map((d) => ({ by: off.map((v) => v * d), arrows: mine.length }));
  }
  for (let round = 0; round < units.length; round++) {
    const next = [];
    for (const state of states) {
      const kinds = new Set();
      for (const u of state.left) {
        const unit = units[u], kind = kindOf(unit);
        if (kinds.has(kind)) continue;
        kinds.add(kind);
        for (const { q, o } of rests ? rests.filter((r) => !state.placed.some((p) => String(p.move) === String(r.move))).map((r) => ({ q: r.q, o: { level: 'lying loose', move: r.move, frame: r.frame } })) : [...[0, 1, 2, 3].flatMap((q) => joinSpotsOn(state.model, moved(unit, q, [0, 0, 0])).map((o) => ({ q, o }))), ...onPins(state.model, unit)]) {
          const shift = o.frame ? place(o.frame, o.move) : o.move, s = sprite(unit, q, o.frame ? place(inverse([0, 0, 0, ...o.frame.slice(3)]), shift) : shift, o.frame), spot = at(s, shift);
          tried++;
          next.push({ from: state, u, q, o, s, spot, gain: state.gain + gainOf(s, spot, state, 7) });
          for (const r of [...raised(unit, q, o, state), ...(o.host === undefined ? [] : raised(unit, q, { ...o, way: [0, 1, 0] }, state))]) { const high = at(s, shift.map((v, k) => v + r.by[k])); next.push({ from: state, u, q, o, s, spot: high, lift: r.by, gain: state.gain + gainOf(s, high, state, 7) }); }
        }
      }
    }
    if (!next.length && some) { states = []; break; }
    if (!next.length) return { list: [], tried };
    if (some && round) ended.push(...states);
    next.sort((a, b) => b.gain - a.gain);
    const kept = new Map();
    for (const n of next.slice(0, 500).map((n) => ({ ...n, gain: n.from.gain + gainOf(n.s, n.spot, n.from, 1) })).sort((a, b) => b.gain - a.gain)) {
      const pieces = moved(units[n.u], n.q, n.o.move, n.o.frame), key = [...n.from.placed.flatMap((p) => p.pieces), ...pieces].map(known).sort().join('\n');
      if (kept.has(key)) continue;
      kept.set(key, { ...n, pieces });
      if (kept.size >= (round === units.length - 1 ? (many ? 10 : 2) : units.length > 4 ? 4 : many ? 3 : 1) * KEEP) break; // many pieces can go wrong in many ways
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
  // A box can show how a piece faces that hardly shows in the model. That decides between answers which look alike.
  const told = (s) => closeups.every((way) => s.placed.some((p) => p.pieces.some((m) => facing(m) === way))) ? 1 : 0;
  states = [...ended, ...states];
  if (!states.length) return { list: [], tried };
  let list = states.map((s) => {
    const model = shown(s), centre = middle(model), key = centre.map(Math.round).join();
    if (!views.has(key)) {
      const from = toWhole({ ...camera, aim: centre }), fit = settle(whole, from, model);
      const drawnFrom = (c) => total(big, sketch(model, c, whole.w, whole.h, 2).labels);
      // A black model has pale lines, which can lead the fit astray, so the view it started from has to be the worse one.
      views.set(key, fit.share > 0.5 && Math.abs(fit.camera.around - from.around) < 2 && Math.abs(fit.camera.up - from.up) < 2 && drawnFrom(fit.camera) > drawnFrom(from) ? fit.camera : from);
    }
    const c = views.get(key), drawn = sketch(model, c, whole.w, whole.h, 2).labels;
    return { ...s, view: c, drawn, rank: total(big, drawn), told: told(s), miss: Math.max(...s.placed.map((p) => (p.lift && !p.way && !rests ? missOf(p, first.depth) ?? -1 : -1))) };
  }).sort((a, b) => b.rank - a.rank);
  // A piece far away and one close by can look the same on the page. Among answers that explain it about as well, the arrows have to end where the lifted piece goes.
  const least = Math.min(...list.filter((o) => o.miss >= 0 && o.rank > list[0].rank - 0.03 * Math.abs(list[0].rank)).map((o) => o.miss));
  if (list.some((o) => o.miss > least + 1.5)) { list = list.filter((o) => !(o.miss > least + 1.5)); console.log(`  Arrows end ${least.toFixed(1)} units from where the lifted piece goes; answers where they end farther off are left out`); }
  if (closeups.length) { const near = list.filter((o) => o.told && o.rank > list[0].rank - 1000)[0]; if (near && !list[0].told) list.unshift(...list.splice(list.indexOf(near), 1));
    // The box may show it from another side, because its turn cannot be seen on the model. Then the answer that is the same on both sides of the model is taken.
    if (!list[0].told) {
      const alike = list.filter((o) => o.rank > list[0].rank - 100).map((o) => ({ o, n: even(o.placed.flatMap((p) => p.pieces), [...built, ...o.placed.flatMap((p) => p.pieces)]) })).sort((a, b) => b.n - a.n);
      if (alike.length > 1 && alike[0].n > alike[1].n) { const [{ o }] = alike; o.told = 1; list.unshift(...list.splice(list.indexOf(o), 1)); console.log('  Its turn does not show on the model. Taken as the mirror image of the one across from it'); }
    }
  }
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
  for (const o of list) { const fresh = o.placed.flatMap((p) => p.pieces); o.even = even(fresh, [...built, ...fresh]); delete o.drawn; delete o.labels; delete o.depth; delete o.worth; }
  return { list, tried };
}
// The model in a box, drawn step by step: the last picture shows all of it, and the first one often only the piece it starts with.
// Not all pieces have to be in it. Returns the pieces where they are, how well they explain the picture, and what is left.
export function boxModel(crops, pieces, { around, up, scale }) {
  const own = pieces.map((p) => ({ ...p, at: turned(0) })), picture = crops.at(-1), e = evidence(picture, 1), first = evidence(crops[0], 1), ways = [], kinds = new Set();
  const [start] = crops.length > 1 ? pictured(crops[0], own, { around, up }) : [];
  for (const p of own) for (let q = 0; q < 4; q++) {
    if (start?.score > 0.7 && (p.element !== start.piece.element || q !== start.q)) continue;
    const base = moved([p], q, [0, 0, 0])[0], key = `${facing(base)} ${p.label}`;
    if (kinds.has(key)) continue;
    kinds.add(key);
    const [view] = findView(first, [base], [{ around, up, scale, flat: 0 }]);
    if (view.score > 0) ways.push({ base, view });
  }
  let best = null;
  for (const { base, view } of ways.sort((a, b) => b.view.score - a.view.score).slice(0, 4)) {
    const rest = [...own]; rest.splice(rest.findIndex((p) => p.element === base.element), 1);
    const { camera } = crops.length > 1 ? findView(e, [base], [{ around, up, scale, flat: 0 }])[0] : view;
    const { list: [o] } = placeOnPage({ page: picture, whole: picture, camera, toWhole: (c) => c, built: [base], units: rest.map((p) => [p]), some: true });
    if (o && !(best?.rank >= o.rank)) best = { rank: o.rank, score: o.score, made: [base, ...o.placed.flatMap((p) => p.pieces)] };
  }
  if (!best) return null;
  const left = [...pieces];
  for (const p of best.made) left.splice(left.findIndex((o) => o.element === p.element), 1);
  return { ...best, left };
}
// How well each of these models explains the page.
export function rankModels(page, models, camera) {
  const big = evidence(page, 2);
  return models.map((m) => Math.round(total(big, sketch(m, camera, page.w, page.h, 2).labels)));
}
// How well a model explains the page, seen by a camera.
export const explains = (page, model, camera) => total(evidence(page, 2), sketch(model, camera, page.w, page.h, 2).labels);
export { useHalves };
