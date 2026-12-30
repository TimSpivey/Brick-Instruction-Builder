// Matches the piece pictures in the steps to the pictures in the parts list.
// The booklet draws both from the same angle, with step pictures a fixed amount larger.
import path from 'node:path';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { printed } from './page-labels.js';

const GRID = 40;

// Cuts a picture out of its flat background and squeezes it onto a small colour grid.
async function describe(file, sliced) {
  const image = await loadImage(file);
  const { width: w, height: h } = image;
  const context = createCanvas(w, h).getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, w, h);
  const back = new Uint8Array(w * h), queue = [];
  // The background is nearly flat: take its colour from the edge and fill inwards.
  const edge = [];
  for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) edge.push(y * w, y * w + w - 1);
  const flat = [0, 1, 2].map((c) => { const v = edge.map((i) => data[i * 4 + c]).sort((p, q) => p - q); return v[v.length >> 1]; });
  const visit = (i) => {
    if (back[i]) return;
    const by = [0, 1, 2].map((c) => data[i * 4 + c] - flat[c]), off = by.reduce((sum, v) => sum + Math.abs(v), 0);
    // In a picture that the page cut into slices, a slightly lighter line is the seam and not the piece.
    if (off > (sliced && Math.min(...by) >= -2 ? 60 : 18)) return;
    back[i] = 1; queue.push(i);
  };
  const spread = (i, go) => { const x = i % w; if (x) go(i - 1); if (x < w - 1) go(i + 1); if (i >= w) go(i - w); if (i < w * (h - 1)) go(i + w); };
  edge.forEach(visit);
  while (queue.length) spread(queue.pop(), visit);
  // Keep only the largest shape, which drops stray bits of the "2x" label.
  const shape = new Int32Array(w * h), sizes = [0];
  for (let s = 0; s < w * h; s++) {
    if (back[s] || shape[s]) continue;
    const id = sizes.push(0) - 1, join = (i) => { if (!back[i] && !shape[i]) { shape[i] = id; queue.push(i); } };
    join(s);
    while (queue.length) { sizes[id]++; spread(queue.pop(), join); }
  }
  const main = sizes.indexOf(Math.max(...sizes));
  const ink = printed({ data }, flat);
  let l = w, t = h, r = 0, b = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (sizes.length > 1 && shape[y * w + x] !== main) { back[y * w + x] = 1; continue; }
    l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1);
  }
  const grid = new Float32Array(GRID * GRID * 4), count = new Float32Array(GRID * GRID);
  const steps = 3; // samples per cell and axis
  for (let gy = 0; gy < GRID * steps; gy++) for (let gx = 0; gx < GRID * steps; gx++) {
    const x = Math.min(r - 1, Math.floor(l + ((gx + 0.5) / (GRID * steps)) * (r - l)));
    const y = Math.min(b - 1, Math.floor(t + ((gy + 0.5) / (GRID * steps)) * (b - t)));
    const cell = Math.floor(gy / steps) * GRID + Math.floor(gx / steps), i = (y * w + x) * 4;
    count[cell]++;
    if (back[y * w + x]) continue;
    for (let c = 0; c < 3; c++) grid[cell * 4 + c] += data[i + c] / 255;
    grid[cell * 4 + 3] += 1;
  }
  for (let i = 0; i < count.length; i++) for (let c = 0; c < 4; c++) grid[i * 4 + c] /= count[i];
  return { w: r - l, h: b - t, grid, ink };
}

const difference = (a, b) => {
  let sum = 0, weight = 0;
  for (let i = 0; i < a.length; i += 4) {
    const cover = Math.max(a[i + 3], b[i + 3]);
    weight += cover;
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]);
  }
  return sum / (4 * weight || 1);
};

// How far the main color of a picture is from that of a match.
const colorOff = (d, { p }) => (d.ink && p.d.ink ? Math.hypot(...d.ink.map((v, i) => v - p.d.ink[i])) : 0);

export async function matchPieces(callouts, inventory, folder) {
  const cache = new Map();
  const get = (crop, sliced) => cache.get(crop) ?? cache.set(crop, describe(path.join(folder, crop), sliced)).get(crop);
  const list = await Promise.all(inventory.map(async (p) => ({ ...p, d: await get(p.crop) })));
  const wanted = await Promise.all(callouts.map((c) => get(c.crop, c.sliced)));
  const rank = (d, scale) => list.map((p) => {
    const size = scale ? Math.abs(Math.log(d.w / p.d.w / scale)) + Math.abs(Math.log(d.h / p.d.h / scale)) : Math.abs(Math.log((d.w / p.d.w) / (d.h / p.d.h)));
    return { p, score: difference(d.grid, p.d.grid) + 0.5 * Math.max(0, size - 2 / Math.min(d.w, d.h, 40)) };
  }).sort((a, b) => a.score - b.score);
  // First pass finds the usual enlargement from the best-looking matches.
  const ratios = wanted.map((d) => rank(d)[0]).map(({ p, score }, i) => ({ score, ratio: Math.sqrt((wanted[i].w * wanted[i].h) / (p.d.w * p.d.h)) }))
    .sort((a, b) => a.score - b.score).slice(0, Math.ceil(wanted.length / 2)).map((x) => x.ratio).sort((a, b) => a - b);
  const scale = ratios[Math.floor(ratios.length / 2)];
  const matches = wanted.map((d) => {
    const all = rank(d, scale);
    let [best, next, ...rest] = all;
    // The same shape in two similar colors looks nearly alike cell by cell. If the main color is off, take a close one where it is right.
    const off = (o) => colorOff(d, o);
    if (off(best) > 45) {
      const better = [next, ...rest].find((o) => o.score < best.score + 0.04 && o.p.d.ink && off(o) < 12);
      if (better) { next = best; best = better; }
    }
    return { element: best.p.element, score: best.score, next: next.p.element, margin: Math.abs(next.score - best.score), all };
  });
  // The parts list says how many there are of each piece. When one is used more often than that, the match that has
  // the closest alternative, among pieces that are still left over, was the wrong one.
  const used = new Map(), count = new Map(inventory.map((p) => [p.element, p.quantity]));
  matches.forEach((m, i) => used.set(m.element, (used.get(m.element) ?? 0) + callouts[i].quantity));
  for (const [element, quantity] of count) while ((used.get(element) ?? 0) > quantity) {
    const [change] = matches.flatMap((m, i) => {
      const other = m.element === element && m.all.find((o) => o.p.element !== element && (used.get(o.p.element) ?? 0) + callouts[i].quantity <= count.get(o.p.element));
      return other ? [{ m, i, other, by: other.score - m.score }] : [];
    }).sort((a, b) => a.by - b.by);
    if (!change || change.by > 0.1) { matches.filter((m) => m.element === element).forEach((m) => { m.over = true; }); break; }
    const { m, i, other } = change;
    used.set(element, used.get(element) - callouts[i].quantity);
    used.set(other.p.element, (used.get(other.p.element) ?? 0) + callouts[i].quantity);
    Object.assign(m, { element: other.p.element, score: other.score, next: element });
  }
  // Not sure of the color: the match is loose, its main color is off, and a piece that fits about as well has the right one. Against the fan files
  // of 184 sets this found 7 of the 8 pictures that were wrong but looked sure, and 143 of some 32,000 right ones.
  matches.forEach((m, i) => {
    const d = wanted[i], own = m.all.find((o) => o.p.element === m.element);
    m.color = m.score > 0.1 && colorOff(d, own) > 20 && m.all.some((o) => o.p.element !== m.element && o.score < m.score + 0.1 && o.p.d.ink && colorOff(d, o) < 12);
  });
  for (const m of matches) delete m.all;
  return { scale, matches };
}

// The booklets of a 3-in-1 set are for several models that are built from the same pieces, one at a time. Added up they call for clearly more than
// the parts list has, and then every model may use the whole list. builds: for each callout, the build it belongs to, in the order of the booklets.
// Builds that the list has enough for together stay together, as they may be parts of one model; that makes no difference to the matches.
export async function matchModels(callouts, inventory, folder, builds) {
  const total = (list) => list.reduce((n, p) => n + p.quantity, 0);
  if (total(callouts) <= 1.15 * total(inventory)) return matchPieces(callouts, inventory, folder);
  const count = new Map(inventory.map((p) => [p.element, p.quantity])), models = [], matches = [];
  const match = async (own) => (await matchPieces(own.map((i) => callouts[i]), inventory, folder)).matches;
  for (const own of Map.groupBy(callouts.keys(), (i) => builds[i]).values()) {
    const found = await match(own), used = new Map(), last = models.at(-1);
    own.forEach((i, k) => used.set(found[k].element, (used.get(found[k].element) ?? 0) + callouts[i].quantity));
    if (last && [...used].every(([element, n]) => n + (last.used.get(element) ?? 0) <= count.get(element))) {
      last.own.push(...own);
      for (const [element, n] of used) last.used.set(element, n + (last.used.get(element) ?? 0));
    } else models.push({ own: [...own], used });
  }
  for (const { own } of models) (await match(own)).forEach((m, k) => { matches[own[k]] = m; });
  return { matches, models: models.length };
}
