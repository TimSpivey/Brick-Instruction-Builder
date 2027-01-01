// Finds a step's new pieces where the booklet does not outline them: the page is compared with the model so far.
// Tim's rule: between a step and the next picture only the new pieces may differ, and the parts box says which and how many.
// So every way to add them is judged by how well the whole drawing, its lines above all, then explains the page.
// What is drawn where the page is bare is wrong for certain, as new pieces hide things but never take any away.
import { shape, place, turned, combine, inverse, layer, outlines, project, middle, DARK } from './ldraw-shape.js';
import { turnAbout } from './hinge-pose.js';
import { RED, UNSURE } from './page-labels.js';
import { body, joinSpotsOn, spotsToGoOn, useHalves } from './joints.js';
import { landing, moved } from './place-units.js';
import { settle } from './closeup.js';
import { pin, mouths, pinSpots } from './pins.js';
import { plugs } from './plugs.js';
import { clipsIn } from './clip.js';
import { outOfStuds } from './stalk.js';
import { windowOf } from './windows.js';

const LINE = 65531, SOFT = 65530, GLASS = 65529, PALE = 65528, RIM = 65527, STUCK = 60000; // PALE: a line on a black piece // a printed line; right beside one, where a pixel may be either; clear plastic
const WIDE = 12;     // with more than four pieces, this many times as many
const KEEP = 8;      // ways to go on with after each piece
const spread = (m, w, by) => {
  for (let n = 0; n < by; n++) { const out = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) if (m[i]) { out[i] = 1; if (i) out[i - 1] = 1; if (i + 1 < m.length) out[i + 1] = 1; if (i >= w) out[i - w] = 1; if (i + w < m.length) out[i + w] = 1; } m = out; }
  return m;
};
const isClear = (p) => p.colour > 32 && p.colour < 58;

// `slack`: how many pixels a line may lie off.
export function evidence(page, slack) {
  const dark = new Uint8Array(page.labels.length), pale = new Uint8Array(page.labels.length);
  for (let i = 0; i < dark.length; i++) { const v = page.labels[i]; if (v === DARK) dark[i] = 1; else if (v && v !== RED && v !== UNSURE) pale[i] = 1; }
  return { ...page, slack, fine: slack > 1, near: spread(dark, page.w, slack), pale: spread(pale, page.w, slack) };
}
// How well a drawn pixel explains the printed one.
function good(e, v, i) {
  const a = e.labels[i];
  if (a === RED || a === UNSURE) return 0;
  if (v === GLASS) return e.small && !a ? -0.5 : 0; // in a small picture, clear plastic stands out from the bare page
  if (v === RIM) return e.small ? (e.near[i] ? 0.5 : -1) : e.near[i] ? 2 : -2; // a line of a clear piece: what stands behind it has lines as well
  if (v === PALE) return e.pale[i] ? 2 : a ? -1.5 : 0;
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
    if (lines[i] && v) out[i] = black(i) ? PALE : v !== DARK && isClear(pieces[v - 1]) ? RIM : LINE;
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
    const w = high[0] - low[0] + 8, h = high[1] - low[1] + 8, { labels } = sketch(built, { ...c, x: 4 - low[0], y: 4 - low[1] }, w, h, e.slack);
    let size = 0; for (let i = 0; i < labels.length; i++) if (labels[i]) size++;
    const across = new Int32Array(size), down = new Int32Array(size), what = new Uint16Array(size), W = e.w, H = e.h, page = e.labels, { near } = e;
    for (let i = 0, n = 0; i < labels.length; i++) if (labels[i]) { across[n] = i % w; down[n] = Math.floor(i / w); what[n++] = labels[i]; }
    // What the new pieces hide says nothing: only lines that are there, and pieces where the page is bare, count.
    const at = (dx, dy, every) => {
      let sum = 0;
      for (let n = dy & 1; n < size; n += every) {
        const v = what[n], X = across[n] + dx, Y = down[n] + dy;
        if (X < 0 || Y < 0 || X >= W || Y >= H) { sum -= e.cut && Y >= H ? 0 : 2; continue; } // cut: the picture runs off the bottom of the page
        const i = Y * W + X, a = page[i];
        if (!a) sum -= v === GLASS ? 0 : 2; else if (v === LINE) sum += near[i] ? 2 : 0; else if (a === v) sum += 0.5;
      }
      return sum / (size / every);
    };
    let best = [];
    const rough = Math.max(13, Math.floor(size / 1200) | 1); // a thousand spots of a large model are enough to leave out most places
    for (let dy = -reach; dy <= (e.cut ? Math.max(e.h - h, e.h - 0.6 * h) : e.h - h) + reach; dy += 3) for (let dx = -reach; dx <= e.w - w + reach; dx += 3) if (!c.close || Math.hypot(4 - low[0] + dx - c.close[0], 4 - low[1] + dy - c.close[1]) < c.close[2]) best.push({ dx, dy, score: at(dx, dy, rough) });
    if (rough > 13) best = best.sort((a, b) => b.score - a.score).slice(0, 1500).map((o) => ({ ...o, score: at(o.dx, o.dy, 13) }));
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

// A large model full of studs can look right while it lies a bit off on the page, as its size, its height and its perspective are hardly to be told apart.
// So when many of its lines are not found, a few sizes are tried near that place, and the one that finds the most lines is right. `usual`: how large nearly every page is drawn.
export function nearestLines(page, whole, built, camera, toWhole, usual) {
  const look = (c, reaches) => settle(whole, c, built, reaches), first = look(toWhole(camera));
  if (first.share >= 0.6) return null;
  const e = evidence(page, 1), aim = camera.aim ?? middle(built), seen = [];
  for (const flat of [0.000245, 0.00022]) for (const size of [0.998, 1.003, 1.008]) {
    const [o] = findView(e, built, [{ ...camera, up: 35, flat, scale: usual * size, aim, close: [camera.x, camera.y, 24 * usual] }]);
    if (o.score > -1) { const { close, ...c } = o.camera; seen.push(look(toWhole(c), [12, 7, 4, 3])); }
  }
  let best = first;
  for (const o of seen.sort((a, b) => b.share - a.share).slice(0, 2)) { const now = look(o.camera, [7, 5, 4, 4, 3, 3]); if (now.share > best.share) best = now; }
  return best.share > first.share + 0.04 && Math.abs(best.camera.up - 35.2) < 2 ? { camera: best.camera, share: best.share, was: first.share } : null;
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
// `from`: only on the pieces from there on.
function onPins(all, unit, from = 0) {
  const model = from ? all.slice(from) : all;
  const pins = hasPin(unit) && hasHole(model) || hasHole(unit) && hasPin(model), bars = onBars(unit) && onBars(model);
  if (!pins && !bars) return [];
  return SIDES.flatMap((frame, n) => [0, 1, 2, 3].flatMap((q) => { const own = moved(unit, q, [0, 0, 0], frame), onPin = pins ? pinSpots(model, own) : []; return [...onPin, ...(bars && !onPin.length ? barSpots(model, own) : [])].map((o) => ({ q, o: { level: o.host === undefined ? 'on a pin' : 'on a bar', host: !from || o.host === undefined ? o.host : Array.isArray(o.host) ? o.host.map((i) => i + from) : o.host + from, move: place(inverse(frame), o.move).map((v) => Math.round(v * 100) / 100 || 0), frame: n ? frame : undefined, way: o.way, mouth: o.at, y: o.move[1], covers: [], holds: [] } })); }))
    .filter(({ q, o }) => clear(all, moved(unit, q, o.move, o.frame), [o.host].flat()));
}
// Glass clicks into its frame, from the front or from the back.
function inFrames(model, unit) {
  if (unit.length > 1) return [];
  return model.flatMap((frame, host) => { const w = windowOf(frame.part, unit[0].part); if (!w || model.some((p) => p.part === unit[0].part && String(p.at) === String(frame.at))) return [];
    const q = [0, 1, 2, 3].find((n) => turned(n).slice(3).every((v, k) => Math.abs(v - frame.at[k + 3]) < 0.01)); if (q === undefined) return [];
    return [1, -1].map((side) => ({ q, o: { level: 'in its frame', move: frame.at.slice(0, 3), way: spinBy(frame.at, [0, 0, side]), mouth: place(frame.at, w.pins[0][0]), y: frame.at[1], covers: [], holds: [] } })); });
}
// Two pieces may touch, or a pin may be in a hole, but their middles must not fill the same space.
const inner = new Map(), blockOf = (p) => {
  // Moving a piece moves its block along, so only its turn has to be looked at.
  const key = `${p.part} ${p.at.slice(3).join()}`;
  let b = inner.get(key);
  if (!b) { const from = [0, 0, 0, ...p.at.slice(3)], low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]; for (const t of shape(p.part).triangles) if (!t.stud) for (const c of t.v) place(from, c).forEach((v, k) => { if (v < low[k]) low[k] = v; if (v > high[k]) high[k] = v; }); inner.set(key, b = [0, 1, 2].map((k) => [low[k] + 2, high[k] - 2])); }
  return b.map(([l, h], k) => [l + p.at[k], h + p.at[k]]);
};
const blocks = new WeakMap(), keptBlock = (p) => { let k = blocks.get(p); if (k?.at !== p.at) blocks.set(p, k = { at: p.at, block: blockOf(p) }); return k.block; };
const clear = (model, unit, but = []) => unit.every((a) => { if (pin(a.part)) return true; const mine = blockOf(a); return model.every((b, i) => { if (pin(b.part) || but.includes(i)) return true; const o = keptBlock(b); return mine.some(([l, h], k) => h <= o[k][0] || o[k][1] <= l); }); });

// The booklet's camera looks at the middle of the finished step, which is not the middle of the step before. The same view, aimed there: what was built stays where it is on the page.
export function aimedAt(camera, aim, built) {
  if (!camera.flat || !camera.aim) return { ...camera, aim };
  const next = { ...camera, aim }, rows = built.map((p) => { const v = p.at.slice(0, 3), a = project(v, camera), b = project(v, next); return [a[0] * camera.scale + camera.x, a[1] * camera.scale + camera.y, b[0], b[1]]; }), n = rows.length, mean = [0, 1, 2, 3].map((k) => rows.reduce((m, o) => m + o[k], 0) / n);
  let up = 0, down = 0;
  for (const o of rows) { const d = o.map((v, k) => v - mean[k]); up += d[0] * d[2] + d[1] * d[3]; down += d[2] ** 2 + d[3] ** 2; }
  const z = (v) => project(v, { ...camera, flat: 0 })[2], scale = n > 3 && down ? up / down : camera.scale / (1 - camera.flat * (z(aim) - z(camera.aim)));
  return { ...next, scale, x: mean[0] - scale * mean[2], y: mean[1] - scale * mean[3] };
}
// All ways to add the units, best first. `whole` is the large picture for the last look, and toWhole and toSmall go between the two.
// Pieces that are a hinge: the two halves they are made of.
const HINGES = { 73983: ['2429', '2430'] };
export const halfOf = (part) => Object.keys(HINGES).find((k) => HINGES[k].includes(part));
const openHalves = (unit) => (unit.length === 1 && HINGES[unit[0].part] && String(unit[0].at) === String(turned(0)) ? HINGES[unit[0].part].map((part) => ({ ...unit[0], part })) : null);
// The first half is the one that goes on the model.
const swungOpen = (pair, half, angle) => [pair[half], { ...pair[1 - half], at: combine(turnAbout([0, 0], angle), pair[1 - half].at) }];
export function placeOnPage({ page, whole, camera, toWhole, built, units, shown: closeups = [], some = false, rests, many = false, short = false, aims = [], unit: point = 4 }) {
  const e = { ...evidence(page, 1), small: short }, { w, h } = e, level = { ...camera, flat: 0 }, aim = camera.aim ? project(camera.aim, level)[2] : 0, pointed = pointers();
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
    const box = own.reduce((b, [x, y]) => { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; return b; }, [0, 0, 0, 0]);
    const s = { own, box, centre, scale: near.scale, from: project(centre, near) };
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
  // What a piece brings at a spot where none of the other new pieces is drawn is the same in every way so far. `o` is a spot on what was built, which all of them share.
  const over = (s, [x, y]) => [s.box[0] + x, s.box[1] + y, s.box[2] + x, s.box[3] + y], free = (box, state) => !state.boxes.some((b) => box[0] <= b[2] && b[0] <= box[2] && box[1] <= b[3] && b[1] <= box[3]);
  const bring = (n, every) => { if (n.lift || !free(over(n.s, n.spot), n.from)) return gainOf(n.s, n.spot, n.from, every); const had = (n.o.bring ??= new Map()); if (!had.has(every)) had.set(every, gainOf(n.s, n.spot, n.from, every)); return had.get(every); };
  const worthOf = (labels) => { const out = new Float32Array(labels.length); for (let i = 0; i < out.length; i++) out[i] = good(e, labels[i], i); return out; };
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
  // Where a unit can go on what was built already is the same for every answer.
  const spotsOnBuilt = new Map(), onBuilt = (unit, q) => { const key = `${kindOf(unit)}/${q}`; if (!spotsOnBuilt.has(key)) spotsOnBuilt.set(key, spotsToGoOn(built, moved(unit, q, [0, 0, 0]))); return spotsOnBuilt.get(key); };
  // A hinge plate is one piece that can stand open: one half goes on the model, the other is swung about the axis they share.
  const unitOf = (n) => n.form ?? units[n.u], stands = (n) => (n.form ? n.form.slice(0, 1) : units[n.u]);
  const opened = (unit) => (short ? null : openHalves(unit));
  function hingeWays(state, u, angles) {
    const pair = opened(units[u]), spots = [];
    for (const half of [0, 1]) for (let q = 0; q < 4; q++) {
      const one = [pair[half]];
      for (const o of joinSpotsOn(state.model, moved(one, q, [0, 0, 0]), onBuilt(one, q))) { Object.assign(o, o.drawn ? {} : { drawn: drawnAt(one, q, o) }); spots.push({ half, q, o, gain: bring({ from: state, u, q, o, ...o.drawn }, skim) }); }
    }
    return spots.sort((a, b) => b.gain - a.gain).slice(0, 24).flatMap(({ half, q, o }) => angles.map((angle) => {
      const forms = (o.forms ??= new Map()), key = `${half} ${angle}`;
      if (!forms.has(key)) { const form = swungOpen(pair, half, angle); forms.set(key, { ...o, forms: null, bring: null, form, angle, half, drawn: drawnAt(form, q, o) }); }
      const to = forms.get(key), n = { from: state, u, q, o: to, form: to.form, ...to.drawn };
      n.gain = bring(n, skim);
      return n;
    }));
  }
  // The same for pins and bars. On top of that comes what the pieces placed since add or stand in the way of.
  const pinsOnBuilt = new Map(), pinsOn = (state, unit) => { const key = kindOf(unit); if (!pinsOnBuilt.has(key)) pinsOnBuilt.set(key, onPins(built, unit)); const had = pinsOnBuilt.get(key); if (!state.placed.length) return had; const more = state.model.slice(built.length); return [...had.filter(({ q, o }) => clear(more, moved(unit, q, o.move, o.frame))), ...onPins(state.model, unit, built.length)]; };
  const skim = short ? 37 : 23; // every so many pixels are enough to leave out most places
  const WIDTHS = Array.from({ length: 24 }, (_, k) => (k < 12 ? k - 12 : k - 11) * 10);
  let states = [{ labels: first.labels, depth: first.depth, worth: worthOf(first.labels), boxes: [], drawnBy: [], gain: 0, placed: [], model: built, left: units.map((_, i) => i) }], tried = 0;
  const ended = []; // with `some`, not every unit has to be there
  // A piece can be drawn lifted off, with arrows that end where it goes.
  // One that goes on a lifted piece is lifted as far as that one, and further when an arrow says so.
  const lifts = (state, o) => { if (!state.placed.some((p) => p.lift)) return []; const on = new Set([...[o.host ?? []].flat(), ...[...o.covers ?? [], ...o.holds ?? []].map((c) => c.piece - 1)]), found = new Map(); let i = built.length; for (const p of state.placed) for (const _ of p.pieces) if (on.has(i++) && p.lift) found.set(String(p.lift), p.lift); return [...found.values()]; };
  function raised(unit, q, o, state, base = [0, 0, 0]) {
    if (!pointed.length) return [];
    const [bx, by] = project(base, level).map((v) => v * camera.scale);
    const up = rests ? [0, -1, 0] : o.way ? o.way.map((v) => -v) : o.frame ? [-o.frame[4], -o.frame[7], -o.frame[10]] : [0, -1, 0], side = o.level === 'underneath' ? -1 : 1, off = up.map((v) => v * side), [sx, sy] = project(off, level), long = Math.hypot(sx, sy);
    if (long < 0.3) return [];
    const spots = o.way || rests ? [rests ? moved(unit, q, o.move, o.frame)[0].at.slice(0, 3) : o.mouth].map((p) => { const [x, y] = project(p, camera); return [camera.x + x * camera.scale, camera.y + y * camera.scale]; }) : moved(unit, q, o.move, o.frame).flatMap((p) => { const b = body(p.part, turned(0)); return (side > 0 ? b.cells.map((c) => c.slice(0, 3)) : b.studs).map((c) => project(place(p.at, c), camera)); }).map(([x, y, z]) => [camera.x + x * camera.scale, camera.y + y * camera.scale, z]);
    for (const p of spots) { p[0] += bx; p[1] += by; }
    // An arrow to the far side of the model stops where the model hides the rest of it.
    const past = (a) => { if (o.way || rests) return 0; let far = Infinity; for (const [x, y, z] of spots) { const t = (x - a.tip[0]) * a.way[0] + (y - a.tip[1]) * a.way[1], i = Math.round(y) * w + Math.round(x); if (t > 0 && t < 80 * camera.scale && Math.abs((x - a.tip[0]) * a.way[1] - (y - a.tip[1]) * a.way[0]) < 3.5 * camera.scale && x >= 0 && y >= 0 && x < w && y < h && state.depth[i] > z + 2) far = Math.min(far, t); } return far; };
    const mine = pointed.filter((a) => (-a.way[0] * sx - a.way[1] * sy) / long > 0.97 && spots.some(([x, y]) => rests ? Math.abs(x - a.tip[0]) < 30 * camera.scale : o.way ? Math.abs((x - a.tip[0]) * a.way[1] - (y - a.tip[1]) * a.way[0]) < 4 * camera.scale && Math.hypot(x - a.tip[0], y - a.tip[1]) < 40 * camera.scale : Math.hypot(x - a.tip[0], y - a.tip[1]) < 9 * camera.scale) || (-a.way[0] * sx - a.way[1] * sy) / long > 0.97 && past(a) < Infinity);
    if (!mine.length) return [];
    const least = Math.min(...mine.map((a) => a.long + (o.way || rests || spots.some(([x, y]) => Math.hypot(x - a.tip[0], y - a.tip[1]) < 9 * camera.scale) ? 0 : past(a)))) / camera.scale / long;
    return Array.from({ length: rests ? 60 : 24 }, (_, k) => least + (k - 3) * 2).filter((d) => d > 8).map((d) => ({ by: off.map((v, k) => v * d + base[k]), arrows: mine.length }));
  }
  const drawnAt = (unit, q, o) => { const shift = o.frame ? place(o.frame, o.move) : o.move, s = sprite(unit, q, o.frame ? place(inverse([0, 0, 0, ...o.frame.slice(3)]), shift) : shift, o.frame); return { shift, s, spot: at(s, shift) }; };
  // An arrow from its box ends on a small build or right beside it: never more than 14 points off in the 80 steps of set 21319 that have one.
  const ends = aims.map((list) => { const big = toWhole(camera), f = big.scale / camera.scale; return list.map(([x, y]) => [camera.x + (x - big.x) / f, camera.y + (y - big.y) / f, 14 * point / f]); });
  const pointedAt = (u, o) => !ends[u]?.length || ((o.aimed ??= {})[u] ??= ends[u].some(([x, y, far]) => { const { s, spot: [ox, oy] } = o.drawn; if (x < s.box[0] + ox - far || x > s.box[2] + ox + far || y < s.box[1] + oy - far || y > s.box[3] + oy + far) return false; for (let n = 0; n < s.own.length; n += 5) if (Math.hypot(s.own[n][0] + ox - x, s.own[n][1] + oy - y) < far) return true; return false; }));
  const drawOn = ({ labels, depth, worth }, { s, spot }) => {
    for (const [dx, dy, v, d] of s.own) {
      const X = spot[0] + dx, Y = spot[1] + dy, i = Y * w + X;
      if (X >= 0 && Y >= 0 && X < w && Y < h && d + spot[2] > depth[i] + 0.05) { depth[i] = d + spot[2]; labels[i] = v; worth[i] = good(e, v, i); }
    }
  };
  const pillar = (o) => o.host !== undefined; // such a piece can be drawn lifted without an arrow
  // The pieces in the order in which they can be built, or null when one of them would hang in the air.
  const inOrder = (list) => {
    const left = [...list], out = []; let model = built;
    while (left.length) {
      let done = false;
      for (const n of left) {
        const o = joinSpotsOn(model, moved(stands(n), n.q, [0, 0, 0]), onBuilt(stands(n), n.q)).find((o) => Math.hypot(...o.move.map((v, k) => v - n.o.move[k])) < 0.1 && !o.frame === !n.o.frame && (!o.frame || Math.hypot(...o.frame.map((v, k) => v - n.o.frame[k])) < 0.1));
        if (o) { out.push({ ...n, o: n.form ? { ...o, form: n.form, angle: n.o.angle, half: n.o.half } : o }); model = [...model, ...n.pieces]; left.splice(left.indexOf(n), 1); done = true; break; }
      }
      if (!done) return null;
    }
    return out;
  };
  // One piece after the other is taken off again and put where it fits best now that all others are there: what it goes on may have come after it.
  const facingAt = (pieces) => pieces.map(known).join('|');
  const nowOf = (state) => state.placed.map((p, i) => ({ ...state.drawnBy[i], u: p.unit, q: p.q, pieces: p.pieces }));
  const start = () => ({ labels: first.labels.slice(), depth: first.depth.slice(), worth: worthOf(first.labels), gain: 0, model: built, boxes: [] });
  const put = (on, n) => { on.gain += gainOf(n.s, n.spot, on, 1); drawOn(on, n); on.angle ??= n.o.angle; on.model = [...on.model, ...n.pieces]; on.boxes.push(over(n.s, n.spot)); return on; };
  // The places for a piece that fit best on what is there, best first.
  const waysOn = (on, u) => {
    let ways = [0, 1, 2, 3].flatMap((q) => joinSpotsOn(on.model, moved(units[u], q, [0, 0, 0]), onBuilt(units[u], q)).map((o) => { const n = { from: on, u, q, o, ...(o.drawn ??= drawnAt(units[u], q, o)) }; n.gain = pointedAt(u, o) ? bring(n, skim) : -1e9; return n; }));
    if (opened(units[u])) { const had = on.angle; ways.push(...hingeWays(on, u, had ? [had, -had] : WIDTHS)); }
    for (const [most, every] of [[60, 7], [12, 1]]) { ways = ways.sort((a, b) => b.gain - a.gain).slice(0, most); for (const n of ways) n.gain = bring(n, every); }
    return ways.sort((a, b) => b.gain - a.gain);
  };
  const stateOf = (now) => { const all = now.reduce(put, start()); return { labels: all.labels, depth: all.depth, worth: all.worth, boxes: all.boxes, gain: all.gain, drawnBy: now, placed: now.map((n) => ({ unit: n.u, q: n.q, ...n.o, pieces: n.pieces })), left: [], model: all.model }; };
  function secondLook(state) {
    let now = nowOf(state), gain = state.gain, changed = false;
    for (let pass = 0; pass < 3; pass++) {
      const before = gain;
      for (let i = 0; i < now.length; i++) {
        const rest = now.filter((_, k) => k !== i), on = rest.reduce(put, start()), { u } = now[i], unit = units[u];
        for (const n of waysOn(on, u).slice(0, 3)) {
          if (on.gain + n.gain < gain + 100) break;
          const next = inOrder([...rest, { ...n, pieces: moved(unitOf(n), n.q, n.o.move, n.o.frame) }]);
          if (next) { now = next; gain = on.gain + n.gain; changed = true; i = -1; break; }
        }
      }
      if (gain === before) break;
    }
    return changed ? stateOf(now) : null;
  }
  for (let round = 0; round < units.length; round++) {
    const next = [];
    for (const state of states) {
      const kinds = new Set();
      for (const u of state.left) {
        const unit = units[u], kind = `${kindOf(unit)} ${ends[u]?.join(';') ?? ''}`;
        if (kinds.has(kind)) continue;
        kinds.add(kind);
        // All hinges of a step stand open equally far, to either side.
        if (opened(unit) && !rests) { const had = state.placed.find((p) => p.form); for (const n of hingeWays(state, u, had ? [had.angle, -had.angle] : WIDTHS)) { n.gain += state.gain; next.push(n); } }
        for (const { q, o } of rests ? rests.filter((r) => !state.placed.some((p) => String(p.move) === String(r.move))).map((r) => ({ q: r.q, o: { level: 'lying loose', move: r.move, frame: r.frame } })) : [...[0, 1, 2, 3].flatMap((q) => joinSpotsOn(state.model, moved(unit, q, [0, 0, 0]), state.placed.length ? onBuilt(unit, q) : null).map((o) => ({ q, o }))), ...pinsOn(state, unit), ...(short ? inFrames(state.model, unit) : [])]) {
          const { shift, s, spot } = (o.drawn ??= drawnAt(unit, q, o));
          if (!pointedAt(u, o)) continue;
          tried++;
          const way = { from: state, u, q, o, s, spot }; way.gain = state.gain + bring(way, skim); next.push(way);
          if (!short && next.length > 12000) { next.sort((a, b) => b.gain - a.gain); next.length = 3000; } // no more than these get a better look anyway
          if (!short && !pointed.length && !pillar(o)) continue;
          const from = next.length;
          for (const r of [...raised(unit, q, o, state), ...lifts(state, o).flatMap((by) => [{ by }, ...raised(unit, q, o, state, by)]), ...(o.host === undefined ? [] : raised(unit, q, { ...o, way: [0, 1, 0] }, state))]) { const high = at(s, shift.map((v, k) => v + r.by[k])); next.push({ from: state, u, q, o, s, spot: high, lift: r.by, gain: state.gain + gainOf(s, high, state, skim) }); }
          if (short && next.length > from + 4) next.push(...next.splice(from).sort((a, b) => b.gain - a.gain).slice(0, 4)); // the same place at nearly the same height, over and over
        }
      }
    }
    if (!next.length && some) { states = []; break; }
    if (!next.length) return { list: [], tried };
    if (some && round) ended.push(...states);
    next.sort((a, b) => b.gain - a.gain);
    if (short || next.length > 3000) { next.splice(short ? 1200 : 3000); for (const n of next) n.gain = n.from.gain + bring(n, 7); next.sort((a, b) => b.gain - a.gain); }
    const had = Math.max(...states.map((s) => s.gain));
    const kept = new Map();
    for (const n of next.slice(0, short ? 150 : 500).map((n) => ({ ...n, gain: n.from.gain + bring(n, 1) })).sort((a, b) => b.gain - a.gain)) {
      const pieces = moved(unitOf(n), n.q, n.o.move, n.o.frame), key = [...n.from.placed.flatMap((p) => p.pieces), ...pieces].map(known).sort().join('\n') + n.from.left.filter((u) => u !== n.u && ends[u]?.length).join();
      if (kept.has(key) || short && n.gain < n.from.gain + Math.max(60, 0.08 * n.s.own.length)) continue; // one that changes nothing in the picture is not in it, or cannot be known
      kept.set(key, { ...n, pieces });
      if (kept.size >= (round === units.length - 1 ? (many ? 10 : 2) : units.length > 4 ? WIDE : many ? 3 : 1) * KEEP) break; // many pieces can go wrong in many ways
    }
    // `short`: a picture that shows only some of them. When no piece makes it any clearer, all that are in it are there.
    if (short && some && round && !([...kept.values()][0]?.gain > had + 20)) { states = []; break; }
    states = [...kept.values()].map((n) => {
      const labels = n.from.labels.slice(), depth = n.from.depth.slice(), worth = n.from.worth.slice();
      drawOn({ labels, depth, worth }, n);
      return { labels, depth, worth, boxes: [...n.from.boxes, over(n.s, n.spot)], drawnBy: [...n.from.drawnBy, { s: n.s, spot: n.spot, o: n.o, form: n.form }], gain: n.gain, placed: [...n.from.placed, { unit: n.u, q: n.q, ...n.o, pieces: n.pieces, lift: n.lift }], left: n.from.left.filter((u) => u !== n.u), model: [...n.from.model, ...n.pieces] };
    });
  }
  // How far the hinges stand open is measured on the large picture, for all of them together. Where a plate can go across two of them, that tells it exactly.
  function howFar(list) {
    const top = list[0], c = top.view, from = Math.abs(top.placed.find((p) => p.form).angle);
    const at = (size, s = top) => ({ ...s, placed: s.placed.map((p) => { if (!p.form) return p; const angle = Math.sign(p.angle) * size, form = swungOpen(opened(units[p.unit]), p.half, angle); return { ...p, angle, form, pieces: moved(form, p.q, p.move, p.frame) }; }) }), tried = new Map();
    const worth = (size) => { size = Math.round(size * 100) / 100; if (!tried.has(size)) { const s = at(size), drawn = sketch(shown(s), c, whole.w, whole.h, 2).labels; tried.set(size, { ...s, view: c, drawn, rank: total(big, drawn), size }); } return tried.get(size); };
    let best = worth(from);
    for (const step of [4, 2, 1, 0.5, 0.25]) for (const d of [-2, -1, 1, 2]) { const o = worth(best.size + d * step); if (o.rank > best.rank) best = o; }
    const free = best.placed.filter((p) => p.form).map((p) => p.pieces[1].at), alike = free.slice(1).filter((a) => a.slice(3).every((v, k) => Math.abs(v - free[0][k + 3]) < 0.02)), sign = Math.sign(best.placed.find((p) => p.form).angle);
    let exact = null;
    if (alike.length) for (let k = -200; k <= 200; k++) {
      const d = k / 100, t = turnAbout([0, 0], sign * d), off = Math.max(...alike.map((a) => { const v = place(inverse([0, 0, 0, ...combine(t, [0, 0, 0, ...free[0].slice(3)]).slice(3)]), a.slice(0, 3).map((x, i) => x - free[0][i])); return Math.max(...[v[0], v[2]].map((x) => Math.abs(x - 20 * Math.round(x / 20)))); }));
      if (off < 0.4 && (!exact || off < exact.off)) exact = { off, d };
    }
    if (exact) best = { ...best, ...worth(best.size + exact.d) };
    console.log(`  The hinge stands open ${best.size} degrees${exact ? ', so that a plate fits across' : ''}`);
    // The other answers get the same angle, so that only where the pieces are tells them apart.
    const others = list.filter((o) => o !== top).map((o) => { if (!o.placed.some((p) => p.form && Math.abs(Math.abs(p.angle) - from) < 6)) return o; const s = at(best.size, o), drawn = sketch(shown(s), o.view, whole.w, whole.h, 2).labels; return { ...s, drawn, rank: total(big, drawn) }; });
    return [best, ...others].sort((a, b) => b.rank - a.rank);
  }
  // The last look: on the large picture, seen the way the booklet does, with its camera aimed at the finished model.
  const big = { ...evidence(whole, 2), small: short }, views = new Map(), shown = (s) => [...built, ...s.placed.flatMap((p) => p.pieces.map((m) => (p.lift ? { ...m, at: [...m.at.slice(0, 3).map((v, k) => v + p.lift[k]), ...m.at.slice(3)] } : m)))];
  // A box can show how a piece faces that hardly shows in the model. That decides between answers which look alike.
  const told = (s) => closeups.every((way) => s.placed.some((p) => p.pieces.some((m) => facing(m) === way))) ? 1 : 0;
  if (!short && !rests && units.length > 1) for (const s of states.slice(0, 3)) { const better = s.placed.some((p) => p.lift) ? null : secondLook(s); if (better) { console.log(`  With all others there, a piece fits better elsewhere (${Math.round(better.gain - s.gain)} more)`); states.push(better); } }
  if (!short) { const had = new Set(); states = states.filter((s) => { const key = s.placed.flatMap((p) => p.pieces.map((m) => `${known(m)}${p.lift ?? ''}`)).sort().join('\n'); return !had.has(key) && had.add(key); }); }
  states = [...ended, ...states];
  if (short) states = states.sort((a, b) => b.gain - a.gain).slice(0, KEEP); // the rest is not worth a last look
  if (!states.length) return { list: [], tried };
  let list = states.map((s) => {
    const model = shown(s), centre = middle(model), key = centre.map(Math.round).join();
    if (!views.has(key)) {
      const from = short ? toWhole({ ...camera, aim: centre }) : aimedAt(toWhole(camera), centre, built), fit = short ? { share: 0, camera: from } : settle(whole, from, model); // a small picture is drawn from a known angle, as large as all others
      const drawnFrom = (c) => total(big, sketch(model, c, whole.w, whole.h, 2).labels);
      // A black model has pale lines, which can lead the fit astray, so the view it started from has to be the worse one.
      const close = fit.share > (short ? 0.5 : 0.4) && Math.abs(fit.camera.around - from.around) < 2 && Math.abs(fit.camera.up - from.up) < 2;
      views.set(key, [from, ...(short ? [] : [toWhole(camera)]), ...(close ? [fit.camera] : [])].map((c) => ({ c, n: drawnFrom(c) })).sort((a, b) => b.n - a.n)[0].c);
    }
    const c = views.get(key), { labels: drawn } = sketch(model, c, whole.w, whole.h, 2);
    return { ...s, view: c, drawn, rank: total(big, drawn), told: told(s), miss: Math.max(...s.placed.map((p) => (p.lift && !p.way && !rests ? missOf(p, first.depth) ?? -1 : -1))) };
  }).sort((a, b) => b.rank - a.rank);
  // On the small copy of the page the right turn of a small piece can look a bit worse. So each piece is tried in its next best places on the large picture as well.
  if (!short && !rests && !some && units.length > 1 && units.length < 16 && !list[0].placed.some((p) => p.lift)) {
    let top = list[0], better = 0;
    for (let pass = 0; pass < 2; pass++) {
      const was = top;
      for (let i = 0; i < top.placed.length; i++) {
        const now = nowOf(top), rest = now.filter((_, k) => k !== i), on = rest.reduce(put, start()), mine = facingAt(now[i].pieces), ways = waysOn(on, now[i].u).filter((n) => facingAt(moved(unitOf(n), n.q, n.o.move, n.o.frame)) !== mine).slice(0, 5);
        for (const n of ways.filter((n) => n.gain > ways[0].gain - 0.3 * n.s.own.length)) {
          const next = inOrder([...rest, { ...n, pieces: moved(unitOf(n), n.q, n.o.move, n.o.frame) }]);
          if (!next) continue;
          const s = stateOf(next), c = top.view, { labels: drawn } = sketch(shown(s), c, whole.w, whole.h, 2);
          const one = { ...s, view: c, drawn, rank: total(big, drawn), told: told(s), miss: -1 };
          list.push(one);
          if (one.rank > top.rank) { top = one; better++; i = -1; break; }
        }
        if (better > 20) break;
      }
      if (top === was) break;
    }
    if (better) console.log(`  On the large picture ${better} piece${better > 1 ? 's fit' : ' fits'} better in another place`);
    const had = new Set();
    list = list.sort((a, b) => b.rank - a.rank).filter((s) => { const key = s.placed.flatMap((p) => p.pieces.map(known)).sort().join('\n'); return !had.has(key) && had.add(key); });
    for (const s of list.slice(24)) s.drawn = null;
    list = list.slice(0, 24);
  }
  if (!short && list[0].placed.some((p) => p.form)) list = howFar(list);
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
  // Two hinges at the same angle hold a piece in the same place but for a hair. That is one answer, not two.
  const flatly = (o) => o.placed.flatMap((p) => p.pieces), hair = (a, b) => a.part === b.part && a.colour === b.colour && [0, 1, 2].every((k) => Math.abs(a.at[k] - b.at[k]) < 1) && a.at.slice(3).every((v, k) => Math.abs(v - b.at[k + 3]) < 0.03);
  list = list.filter((o, i) => !i || String(o.placed.map((p) => p.lift ?? '').sort()) !== String(best.placed.map((p) => p.lift ?? '').sort()) || !flatly(o).every((p) => flatly(best).some((b) => hair(p, b))));
  // Where two answers draw something different, how much better the best one explains it.
  for (const o of list.slice(1)) {
    let mine = 0, theirs = 0, differ = 0;
    best.drawn.forEach((v, i) => { const t = o.drawn[i]; if (v === t) return; const a = good(big, v, i), b = good(big, t, i); if (a === b) return; differ++; mine += a; theirs += b; });
    o.differ = differ; o.lead = (mine - theirs) / Math.max(1, differ); o.score = share(o.drawn, () => true);
  }
  for (const o of list) { const fresh = o.placed.flatMap((p) => p.pieces); o.even = even(fresh, [...built, ...fresh]); delete o.drawn; delete o.labels; delete o.depth; delete o.worth; delete o.drawnBy; delete o.boxes; for (const p of o.placed) { delete p.aimed; delete p.drawn; delete p.bring; delete p.forms; } }
  return { list, tried };
}
// How well each of these models explains the page.
export function rankModels(page, models, camera) {
  const big = evidence(page, 2);
  return models.map((m) => Math.round(total(big, sketch(m, camera, page.w, page.h, 2).labels)));
}
// How well a model explains the page, seen by a camera.
export const explains = (page, model, camera) => total(evidence(page, 2), sketch(model, camera, page.w, page.h, 2).labels);
export { useHalves };
export function explainsShare(e, model, camera) { const drawn = sketch(model, camera, e.w, e.h, 2).labels; let right = 0, all = 0; drawn.forEach((v, i) => { const g = good(e, v, i); all += Math.abs(g); if (g > 0) right += g; }); return right / Math.max(1, all); }

// The model in a box, drawn step by step, goes together picture by picture. After each one the best few answers are kept, and what the later pictures show tells between them.
// What a piece in an earlier picture looks like is seen there, also when a later piece covers it.
// `views`: the angles a box can be drawn from. `units`: small models that go in as one piece. Not all pieces have to be in it. Returns the pieces where they are, how well they explain the last picture, what is left, the best few answers (`options`), and what each picture leads to (`stages`).
const WAYS = 6;
// A piece that would stand outside the picture has to count as wrong, so there is bare page around it.
const EDGE = 40, framed = (c) => { const w = c.w + 2 * EDGE, h = c.h + 2 * EDGE, labels = new Uint16Array(w * h); for (let y = 0; y < c.h; y++) labels.set(c.labels.subarray(y * c.w, (y + 1) * c.w), (y + EDGE) * w + EDGE); return { ...c, w, h, labels }; };
export function boxSteps(pictures, given, views, { log = () => {} } = {}) {
  const crops = pictures.map(framed);
  const own = given.map((u) => (Array.isArray(u) ? u : [{ ...u, at: turned(0) }])), since = performance.now(), name = (u) => own[u].map((p) => `${p.element} ${p.at.map(Math.round)}`).join();
  const lines = (made) => made.map(known).sort().join('\n'), all = own.map((_, u) => u);
  // How much of what is drawn and printed agrees, from -1 to 1. A blank page scores -1, so pieces that are missing count as well.
  const worthOf = (e, model, camera) => { let sum = 0, most = 0; sketch(model, camera, e.w, e.h, 2).labels.forEach((v, i) => { const g = good(e, v, i); sum += g; most += Math.abs(g); }); return sum / Math.max(1, most); };
  const firsts = crops.map((c) => ({ ...evidence(c, 1), small: true })), bigs = crops.map((c) => ({ ...evidence(c, 2), small: true })), rolled = (model, side, q) => (side ? moved(moved(model, 0, [0, 0, 0], side), q, [0, 0, 0]) : model).map((p) => ({ ...p, at: p.at.map((v) => Math.round(v * 1e4) / 1e4 || 0) }));
  let states = [];
  const best = (list) => { const kinds = new Set(); return list.sort((a, b) => b.sum - a.sum).filter((s) => { const key = `${s.way}\n${lines(s.made)}`; if (kinds.has(key)) return false; kinds.add(key); return true; }).slice(0, WAYS).filter((s, _, [first]) => s.sum > first.sum - 0.5); };
  crops.forEach((crop, k) => {
    const e = firsts[k], big = bigs[k], next = [];
    const grow = (made, left, camera, sum, stages, way) => {
      const add = (model, rest, view, drawn = model) => { const worth = worthOf(big, drawn, view); next.push({ made: model, drawn, left: rest, sum: sum + worth - 0.005 * model.length, way, view, stages: [...stages, { n: k, pieces: model, worth }] }); };
      add(made, left, camera);
      if (!left.length) return;
      const { list } = placeOnPage({ page: crop, whole: crop, camera, toWhole: (c) => c, built: made, units: left.map((u) => own[u]), some: true, short: true });
      for (const o of list.slice(0, WAYS)) {
        const used = new Set(o.placed.map((p) => left[p.unit])), lifted = (p) => p.pieces.map((m) => (p.lift ? { ...m, at: [...m.at.slice(0, 3).map((v, i) => v + p.lift[i]), ...m.at.slice(3)] } : m)); // a piece can be drawn lifted off
        add([...made, ...o.placed.flatMap((p) => p.pieces)], left.filter((u) => !used.has(u)), o.view, [...made, ...o.placed.flatMap(lifted)]);
      }
    };
    const begin = (sides) => {
      const ways = [], kinds = new Set(), tried = new Map();
      views.forEach((view, way) => all.forEach((u) => sides.forEach((side) => { for (let q = 0; q < 4; q++) {
        const base = side ? rolled(own[u], side, q) : moved(own[u], q, [0, 0, 0]), key = `${way} ${base.map(facing).join()} ${base[0].label}`;
        if (kinds.has(key)) continue;
        kinds.add(key);
        const [first] = findView(e, base, [{ flat: 0, ...view }], true); // the same piece can be in the picture more than once
        for (const seen of [first, ...first.others.filter((o) => o.score > first.score - 0.15)]) if (seen.score > 0) ways.push({ base, u, way, camera: seen.camera, sum: total(big, sketch(base, seen.camera, big.w, big.h, 2).labels) });
      } })));
      // A large piece looks better any way round than a small one that is there.
      const few = ways.sort((a, b) => b.sum - a.sum).filter(({ u }) => { tried.set(name(u), (tried.get(name(u)) ?? 0) + 1); return tried.get(name(u)) < 4; });
      for (const { base, u, way, camera } of few.slice(0, 2 * WAYS)) { if (next.filter((o) => o.stages[0].worth > 0.75).length > 1) break; grow(base, all.filter((o) => o !== u), camera, 0, [], way); }
    };
    if (!k) { begin([null]); if (!next.some((o) => o.sum > 0.45)) begin(SIDES.slice(1)); }
    else for (const s of states) {
      const look = (made) => ({ made, seen: findView(e, made, [{ flat: 0, ...views[s.way] }])[0] });
      let from = [look(s.made)];
      // The booklet can turn the model over or around before it goes on.
      if (crops.some((c) => c.turned) || from[0].seen.score < 0.2) from = [...from, ...SIDES.flatMap((side) => [0, 1, 2, 3].filter((q) => q || side !== SIDES[0]).map((q) => look(rolled(s.made, side, q))))].map((o, i) => ({ ...o, i })).sort((a, b) => b.seen.score - (b.i ? 0.1 : 0) - a.seen.score + (a.i ? 0.1 : 0)).slice(0, 2);
      for (const { made, seen } of from) grow(made, s.left, seen.camera, s.sum, s.stages, s.way);
    }
    states = best(next);
    log(`  Picture ${k + 1}: ${states.slice(0, 3).map((s) => `${s.made.length} pieces ${s.stages.at(-1).worth.toFixed(3)}`).join(', ')}; ${Math.round(performance.now() - since)} ms`);
  });
  const [top] = states;
  if (!top) return null;
  const rest = (s) => s.left.flatMap((u) => own[u]);
  return { made: outOfStuds(top.made), camera: { ...top.view, x: top.view.x - EDGE, y: top.view.y - EDGE }, left: rest(top), score: explainsShare(bigs.at(-1), top.drawn, top.view), rank: top.sum, stages: top.stages, options: states.map((s) => ({ made: outOfStuds(s.made), left: rest(s), sum: s.sum })) };
}
// The same for a box with smaller boxes inside it: { crop, times }. What one of those shows is built first, as often as it says, and goes in as one piece.
export function boxesInBox(crops, inside, pieces, views, options) {
  const pool = [...pieces], units = [], out = (made) => { for (const p of made) pool.splice(pool.findIndex((o) => o.element === p.element), 1); };
  for (const { crop, times } of inside) {
    const share = [...Map.groupBy(pool, (p) => p.element).values()].flatMap((same) => same.slice(0, Math.floor(same.length / times))), small = boxSteps([crop], share, views, options);
    if (small?.score > 0.6 && small.made.length > 1) for (let n = 0; n < times; n++) { units.push(small.made); out(small.made); }
  }
  return boxSteps(crops, [...units, ...pool], views, options);
}
// How well a finished small model explains a picture.
export function boxFit(picture, model, views) { const crop = framed(picture), e = evidence(crop, 1), [seen] = findView(e, model, views.map((v) => ({ ...v, flat: 0 }))); return seen ? explainsShare({ ...evidence(crop, 2), small: true }, model, seen.camera) : 0; }
// A step that starts a model: all of it is new. How large it is drawn is measured with its largest piece, unless the size of the steps before (`known`) explains the page.
export function startOnPage(crop, units, angles, known, { log = () => {} } = {}) {
  const at = (scale) => angles.map(([around, up]) => ({ around, up, scale, flat: 0.000245 })), from = (scale) => boxSteps([crop], units, at(scale), { log });
  // The booklets keep to one size nearly everywhere.
  const first = from(known);
  if (first?.score > 0.75 && !first.left.length) return { ...first, scale: known };
  const area = (u) => { const v = u.flatMap((p) => shape(p.part).triangles.flatMap((t) => t.v.map((c) => place(p.at, c)))); return [0, 2].reduce((n, k) => n * (v.reduce((m, c) => Math.max(m, c[k]), -Infinity) - v.reduce((m, c) => Math.min(m, c[k]), Infinity)), 1); };
  // At half the size, which is enough for this and four times as quick.
  const full = framed(crop), W = full.w >> 1, H = full.h >> 1, half = new Uint16Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = 2 * y * full.w + 2 * x, four = [i, i + 1, i + full.w, i + full.w + 1].map((j) => full.labels[j]); half[y * W + x] = four.includes(DARK) ? DARK : four[0]; }
  const e = { ...evidence({ ...full, w: W, h: H, labels: half }, 1), small: true }, base = units.map((u) => (Array.isArray(u) ? u : [{ ...u, at: turned(0) }])).sort((a, b) => area(b) - area(a))[0], turns = [0, 1, 2, 3].map((q) => moved(base, q, [0, 0, 0]));
  const try1 = (scales) => scales.flatMap((scale) => turns.map((model) => { const [seen] = findView(e, model, at(scale / 2)); return { scale, score: total(e, sketch(model, seen.camera, W, H, 1).labels) / (W * H) }; })).sort((a, b) => b.score - a.score);
  const rough = try1(Array.from({ length: 19 }, (_, k) => known * (0.6 + 0.05 * k))), fine = try1([-0.036, -0.024, -0.012, 0, 0.012, 0.024, 0.036].map((d) => rough[0].scale * (1 + d)));
  log(`  Drawn at ${(fine[0].scale / known).toFixed(3)} of the usual size, by its largest piece, ${fine[0].score.toFixed(3)}`);
  const second = from(fine[0].scale);
  return second && !(first?.score > second.score) ? { ...second, scale: fine[0].scale } : first && { ...first, scale: known };
}

// For point-placer.js, which places by connection points.
export const worthOfAll = (e, labels) => { const out = new Float32Array(labels.length); for (let i = 0; i < out.length; i++) out[i] = good(e, labels[i], i); return out; };
export { good, sketch, total };
