// Paint: where the user brushed over the new pieces of a step on its page. ../data/<set>/paint/<booklet>-step-<n>.json holds
// { page, strokes: [{ size, points: [[x, y], ...], erase }] }, in points of the page. place-step.js takes its edge for the red line around the new pieces.
import fs from 'node:fs';
import path from 'node:path';
import { DARK, layer, place, project, shape } from './ldraw-shape.js';
import { RED, UNSURE } from './page-labels.js';

export const paintFile = (root, set, booklet, step) => path.join(root, 'data', set, 'paint', `${path.basename(booklet, '.pdf')}-step-${String(step).padStart(3, '0')}.json`);
export function readPaint(file) { if (!file) return null; try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

// The painted pixels of a picture that begins at `left`, `top` (pixels) and has `scale` pixels in a point.
export function paintedOver({ strokes }, { w, h, scale, left, top }) {
  const on = new Uint8Array(w * h);
  for (const { size, points, erase } of strokes) {
    const r = Math.max(1, size / 2 * scale), at = points.map(([x, y]) => [x * scale - left, y * scale - top]);
    const dab = (cx, cy) => { for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(h - 1, cy + r); y++) { const half = Math.sqrt(r * r - (y - cy) ** 2); for (let x = Math.max(0, Math.ceil(cx - half)); x <= Math.min(w - 1, cx + half); x++) on[y * w + x] = erase ? 0 : 1; } };
    at.forEach(([x, y], k) => {
      const [x0, y0] = at[Math.max(0, k - 1)], n = Math.max(1, Math.ceil(Math.hypot(x - x0, y - y0) / (r / 3)));
      for (let t = 1; t <= n; t++) dab(x0 + (x - x0) * t / n, y0 + (y - y0) * t / n);
    });
  }
  return on;
}
const near4 = (m, w, by, any) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (any ? (v || m[i - 1] || m[i + 1] || m[i - w] || m[i + w] ? 1 : 0) : (v && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] ? 1 : 0))); return m; };

// Nobody paints exactly along an edge. The booklet draws a line around every face, so a face that is mostly painted counts whole, and one that is hardly
// painted not at all. Where a face runs on under the brush, as black pieces do that touch each other, the paint itself counts.
export function snapped(paint, { w, h, labels }, scale) {
  const out = new Uint8Array(w * h), seen = new Uint8Array(w * h), face = (i) => labels[i] && ![DARK, RED, UNSURE].includes(labels[i]);
  for (let s = 0; s < w * h; s++) {
    if (!face(s) || seen[s]) continue;
    const dots = [s]; seen[s] = 1; let on = paint[s];
    for (let n = 0; n < dots.length; n++) { const i = dots[n], x = i % w; for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]]) if (ok && !seen[j] && labels[j] === labels[s]) { seen[j] = 1; on += paint[j]; dots.push(j); } }
    const share = on / dots.length;
    for (const i of dots) out[i] = share > 0.6 ? 1 : share < 0.25 ? 0 : paint[i];
  }
  // What is no face (lines, black pieces) goes with the paint, unless a face beside it says otherwise.
  const reach = Math.max(1, Math.round(1.2 * scale)), core = near4(paint, w, Math.round(2 * scale), false);
  for (let i = 0; i < w * h; i++) {
    if (face(i) || !labels[i]) continue;
    let yes = 0, no = 0; const x = i % w, y = Math.floor(i / w);
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (face(j) || !labels[j]) { if (out[j]) yes++; else no++; } }
    out[i] = yes > no ? 1 : no > yes && !core[i] ? 0 : paint[i];
  }
  // Holes and hairs go, and specks.
  let m = near4(near4(out, w, 2, true), w, 2, false); m = near4(near4(m, w, 2, false), w, 2, true);
  const met = new Uint8Array(w * h), parts = [];
  for (let s = 0; s < w * h; s++) { if (!m[s] || met[s]) continue; const dots = [s]; met[s] = 1; for (let n = 0; n < dots.length; n++) for (const j of [dots[n] - 1, dots[n] + 1, dots[n] - w, dots[n] + w]) if (m[j] && !met[j]) { met[j] = 1; dots.push(j); } parts.push(dots); }
  const most = Math.max(0, ...parts.map((d) => d.length));
  for (const dots of parts) if (dots.length < Math.max(0.03 * most, 8 * scale * scale)) for (const i of dots) m[i] = 0;
  return m;
}

// Draws the edge of the painted part as the red line, and takes away what was red before. How much of that edge has the empty page behind it tells a piece that is drawn apart.
export function ringed({ w, h, labels }, mask, scale) {
  const out = labels.map((v) => (v === RED ? UNSURE : v)), wide = Math.max(1, Math.round(0.7 * scale)), ring = near4(mask, w, wide, true), rim = near4(mask, w, 4 * wide, true);
  let bare = 0, all = 0;
  for (let i = 0; i < w * h; i++) { if (mask[i]) continue; if (ring[i]) out[i] = RED; else if (rim[i]) { all++; if (!labels[i]) bare++; } }
  return { labels: out, bare: bare / Math.max(1, all) };
}

// Paint as someone would have made it, for a step whose model is there: brushed over what the page shows of its new pieces, a little unsteadily. For practice.js.
export function brushed(before, fresh, printed) {
  const [page, around, up, scale, x, y, flat] = printed, S = 3, on = fresh.flatMap((p) => shape(p.part).triangles.flatMap((t) => t.v.map((v) => place(p.at, v))));
  const camera = { around, up, scale: scale * S, x: 0, y: 0, flat, over: printed.over, roll: printed.roll, aim: printed.aim }, at = on.map((v) => project(v, camera)), l = Math.min(...at.map((c) => c[0])) * camera.scale - 20, t = Math.min(...at.map((c) => c[1])) * camera.scale - 20;
  const w = Math.ceil(Math.max(...at.map((c) => c[0])) * camera.scale - l) + 20, h = Math.ceil(Math.max(...at.map((c) => c[1])) * camera.scale - t) + 20, { labels, depth } = layer([...before, ...fresh], { ...camera, x: -l, y: -t }, w, h), rest = layer(before, { ...camera, x: -l, y: -t }, w, h);
  let mask = new Uint8Array(w * h); depth.forEach((d, i) => { if (labels[i] && (!rest.labels[i] || d > rest.depth[i] + 0.05)) mask[i] = 1; });
  const size = Math.min(9, Math.max(3, 0.25 * Math.sqrt(mask.reduce((n, v) => n + v, 0)) / S)), inner = near4(mask, w, Math.round(0.35 * size * S), false), strokes = [];
  let seed = 7; const shake = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 2; };
  const toPage = (X, Y) => [(X + l) / S + x, (Y + t) / S + y];
  for (let Y = 0; Y < h; Y += Math.round(size * S * 0.5)) {
    let run = null;
    for (let X = 0; X <= w; X += 2) { const now = X < w && (inner[Y * w + X] || mask[Y * w + X] && !inner.some((v, i) => v && Math.floor(i / w) === Y) && size < 4); if (now) (run ??= []).push([X, Y]); else if (run) { const pts = run.filter((_, k) => k % 6 === 0 || k === run.length - 1); strokes.push({ size, points: pts.map(([a, b]) => toPage(a, b).map((v) => Math.round((v + shake() * 0.8) * 10) / 10)) }); run = null; } }
  }
  return { page, strokes };
}

// What the viewer sends. Throws what is wrong with it.
export function checkPaint({ set, booklet, step, page, strokes }) {
  const number = (v, low, high) => Number.isFinite(v) && v >= low && v <= high;
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/i.test(booklet ?? '') || !Number.isInteger(step) || step < 1) throw new Error('Unknown step');
  if (!Number.isInteger(page) || page < 1 || !Array.isArray(strokes) || !strokes.length || strokes.length > 2000 || strokes.every((s) => s?.erase)
    || !strokes.every((s) => number(s?.size, 0.5, 200) && Array.isArray(s.points) && s.points.length && s.points.length < 20000 && s.points.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => number(v, -1000, 10000))))) throw new Error('There is no paint on the page');
}
export function savePaint(root, { set, booklet, step, page, strokes }) {
  const file = paintFile(root, set, booklet, step), clean = strokes.map(({ size, points, erase }) => ({ size, points, ...(erase && { erase: true }) }));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ page, strokes: clean }));
}
