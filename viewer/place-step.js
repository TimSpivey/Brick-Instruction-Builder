// Works out where a step's new piece goes, and writes the step's LDraw model.
// It follows how Tim reads a step: see how each piece sits in the parts box (studs up), find the same
// features in the step picture, and from those work out how the piece was turned.
// One piece at a time, with as little trying as possible:
//   1. What is already built is laid over the page, at the angle and size of the step before.
//   2. The new piece starts as it lies in the parts list and is drawn once in each of its four quarter turns.
//   3. The booklet's red line runs along part of the new piece's edge. The turn and the stud where the piece's
//      edge lies under that line win. Only spots that fit the line about equally well are drawn on the model.
//      (Step 1 has no red line, so there the shape of the new color takes its place.)
// A step with a box of small numbered pictures is built there first (assembly.js), then attached as if it were one piece.
// If any of this does not fit the page, or with --thorough, every angle, turn and stud is tried instead.
// Step 1 starts from its first piece. Later steps start from the step before, and use the red line that the
// booklet draws around a new piece.
// Usage: node place-step.js <set> <booklet> <step> [--dry] [--replace] [--thorough] [--pictures <folder>]
// Limits for now: one new piece or one boxed assembly per step (two pieces in step 1, in different colors),
// studs up, joined by studs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { shape, place, combine, turned, draw, fit, project, work, DARK } from './ldraw-shape.js';
import { printed, label, edgeColour, shrink, lay, RED, UNSURE } from './page-labels.js';
import { pictures as findPictures } from './page-pictures.js';
import { body, joinSpots, near } from './joints.js';
import { buildAssembly } from './assembly.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [set, booklet, stepText, ...flags] = process.argv.slice(2);
const step = Number(stepText), dry = flags.includes('--dry');
const pictures = flags.includes('--pictures') ? flags[flags.indexOf('--pictures') + 1] : null;
if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/.test(booklet ?? '') || !step) { console.error('Usage: node place-step.js <set> <booklet.pdf> <step>'); process.exit(1); }
const json = (f, fallback) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback);
const data = path.join(ROOT, 'data', set);
const STEP_VIEW = [33, 35]; // the angle set 76467 draws its first steps from; a first guess for step 1
const PARTS_VIEW = [-35, 35]; // the angle parts lists and boxed assemblies are drawn from
const GOOD = 0.65;          // agreement below this means the quick way went wrong
const SURE = 0.75;          // agreement below this makes it worth checking whether the model was turned
const CLEAR = 0.03;         // a lead smaller than this is too close to call

// ---- What the scan (and Tim's corrections) say about this step ----
const scan = json(path.join(data, 'scan.json')).booklets.find((b) => b.booklet === booklet);
const fixed = json(path.join(data, 'pieces.json'), {}), parts = { ...json(path.join(data, 'parts.json')), ...fixed.parts };
const found = scan?.steps.find((s) => s.step === step);
if (!found) throw new Error('Unknown step');
const [region] = json(path.join(data, 'step-rectangles.json'), {})[`${booklet}/${step}`]?.regions ?? found.regions;
const inRegion = ([l, t, r, b]) => (l + r) / 2 > region.rect[0] && (l + r) / 2 < region.rect[2] && (t + b) / 2 > region.rect[1] && (t + b) / 2 < region.rect[3];
const callouts = scan.pieces.filter((p) => p.page === region.page && inRegion(p.rect));
const pieces = callouts.flatMap((c) => {
  const element = fixed.elements?.[c.picture] ?? c.element;
  if (!parts[element]) throw new Error(`No LDraw part for ${element}`);
  return Array(c.quantity).fill({ element, picture: c.picture, part: parts[element].part, colour: parts[element].colour });
});
if (step === 1 ? pieces.length !== 2 : !pieces.length) throw new Error(`Step ${step} has ${pieces.length} new pieces, which this cannot handle yet`);

// ---- What is already built: the step before, or the first piece ----
const stepFile = (n) => path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'), `step-${String(n).padStart(3, '0')}.ldr`);
const fresh = pieces.at(-1);
let built = [{ ...pieces[0], at: turned(0) }], before = null, measured = 0;
if (step > 1) {
  if (!fs.existsSync(stepFile(step - 1))) throw new Error(`Step ${step - 1} has no model yet`);
  const text = fs.readFileSync(stepFile(step - 1), 'utf8');
  // The file can hold small assemblies as models of their own. Their pieces are placed like all others, but remember where they came from.
  const [main, ...rest] = text.split(/^0 FILE .*\n/m).filter((t) => t.trim()), names = [...text.matchAll(/^0 FILE (.*?)\s*$/gm)].map((m) => m[1]);
  const inner = new Map(rest.map((t, i) => [names[i + 1], t]));
  const read = (t, from) => [...t.matchAll(/^1 (\d+) ((?:\S+ ){12})(\S+?)\s*$/gm)].flatMap(([, colour, numbers, file]) => {
    const at = numbers.trim().split(' ').map(Number);
    if (inner.has(file)) return read(inner.get(file), { name: file, at });
    const own = { part: file.replace(/\.dat$/, ''), colour: Number(colour) };
    return [from ? { ...own, at: combine(from.at, at), assembly: { ...from, own: at } } : { ...own, at }];
  });
  built = read(main);
  before = text.match(/^0 !PRINTED \S+ (\S+) (\S+) (\S+)/m)?.slice(1).map(Number); // around, up, points per unit
  measured = Number(text.match(/^0 !MEASURED (\S+)/m)?.[1] ?? 0); // how big the model was when that view was last measured
  for (const p of built) {
    p.element = Object.keys(parts).find((e) => parts[e].part === p.part && parts[e].colour === p.colour);
    if (!p.element) throw new Error(`${p.part} in color ${p.colour} is not in the parts list`);
    p.picture = `${p.element}.png`;
  }
}

// Share of pixels that agree, 1 = identical. A piece's label is its number, or its color where `colourOf` is given.
// With `partly`, the new piece is not drawn yet: pixels that show it say nothing, because it may hide the rest.
function compare(target, model, camera, partly = false, colourOf = [0, 1]) {
  const labels = draw(model, camera, target.w, target.h);
  let same = 0, all = 0;
  for (let i = 0; i < labels.length; i++) {
    const a = target.labels[i], b = labels[i] === DARK ? DARK : colourOf[labels[i]];
    if ((!a && !b) || a === RED || a === UNSURE) continue;
    if (partly && (target.hides[i] || (a === DARK && !b) || (line && !b))) continue;
    all++; if (a === b) same++;
  }
  return same / all;
}
// Nudges the camera until the drawing stops getting closer to the picture.
function tune(target, model, camera, steps, partly, colourOf, rounds = 7) {
  const rest = [partly, colourOf];
  camera = { ...camera };
  let score = compare(target, model, camera, ...rest);
  for (let round = 0; round < rounds; round++) {
    for (let again = true, n = 0; again && n < 10; n++) {
      again = false;
      for (const k of Object.keys(steps)) for (const d of [steps[k], -steps[k]]) {
        const next = { ...camera, [k]: k === 'scale' ? camera[k] * (1 + d) : camera[k] + d }, s = compare(target, model, next, ...rest);
        if (s > score) { score = s; camera = next; again = true; }
      }
    }
    steps = Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, v / 2]));
  }
  return { camera, score };
}

// ---- The colors the pieces are printed in ----
const palette = [], paletteOf = new Map(), pictureOf = new Map(); // LDraw color -> its label
for (const p of [...built, ...pieces]) {
  if (pictureOf.has(p.element)) continue;
  const image = await loadImage(path.join(data, 'pieces', p.picture));
  const context = createCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, image.width, image.height), back = edgeColour(pixels), ink = printed(pixels, back);
  if (!paletteOf.has(p.colour)) paletteOf.set(p.colour, palette.push(ink));
  pictureOf.set(p.element, { pixels, back, ink });
}

// ---- 1. The step picture ----
const SCALE = 4; // pixels per PDF point
const doc = await pdfjs.getDocument({ url: path.join(ROOT, 'booklets', set, booklet), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise;
const page = await doc.getPage(region.page), viewport = page.getViewport({ scale: SCALE });
const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
const [L, T, R, B] = region.rect.map((v) => Math.round(v * SCALE));
const pixels = canvas.getContext('2d').getImageData(L, T, R - L, B - T);

// A new piece, or a boxed assembly of several, is placed as one group of pieces.
let group = [{ ...fresh, at: turned(0) }], rect = null;
if (step > 1 && pieces.length > 1) {
  const height = page.getViewport({ scale: 1 }).height, holds = (a, b) => b !== a && b[0] > a[0] - 1 && b[1] > a[1] - 1 && b[2] < a[2] + 1 && b[3] < a[3] + 1;
  const big = (await findPictures(page, height, pdfjs.OPS)).images.filter((r) => inRegion(r) && (r[2] - r[0]) * (r[3] - r[1]) > 900);
  const similar = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 3);
  const single = big.filter((r, i) => !big.slice(0, i).some((o) => similar(o, r)));
  const centre = (c) => [(c.rect[0] + c.rect[2]) / 2, (c.rect[1] + c.rect[3]) / 2], over = (r, [x, y]) => x > r[0] && x < r[2] && y > r[1] && y < r[3];
  const partsBoxes = single.filter((r) => callouts.some((c) => over(r, centre(c)))), others = single.filter((r) => !partsBoxes.some((b) => b === r || holds(b, r)));
  const box = others.find((r) => others.filter((o) => holds(r, o)).length > 1);
  if (!box) throw new Error(`Step ${step} has ${pieces.length} new pieces and no box that shows how they go together`);
  const small = others.filter((r) => holds(box, r)).sort((a, b) => (Math.abs(a[3] - b[3]) > 60 && a[1] > b[3] ? 1 : b[1] > a[3] ? -1 : a[0] - b[0]));
  rect = others.filter((r) => r !== box && !small.includes(r)).sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))[0];
  const views = [PARTS_VIEW, before.slice(0, 2)].map(([around, up]) => ({ around, up, scale: before[2] * SCALE }));
  const crops = small.map((r) => {
    const [l, t, rr, bb] = r.map((v, k) => Math.round((k < 2 ? v - 2 : v + 2) * SCALE)), image = canvas.getContext('2d').getImageData(l, t, rr - l, bb - t);
    return label(image, edgeColour(image), palette, null, true, true);
  });
  const begun = performance.now(), drawn = work.drawings;
  group = buildAssembly(crops, pieces.map((p) => ({ ...p, label: paletteOf.get(p.colour) })), views);
  console.log(`Assembly of ${group.length} pieces built: ${work.drawings - drawn} drawings, ${Math.round(performance.now() - begun)} ms`);
  work.drawings = 0;
}
const colourOf = [0, ...built.map((p) => paletteOf.get(p.colour)), ...group.map((p) => paletteOf.get(p.colour))];
const freshLabels = new Set(group.map((p) => paletteOf.get(p.colour)));

// The model is drawn under the parts box, and is the largest thing there. Beside a boxed assembly it is its own picture.
const top = Math.max(...callouts.map((c) => c.rect[3])) * SCALE - T + 12 * SCALE;
const inside = rect ? (x, y) => x + L > (rect[0] - 2) * SCALE && x + L < (rect[2] + 2) * SCALE && y + T > (rect[1] - 2) * SCALE && y + T < (rect[3] + 2) * SCALE : (x, y) => y > top && x > 3 * SCALE;
const whole = label(pixels, edgeColour(pixels), palette, inside, step > 1);
const large = shrink(whole, 360), line = whole.labels.includes(RED);
if (step > 1 && !line) throw new Error('No red line around a new piece in this picture');
// Without a red line, the new piece may hide what is already built wherever its color shows.
const hides = (t) => { t.hides = t.labels.map((v) => (!line && freshLabels.has(v) ? 1 : 0)); return t; };
hides(large);

const started = performance.now(), partly = [true, colourOf];
const showing = (t) => { // the box in which what is built shows; the new piece may hide the rest
  const own = [t.w, t.h, 0, 0];
  t.labels.forEach((v, i) => { if (!v || v === DARK || v === RED || v === UNSURE || t.hides[i]) return; const x = i % t.w, y = Math.floor(i / t.w); own[0] = Math.min(own[0], x); own[1] = Math.min(own[1], y); own[2] = Math.max(own[2], x + 1); own[3] = Math.max(own[3], y + 1); });
  return own;
};
const apart = (x, y) => Math.abs(((x - y + 540) % 360) - 180);
const angles = ({ camera: c, score }) => `around ${c.around.toFixed(1)}, up ${c.up.toFixed(1)}, agreement ${score.toFixed(3)}`;

// ---- 2. Lay what is already built over the page ----
// Without perspective a move on the page changes nothing else, so one drawing can be slid into place.
function slide(target, model, camera) {
  const reach = 48, W = target.w + 2 * reach, labels = draw(model, { ...camera, x: camera.x + reach, y: camera.y + reach }, W, target.h + 2 * reach);
  const at = (dx, dy, every) => {
    let same = 0, all = 0;
    for (let y = 0; y < target.h; y += every) for (let x = 0; x < target.w; x += every) {
      const i = y * target.w + x, a = target.labels[i], l = labels[(y - dy + reach) * W + x - dx + reach], b = l === DARK ? DARK : colourOf[l];
      if ((!a && !b) || a === RED || target.hides[i] || (a === DARK && !b)) continue;
      all++; if (a === b) same++;
    }
    return all ? same / all : 0;
  };
  let best = { score: -1, dx: 0, dy: 0 };
  const look = (cx, cy, range, by, every) => {
    best = { ...best, score: -1 };
    for (let dy = Math.max(-reach, cy - range); dy <= Math.min(reach, cy + range); dy += by) for (let dx = Math.max(-reach, cx - range); dx <= Math.min(reach, cx + range); dx += by) {
      const score = at(dx, dy, every);
      if (score > best.score) best = { score, dx, dy };
    }
  };
  look(0, 0, reach, 4, 4);
  look(best.dx, best.dy, 4, 1, 2);
  look(best.dx, best.dy, 1, 1, 1);
  return { camera: { ...camera, x: camera.x + best.dx, y: camera.y + best.dy }, score: best.score };
}
function quickView() {
  const own = showing(large);
  if (before) {
    // Same angle and size as the step before, so only the place on the page is open.
    const [around, up, perUnit] = before, scale = perUnit * SCALE * large.f;
    let best = lay(large, built, { around, up, scale }, colourOf, freshLabels);
    if (best.score >= SURE) return best;
    // Between steps the model is sometimes turned, nearly always by quarter turns.
    const straight = best.score;
    for (const by of [180, 90, 270]) { const s = lay(large, built, { around: around + by, up, scale }, colourOf, freshLabels); if (s.score > best.score) best = s; }
    best.camera.around = ((best.camera.around + 540) % 360) - 180;
    if (best.score > straight) console.log(`The model was turned: ${apart(best.camera.around, around)} degrees fits ${best.score.toFixed(3)}, not turned ${straight.toFixed(3)}`);
    if (best.score >= GOOD) return best;
    console.log(`The angle of the step before only agrees ${best.score.toFixed(3)}, so looking from every side`);
    for (let by = 15; by < 360; by += 15) { const s = lay(large, built, { around: around + by, up, scale }, colourOf, freshLabels); if (s.score > best.score) best = s; }
    for (const by of [6, 3, 1.5]) for (const d of [-by, by]) { const s = lay(large, built, { ...best.camera, around: best.camera.around + d }, colourOf, freshLabels); if (s.score > best.score) best = s; }
    best.camera.around = ((best.camera.around + 540) % 360) - 180;
    return best;
  }
  // Step 1: the four quarter turns, in a few sizes. This view serves all later steps, so it is worth fine-tuning.
  let best = { score: -1 };
  for (let q = 0; q < 4; q++) for (const zoom of [1, 1.07, 1.14]) {
    const start = fit(built, { around: STEP_VIEW[0] + 90 * q, up: STEP_VIEW[1] }, own), cx = (own[0] + own[2]) / 2, cy = (own[1] + own[3]) / 2;
    const found = slide(large, built, { ...start, scale: start.scale * zoom, x: cx + (start.x - cx) * zoom, y: cy + (start.y - cy) * zoom });
    if (found.score > best.score) best = found;
  }
  best.camera.around = ((best.camera.around + 540) % 360) - 180;
  return tune(large, built, best.camera, { around: 2, up: 2, scale: 0.02, x: 1, y: 1 }, ...partly);
}

// ---- 3. Turn the new piece, then read its place off the page ----
const parked = built.map((p) => body(p.part, p.at));
const turnedGroup = (q, move) => group.map((p) => ({ ...p, at: combine(turned(q, move), p.at) }));
// Every spot where the piece, turned q quarters, joins what is built. No drawing needed.
const spots = (q) => joinSpots(parked, turnedGroup(q).map((p) => body(p.part, p.at))).map((o) => ({ ...o, q, model: [...built, ...turnedGroup(q, o.move)] }));
// With a red line, how much of it follows the piece's edge counts as much as the colors.
const judge = (o, camera, colours = compare(large, o.model, camera, false, colourOf)) => {
  const follows = line ? follow(o, camera) : null;
  return { ...o, camera, colours, follows, score: follows === null ? colours : (colours + follows) / 2 };
};
const redDots = [];
large.labels.forEach((v, i) => { if (v === RED) redDots.push([i % large.w, Math.floor(i / large.w)]); });
// The share of the red line that lies along the piece's edge. Each turn is drawn once; every spot reuses it.
const edges = new Map();
function follow({ q, move }, camera) {
  const key = [q, camera.around, camera.up, camera.scale].join();
  if (!edges.has(key)) {
    const reach = Math.ceil(Math.max(...group.flatMap((p) => shape(p.part).triangles.flatMap((t) => t.v.map((v) => Math.hypot(...place(p.at, v)))))) * camera.scale) + 12, size = 2 * reach;
    const solid = draw(turnedGroup(q), { ...camera, x: reach, y: reach }, size, size).map((v) => (v ? 1 : 0));
    // The line is printed just outside the piece, about 1.4 points thick.
    const inner = thin(solid, size, 3), thick = Math.round(1.4 * SCALE * large.f), band = (out) => grow(solid, size, out).map((v, i) => (v && !inner[i] ? 1 : 0));
    edges.set(key, { reach, size, near: band(thick), wide: band(thick + 2) });
  }
  const { reach, size, near, wide } = edges.get(key), [mx, my] = project(move, camera);
  const ox = Math.round(camera.x + mx * camera.scale), oy = Math.round(camera.y + my * camera.scale);
  let sum = 0;
  for (const [x, y] of redDots) {
    const X = x - ox + reach, Y = y - oy + reach;
    if (X < 0 || Y < 0 || X >= size || Y >= size) continue;
    sum += (near[Y * size + X] + wide[Y * size + X]) / 2;
  }
  return sum / redDots.length;
}
function followLine(camera) {
  const all = [0, 1, 2, 3].flatMap(spots).map((o) => ({ ...o, follows: follow(o, camera) })).sort((x, y) => y.follows - x.follows);
  console.log(`Red line followed, best by quarter turn: ${[0, 1, 2, 3].map((q) => `${q}: ${(all.find((o) => o.q === q)?.follows ?? 0).toFixed(3)}`).join('  ')}`);
  return all.filter((o) => o.follows > all[0].follows - 0.1).slice(0, 12).map((o) => judge(o, camera)).sort((x, y) => y.score - x.score || x.q - y.q);
}
// The largest patch of marked pixels and its box. Hairlines are removed, then gaps as wide as a printed line closed.
const grow = (m, w, by) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (v || m[i - 1] || m[i + 1] || m[i - w] || m[i + w] ? 1 : 0)); return m; };
const thin = (m, w, by) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (v && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] ? 1 : 0)); return m; };
function patch(marks, w, h) {
  const core = thin(grow(thin(marks, w, 1), w, 3), w, 2), seen = new Uint8Array(w * h);
  let main = [];
  for (let s = 0; s < core.length; s++) {
    if (!core[s] || seen[s]) continue;
    const group = [s]; seen[s] = 1;
    for (let n = 0; n < group.length; n++) for (const j of [group[n] - 1, group[n] + 1, group[n] - w, group[n] + w]) if (core[j] && !seen[j]) { seen[j] = 1; group.push(j); }
    if (group.length > main.length) main = group;
  }
  const on = new Uint8Array(w * h), box = [w, h, 0, 0];
  for (const i of main) { const x = i % w, y = Math.floor(i / w); on[i] = 1; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); }
  return { on, box };
}
function quickPlace(camera) {
  // Only its color tells the new piece apart, so leave out its stud sides.
  const page = patch(large.hides, large.w, large.h);
  const size = Math.ceil(400 * camera.scale), turns = [];
  for (let q = 0; q < 4; q++) {
    const seen = patch(draw([{ part: fresh.part, at: turned(q) }], { ...camera, x: size / 2, y: size / 2 }, size, size).map((v) => (v && v !== DARK ? 1 : 0)), size, size);
    const dx = Math.round((page.box[0] + page.box[2] - seen.box[0] - seen.box[2]) / 2), dy = Math.round((page.box[1] + page.box[3] - seen.box[1] - seen.box[3]) / 2);
    let both = 0, either = 0;
    for (let y = Math.min(page.box[1], seen.box[1] + dy); y < Math.max(page.box[3], seen.box[3] + dy); y++) for (let x = Math.min(page.box[0], seen.box[0] + dx); x < Math.max(page.box[2], seen.box[2] + dx); x++) {
      const a = x >= 0 && y >= 0 && x < large.w && y < large.h && page.on[y * large.w + x], b = x >= dx && y >= dy && x - dx < size && y - dy < size && seen.on[(y - dy) * size + x - dx];
      if (a || b) either++;
      if (a && b) both++;
    }
    // How far the piece's own origin lies from the model's, in units on the page.
    turns.push({ q, outline: both / either, offset: [(size / 2 + dx - camera.x) / camera.scale, (size / 2 + dy - camera.y) / camera.scale] });
  }
  turns.sort((x, y) => y.outline - x.outline);
  console.log(`Outline by quarter turn: ${turns.map((t) => `${t.q}: ${t.outline.toFixed(3)}`).join('  ')}`);
  // One page position fits one spot at each height, so only a spot per height can remain.
  const [ax, ay] = project([1, 0, 0], camera), [bx, by] = project([0, 0, 1], camera), left = [];
  for (const t of turns.filter((t) => t.outline > turns[0].outline - 0.02)) for (const [y, list] of Map.groupBy(spots(t.q), (o) => o.move[1])) {
    const [hx, hy] = project([0, y, 0], camera), u = t.offset[0] - hx, v = t.offset[1] - hy, det = ax * by - ay * bx;
    const x = (u * by - v * bx) / det, z = (v * ax - u * ay) / det;
    const [nearest] = list.map((o) => ({ ...o, off: Math.hypot(o.move[0] - x, o.move[2] - z) })).sort((m, n) => m.off - n.off);
    console.log(`  turn ${t.q} at height ${-y}: page says (${x.toFixed(1)}, ${z.toFixed(1)}), nearest studs (${nearest.move[0]}, ${nearest.move[2]})`);
    if (nearest.off < 6) left.push(nearest); // studs are 20 apart
  }
  return left.map((o) => judge(o, camera)).sort((x, y) => y.score - x.score);
}

// ---- The slow way: every side, every turn, every stud ----
function thoroughView() {
  const small = hides(shrink(whole, 90)), own = showing(small);
  const enlarge = large.f / small.f, sides = [];
  // Steps are usually drawn from the same angle as the step before, so that one is tried as well.
  for (const [around, up] of [...(before ? [before.slice(0, 2)] : []), ...Array.from({ length: 24 }, (_, i) => [i * 15 - 180, 35])]) {
    const start = fit(built, { around, up }, own);
    let best = { score: -1 };
    for (const zoom of [0.95, 1.05, 1.15]) for (let dx = -12; dx <= 12; dx += 4) for (let dy = -12; dy <= 12; dy += 4) {
      const camera = { ...start, scale: start.scale * zoom, x: start.x + dx, y: start.y + dy }, score = compare(small, built, camera, ...partly);
      if (score > best.score) best = { score, camera };
    }
    const { camera, score } = tune(small, built, best.camera, { around: 6, up: 3, scale: 0.04, x: 2, y: 2 }, ...partly);
    sides.push({ camera: { ...camera, scale: camera.scale * enlarge, x: (camera.x - 4) * enlarge + 4, y: (camera.y - 4) * enlarge + 4 }, score });
  }
  // Only the most promising sides are worth a closer look, but never several that are nearly the same.
  const finalists = [];
  for (const s of sides.sort((x, y) => y.score - x.score)) if (finalists.length < 6 && finalists.every((f) => apart(f.camera.around, s.camera.around) > 5)) finalists.push(s);
  const seen = finalists.map((s) => tune(large, built, s.camera, { around: 3, up: 2, scale: 0.02, x: 2, y: 2 }, ...partly)).sort((x, y) => y.score - x.score);
  return seen[0];
}
const thoroughPlace = (camera) => [0, 1, 2, 3].flatMap(spots).map((o) => judge(o, camera)).sort((x, y) => y.score - x.score).slice(0, 8)
  .map((o) => judge(o, tune(large, o.model, camera, { around: 1, up: 1, scale: 0.01, x: 1, y: 1 }, false, colourOf).camera)).sort((x, y) => y.score - x.score);

let slow = flags.includes('--thorough'), view = slow ? null : quickView();
if (!view || view.score < GOOD) { if (view) console.log(`Quick view only agrees ${view.score.toFixed(3)}, so looking from every side`); view = thoroughView(); }
console.log(`Already built, alone: ${angles(view)}`);
const viewed = { drawings: work.drawings, time: performance.now() };
let options = slow ? [] : line ? followLine(view.camera) : quickPlace(view.camera);
if (!options.length || options[0].score < GOOD) { if (!slow) console.log('Quick placing does not fit the page, so trying every spot'); slow = true; options = thoroughPlace(view.camera); }
let best = options[0];
const tried = slow ? [0, 1, 2, 3].flatMap(spots).length : options.length;
console.log(`New piece: ${tried} placement${tried === 1 ? '' : 's'} compared with the page`);
options.slice(0, 4).forEach((o, i) => console.log(`  ${i + 1}. turn ${o.q} ${o.level} at ${o.move.join(',')}, over ${o.covers.length} studs: ${angles(o)}${o.follows === null ? '' : ` (colors ${o.colours.toFixed(3)}, red line ${o.follows.toFixed(3)})`}`));
// A small error in the angle or size only shows on a big model, so measure the view again once the model has grown.
const flat = best.model.flatMap((p) => shape(p.part).triangles.flatMap((t) => t.v.map((v) => project(place(p.at, v), best.camera))));
const span = (k) => flat.reduce((m, v) => Math.max(m, v[k]), -Infinity) - flat.reduce((m, v) => Math.min(m, v[k]), Infinity);
const extent = Math.round(Math.hypot(span(0), span(1))), placed = { drawings: work.drawings, time: performance.now() };
if (!slow && extent > 1.3 * measured) {
  best = judge(best, tune(large, best.model, best.camera, { scale: 0.005, around: 0.5, up: 0.5, x: 1, y: 1 }, false, colourOf, 4).camera);
  measured = extent;
  console.log(`View measured again: ${angles(best)}`);
}
const finished = performance.now();
const list = (studs) => studs.map((c) => `piece ${c.piece} (${c.at.join(', ')})`).join('  ') || 'none';
console.log(`Studs covered: ${list(best.covers)}\nStuds it is held by from above: ${list(best.holds)}`);
// A turned copy of a symmetric piece in the same place is the same placement, not a rival.
const studsOf = (o) => turnedGroup(o.q, o.move).flatMap((p) => body(p.part, p.at).studs);
const same = (o) => o.y === best.y && studsOf(o).every((s) => studsOf(best).some((t) => near(s, t))) && Math.abs(o.score - options[0].score) < 0.005;
const rival = options.slice(1).find((o) => !same(o));
if (rival) console.log(`Next best: ${rival.score.toFixed(3)}${options[0].score - rival.score < CLEAR ? '  TOO CLOSE TO CALL' : ''}`);
console.log(`Cost: view ${viewed.drawings} drawings, ${Math.round(viewed.time - started)} ms; new piece ${placed.drawings - viewed.drawings} drawings, ${Math.round(placed.time - viewed.time)} ms; measuring the view ${work.drawings - placed.drawings} drawings, ${Math.round(finished - placed.time)} ms`);

if (pictures) {
  const { w, h } = large, sheet = createCanvas(w * 3, h), c = sheet.getContext('2d');
  const byColour = (labels) => labels.map((v) => (v === DARK ? DARK : colourOf[v]));
  [large.labels, byColour(draw(built, view.camera, w, h)), byColour(draw(best.model, best.camera, w, h))].forEach((labels, n) => {
    const im = c.createImageData(w, h);
    labels.forEach((v, i) => im.data.set([...(v === 0 ? [235, 235, 235] : v === DARK ? [0, 0, 0] : v === RED ? [220, 0, 0] : v === UNSURE ? [255, 255, 255] : palette[v - 1]), 255], i * 4));
    c.putImageData(im, w * n, 0);
  });
  fs.writeFileSync(path.join(pictures, 'compare.png'), sheet.toBuffer('image/png'));
}
if (!dry) {
  const file = stepFile(step);
  if (fs.existsSync(file) && !flags.includes('--replace')) throw new Error(`${file} exists; add --replace to overwrite it`);
  // Where the drawing sits on the page, in PDF points, so the viewer can lay the two over each other.
  const c = best.camera, perPoint = SCALE * large.f;
  const x = ((c.x - 4) / large.f + large.from[0] + L) / SCALE, y = ((c.y - 4) / large.f + large.from[1] + T) / SCALE;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const row = (p, at) => `1 ${p.colour} ${at.map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' ')} ${p.part}.dat`;
  // An assembly is a model of its own, and takes one line in the step. "0 STEP" after each piece keeps the order they were placed in.
  const name = `step-${String(step).padStart(3, '0')}-assembly.ldr`, from = { name, at: turned(best.q, best.move) };
  const all = [...built, ...(group.length > 1 ? group.map((p) => ({ ...p, assembly: { ...from, own: p.at } })) : [{ ...fresh, at: best.model.at(-1).at }])];
  const inner = Map.groupBy(all.filter((p) => p.assembly), (p) => p.assembly.name), used = new Set(), rows = [];
  for (const p of all) {
    if (!p.assembly) rows.push(row(p, p.at), '0 STEP');
    else if (!used.has(p.assembly.name)) { used.add(p.assembly.name); rows.push(`1 16 ${p.assembly.at.join(' ')} ${p.assembly.name}`, '0 STEP'); }
  }
  fs.writeFileSync(file, [...(inner.size ? [`0 FILE ${path.basename(file)}`] : []), `0 Step ${step} of ${booklet}`, `0 Name: ${path.basename(file)}`,
    `0 // Placed by place-step.js: agreement ${best.score.toFixed(3)}, ${rival ? `next best ${rival.score.toFixed(3)}` : 'the only spot that fits'}`,
    '0 // !PRINTED page, degrees around and up, points per LDraw unit, x and y of the origin on the page',
    `0 !PRINTED ${region.page} ${c.around.toFixed(2)} ${c.up.toFixed(2)} ${(c.scale / perPoint).toFixed(5)} ${x.toFixed(2)} ${y.toFixed(2)}`, `0 !MEASURED ${measured}`,
    ...rows, ...[...inner].flatMap(([file, list]) => [`0 FILE ${file}`, `0 Assembly from ${file.replace(/^step-0*(\d+)-.*/, 'step $1')} of ${booklet}`, `0 Name: ${file}`, ...list.flatMap((p) => [row(p, p.assembly.own), '0 STEP'])]), ''].join('\n'));
  console.log(`Wrote ${path.relative(ROOT, file)}`);
}
process.exit(0);
