// A close look at one piece: which way round does it stand?
// Turned on the spot, a small slope keeps its place, its color and nearly its outline, so the page as a whole cannot tell.
// The black lines between its faces can. Every turn that fills the same squares is drawn with its lines and held against the page.
import { shape, place, combine, turned, layer, outlines, project, middle, DARK } from './ldraw-shape.js';
import { RED, UNSURE } from './page-labels.js';
import { body } from './joints.js';

const wider = (m, w, by) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (v || m[i - 1] || m[i + 1] || m[i - w] || m[i + w] ? 1 : 0)); return m; };
const spots = (list) => list.map((s) => s.map(Math.round).join()).sort().join(' ');
const corners = (part, at) => [...new Set(shape(part).triangles.flatMap((t) => t.v.map((v) => place(at, v).map((c) => Math.round(c * 2 + 0.013) / 2).join())))].sort().join(' ');

// Quarter turns that keep a piece on the same squares, leaving out those that make no difference to its shape.
export function turnsOnTheSpot({ part, at }) {
  const own = turned(0), { cells } = body(part, own), mid = (k) => (Math.min(...cells.map((c) => c[k])) + Math.max(...cells.map((c) => c[k]))) / 2, x = mid(0), z = mid(2);
  if (!cells.length) return [{ q: 0, at }]; // sits on no studs, like an axle or a gear
  const list = [{ q: 0, at }], seen = new Set([corners(part, at)]);
  for (let q = 1; q < 4; q++) {
    const about = combine(combine([x, 0, z, 1, 0, 0, 0, 1, 0, 0, 0, 1], turned(q)), [-x, 0, -z, 1, 0, 0, 0, 1, 0, 0, 0, 1]), b = body(part, about), spun = combine(at, about); // about the piece's own upright, so it may stand tilted
    if (spots(b.cells) !== spots(cells)) continue;
    const key = corners(part, spun);
    if (!seen.has(key)) { seen.add(key); list.push({ q, at: spun }); }
  }
  return list;
}

// `page` holds the labels of the step picture and `camera` fits it. Returns the turns, best first, each with
// score = how well its lines and colors match in the area where any of the turns shows, and that area in pixels.
export function closeup(page, camera, model, index, always = false) {
  const piece = model[index], turns = turnsOnTheSpot(piece);
  if (turns.length < 2 && !always) return [{ ...turns[0], score: 1, area: 0 }];
  const points = turns.flatMap((t) => shape(piece.part).triangles.flatMap((s) => s.v.map((v) => project(place(t.at, v), camera)))), ROOM = 8;
  const low = (k) => Math.floor(points.reduce((m, p) => Math.min(m, p[k]), Infinity) * camera.scale), high = (k) => Math.ceil(points.reduce((m, p) => Math.max(m, p[k]), -Infinity) * camera.scale);
  const left = low(0) - ROOM, top = low(1) - ROOM, w = high(0) - low(0) + 2 * ROOM, h = high(1) - low(1) + 2 * ROOM, view = { ...camera, x: -left, y: -top };
  // Only pieces that reach into this window matter.
  const inView = model.map((p, i) => ({ ...p, i })).filter((p) => {
    if (p.i === index) return true;
    const ps = shape(p.part).triangles.flatMap((t) => t.v.map((v) => project(place(p.at, v), view)));
    const range = (k) => [ps.reduce((m, q) => Math.min(m, q[k]), Infinity) * view.scale, ps.reduce((m, q) => Math.max(m, q[k]), -Infinity) * view.scale];
    const [[l, r], [t, b]] = [range(0), range(1)];
    return r + view.x > 0 && l + view.x < w && b + view.y > 0 && t + view.y < h;
  });
  const own = inView.findIndex((p) => p.i === index);
  const drawn = turns.map((t) => {
    const pieces = inView.map((p, i) => (i === own ? { ...p, at: t.at } : p)), { labels, depth } = layer(pieces, view, w, h), lines = outlines(pieces, view, w, h, depth);
    return { ...t, mine: labels.map((v) => (v === own + 1 ? 1 : 0)), colours: labels.map((v) => (v && v !== DARK ? pieces[v - 1].label : v)), lines, wide: wider(lines, w, 2) };
  });
  let area = drawn[0].mine.map((_, i) => (drawn.some((d) => d.mine[i]) ? 1 : 0));
  const visible = area.reduce((a, b) => a + b, 0);
  area = wider(area, w, 2);
  const labelAt = (x, y) => (x >= 0 && y >= 0 && x < page.w && y < page.h ? page.labels[y * page.w + x] : 0);
  for (const d of drawn) {
    d.score = -1;
    // The view can be a pixel or so off here, so let the piece settle.
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const ox = Math.round(camera.x) + left + dx, oy = Math.round(camera.y) + top + dy;
      let same = 0, all = 0, hit = 0, lines = 0, known = 0, dark = 0;
      for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
        const i = y * w + x;
        if (!area[i]) continue;
        const X = ox + x, Y = oy + y, a = labelAt(X, Y);
        if (a === RED || a === UNSURE) continue;
        if (a === DARK) { dark++; if (d.wide[i] || d.colours[i] === DARK) known++; } else { all++; if (a === d.colours[i]) same++; }
        if (d.lines[i]) {
          let near = 0, red = 0;
          for (const [u, v] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const b = labelAt(X + u, Y + v); if (b === DARK) near = 1; if (b === RED) red = 1; }
          if (near || !red) { lines++; hit += near; }
        }
      }
      const edges = lines + dark ? (hit + known) / (lines + dark) : 0, score = (edges + (all ? same / all : 0)) / 2;
      if (score > d.score) Object.assign(d, { score, edges, dx, dy });
    }
  }
  return drawn.map(({ q, at, score, edges }) => ({ q, at, score, edges, area: visible })).sort((a, b) => b.score - a.score);
}

// Settles the view to a fraction of a pixel by laying the model's lines over the printed ones.
// Every bit of line looks sideways for the nearest printed line; the view that brings all of them closest is solved for, and again.
// The booklet has a slight perspective: its camera looks at the middle of the model from about 4000 units (200 studs) away.
// `flat` = 1 over that distance.
export const FLAT = 0.00025;
export function settle(page, camera, model, reaches = [12, 9, 7, 5, 4, 4, 3, 3]) {
  const { w, h, labels } = page, rolls = camera.roll !== undefined, keys = ['around', 'up', 'scale', 'flat', 'x', 'y', ...(rolls ? ['roll'] : [])], nudge = [0.1, 0.1, 0.002, 1e-6, 0.5, 0.5, 0.1], N = keys.length;
  const land = (p, c) => { const q = project(p, c); return [q[0] * c.scale + c.x, q[1] * c.scale + c.y, q[2]]; };
  // A black piece has pale lines.
  const seen = (test) => (x, y) => { const X = Math.floor(x), Y = Math.floor(y); return X >= 0 && Y >= 0 && X < w && Y < h && test(labels[Y * w + X]); }, darkLine = seen((v) => v === DARK), paleLine = seen((v) => v && v !== DARK && v < 65530);
  camera = { ...camera, flat: camera.flat || FLAT, aim: camera.aim ?? middle(model) };
  let off = 0, share = 0;
  for (const reach of reaches) {
    const { depth } = layer(model, camera, w, h), rows = [];
    let shown = 0;
    for (const { part, at, label } of model) { const dark = label === DARK ? paleLine : darkLine; for (const { ends, sides } of shape(part).lines) {
      if (sides.length) continue;
      const [a, b] = ends.map((v) => place(at, v)), [p, q] = [land(a, camera), land(b, camera)], length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (length < 12) continue; // studs and curves, of which there are too many alike
      const nx = -(q[1] - p[1]) / length, ny = (q[0] - p[0]) / length, n = Math.round(length / 4);
      for (let i = 1; i < n; i++) {
        const v = a.map((c, k) => c + (b[k] - c) * i / n), [x, y, z] = land(v, camera), X = Math.floor(x), Y = Math.floor(y), j = Y * w + X;
        if (X < 1 || Y < 1 || X >= w - 1 || Y >= h - 1 || z < Math.min(depth[j], depth[j - 1], depth[j + 1], depth[j - w], depth[j + w]) - 1) continue;
        shown++;
        let found = null;
        for (let d = 0; d <= reach && found === null; d += 0.5) for (const s of [d, -d]) if (dark(x + s * nx, y + s * ny)) { found = s; break; }
        if (found === null) continue;
        // The middle of the printed line. Something much thicker is no line.
        let low = found, high = found;
        while (dark(x + (low - 0.5) * nx, y + (low - 0.5) * ny) && found - low < 6) low -= 0.5;
        while (dark(x + (high + 0.5) * nx, y + (high + 0.5) * ny) && high - found < 6) high += 0.5;
        if (high - low < 6) rows.push({ v, x, y, nx, ny, d: (low + high) / 2 });
      }
    } }
    if (rows.length < 30) break;
    share = rows.length / shown;
    // Least squares on how each number of the camera moves each bit of line sideways.
    const A = Array.from({ length: N }, () => new Float64Array(N + 1));
    off = 0;
    for (const r of rows) {
      const g = keys.map((k, n) => { const [x, y] = land(r.v, { ...camera, [k]: camera[k] + nudge[n] }); return ((x - r.x) * r.nx + (y - r.y) * r.ny); }), weight = 1 / (1 + (r.d / 2) ** 2);
      off += Math.abs(r.d);
      for (let i = 0; i < N; i++) { for (let k = 0; k < N; k++) A[i][k] += weight * g[i] * g[k]; A[i][N] += weight * g[i] * r.d; }
    }
    off /= rows.length;
    // A small model hardly shows the perspective, so lean on the usual value.
    const lean = rows.length * 1e-6; A[3][3] += lean; A[3][N] += lean * (FLAT - camera.flat) / nudge[3];
    for (let i = 0; i < N; i++) A[i][i] *= 1 + 1e-6;
    for (let i = 0; i < N; i++) {
      let top = i; for (let k = i + 1; k < N; k++) if (Math.abs(A[k][i]) > Math.abs(A[top][i])) top = k;
      [A[i], A[top]] = [A[top], A[i]];
      for (let k = 0; k < N; k++) if (k !== i) { const f = A[k][i] / A[i][i]; for (let m = i; m <= N; m++) A[k][m] -= f * A[i][m]; }
    }
    const next = { ...camera };
    keys.forEach((k, i) => { next[k] += A[i][N] / A[i][i] * nudge[i]; });
    camera = next;
  }
  return { camera, off, share }; // off: how many pixels the lines still lie apart on average
}
