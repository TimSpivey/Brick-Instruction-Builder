// Turns booklet pictures into label maps that can be compared with drawings of LDraw parts.
import { shape, place, draw, project, DARK } from './ldraw-shape.js';

// The color a piece is printed in: the most common one in its picture, leaving out black lines and background.
// `vivid`: the piece has a strong color, so grays are its soft edges (the tiny pink flower of step 3 of booklet 4).
export function printed({ data: d }, back, vivid = false) {
  const count = new Map();
  for (let i = 0; i < d.length; i += 4) {
    if (Math.max(d[i], d[i + 1], d[i + 2]) < 70 || (vivid && Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) < 90) || Math.hypot(d[i] - back[0], d[i + 1] - back[1], d[i + 2] - back[2]) < 40) continue;
    const key = [d[i], d[i + 1], d[i + 2]].map((v) => Math.round(v / 8) * 8).join();
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0].split(',').map(Number) ?? null; // null: nothing but black
}
// Each pixel becomes background, one of the piece colors, dark (stud sides and outlines) or, if asked for, the red line.
export const RED = 65534;
export const UNSURE = 65533; // pure white: the booklet's own arrows, drawn over the model
const arrowInk = (r, g, b) => (r < 90 && g > 110 && g < 200 && b > 190) || (r < 70 && g > 140 && b > 60 && b < 130 && g - r > 100);
// Red pieces make a booklet draw green or blue arrows on the page itself as well (steps 53 to 58 of booklet 2). Those are painted red here,
// unless a piece on the page (`mine`) has about that color. Returns which pixels those are.
export function redArrows({ width: w, height: h, data: d }, mine, inside, least) {
  const list = [];
  // The rims of a piece mix with the page, and what is a paler shade of a piece is no ink either (step 157).
  mine = [...mine, ...mine.filter((c) => Math.max(...c) - Math.min(...c) > 60).flatMap((c) => [0.15, 0.3, 0.45].map((t) => c.map((v) => v + (235 - v) * t)))];
  // A light blue piece is about as blue as that ink, and its sides are printed in more shades than others (the fridge on page 73 of booklet 1 of 60494).
  const apart = new Map(mine.map((c) => [c, c[0] < 110 && c[1] > 130 && c[2] > 160 && c[1] > c[0] + 60 ? 85 : 45])), other = (r, g, b) => mine.every((c) => Math.hypot(r - c[0], g - c[1], b - c[2]) > (b > g ? apart.get(c) : 45));
  for (let i = 0; i < w * h; i++) if (inside(i % w, Math.floor(i / w)) && arrowInk(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) && other(d[i * 4], d[i * 4 + 1], d[i * 4 + 2])) list.push(i);
  if (list.length < least) return [];
  // The ink is not the same everywhere, so what is about as green or blue and lies against it belongs to it.
  const seen = new Set(list);
  for (let n = 0; n < list.length; n++) for (const j of [list[n] - 1, list[n] + 1, list[n] - w, list[n] + w]) {
    const [r, g, b] = [0, 1, 2].map((k) => d[j * 4 + k]);
    if (!seen.has(j) && Math.max(g, b) > r + 60 && g > r + 30 && other(r, g, b)) { seen.add(j); list.push(j); }
  }
  // Their soft edges as well, or those tie a lifted piece to the model.
  const paint = [...list];
  for (const i of list) for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) { const j = (i + y * w + x) * 4; const c = [d[j], d[j + 1], d[j + 2]]; if ((Math.max(c[1], c[2]) > c[0] + 8 && c[1] > 60 && c[1] > c[0]) || (Math.abs(x) <= 1 && Math.abs(y) <= 1 && Math.max(...c) - Math.min(...c) > 35 && mine.every((m) => Math.hypot(...m.map((v, k) => v - c[k])) > 35))) paint.push(j / 4); }
  for (const i of paint) { d[i * 4] = 205; d[i * 4 + 1] = 5; d[i * 4 + 2] = 25; }
  return paint;
}
// In a box, `mine` are the colors of the pieces in it: only those can be mistaken for an arrow there.
export function label(image, back, palette, keep, line = false, all = false, beside = false, mine = palette) {
  const { width: w, height: h, data: d } = image, out = new Uint16Array(w * h);
  const near = (i, c) => Math.hypot(d[i] - c[0], d[i + 1] - c[1], d[i + 2] - c[2]);
  for (let i = 0; i < w * h; i++) {
    if (keep && !keep(i % w, Math.floor(i / w))) continue;
    if (line && Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) > 249) { out[i] = UNSURE; continue; }
    if (near(i * 4, back) < 24) continue;
    // The yellow ring around a close-up, drawn over the model.
    if (line && d[i * 4] > 230 && d[i * 4 + 1] > 180 && d[i * 4 + 2] < 60 && palette.every((c) => near(i * 4, c) > 40)) { out[i] = UNSURE; continue; }
    if (Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) < 55) { out[i] = DARK; continue; }
    // Dark red pieces come close to the red of lines and arrows, but are duller.
    if (line && d[i * 4] > 140 && d[i * 4 + 1] < 70 && d[i * 4 + 2] < 80 && !(d[i * 4] < 170 && mine.some((c) => !isRed(c) && near(i * 4, c) < 40 && near(i * 4, c) < near(i * 4, [205, 5, 25])))) { out[i] = RED; continue; }
    // In boxes the arrows can be blue or green, where red would not stand out from the pieces.
    if (all && arrowInk(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) && mine.every((c) => near(i * 4, c) > 45)) { out[i] = RED; continue; }
    if (!palette.length) { out[i] = DARK; continue; } // every piece is black
    out[i] = palette.map((c, k) => [near(i * 4, c), k + 1]).sort((a, b) => a[0] - b[0])[0][1];
  }
  if (all) return { w, h, labels: out, box: [0, 0, w, h] };
  // Keep the largest connected shape.
  const seen = new Int32Array(w * h), sizes = [0];
  for (let s = 0; s < w * h; s++) {
    if (!out[s] || seen[s]) continue;
    const id = sizes.push(0) - 1, stack = [s]; seen[s] = id;
    while (stack.length) {
      const i = stack.pop(), x = i % w; sizes[id]++;
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]]) if (ok && out[j] && !seen[j]) { seen[j] = id; stack.push(j); }
    }
  }
  const red = new Uint32Array(sizes.length);
  if (beside === 'ringed') out.forEach((v, i) => { if (v === RED) red[seen[i]]++; });
  const main = sizes.indexOf(Math.max(...sizes)), box = [w, h, 0, 0];
  for (let i = 0; i < w * h; i++) {
    if (beside && sizes[seen[i]] > 0.02 * sizes[main] && seen[i] !== main && (beside !== 'ringed' || red[seen[i]] > 0.05 * sizes[seen[i]])) continue; // a model drawn beside it, about to be joined, or a lifted piece that nothing ties to it
    if (seen[i] !== main) { out[i] = 0; continue; }
    const x = i % w, y = Math.floor(i / w);
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
  }
  // The red line is not always closed: it stops where the new piece meets another one.
  return { w, h, labels: out, box };
}
// A red piece has the color of the red line and the red arrows, but it is wider than the line and larger than an arrow.
// Changes `labels`: patches that are both get the piece's own label.
export function redPieces({ w, h, labels }, piece, wide, least) {
  let m = labels.map((v) => (v === RED ? 1 : 0));
  const span = (dots) => { let l = w, r = 0, t = h, b = 0; for (const i of dots) { const x = i % w, y = Math.floor(i / w); l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); } return [l, r, t, b]; };
  const all = m, step = (m, f) => m.map((v, i) => f(v, m[i - 1], m[i + 1], m[i - w], m[i + w]));
  for (let n = 0; n < wide; n++) m = step(m, (v, a, b, c, d) => (v && a && b && c && d ? 1 : 0));
  for (let n = 0; n <= wide; n++) m = step(m, (v, a, b, c, d) => (v || a || b || c || d ? 1 : 0)).map((v, i) => (v && all[i] ? 1 : 0));
  const seen = new Uint16Array(w * h), rest = [], big = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || seen[s]) continue;
    const dots = [s]; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) for (const j of [dots[n] - 1, dots[n] + 1, dots[n] - w, dots[n] + w]) if (m[j] && !seen[j]) { seen[j] = 1; dots.push(j); }
    if (dots.length > least) { for (const i of dots) labels[i] = piece; big.push(span(dots)); }
    else rest.push(dots);
  }
  // A few dull pixels on the edge of an arrow are no red piece for it to lie along (step 15 of booklet 2 of 60494).
  if (!big.length && labels.reduce((n, v) => n + (v === piece), 0) < 40) return;
  // A narrow face of the same piece lies all along it, where an arrow only touches it with its tip.
  const near = (i) => { for (let y = -8; y <= 8; y += 2) for (let x = -8; x <= 8; x += 2) if (labels[i + y * w + x] === piece) return true; return false; };
  // The side of a round piece is as wide as its top.
  const side = (dots) => { const [l, r, t] = span(dots); return big.some((o) => Math.abs(o[0] - l) < 8 && Math.abs(o[1] - r) < 8 && t > o[2] && t < o[3] + 8); };
  for (const dots of rest) if (side(dots) || dots.filter(near).length > 0.4 * dots.length) for (const i of dots) labels[i] = piece;
}
// A clear red piece is as red as an arrow where one of its studs or tubes shows through it, but duller. Beside such a piece the arrows can be green as well.
export function redGlass({ w, h, labels }, piece, data) {
  const ink = (i) => arrowInk(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  const reds = [...labels.keys()].filter((i) => labels[i] === RED), green = reds.filter(ink).length > 0.2 * reds.length;
  // Not every booklet prints its arrows in the same red, so the brightest full red in the picture tells which one it is (step 19 of 60500).
  const full = reds.filter((i) => data[i * 4 + 1] < 48).map((i) => data[i * 4]).sort((x, y) => x - y), bright = full[Math.floor(0.9 * full.length)] ?? 255;
  const own = (i) => (green ? ink(i) : data[i * 4 + 1] < 48 && data[i * 4] > bright - 28);
  const glass = reds.filter((i) => { let mine = 0, all = 0; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const j = i + y * w + x; if (labels[j] === RED) { all++; if (own(j)) mine++; } } return mine < 0.5 * all; });
  for (const i of glass) labels[i] = piece;
  // What is left within the piece is much smaller than an arrow.
  const seen = new Uint8Array(w * h), found = [];
  for (const s of reds) {
    if (labels[s] !== RED || seen[s]) continue;
    const dots = [s]; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) for (const j of [dots[n] - 1, dots[n] + 1, dots[n] - w, dots[n] + w]) if (labels[j] === RED && !seen[j]) { seen[j] = 1; dots.push(j); }
    found.push(dots);
  }
  const most = Math.max(0, ...found.map((d) => d.length));
  for (const dots of found) if (dots.length < 0.25 * most) for (const i of dots) labels[i] = piece;
}
// The head of an arrow is as wide as a narrow piece. Where the model has red pieces it was taken for one, and only the thin shaft was left as an arrow.
// So what lies at the end of a shaft and is no larger than a head goes back to the arrow. `pt`: pixels in a point of the page.
export function arrowHeads({ w, h, labels }, piece, pt) {
  const seen = new Uint8Array(w * h), flood = (start, ok, most) => { const dots = start.filter((i) => ok(i)); dots.forEach((i) => { seen[i] = 1; }); for (let n = 0; n < dots.length && dots.length <= most; n++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const j = dots[n] + y * w + x; if (ok(j)) { seen[j] = 1; dots.push(j); } } return dots; };
  const heads = [];
  for (let s = 0; s < w * h; s++) {
    if (labels[s] !== RED || seen[s]) continue;
    const dots = flood([s], (j) => labels[j] === RED && !seen[j], Infinity), xy = dots.map((i) => [i % w, Math.floor(i / w)]), m = [0, 1].map((k) => xy.reduce((a, p) => a + p[k], 0) / xy.length);
    let xx = 0, yy = 0, both = 0; for (const [x, y] of xy) { xx += (x - m[0]) ** 2; yy += (y - m[1]) ** 2; both += (x - m[0]) * (y - m[1]); }
    const a = Math.atan2(2 * both, xx - yy) / 2, d = [Math.cos(a), Math.sin(a)], along = ([x, y]) => (x - m[0]) * d[0] + (y - m[1]) * d[1], aside = ([x, y]) => Math.abs((y - m[1]) * d[0] - (x - m[0]) * d[1]), t = xy.map(along), low = Math.min(...t), high = Math.max(...t);
    if (high - low < 4 * pt || Math.max(...xy.map(aside)) > 1.5 * pt) continue; // not a shaft
    for (const end of [low, high]) {
      const at = [m[0] + d[0] * end, m[1] + d[1] * end].map(Math.round), start = [];
      for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) if (labels[(at[1] + y) * w + at[0] + x] === piece) start.push((at[1] + y) * w + at[0] + x);
      const head = flood(start, (j) => labels[j] === piece && !seen[j], 120 * pt * pt), shape = head.map((i) => [i % w, Math.floor(i / w)]);
      for (const i of head) seen[i] = 0;
      if (!head.length || head.length > 120 * pt * pt) continue;
      const reach = shape.map(along), half = Math.max(...shape.map(aside)), length = Math.max(...reach) - Math.min(...reach);
      if (half > 1.5 * pt && half < 5 * pt && length > 4 * pt && length < 18 * pt) heads.push(head);
    }
  }
  for (const i of heads.flat()) labels[i] = RED;
  return heads.length;
}
// Clear pieces show the page or odd shades through them. What lines enclose, and is no color of the step's pieces, is clear.
// `white` is the label of a white piece in the same box, and `data` the printed colors: white is as pale as the page, a tinted clear piece is not.
export function fillClear({ w, h, labels }, clear, known, white = 0, data = null) {
  const out = new Uint16Array(w * h), todo = [];
  // Between two arrows and what they join lies the page, not a clear piece.
  let open = labels.map((v) => (v === RED ? 1 : 0));
  for (let n = 0; n < 3; n++) open = open.map((v, i) => (v || open[i - 1] || open[i + 1] || open[i - w] || open[i + w] ? 1 : 0));
  for (let i = 0; i < w * h; i++) { const x = i % w; if ((x === 0 || x === w - 1 || i < w || i >= w * (h - 1)) && !labels[i]) { out[i] = 1; todo.push(i); } }
  while (todo.length) { const i = todo.pop(), x = i % w; for (const j of [x && i - 1, x < w - 1 && i + 1, i - w, i + w]) if (j > 0 && j < w * h && !out[j] && (!labels[j] || open[j])) { out[j] = 1; todo.push(j); } }
  for (let i = 0; i < w * h; i++) if (!out[i] && labels[i] !== DARK && labels[i] !== RED && (!known.has(labels[i]) || labels[i] === clear)) {
    const [r, g, b] = white ? [0, 1, 2].map((k) => data[i * 4 + k]) : [];
    labels[i] = white && Math.min(r, g, b) > 190 && Math.max(r, g, b) - Math.min(r, g, b) < 14 ? white : clear;
  }
}
// Takes the red ring around new pieces out of a small picture and leaves the arrows. Also takes out a glow that runs to the edge.
export function unring(picture) {
  const { w, h } = picture, labels = picture.labels.slice(), solid = (v) => v && v !== RED && v !== UNSURE;
  const seen = new Uint16Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !solid(labels[s])) continue;
    const dots = [s]; let edge = false; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) { const i = dots[n], x = i % w; if (x === 0 || x === w - 1 || i < w || i >= w * (h - 1)) edge = true; for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]]) if (ok && !seen[j] && solid(labels[j])) { seen[j] = 1; dots.push(j); } }
    if (edge) for (const i of dots) labels[i] = 0;
  }
  const step = (m, by, all) => { for (let n = 0; n < by; n++) m = m.map((v, i) => { const near = [m[i - 1], m[i + 1], m[i - w], m[i + w]]; return all ? (v && near.every(Boolean) ? 1 : 0) : (v || near.some(Boolean) ? 1 : 0); }); return m; };
  const core = step(labels.map((v) => (solid(v) ? 1 : 0)), 3, true), piece = step(core, 4, false), around = step(core, 12, false);
  labels.forEach((v, i) => { if ((v === RED && around[i]) || (solid(v) && !piece[i])) labels[i] = 0; });
  return { ...picture, labels };
}
export const isRed = (c) => c[0] > 140 && c[1] < 70 && c[2] < 80;
export const edgeColour = ({ width: w, height: h, data: d }) => {
  const edge = [...Array(w).keys(), ...Array.from({ length: w }, (_, x) => (h - 1) * w + x)];
  return [0, 1, 2].map((c) => edge.map((i) => d[i * 4 + c]).sort((a, b) => a - b)[w]);
};
// Smaller copy that trims the picture to the shape plus a margin.
export function shrink({ w, labels, box }, size) {
  const f = Math.min(1, size / Math.max(box[2] - box[0], box[3] - box[1])), m = 4;
  const W = Math.ceil((box[2] - box[0]) * f) + 2 * m, H = Math.ceil((box[3] - box[1]) * f) + 2 * m, out = new Uint16Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = Math.floor((x - m + 0.5) / f + box[0]), sy = Math.floor((y - m + 0.5) / f + box[1]);
    if (sx >= box[0] && sx < box[2] && sy >= box[1] && sy < box[3]) out[y * W + x] = labels[sy * w + sx];
  }
  return { w: W, h: H, labels: out, f, from: box.slice(0, 2), box: [m, m, m + (box[2] - box[0]) * f, m + (box[3] - box[1]) * f] };
}

// Lays the drawing anywhere on the page and keeps the place where most of it finds its own color.
// Whatever else the page shows may be the new piece, so it does not count against a place.
export function lay(target, model, camera, colourOf, fresh) {
  let far = 0;
  for (const p of model) for (const t of shape(p.part).triangles) for (const v of t.v) { const [x, y] = project(place(p.at, v), camera); far = Math.max(far, Math.hypot(x, y)); }
  const reach = Math.ceil(far * camera.scale) + 2;
  const size = 2 * reach, labels = draw(model, { ...camera, x: reach, y: reach }, size, size), seen = [];
  labels.forEach((l, i) => { if (l) seen.push(i); });
  const count = seen.length, dotX = new Int32Array(count), dotY = new Int32Array(count), dotIs = new Int32Array(count), isFresh = new Uint8Array(65536), { w: wide, h: high, labels: page } = target, cutOff = !!target.cut, [offLeft, offRight] = target.sides ?? [];
  for (const v of fresh) if (v !== undefined) isFresh[v] = 1;
  seen.forEach((i, n) => { dotX[n] = i % size - reach; dotY[n] = Math.floor(i / size) - reach; dotIs[n] = labels[i] === DARK ? DARK : colourOf[labels[i]] ?? -1; });
  const at = (x, y, every) => {
    let same = 0, all = 0, cut = 0, beside = 0;
    for (let n = 0; n < count; n += every) {
      // A picture can run off the bottom of the page. What is cut off there says nothing.
      const X = x + dotX[n], Y = y + dotY[n];
      if (cutOff && Y >= high) { cut++; continue; }
      if (X < 0 ? offLeft : X >= wide && offRight) { beside++; continue; }
      const a = X >= 0 && Y >= 0 && X < wide && Y < high ? page[Y * wide + X] : 0;
      if (a === RED || a === UNSURE) continue;
      // The new piece's color over something else may be the new piece hiding it, so that counts half.
      all++; if (a === dotIs[n]) same++; else if (isFresh[a]) same += 0.5;
    }
    return cut * 2 < all && beside < all ? same / Math.max(1, all) : 0;
  };
  let left = [];
  for (let y = 0; y < target.h + (target.cut ? reach : 0); y += 3) for (let x = offLeft ? -reach + 3 - reach % 3 : 0; x < target.w + (offRight ? reach : 0); x += 3) left.push({ x, y, score: at(x, y, 61) });
  left = left.sort((p, q) => q.score - p.score).slice(0, 40).map((p) => ({ ...p, score: at(p.x, p.y, 7) })).sort((p, q) => q.score - p.score).slice(0, 6);
  left = left.flatMap((p) => [-2, -1, 0, 1, 2].flatMap((dy) => [-2, -1, 0, 1, 2].map((dx) => ({ x: p.x + dx, y: p.y + dy, score: at(p.x + dx, p.y + dy, 3) })))).sort((p, q) => q.score - p.score);
  return { camera: { ...camera, x: left[0].x, y: left[0].y }, score: at(left[0].x, left[0].y, 1) };
}
// The signs that say to turn the model: a black square with round corners, about 27 points wide, with arrows in it. [left, top, right, bottom] of each.
export function turnSigns({ data, width: w, height: h }, scale) {
  const dark = (x, y) => x >= 0 && y >= 0 && x < w && y < h && Math.max(data[(y * w + x) * 4], data[(y * w + x) * 4 + 1], data[(y * w + x) * 4 + 2]) < 90, seen = new Uint8Array(w * h), list = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !dark(s % w, Math.floor(s / w))) continue;
    const dots = [s], box = [w, h, 0, 0]; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) {
      const x = dots[n] % w, y = Math.floor(dots[n] / w);
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
      for (const [X, Y] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) if (dark(X, Y) && !seen[Y * w + X]) { seen[Y * w + X] = 1; dots.push(Y * w + X); }
    }
    const [l, t, r, b] = box, wide = r - l, high = b - t;
    if (wide < 18 * scale || wide > 50 * scale || Math.abs(wide - high) > 0.06 * wide || dots.length > 0.35 * wide * high) continue;
    // Bare corners, and black along the middle half of each side.
    const near = (x, y, dx, dy) => [0, 1, 2, 3, 4].some((k) => dark(x + dx * k, y + dy * k)), mx = (l + r) >> 1, my = (t + b) >> 1;
    if (dark(l, t) || dark(r - 1, t) || dark(l, b - 1) || dark(r - 1, b - 1)) continue;
    if ([-0.25, 0, 0.25].every((k) => { const d = Math.round(k * wide); return near(mx + d, t, 0, 1) && near(mx + d, b - 1, 0, -1) && near(l, my + d, 1, 0) && near(r - 1, my + d, -1, 0); })) list.push(box);
  }
  return list;
}
// Where a box has green or blue arrows, small red patches are faces of a red piece, not arrows. A ring around new pieces is thin and stays.
export const paintedArrows = ({ labels }, data, scale) => { let count = 0; labels.forEach((v, i) => { if (v === RED && arrowInk(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])) count++; }); return count > 10 * scale * scale; };
export function redFaces({ w, h, labels }, piece, data) {
  const ink = (i) => arrowInk(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  const seen = new Uint8Array(w * h);
  labels.forEach((v, s) => {
    if (v !== RED || seen[s]) return;
    const dots = [s], box = [w, h, 0, 0]; seen[s] = 1;
    let green = 0;
    for (let n = 0; n < dots.length; n++) {
      const i = dots[n], x = i % w, y = Math.floor(i / w);
      if (ink(i)) green++;
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, y > 0], [i + w, y < h - 1]]) if (ok && labels[j] === RED && !seen[j]) { seen[j] = 1; dots.push(j); }
    }
    if (green < 0.1 * dots.length && dots.length > 0.4 * (box[2] - box[0]) * (box[3] - box[1])) for (const i of dots) labels[i] = piece;
  });
}

// A sticker on a white tile has any color at all. What lies within a rim of white belongs to the tile (step 21 of booklet 4).
export function fillStickers({ w, h, labels }, white) {
  // Lines cross the rim here and there, so it is made a little wider first, and narrower again afterwards.
  const grow = (m, by) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (v || m[i - 1] || m[i + 1] || m[i - w] || m[i + w] ? 1 : 0)); return m; };
  const rim = grow(Uint8Array.from(labels, (v) => (v === white ? 1 : 0)), 8), out = new Uint8Array(w * h), list = [];
  for (let i = 0; i < w * h; i++) if ((i % w === 0 || i % w === w - 1 || i < w || i >= w * (h - 1)) && !rim[i]) { out[i] = 1; list.push(i); }
  for (let n = 0; n < list.length; n++) { const i = list[n], x = i % w; for (const [j, ok] of [[i + 1, x < w - 1], [i - 1, x > 0], [i + w, i + w < w * h], [i - w, i >= w]]) if (ok && !out[j] && !rim[j]) { out[j] = 1; list.push(j); } }
  const around = grow(out, 8);
  labels.forEach((v, i) => { if (!around[i]) labels[i] = white; });
  // The rim of one of the booklet's own arrows that ends at the tile is not part of it.
  const thick = grow(grow(Uint8Array.from(labels, (v) => (v === white ? 0 : 1)), 3).map((v) => (v ? 0 : 1)), 4);
  labels.forEach((v, i) => { if (v === white && !thick[i]) labels[i] = UNSURE; });
  // Nor is its black shaft, which comes in from the side of the picture.
  const near = grow(thick, 4), shaft = [], had = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if ((i % w === 0 || i % w === w - 1 || i < w || i >= w * (h - 1)) && labels[i] === DARK) { had[i] = 1; shaft.push(i); }
  for (let n = 0; n < shaft.length; n++) for (const j of [shaft[n] + 1, shaft[n] - 1, shaft[n] + w, shaft[n] - w]) if (labels[j] === DARK && !had[j] && !near[j]) { had[j] = 1; shaft.push(j); }
  for (const i of shaft) labels[i] = UNSURE;
}
// White pieces are paler than the page, and read as gaps or as the booklet's own arrows. Patches of white get the label of the white piece;
// thin ones, like the rim of an arrow, stay as they are.
export function fillWhite({ w, h, labels }, data, page, white, thick, inside) {
  const pale = new Uint8Array(w * h), done = new Uint8Array(w * h);
  labels.forEach((v, i) => { if (v && v !== UNSURE && v !== white || !inside(i % w, Math.floor(i / w))) return; const [r, g, b] = [0, 1, 2].map((k) => data[i * 4 + k]); if (Math.min(r, g, b) > Math.max(...page) + 6 && Math.max(r, g, b) - Math.min(r, g, b) < 14) pale[i] = 1; });
  for (let s = 0; s < w * h; s++) {
    if (!pale[s] || done[s]) continue;
    const patch = [s]; done[s] = 1; let wide = false;
    for (let k = 0; k < patch.length; k++) {
      const i = patch[k];
      wide ||= [thick, -thick, thick * w, -thick * w].every((d) => pale[i + d]);
      for (const n of [i + 1, i - 1, i + w, i - w]) if (pale[n] && !done[n]) { done[n] = 1; patch.push(n); }
    }
    if (wide) for (const i of patch) labels[i] = white;
  }
  // A side in the shade can be all but as gray as the page. It is closed in by lines, and still a little paler than what shows through a gap.
  done.fill(0);
  for (let s = 0; s < w * h; s++) {
    if (labels[s] || done[s]) continue;
    const patch = [s]; done[s] = 1; let open = false, sum = 0, red = 0, edge = 0;
    for (let k = 0; k < patch.length; k++) {
      const i = patch[k], x = i % w;
      sum += Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
      if (x === 0 || x === w - 1 || i < w || i >= w * (h - 1) || !inside(x, Math.floor(i / w))) { open = true; }
      for (const n of [i + 1, i - 1, i + w, i - w]) if (labels[n]) { edge++; if ([1, 2, 3].some((k) => labels[i + (n - i) * k] === RED)) red++; }
      for (const [n, ok] of [[i + 1, x < w - 1], [i - 1, x > 0], [i + w, i + w < w * h], [i - w, i >= w]]) if (ok && !labels[n] && !done[n]) { done[n] = 1; patch.push(n); }
    }
    // Closed in by red lines it is the page between a lifted piece and its place (step 44 of booklet 2).
    if (!open && red < 0.4 * edge && patch.length > 4 * thick * thick && sum / patch.length > Math.max(...page) + 1.2) for (const i of patch) labels[i] = white;
  }
}
