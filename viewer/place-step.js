// Works out where a step's new pieces go, and writes the step's LDraw model.
// It follows how Tim reads a step: see how each piece sits in the parts box (studs up), find the same
// features in the step picture, and from those work out how the piece was turned.
//   1. What is already built is laid over the page, at the angle and size of the step before, and settled on the printed lines.
//   2. Each new piece starts as it lies in the parts list. place-units.js slides it over the page in its four quarter turns.
//   3. closeup.js then compares the lines of each new piece with the page, to see which way round it stands.
// Step 1 has no red line, so there the shape of the new color tells where the second piece goes.
// A step with a box of small pictures is built there first (assembly.js), then attached as if it were one piece.
// --trial places a step as if its booklet had no outline around new pieces, compares that with the step's saved model, and writes nothing.
// Usage: node place-step.js <set> <booklet> <step> [--trial] [--dry] [--compare] [--replace] [--accept] [--check [--all]] [--thorough] [--pictures <folder>]
// --paint <file>: what the user painted over in the viewer (paint.js) counts as the red line around the new pieces. With --keep-line it only helps to choose between the answers. paint-step.js runs both, with --into <folder> to write there.
// --answer <file>: writes nothing but the answer, for practice.js. It looks at nothing that was placed by hand in this step.
// --compare, with --dry, compares the answer with the step's saved model.
// --accept writes a doubtful answer, --check only looks again at a step that has been written.
// Limits for now: studs up, joined by studs, and at most one box per step.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { shape, place, combine, inverse, turned, draw, layer, partLines, fit, project, middle, work, DARK } from './ldraw-shape.js';
import { printed, label, edgeColour, shrink, lay, RED, UNSURE, redPieces, redGlass, fillClear, unring, isRed, turnSigns, redFaces, paintedArrows, fillWhite, fillStickers, redArrows, arrowHeads } from './page-labels.js';
import { paintedOver, readPaint, ringed, snapped } from './paint.js';
import { learned, lessonsLearned, refused, sureness } from './judge.js';
import { openPage, pictures as findPictures } from './page-pictures.js';
import { movedAlong } from './same-view.js';
import { pagesOf, signsBy, smallPictures } from './find-substeps.js';
import { smallLists } from './step-list.js';
import { body, joinSpots, joinSpotsOn, framesOf, offStuds, useHalves } from './joints.js';
import { tilted as swungGlass, windowOf } from './windows.js';
import { buildAssembly, swingDoor, windowIn } from './assembly.js';
import { placeUnits, moved, landing } from './place-units.js';
import { hingeOf, isTop, swing, sideways, ontoHinges, hung } from './hinges.js';
import { takeLifted, recogniseLifted, seat } from './lifted.js';
import { isShaft, axes, axleFrames, onAxle, slides } from './axles.js';
import { slideIn } from './slide-in.js';
import { restOn } from './rest-on.js';
import { hangOn, redFit } from './hang.js';
import { halves, posed, swingOnPage } from './hinge-pose.js';
import { stalk, plant, freePegs, plantPulled } from './stalk.js';
import { onThePole, dressed, raise } from './pole.js';
import { atHandle, clipBars, clipsIn, inClip } from './clip.js';
import { grips } from './grips.js';
import { overlap } from './overlaps.js';
import { isChain, hangChain } from './chain.js';
import { swivelOn } from './swivel.js';
import { freeTips, pinSpots, pin, pinned, long, threadSpots, outOfLine } from './pins.js';
import { foldsOn, tiltsOn } from './fold.js';
import { stampOf } from './report.js';
import { handStart, imageFile, imageName, readSubsteps, writeSubsteps } from './substeps.js';
import { isFirst, numberOf } from './public/step-name.js';
import { closeup, settle, turnsOnTheSpot } from './closeup.js';
import { wheelsFor } from './wheels.js';
import { ghostAbove } from './ghost.js';
import { submodelsOf } from './submodels.js';
import { arrowsFrom, calloutArrows } from './callout-arrows.js';
import { rankModels, findView, evidence, placeOnPage, solid, pictured, facing, boxSteps, boxesInBox, boxFit, startOnPage, explains, nearestLines, halfOf } from './page-match.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [set, booklet, stepText, ...flags] = process.argv.slice(2);
const step = Number(stepText), opening = isFirst(step), dry = flags.includes('--dry') || flags.includes('--trial') || flags.includes('--answer'), check = flags.includes('--check'), viewing = flags.includes('--view'), partsOnly = flags.includes('--parts'); // viewing: only how the model stands on the page
const pictures = flags.includes('--pictures') ? flags[flags.indexOf('--pictures') + 1] : null;
if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/.test(booklet ?? '') || !step) { console.error('Usage: node place-step.js <set> <booklet.pdf> <step>'); process.exit(1); }
const json = (f, fallback) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback);
const data = path.join(ROOT, 'data', set);
const STEP_VIEW = [33, 35]; // the angle set 76467 draws its first steps from; a first guess for step 1
const PARTS_VIEW = [-35, 35]; // the angle parts lists and boxed assemblies are drawn from
const GOOD = 0.65;          // agreement below this means the quick way went wrong
const SURE = 0.68;          // agreement below this makes it worth checking whether the model was turned
const CLEAR = 0.03;         // a lead smaller than this is too close to call

// ---- What the scan (and Tim's corrections) say about this step ----
const scan = json(path.join(data, 'scan.json')).booklets.find((b) => b.booklet === booklet);
const fixed = json(path.join(data, 'pieces.json'), {}), parts = { ...json(path.join(data, 'parts.json')), ...fixed.parts };
const found = scan?.steps.find((s) => s.step === step);
if (!found) throw new Error('Unknown step');
const regions = json(path.join(data, 'step-rectangles.json'), {})[`${booklet}/${step}`]?.regions ?? found.regions;
let tiled = false; // the picture of the model comes in tiles
const overPages = new Set(regions.map((r) => r.page)).size > 1; // it builds a part on the first page and shows it on the model on the next, so nothing of its own starts here
let [region] = regions;
const given = flags.includes('--base') && Number(flags[flags.indexOf('--base') + 1]) === step; // the whole model of this step is there already, as after placing it by hand
const readSmall = smallLists(set)?.[booklet]?.[step] ?? [], framedSmall = json(path.join(data, 'step-fixes.json'), {})[booklet]?.small?.[step]; // the small pictures as they were read from the page, and as the user framed them in the steps list
const ownSmall = framedSmall ?? (readSmall.some((o) => Number.isInteger(o.n)) && readSmall.every((o) => o.rect) ? readSmall.filter((o) => Number.isInteger(o.n)) : null);
// The steps list tells which boxes are small pictures. One that is none shows a piece by itself.
const listed = smallLists(set)?.[booklet]?.[step] ?? framedSmall ?? [], holding = ([l, t, r, b], [L, T, R, B]) => (L + R) / 2 > l && (L + R) / 2 < r && (T + B) / 2 > t && (T + B) / 2 < b;
const onePiece = (n, box) => (framedSmall ? !listed.some((o) => o.page === n && o.rect && holding(box, o.rect)) : (pagesOf(set)?.[booklet]?.[n - 1]?.single ?? []).some((r) => holding(box, r) && holding(r, box)));
for (const o of ownSmall ?? []) if (typeof o.n === 'string') o.box ??= o.rect.map((v, k) => (k < 2 ? v - 6 : v + 6)); // one with a letter is a box by itself
// On a step of one page they belong to a box. Without one around them, what holds them all counts as that.
if (ownSmall && regions.length === 1 && ownSmall.some((o) => !o.box)) { const bare = ownSmall.filter((o) => !o.box), all = [0, 1, 2, 3].map((k) => (k < 2 ? Math.min(...bare.map((o) => o.rect[k])) - 6 : Math.max(...bare.map((o) => o.rect[k])) + 6)); for (const o of bare) o.box = all; }
const inRegion = ([l, t, r, b]) => (l + r) / 2 > region.rect[0] && (l + r) / 2 < region.rect[2] && (t + b) / 2 > region.rect[1] && (t + b) / 2 < region.rect[3];
let callouts = scan.pieces.filter((p) => p.page === region.page && inRegion(p.rect));
// --without <element,element>: goes on without pieces that the parts library does not have, or that hang from those.
const without = flags.includes('--without') ? flags[flags.indexOf('--without') + 1].split(',') : [];
// Pieces that the user leaves out on purpose, one for each time they are listed: from Place by hand, or for practice with --left <element,element>.
const leaves = flags.includes('--left') ? flags[flags.indexOf('--left') + 1].split(',') : flags.includes('--blind') || flags.includes('--answer') ? [] : readSubsteps(ROOT, set, booklet, step)?.left ?? [];
let pieces = callouts.flatMap((c) => {
  const element = fixed.elements?.[c.picture] ?? c.element;
  if (without.includes(element)) return [];
  if (!parts[element]) throw new Error(`No LDraw part for ${element}`);
  return Array(c.quantity).fill({ element, picture: c.picture, part: parts[element].part, colour: parts[element].colour });
});
for (const e of leaves) { const k = pieces.findIndex((p) => p.element === e); if (k >= 0) { pieces.splice(k, 1); without.push(e); console.log(`Left out by hand: ${e} (${parts[e]?.number ?? 'unknown'})`); } }
if (partsOnly && (opening || !pieces.length || pieces.some((p) => !p.part))) { console.log('No small parts in this step'); process.exit(0); }
const tooMany = () => { if (opening && !given && (pieces.length < 1 || pieces.length > 2)) throw new Error(`Step ${step} has ${pieces.length} new pieces, which this cannot handle yet`); };

// A booklet's first step starts from its larger piece, whatever the order of the parts list (booklet 2 lists a round plate before its plate).
if (opening && pieces.length === 2) { const size = (p) => { const v = shape(p.part).triangles.flatMap((t) => t.v); return [0, 2].reduce((area, k) => area * (Math.max(...v.map((c) => c[k])) - Math.min(...v.map((c) => c[k]))), 1); }; if (size(pieces[1]) > size(pieces[0]) * 1.5) pieces.reverse(); }

// ---- What is already built: the step before, or the first piece ----
// --on <folder>: a model of a step in that folder counts instead of the saved one. settle.js tries steps on top of an answer that way.
const trying = flags.includes('--on') ? path.resolve(flags[flags.indexOf('--on') + 1]) : null, many = flags.includes('--many'); // --many: a long list of likely places
const stepFile = (n) => { const name = `step-${String(n).padStart(3, '0')}.ldr`; return trying && fs.existsSync(path.join(trying, name)) ? path.join(trying, name) : path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'), name); };
// Pieces in a model, with those of its assemblies counted one by one.
const countPieces = (file) => { const [first, ...rest] = fs.readFileSync(file, 'utf8').split(/^(?=0 FILE )/m), count = (t) => [...t.matchAll(/^1 .* (\S+)$/gm)].reduce((n, [, f]) => n + (f.endsWith('.dat') ? 1 : count(rest.find((r) => r.startsWith(`0 FILE ${f}`)))), 0); return count(first); };
const fresh = pieces.at(-1);
let apart0Before = null, joins = null; // the pieces of a finished model that this step joins to the one that waits
const stuck = new Set(); // elements that get a sticker, so their color on the page says little
let folds = [], tilts = [], begins = false, threaded = false, apart0 = []; // steps whose models wait to be joined later, while something else is built apart from them
let built = [{ ...pieces[0], at: turned(0) }], before = null, printedAt = null, wasOver = false, wasRoll;
const load = (file) => {
  if (!fs.existsSync(file)) throw new Error(`${path.basename(file)} does not exist yet`);
  const text = fs.readFileSync(file, 'utf8');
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
  apart0 = text.match(/^0 !APART (.*)$/m)?.[1].trim().split(' ').map(Number) ?? [];
  for (const e of text.match(/^0 !STICKERS (.*)$/m)?.[1].trim().split(' ') ?? []) stuck.add(e);
  printedAt = text.match(/^0 !PRINTED \S+ \S+ \S+ \S+ (\S+) (\S+)(?: (\S+))?/m)?.slice(1).map((v) => Number(v ?? 0));
  before = text.match(/^0 !PRINTED \S+ (\S+) (\S+) (\S+)/m)?.slice(1).map(Number); // around, up, points per unit
  wasOver = /^0 !PRINTED .* over\b/m.test(text); // seen from below
  wasRoll = text.match(/^0 !PRINTED .* roll (\S+)/m)?.[1]; // leaning on the page
  before.push(printedAt[2]); // and how flat the picture is
  for (const p of built) {
    p.element = Object.keys(parts).find((e) => parts[e].part === p.part && parts[e].colour === p.colour)
      ?? Object.keys(parts).find((e) => parts[e].colour === p.colour && parts[e].part === halfOf(p.part)) // half of a hinge that stands open
      ?? Object.keys(parts).find((e) => parts[e].colour === p.colour && isChain(parts[e].part) && partLines(parts[e].part).some((l) => l.file === `${p.part}.dat`)); // a link of a chain
    if (!p.element) throw new Error(`${p.part} in color ${p.colour} is not in the parts list`);
    p.picture = `${p.element}.png`;
  }
};
// --base <step> --view <file>: only finds how that step's model stands on this step's page, and writes it down (used to look ahead).
const option = (name) => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : null), viewFile = option('--view');
// Where a model of its own starts, nothing of the step before is needed but the direction it is seen from. So when that step has no model yet, the last one that has will do.
const anyModel = () => { const all = path.join(ROOT, 'models', set); return fs.readdirSync(all, { recursive: true }).filter((f) => /step-\d+\.ldr$/.test(f)).sort().map((f) => path.join(all, f))[0]; };
// The small parts of a step need nothing of the model. Boxes are drawn from the angle of the parts list or about that of the model, a quarter turn
// more or less, and booklets draw everything as large.
function nearView() {
  const near = option('--blind') !== null || flags.includes('--blind') ? null : scan.steps.map((s) => s.step).filter((n) => Number.isInteger(n) && n < step && fs.existsSync(stepFile(n))).map(stepFile).at(-1);
  const seen = near && fs.readFileSync(near, 'utf8').match(/^0 !PRINTED \S+ (\S+) (\S+) (\S+)/m)?.slice(1).map(Number);
  return [...(seen ?? [PARTS_VIEW[0] + 70, PARTS_VIEW[1], 0.805]), 0];
}
const standIn = partsOnly ? null : !opening && !given && !check && !option('--base') && !fs.existsSync(stepFile(step - 1)) && submodelsOf(set, booklet).includes(step)
  ? scan.steps.map((s) => s.step).filter((n) => Number.isInteger(n) && n < step && fs.existsSync(stepFile(n))).map(stepFile).at(-1) ?? anyModel() : undefined;
if (standIn) console.log(`Step ${step - 1} has no model yet; the view is that of ${path.relative(path.join(ROOT, 'models', set), standIn)}`);
if (partsOnly) { built = []; before = nearView(); } else if (!opening || given) load(standIn ?? stepFile(check ? step : Number(option('--base') ?? step - 1)));
if (standIn) apart0 = [];
if (without.length && !pieces.length && !opening) {
  const rows = fs.readFileSync(stepFile(step - 1), 'utf8').replaceAll(`Step ${step - 1} of`, `Step ${step} of`).replaceAll(path.basename(stepFile(step - 1)), path.basename(stepFile(step)));
  if (!flags.includes('--dry')) fs.writeFileSync(stepFile(step), rows.replace(/^(?=1 )/m, without.map((e) => `0 // Left out: ${e} (${parts[e]?.number ?? 'unknown'})\n`).join('')));
  console.log(`Wrote ${path.relative(ROOT, stepFile(step))}: the same as step ${step - 1}, as all its pieces are left out`);
  process.exit(0);
}
if (!opening && !check && !given && !pieces.length) {
  if (!apart0.length) throw new Error(`Step ${step} has no new pieces, and no model waits to be joined`);
  joins = built.map(({ assembly, ...p }) => p);
  console.log(`No new pieces: the model of step ${step - 1} joins the one of step ${apart0.at(-1)}`);
  apart0Before = apart0.at(-1);
  load(stepFile(apart0Before));
  pieces = joins;
}

// Share of pixels that agree, 1 = identical. A piece's label is its color.
// With `partly`, the new piece is not drawn yet: pixels that show it say nothing, because it may hide the rest.
function compare(target, model, camera, partly = false) {
  const labels = draw(model, camera, target.w, target.h);
  let same = 0, all = 0;
  for (let i = 0; i < labels.length; i++) {
    const a = target.labels[i], b = labels[i] && labels[i] !== DARK ? model[labels[i] - 1].label : labels[i];
    if ((!a && !b) || a === RED || a === UNSURE) continue;
    if (partly && (target.hides[i] || (a === DARK && !b) || (line && !b))) continue;
    all++; if (a === b) same++;
  }
  return same / all;
}
// Nudges the camera until the drawing stops getting closer to the picture.
function tune(target, model, camera, steps, partly, rounds = 7) {
  camera = { ...camera };
  let score = compare(target, model, camera, partly);
  for (let round = 0; round < rounds; round++) {
    for (let again = true, n = 0; again && n < 10; n++) {
      again = false;
      for (const k of Object.keys(steps)) for (const d of [steps[k], -steps[k]]) {
        const next = { ...camera, [k]: k === 'scale' ? camera[k] * (1 + d) : camera[k] + d }, s = compare(target, model, next, partly);
        if (s > score) { score = s; camera = next; again = true; }
      }
    }
    steps = Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, v / 2]));
  }
  return { camera, score };
}

// ---- The colors the pieces are printed in ----
const library = fs.readFileSync(new URL('../ldraw/LDConfig.ldr', import.meta.url), 'utf8');
const vivid = (code) => { const hex = library.match(new RegExp(`^0 !COLOUR\\s+\\S+\\s+CODE\\s+${code}\\s+VALUE\\s+#(\\w{6})`, 'm'))?.[1], c = hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) : [0]; return Math.max(...c) - Math.min(...c) > 90; };
const palette = [], paletteOf = new Map(), pictureOf = new Map(); // LDraw color -> its label
for (const p of [...built, ...pieces]) {
  if (pictureOf.has(p.element)) continue;
  const image = await loadImage(path.join(data, 'pieces', p.picture));
  const context = createCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, image.width, image.height), back = edgeColour(pixels), plain = p.colour === 0 ? null : printed(pixels, back), ink = plain && vivid(p.colour) && Math.max(...plain) - Math.min(...plain) < 50 ? printed(pixels, back, true) ?? plain : plain; // black pieces look like the booklet's own dark lines
  if (!paletteOf.has(p.colour)) paletteOf.set(p.colour, ink ? palette.push(ink) : DARK);
  else if (ink && paletteOf.get(p.colour) !== DARK) {
    // A small piece can be mostly shadow. When two pieces of one color look very different, the one that shows its color over the larger area is right (step 163).
    const k = paletteOf.get(p.colour) - 1, area = (d, c) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.hypot(d[i] - c[0], d[i + 1] - c[1], d[i + 2] - c[2]) < 20) n++; return n; }, from = [...pictureOf.values()].find((o) => o.ink && String(o.ink) === String(palette[k]));
    if (from && Math.hypot(...ink.map((v, i) => v - palette[k][i])) > 60 && area(pixels.data, ink) > area(from.pixels.data, from.ink)) { console.log(`  Color of ${p.element}: ${ink.join(',')} instead of ${palette[k].join(',')}`); palette[k] = ink; }
  }
  pictureOf.set(p.element, { pixels, back, ink });
}

// --rank <file>: { count, options }. How well the options of an earlier step go with this page. The model is that step with its first option, which is taken off
// again here: it is only there for its colors. Writes the answer beside that file.
const rankFile = flags.includes('--rank') ? JSON.parse(fs.readFileSync(flags[flags.indexOf('--rank') + 1], 'utf8')) : null;
if (rankFile) built = built.slice(0, rankFile.count);
const redLabel = palette.findIndex(isRed) + 1; // 0: no red piece so far

// ---- 1. The step picture ----
const SCALE = 4; // pixels per PDF point
const doc = await pdfjs.getDocument({ url: path.join(ROOT, 'booklets', set, booklet), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise;
let page, canvas;
const open = async () => {
  page = await openPage(doc, region.page);
  const viewport = page.getViewport({ scale: SCALE });
  canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
};
await open();
// Not every booklet draws a line around the new pieces (60447 has red arrows only). Where a good part of its steps has no red at all, there is no such line.
const bare = flags.includes('--trial') || !await outlined();
let plain = !opening && bare;
if (!bare) tooMany();
const paint = opening || check || viewing ? null : readPaint(option('--paint'));
async function outlined() {
  const all = scan.steps.filter((s) => scan.pieces.some((p) => p.page === s.regions[0].page)), some = all.filter((_, i) => i % Math.ceil(all.length / 24) === 0);
  let none = 0;
  for (const { regions: [{ page: number, rect }] } of some) {
    const sheet = await openPage(doc, number), viewport = sheet.getViewport({ scale: 1.5 }), paper = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)), look = paper.getContext('2d');
    await sheet.render({ canvas: paper, canvasContext: look, viewport }).promise;
    const [l, t, r, b] = rect.map((v) => Math.round(v * 1.5)), { data: d } = look.getImageData(l, t, r - l, b - t);
    let red = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 140 && d[i + 1] < 90 && d[i + 2] < 95 && d[i] - Math.max(d[i + 1], d[i + 2]) > 70) red++;
    if (red < 60) none++;
  }
  if (none > 0.2 * some.length) console.log(`No outline around new pieces in this booklet: ${none} of ${some.length} steps looked at have no red`);
  return none <= 0.2 * some.length;
}
let framed = false;
if (joins) {
  // How it ends up can also stand at the left of the next page, in a red frame, before the next step begins there (step 24 of booklet 3).
  if (regions.length === 1) {
    const after = scan.steps.find((o) => o.step === step + 1)?.regions[0];
    if (after?.page === region.page + 1 && after.rect[0] > 100) {
      const own = region;
      region = { page: after.page, rect: [0, 0, after.rect[0], after.rect[3]] };
      await open();
      const [, , W, H] = region.rect.map((v) => Math.round(v * SCALE)), { data, width: w } = canvas.getContext('2d').getImageData(0, 0, W, H), red = (i) => data[i] > 170 && data[i + 1] < 50 && data[i + 2] < 60, sides = [];
      for (let x = 0; x < w; x++) { let run = 0, best = [0, 0]; for (let y = 0; y < H; y++) if (red((y * w + x) * 4)) { if (++run > best[0]) best = [run, y]; } else run = 0; if (best[0] > 0.5 * H) sides.push([x, best[1] - best[0], best[1]]); }
      if (sides.length && sides.at(-1)[0] - sides[0][0] > 0.4 * W) {
        const left = sides.filter((o) => o[0] < sides[0][0] + 5 * SCALE).at(-1), right = sides.find((o) => o[0] > sides.at(-1)[0] - 5 * SCALE);
        regions.push({ page: after.page, rect: [left[0] / SCALE + 2, left[1] / SCALE + 4, right[0] / SCALE - 2, left[2] / SCALE - 4] });
        framed = true;
        console.log(`  How it ends up is in a red frame on page ${after.page}`);
      }
      region = own;
      await open();
    }
  }
  // Two pictures side by side, with a line between them: first where it goes, then how it ends up (step 147).
  if (regions.length === 1) {
    const [l, t, r, b] = region.rect, line = (await findPictures(page, page.getViewport({ scale: 1 }).height, pdfjs.OPS)).lines.find((o) => o[2] - o[0] < 3 && o[3] - o[1] > 0.6 * (b - t) && o[0] > l + 0.25 * (r - l) && o[0] < r - 0.25 * (r - l));
    if (line) { regions.splice(0, 1, { ...region, rect: [l, t, line[0] - 2, b] }, { ...region, rect: [line[2] + 2, t, r, b] }); region = regions[0]; }
  }
  // Or the second picture has a red frame of its own (step 59 of booklet 2).
  if (regions.length === 1) {
    const [l, t, r, b] = region.rect, [L, T, R, B] = region.rect.map((v) => Math.round(v * SCALE)), { data, width: w } = canvas.getContext('2d').getImageData(L, T, Math.min(R, canvas.width) - L, Math.min(B, canvas.height) - T), h = data.length / 4 / w, sides = [];
    for (let x = 0; x < w; x++) { let run = 0, from = 0, best = [0, 0]; for (let y = 0; y <= h; y++) { const i = (y * w + x) * 4; if (y < h && data[i] > 170 && data[i + 1] < 50 && data[i + 2] < 60) { if (!run++) from = y; } else { if (run > best[0]) best = [run, from]; run = 0; } } if (best[0] > 0.5 * h) sides.push([x, best[1], best[1] + best[0]]); }
    const first = sides[0], last = sides.at(-1);
    if (first && last[0] - first[0] > 0.25 * w && first[0] > 0.25 * w) {
      const pt = (v, from) => from + v / SCALE;
      console.log(`  A second picture in a red frame, from ${pt(first[0], l).toFixed()} to ${pt(last[0], l).toFixed()}`);
      regions.splice(0, 1, { ...region, rect: [l, t, pt(first[0], l) - 2, b] }, { ...region, rect: [pt(sides.filter((o) => o[0] < first[0] + 5 * SCALE).at(-1)[0], l) + 2, pt(first[1], t) - 1, pt(sides.find((o) => o[0] > last[0] - 5 * SCALE)[0], l) - 2, pt(first[2], t) + 1] });
      region = regions[0];
    }
  }
  // It hangs on a pin and folds down; the second page shows it folded, and that is how it stays (step 135).
  if (regions.length > 1) folds = foldsOn(built, joins);
  if (folds.length) { region = regions[1]; console.log(`  ${folds.length} way${folds.length === 1 ? '' : 's'} to hang it on a pin and fold it onto a stud; the second page shows it folded`); }
  else if (regions.length > 1 && (tilts = tiltsOn(built, joins)).length) { region = regions[1]; console.log(`  ${tilts.length} places on a pin; the second picture shows how far it tilts`); }
  if (region !== regions[0]) await open();
}
// Small pictures in a booklet without outlines, picture by picture (boxSteps): drawn from the angle of the parts list, its mirror image, or the angle of the model.
const boxViews = () => [PARTS_VIEW, [-PARTS_VIEW[0], PARTS_VIEW[1]], ...([PARTS_VIEW[0], -PARTS_VIEW[0]].some((a) => Math.abs(a - before[0]) < 3 && Math.abs(PARTS_VIEW[1] - before[1]) < 3) ? [] : [before])].map(([around, up]) => ({ around, up, scale: before[2] * SCALE }));
const BOX_SURE = 0.75; // a small model that explains less of its last picture is only taken when nothing better is found
// The way of the outlined booklets is tried as well when that is not sure, and what explains the last picture best counts.
function surest(quick, crops, stages, other) {
  const mine = () => { stages.push(...quick.stages.map(({ n, pieces }) => ({ n, pieces: pieces.map(({ part, colour, element, at }) => ({ part, colour, element, at })) }))); return { built: quick.made, left: quick.left, score: quick.score, options: quick.options }; };
  if (quick?.score > BOX_SURE) return mine();
  const own = [];
  let found = null;
  try { found = other(own); } catch (error) { if (!(quick?.score > 0.6 && quick.made.length > 1)) { stages.push(...own); throw error; } console.log(`  ${error.message}`); }
  const score = found ? boxFit(crops.at(-1), found.built, boxViews()) : 0;
  if (found) console.log(`  Explains ${score.toFixed(3)} of its last picture, and picture by picture ${quick?.score.toFixed(3) ?? 'nothing'}`);
  if (found && !(quick?.score > score && quick.made.length > 1)) { stages.push(...own); return { ...found, score, options: quick?.options }; }
  return mine();
}
// A step can take a page of its own for numbered pictures of an assembly, and show on the next page where it goes (step 86).
// The small pictures of this step, one box after another. What each leads to is kept, also when a later one does not work out.
const smallOnes = [], keptOnes = flags.includes('--answer') && !many && !trying || flags.includes('--blind') ? null : readSubsteps(ROOT, set, booklet, step);
// What was kept before of a box: the one that was at the same place, as their order can be another one by now.
const keptBoxes = [...Map.groupBy(keptOnes?.pictures ?? [], (p) => p.box).values()], keptUsed = new Set();
const keptAt = (box, where) => keptBoxes.find((g) => !keptUsed.has(g) && (g[0].where && where ? g[0].where[0] === where[0] && g[0].where.length === where.length && (where.length === 1 || holding(where.slice(1), g[0].where.slice(1))) : g[0].box === box)) ?? null;
const keptFor = (box, where, count) => { const g = keptAt(box, where), all = { pictures: (g ?? []).map((p) => ({ ...p, box })) }; return g && (g.length === count || !g.some((p) => p.by === 'hand')) ? { g, all } : { g: null, all: { pictures: [] } }; };
function keepingEach(photos, pieces, build) {
  const box = new Set(smallOnes.map((p) => p.box)).size, first = smallOnes.length, stages = [], { g: mineKept, all: keptHere } = keptFor(box, photos[0]?.where, photos.length), start = handStart(keptHere, box, pieces);
  if (mineKept) keptUsed.add(mineKept);
  if (start) console.log(`Picture ${start.from} was placed by hand, so that stays`);
  photos.forEach((image, i) => smallOnes.push({ image: imageName(booklet, step, first + i), box, ...(image.where && { where: image.where }), ...(image.sticker && { sticker: image.sticker }), pieces: null }));
  let made;
  const plain = ({ part, colour, element, at }) => ({ part, colour, element, at });
  try { return made = build(start, stages); }
  catch (error) {
    // It was put together before, from another angle or by itself (see --parts).
    const kept = keptHere.pictures, last = kept.at(-1), whole = !start && kept.length === photos.length && last.pieces?.length > 1 && !last.nothing && handStart({ pictures: [{ ...last, by: 'hand' }] }, box, pieces);
    if (!whole) throw error;
    console.log(`  ${error.message}. It was put together before, so that is used`);
    kept.forEach((p, i) => { const { image, where, sticker } = smallOnes[first + i]; Object.assign(smallOnes[first + i], p, { image, ...(where && { where }), ...(sticker && { sticker }) }); });
    const left = [...pieces];
    for (const p of whole.built) left.splice(left.findIndex((o) => o.element === p.element), 1);
    return { built: whole.built, left };
  } finally {
    const own = smallOnes.slice(first), had = start ? keptHere.pictures : [];
    for (let i = 0; i < (start?.from ?? 0); i++) { const { image, where, sticker } = own[i]; Object.assign(own[i], had[i], { image, ...(where && { where }), ...(sticker && { sticker }) }); }
    for (const s of stages) Object.assign(own[s.n], { pieces: s.pieces, by: 'app', ...(s.nothing && { nothing: true }) });
    if (made && own.at(-1).by !== 'hand') Object.assign(own.at(-1), { pieces: made.built.map(plain), by: 'app', ...(made.score && { score: Math.round(made.score * 1000) / 1000 }), ...(made.options && { options: made.options.map((o) => o.made.map(plain)) }) }); // with what goes there without a picture of its own
    const missed = own.findIndex((p) => p.nothing);
    if (made?.left.length && missed >= 0) console.log(`Picture ${first + missed + 1} adds a piece, and none was found`);
    // Those of the boxes after it stay as they were, but for a box that is no small picture any more. What was placed by hand always stays.
    const later = keptBoxes.filter((g) => !keptUsed.has(g) && (g.some((p) => p.by === 'hand') || !(g[0].where?.length === 5 && onePiece(g[0].where[0], g[0].where.slice(1))) && !(g[0].where?.length === 1 && listed.length && !listed.some((o) => !o.box)))).flatMap((g, i) => g.map((p) => ({ ...p, box: box + 1 + i })));
    if (!dry && (photos.length > 1 || partsOnly || keptOnes)) {
      writeSubsteps(ROOT, set, booklet, step, { ...(keptOnes?.left?.length && { left: keptOnes.left }), pictures: [...smallOnes, ...later] });
      photos.forEach((image, i) => { const c = createCanvas(image.width, image.height); c.getContext('2d').putImageData(image, 0, 0); fs.writeFileSync(imageFile(ROOT, set, own[i].image), c.toBuffer('image/png')); });
    }
  }
}
// For --parts: what was built, for build-set.js.
function report(done, n) {
  console.log(`PARTS ${JSON.stringify({ boxes: n, pictures: smallOnes.length, built: done.map((u) => u.map(({ part, colour, element, at }) => ({ part, colour, element, at }))) })}`);
  process.exit(0);
}
// The signs beside small pictures. A sticker's sign, and the line from it, are wiped where they lie in the picture itself.
const signsAt = async (shown, box = null) => { const { signs, frames } = await findPictures(page, page.getViewport({ scale: 1 }).height, pdfjs.OPS), height = page.getViewport({ scale: 1 }).height; return signsBy(signs, (await page.getTextContent()).items.map((t) => ({ s: t.str.trim(), size: t.height, x: t.transform[4], y: height - t.transform[5] })), shown.map((rect) => ({ rect, box })), frames); };
function wipeSign(image, [l, t, r, b], [x0, y0]) {
  const { data, width: w, height: h } = image, bare = edgeColour(image), at = (x, y) => (y * w + x) * 4, is = (x, y) => [0, 1, 2].every((k) => Math.abs(data[at(x, y) + k] - bare[k]) < 24), clear = (x, y) => data.set(bare, at(x, y));
  const box = [l, t, r, b].map((v, k) => Math.round(v * SCALE) - (k % 2 ? y0 : x0) + (k < 2 ? -3 : 3)), from = Math.max(0, box[0]), to = Math.min(w, box[2]);
  if (box[3] <= 0 || box[1] >= h || from >= to) return;
  for (let y = Math.max(0, box[1]); y < Math.min(h, box[3]); y++) for (let x = from; x < to; x++) clear(x, y);
  // The line goes down from the sign, up to where something else begins.
  for (let y = Math.max(0, box[3]); y < h; y++) {
    const dots = []; for (let x = from; x < to; x++) if (!is(x, y)) dots.push(x);
    if (!dots.length || dots.at(-1) - dots[0] > 2 * SCALE) break;
    for (const x of dots) clear(x, y);
  }
}
let windowed = false; // a window was put together with its glass
let doorway = null; // how the door of an assembly hangs, when it has one
let benched = null, twice = 1, wheels = null;
if (!opening && !joins && regions.length > 1) {
  const height = page.getViewport({ scale: 1 }).height;
  const numbered = async () => {
    if (ownSmall) { const mine = ownSmall.filter((o) => o.page === region.page && !o.box); return { numbers: mine.map((o) => [o.n, [o.rect[0], o.rect[1]]]), shown: mine.map((o) => o.rect) }; }
    const images = (await findPictures(page, height, pdfjs.OPS)).images.filter((r) => inRegion(r) && (r[2] - r[0]) * (r[3] - r[1]) > 900);
    const numbers = [...new Map((await page.getTextContent()).items.filter((t) => /^\d$/.test(t.str.trim()) && t.height > 18).map((t) => [Number(t.str), [t.transform[4], height - t.transform[5]]])).entries()].sort((a, b) => a[0] - b[0]);
    // Each number stands to the left of its picture. A glow around the last one is a larger picture that reaches back past the number.
    const shown = numbers.map(([, [x, y]]) => [x + 5, x - 5].map((from) => images.filter((r) => r[0] > from && r[1] < y + 15 && r[3] > y - 20).sort((a, b) => a[0] - b[0])[0]).find(Boolean)); // it can also begin right under its number (step 27 of booklet 4)
    // Two numbers with one picture: one of them has its own well to the left of it or further down (steps 62 and 63 of build 2 of booklet 1 of 60494). All together tell which.
    if (new Set(shown).size < shown.length) {
      const texts = (await page.getTextContent()).items.map((t) => ({ s: t.str.trim(), size: t.height, x: t.transform[4], y: height - t.transform[5] })), own = smallPictures(texts, await findPictures(page, height, pdfjs.OPS), page.getViewport({ scale: 1 }).width, height).filter((o) => !o.box);
      const each = numbers.map(([n]) => own.find((o) => o.n === n)?.rect);
      if (each.every(Boolean)) return { numbers, shown: each };
    }
    return { numbers, shown };
  };
  const cut = async (shown) => {
    const signs = await signsAt(shown);
    return shown.map((r, i) => {
      const [l, t, rr, bb] = r.map((v, k) => Math.round((k < 2 ? v - 2 : v + 2) * SCALE)), image = canvas.getContext('2d').getImageData(l, t, rr - l, bb - t), own = signs[i];
      image.where = [region.page];
      if (own?.sticker) { image.sticker = own.sticker; wipeSign(image, own.rect, [l, t]); }
      if (own?.turned) image.turned = true;
      return image;
    });
  };
  const { numbers, shown } = await numbered();
  if ((numbers.length > 1 || numbers.length && regions.length > 2) && numbers.every(([n], i) => n === i + 1) && shown.every(Boolean)) {
    if (!check && !viewing) benched = await cut(shown);
    region = regions[1]; callouts = [];
    await open();
    // The numbers can fill that page as well, and then the model is on the one after it (step 21 of booklet 4).
    for (let k = 2, count = numbers.length; k < regions.length; k++) {
      const next = await numbered();
      if (!next.numbers.length || !next.shown.every(Boolean) || !next.numbers.every(([n], i) => n === count + i + 1)) break;
      if (benched) benched.push(...await cut(next.shown));
      count += next.numbers.length;
      console.log(`The pictures go on to ${count} on page ${region.page}`);
      region = regions[k];
      await open();
    }
    // The numbers can go on there, left of a line, and "2x" says how often it is built (step 16 of booklet 3).
    const more = await numbered(), { lines } = await findPictures(page, height, pdfjs.OPS), all = (more.shown.length > 1 || more.numbers.length === 1 && listed.some((o) => o.page === region.page && !o.box && o.n === more.numbers[0][0])) && more.shown.every(Boolean), beside = lines.find((o) => o[2] - o[0] < 3 && o[3] - o[1] > 0.6 * height && all && more.shown.every((r) => r[2] < o[0]));
    // Or above a line across the page (step 34 of booklet 4).
    const across = !beside && lines.find((o) => o[3] - o[1] < 3 && o[2] - o[0] > 0.6 * page.getViewport({ scale: 1 }).width && all && more.shown.every((r) => r[3] < o[1])), line = beside ?? across;
    if (line && more.numbers.every(([n], i) => n === numbers.length + i + 1)) {
      if (benched) {
        // A sign to turn the model belongs to the picture it is nearest to, and is no part of it.
        const all = canvas.getContext('2d').getImageData(0, 0, beside ? Math.round(line[0] * SCALE) : canvas.width, beside ? canvas.height : Math.round(line[1] * SCALE)), images = await cut(more.shown);
        for (const [l, t, r, b] of turnSigns(all, SCALE)) {
          const far = more.shown.map(([x, y, X, Y], i) => ({ i, far: Math.hypot(Math.max(0, x * SCALE - r, l - X * SCALE), Math.max(0, y * SCALE - b, t - Y * SCALE)) })).sort((a, c) => a.far - c.far)[0].i, image = images[far], [x0, y0] = more.shown[far].map((v) => Math.round((v - 2) * SCALE)), bare = edgeColour(image);
          image.turned = true;
          for (let y = Math.max(0, t - y0 - 3); y < Math.min(image.height, b - y0 + 3); y++) for (let x = Math.max(0, l - x0 - 3); x < Math.min(image.width, r - x0 + 3); x++) image.data.set(bare, (y * image.width + x) * 4);
          console.log(`  Sign to turn the model at picture ${numbers.length + far + 1}`);
        }
        benched.push(...images);
      }
      const times = (await page.getTextContent()).items.map((t) => [/^(\d)\s*x$/.exec(t.str.trim()), t]).find(([m, t]) => m && t.height > 18 && (beside ? t.transform[4] < line[0] : height - t.transform[5] < line[1]));
      if (times) twice = Number(times[0][1]);
      region = { ...region, rect: beside ? [line[2] + 1, ...region.rect.slice(1)] : [region.rect[0], line[3] + 1, ...region.rect.slice(2)] };
      console.log(`The pictures go on to ${numbers.length + more.numbers.length} on the next page${twice > 1 ? `, built ${twice} times` : ''}`);
    }
  }
}
const [L, T, R, B] = region.rect.map((v) => Math.round(v * SCALE));
const pixels = canvas.getContext('2d').getImageData(L, T, R - L, B - T);

// New pieces are placed as units: a loose piece on its own, or a boxed assembly of several that moves as one.
// --assembly <file.ldr>: how the pieces go together, written by hand, for what cannot be read from the pictures yet, such as a lid on hinges.
const byHand = option('--assembly') && fs.readFileSync(option('--assembly'), 'utf8');
if (byHand) for (const e of byHand.match(/^0 !STICKERS (.*)$/m)?.[1].trim().split(' ') ?? []) stuck.add(e);
const asGiven = (list) => ({ score: 1, left: [], made: [...byHand.matchAll(/^1 (\d+) ((?:\S+ ){12})(\S+?)\.dat\s*$/gm)].map(([, colour, at, part]) => ({ ...list.find((p) => p.part === part && p.colour === Number(colour)), label: paletteOf.get(Number(colour)), at: at.trim().split(' ').map(Number) })) });
const coverings = []; // parts boxes that are drawn as shapes, which can lie over the model
// A model of its own that is built more than once has a large "2x" beside it on the page that finishes it. All of them join in this step.
let copies = 1;
if (joins && plain) for (const s of scan.steps.filter((o) => o.step > apart0Before && o.step < step)) for (const { page: n, rect: [l, t, r, b] } of s.regions) {
  const sheet = await openPage(doc, n), high = sheet.getViewport({ scale: 1 }).height;
  const found = (await sheet.getTextContent()).items.find((i) => /^\dx$/.test(i.str.trim()) && i.height > 18 && i.transform[4] > l && i.transform[4] < r && high - i.transform[5] > t && high - i.transform[5] < b);
  if (found) copies = Number(found.str.trim()[0]);
}
if (copies > 1) console.log(`  It was built ${copies} times`);
let units = joins ? Array(copies).fill(joins) : (opening ? [fresh] : pieces).map((p) => [{ ...p, at: turned(0) }]), rect = null, boxes = [], ghost = null;
// Black arrows run from a box to the spot where its small build goes: what it is made of -> where they end.
const calls = plain && !check && !viewing ? calloutArrows(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), SCALE) : [], called = new Map(), nameOf = (unit) => unit.map((p) => `${p.element} ${p.at.map((v) => Math.round(v))}`).sort().join('|');
const call = (unit, box) => { const list = arrowsFrom(calls, box); if (list.length) { called.set(nameOf(unit), [...called.get(nameOf(unit)) ?? [], ...list.map((a) => a.tip)]); console.log(`  From the box an arrow runs to ${list.map((a) => a.tip.map(Math.round).join(',')).join(' and ')}`); } };
const closeups = []; // pictures in boxes that show one of the new pieces by itself
// A pole with pieces turned freely about it: its own pictures only say what goes where, and the model's picture tells the angles.
const onPole = benched && onThePole(pieces.map((p) => p));
if (onPole) {
  const used = [onPole.main, onPole.rod, ...onPole.round], loose = [...pieces];
  for (const u of used) loose.splice(loose.findIndex((p) => p.element === u.element), 1);
  units = [dressed(onPole, [0, 0]), ...loose.map((p) => [{ ...p, at: turned(0) }])];
  console.log(`${onPole.main.element} (${onPole.main.part}) is a pole, with ${onPole.rod.element} through it and ${onPole.round.length} on that; ${loose.length} loose`);
} else if (benched) {
  const wide = (part) => { const v = shape(part).triangles.flatMap((t) => t.v); return [0, 1, 2].map((k) => [Math.min(...v.map((c) => c[k])), Math.max(...v.map((c) => c[k]))]); };
  // Glass and its frame are drawn around the same point in the parts library, so a pane that lies within a frame belongs in it.
  // In a real frame nothing is in the way of the glass. A small clear lamp would also lie within a brick, but right through its plastic (step 73 of 60500).
  const holdsPane = (frame, pane) => !/^\W*(?:0\s+)?\W*(Tile|Plate|Brick)\b/.test(shape(pane).title) && overlap({ part: frame, at: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, { part: pane, at: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, 1).count < 4;
  const panes = [], rest = pieces.map((p) => ({ ...p }));
  if (twice > 1) for (const [, same] of Map.groupBy([...rest], (p) => p.element)) { if (same.length % twice) throw new Error(`${same.length} of ${same[0].element} do not make ${twice} the same`); for (const p of same.slice(same.length / twice)) rest.splice(rest.indexOf(p), 1); }
  for (const pane of rest.filter((p) => p.colour > 32 && p.colour < 58)) {
    const own = wide(pane.part), room = (p) => wide(p.part).reduce((n, [a, b]) => n * (b - a), 1); // the tightest one: a slope can be roomy enough as well
    const frame = rest.filter((f) => f !== pane && !(f.colour > 32 && f.colour < 58) && !panes.some((o) => o.frame === f) && wide(f.part).every(([a, b], k) => a < own[k][0] && b > own[k][1]) && holdsPane(f.part, pane.part)).sort((a, b) => room(a) - room(b))[0];
    if (frame) { panes.push({ pane, frame }); rest.splice(rest.indexOf(pane), 1); console.log(`${pane.element} (${pane.part}) goes into ${frame.element} (${frame.part})`); }
  }
  const see = new Set(rest.filter((p) => p.colour > 32 && p.colour < 58).map((p) => paletteOf.get(p.colour)));
  const whites = rest.filter((p) => p.colour === 15), tiles = whites.length > 0 && whites.every((p) => !shape(p.part).studs.length);
  const crops = benched.map((image) => { const raw = label(image, edgeColour(image), palette, null, true, true); if (tiles) { fillWhite(raw, image.data, edgeColour(image), paletteOf.get(15), Math.round(SCALE * 0.8), () => true); fillStickers(raw, paletteOf.get(15)); } const picture = unring(raw); if (see.size) fillClear(picture, [...see][0], new Set(rest.map((p) => paletteOf.get(p.colour))), 0, image.data); if (image.turned) picture.turned = true; if (image.sticker) picture.sticker = image.sticker; return picture; });
  const views = [PARTS_VIEW, ...Array.from({ length: 8 }, (_, i) => [before[0] + i * 11.25, before[1]])].map(([around, up]) => ({ around, up, scale: before[2] * SCALE }));
  const quick = byHand ? asGiven(rest) : plain ? boxSteps(crops, rest.map((p) => ({ ...p, label: paletteOf.get(p.colour) })), boxViews(), { log: console.log }) : null;
  if (quick) console.log(`  Pictures: ${quick.made.map((p) => `${p.part} ${p.at.slice(0, 3).join(',')}`).join('; ')}, explains ${quick.score.toFixed(3)} of the last one`);
  const labelled = rest.map((p) => ({ ...p, label: paletteOf.get(p.colour) }));
  const { built: made, left, door } = keepingEach(benched, labelled, (start, stages) => { const go = (list) => buildAssembly(crops, labelled, views, see, console.log, { start, stages: list }); return start || !plain ? go(stages) : byHand ? (quick?.score > 0.7 ? { built: quick.made, left: quick.left } : go(stages)) : surest(quick, crops, stages, go); });
  if (door && made.length > door.on.length && !panes.length && twice === 1) doorway = door;
  for (const { pane, frame } of panes) {
    const at = made.find((p) => p.element === frame.element && !p.glazed);
    if (!at) throw new Error(`No frame left for ${pane.element}`);
    at.glazed = true; made.push({ ...pane, label: paletteOf.get(pane.colour), at: at.at });
  }
  for (const p of made) { delete p.glazed; delete p.shown; }
  units = [...Array.from({ length: twice }, () => made.map((p) => ({ ...p }))), ...left.map((p) => [{ ...p, at: turned(0) }])];
  console.log(`${twice > 1 ? `${twice} times an assembly` : 'Assembly'} of ${made.length} pieces built on a page of its own${left.length ? `, ${left.length} loose` : ''}`);
  work.drawings = 0;
}
if (!opening) {
  const height = page.getViewport({ scale: 1 }).height, holds = (a, b) => b !== a && b[0] > a[0] - 1 && b[1] > a[1] - 1 && b[2] < a[2] + 1 && b[3] < a[3] + 1;
  const found = await findPictures(page, height, pdfjs.OPS), drawnBoxes = found.frames.filter(inRegion);
  const every = [...drawnBoxes, ...found.images.filter(inRegion)], big = every.filter((r) => (r[2] - r[0]) * (r[3] - r[1]) > (drawnBoxes.some((b) => holds(b, r)) ? 200 : 900));
  const similar = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 3);
  const single = big.filter((r, i) => !big.slice(0, i).some((o) => similar(o, r)));
  const centre = (c) => [(c.rect[0] + c.rect[2]) / 2, (c.rect[1] + c.rect[3]) / 2], over = (r, [x, y]) => x > r[0] && x < r[2] && y > r[1] && y < r[3];
  // Where the parts box is drawn as a shape, a picture that reaches over it is the model.
  const inFrame = new Set(callouts.filter((c) => drawnBoxes.some((r) => over(r, centre(c)))));
  coverings.push(...drawnBoxes.filter((r) => [...inFrame].some((c) => over(r, centre(c)))));
  const partsBoxes = single.filter((r) => callouts.some((c) => over(r, centre(c)) && r[1] < c.rect[1] + 4 && (!inFrame.has(c) || drawnBoxes.includes(r)))), others = single.filter((r) => !partsBoxes.some((b) => b === r || holds(b, r)));
  const size = (r) => (r[2] - r[0]) * (r[3] - r[1]);
  // A box is a frame with one or more pictures well inside it, which fill a good part of it.
  // The step's own picture can have bits of an arrow inside it, but those are small.
  const inBox = (a, b) => b[0] > a[0] + 4 && b[1] > a[1] + 4 && b[2] < a[2] - 4 && b[3] < a[3] - 4;
  const fill = (r) => others.filter((o) => inBox(r, o)).filter((o, _, list) => !list.some((b) => holds(b, o))).reduce((sum, o) => sum + size(o), 0) / size(r);
  // A frame with "1:1" shows a piece at its real size, for measuring. It is no assembly.
  for (const t of (await page.getTextContent()).items) if (/^\d+:\d+$/.test(t.str.trim())) others.splice(0, others.length, ...others.filter((r, _, all) => { const f = all.find((o) => over(o, [t.transform[4] + 3, height - t.transform[5] - 3]) && size(o) < 0.1 * height * page.view[2]); return !f || (r !== f && !holds(f, r)); }));
  // Its frame is a dark line on all four sides. A long arrow from a box to the model is a picture with pictures in it too.
  const lined = ([l, t, r, b]) => {
    const look = canvas.getContext('2d'), dark = (x, y) => { const d = look.getImageData(Math.round(x * SCALE) - 10, Math.round(y * SCALE) - 10, 21, 21).data; for (let k = 0; k < 21; k++) for (const i of [(10 * 21 + k) * 4, (k * 21 + 10) * 4]) if (Math.max(d[i], d[i + 1], d[i + 2]) < 100) return true; return false; };
    const at = [0.1, 0.3, 0.5, 0.7, 0.9], sides = [at.map((k) => [l, t + k * (b - t)]), at.map((k) => [r, t + k * (b - t)]), at.map((k) => [l + k * (r - l), t]), at.map((k) => [l + k * (r - l), b])];
    return sides.every((side) => side.filter(([x, y]) => dark(x, y)).length >= 4);
  };
  // A frame wholly above the parts box shows, in pale colors, what the next few steps are about to build (step 130).
  // Such a frame is the booklet's sign that a model of its own starts here, unless numbered pictures build it whole in this same step.
  if (!joins && !given && !benched && regions.length === 1) ghost = ghostAbove(found.images, canvas.getContext('2d'), SCALE, callouts.map((c) => c.rect), inRegion);
  const top = Math.min(...callouts.map((c) => c.rect[1])), preview = others.filter((r) => partsBoxes.some((b) => r[3] < b[1] + 2 && Math.abs(r[0] - b[0]) < 5 && Math.abs(r[2] - b[2]) < 5) && r[3] < top);
  for (const p of preview) { console.log('  A preview of what comes next, above the parts, left alone'); others.splice(0, others.length, ...others.filter((r) => r !== p && !holds(p, r))); }
  // Boxes with small pictures that the user framed count as they were framed.
  const mineIn = (box) => (ownSmall ?? []).filter((o) => o.page === region.page && o.box && (framedSmall ? over(box, centre(o)) : similar(o.box, box)));
  for (const box of new Map((ownSmall ?? []).filter((o) => o.page === region.page && o.box).map((o) => [o.box.join(), o.box])).values()) if (!others.some((r) => similar(r, box))) others.push(box);
  const framed = others.filter((r) => mineIn(r).length && ownSmall.some((o) => o.box && similar(o.box, r)) || fill(r) > 0.15 && (drawnBoxes.includes(r) || lined(r))).sort((a, b) => size(b) - size(a)), box = framed[0], assemblies = benched ? units.slice(0, twice) : [];
  // What was built on a page of its own is used up; a box on the next page takes the rest (step 79 of booklet 2).
  let loose = benched ? units.slice(twice).flat() : pieces;
  // Wheels go on pins, which the parts themselves tell.
  wheels = plain && !check && !viewing && !benched ? wheelsFor(built, pieces) : null;
  if (wheels) {
    units = wheels.units; loose = [];
    for (const b of framed) { boxes.push(b); others.splice(0, others.length, ...others.filter((r) => r !== b && !holds(b, r))); }
    console.log(`  ${units.length} wheels of ${units[0].length} pieces, for the pins at ${wheels.rests.map((r) => r.move.join(',')).join('; ')}`);
  }
  // Each box shows an assembly of its own, such as step 84's two branches with a flower in different places.
  const alone = []; // the pieces that a box shows by themselves, which are in no other box
  for (const box of check || viewing ? [] : framed.filter((r, i) => !framed.slice(0, i).some((o) => holds(o, r))).sort((a, b) => onePiece(region.page, b) - onePiece(region.page, a))) {
    if (!loose.length) break;
    boxes.push(box);
    let small = others.filter((r) => inBox(box, r)).sort((a, b) => (Math.abs(a[3] - b[3]) > 60 && a[1] > b[3] ? 1 : b[1] > a[3] ? -1 : a[0] - b[0]));
    // A picture can come in slices: a strip that starts where the picture ends belongs to it, and one inside it adds nothing.
    small = small.filter((r) => !small.some((o) => holds(o, r)));
    // The last slice can be small, so it was not among the pictures yet.
    const bits = every.filter((r) => size(r) > 100 && size(r) <= 900 && inBox(box, r) && !small.some((o) => holds(o, r)));
    for (const r of [...small, ...bits]) {
      const on = small.find((o) => o !== r && Math.abs(o[3] - r[1]) < 1.5 && r[0] > o[0] - 1 && r[2] < o[2] + 2 && r[3] - r[1] < 0.4 * (o[3] - o[1]));
      if (on) { if (small.includes(r)) small.splice(small.indexOf(r), 1); small[small.indexOf(on)] = [Math.min(on[0], r[0]), on[1], Math.max(on[2], r[2]), r[3]]; }
    }
    // Slices can stand side by side as well, exactly as high as each other (step 35 of booklet 2).
    for (let a, b; ([a, b] = small.flatMap((o) => small.filter((r) => r !== o && r[0] > o[0] && Math.abs(o[2] - r[0]) < 1.5 && Math.abs(o[1] - r[1]) < 0.1 && Math.abs(o[3] - r[3]) < 0.1).map((r) => [o, r]))[0] ?? []) && a;) small = [...small.filter((r) => r !== a && r !== b), [a[0], a[1], b[2], a[3]]];
    const mine = mineIn(box);
    if (mine.length) small = mine.map((o) => o.rect);
    // The printed numbers give the order, whichever way the pictures are arranged. Each stands beside or above its picture's top left.
    const numbers = (await page.getTextContent()).items.filter((t) => /^\d$/.test(t.str.trim()) && t.height > 9 && over(box, [t.transform[4], height - t.transform[5]])).map((t) => ({ n: Number(t.str), x: t.transform[4], y: height - t.transform[5] }));
    const pairs = small.flatMap((r) => numbers.map((t) => ({ r, n: t.n, far: Math.hypot(Math.max(0, r[0] - t.x), Math.max(0, r[1] - t.y, t.y - r[3])) + (t.x > r[0] + 15 ? 1000 : 0) }))).sort((a, b) => a.far - b.far), given = new Map();
    for (const { r, n } of pairs) if (!given.has(r) && ![...given.values()].includes(n)) given.set(r, n);
    // Pictures can stand so close that a number is nearer to the wrong one, so all of them together have to fit best (step 162).
    if (small.length > 1 && small.length < 7 && numbers.length >= small.length && given.size === small.length) {
      let least = pairs.filter((o) => given.get(o.r) === o.n).reduce((sum, o) => sum + o.far, 0);
      const go = (k, used, sum) => { if (sum >= least - 1) return; if (k === small.length) { least = sum; small.forEach((r, i) => given.set(r, used[i])); return; } for (const o of pairs) if (o.r === small[k] && !used.includes(o.n)) go(k + 1, [...used, o.n], sum + o.far); };
      go(0, [], 0);
    }
    if (!mine.length && given.size === small.length && small.length > 1) small = small.sort((a, b) => given.get(a) - given.get(b));
    others.splice(0, others.length, ...others.filter((r) => r !== box && !holds(box, r)));
    // Boxes are drawn from the parts list's angle, or from the step's own angle or a bit beside it. Quarter turns come with the pieces.
    const views = [PARTS_VIEW, ...Array.from({ length: 8 }, (_, i) => [before[0] + i * 11.25, before[1]])].map(([around, up]) => ({ around, up, scale: before[2] * SCALE }));
    const clear = new Set(pieces.filter((p) => p.colour > 32 && p.colour < 58).map((p) => paletteOf.get(p.colour)));
    // Each sign to turn the model belongs to the picture it is nearest to.
    const [bl, bt, br, bb0] = box.map((v) => Math.round(v * SCALE)), signs = turnSigns(canvas.getContext('2d').getImageData(bl, bt, br - bl, bb0 - bt), SCALE).map(([l, t, r, b]) => [l + bl, t + bt, r + bl, b + bt]);
    // It stands right below or beside the number of its picture, which can be farther from it than the picture before (step 34 of 21319).
    const byNumber = (s) => { const [near] = numbers.map((t) => ({ n: t.n, far: Math.hypot(Math.max(0, s[0] / SCALE - t.x - 6, t.x - s[2] / SCALE), Math.max(0, s[1] / SCALE - t.y, t.y - s[3] / SCALE)) })).sort((a, b) => a.far - b.far), i = near?.far < 40 && given.size === small.length ? small.findIndex((r) => given.get(r) === near.n) : -1; return i < 0 ? null : i; };
    const signOf = new Map(signs.map((s) => [plain && byNumber(s) !== null ? byNumber(s) : small.map((r, i) => ({ i, far: Math.hypot(Math.max(0, r[0] * SCALE - s[2], s[0] - r[2] * SCALE), Math.max(0, r[1] * SCALE - s[3], s[1] - r[3] * SCALE)) })).sort((a, b) => a.far - b.far)[0]?.i, s]));
    if (signs.length) console.log(`  Sign to turn the model at picture ${[...signOf.keys()].map((i) => i + 1).join(', ')}`);
    const stickers = await signsAt(small, box);
    const photos = [], shoot = (r, index, box) => {
      // A picture can reach past the frame of its box, where another background starts.
      const [l, t, rr, bb] = r.map((v, k) => Math.round((k < 2 ? Math.max(v - 2, v < box[k] + 4 ? box[k] + 4 : -Infinity) : Math.min(v + 2, v > box[k] - 4 ? box[k] - 4 : Infinity)) * SCALE)), image = canvas.getContext('2d').getImageData(l, t, rr - l, bb - t);
      image.where = [region.page, ...box.map((v) => Math.round(v * 10) / 10)];
      if (stickers[index]?.sticker) { image.sticker = stickers[index].sticker; wipeSign(image, stickers[index].rect, [l, t]); }
      for (const [sl, st, sr, sb] of signs) {
        const bare = edgeColour(image);
        for (let y = Math.max(0, st - t - 3); y < Math.min(image.height, sb - t + 3); y++) for (let x = Math.max(0, sl - l - 3); x < Math.min(image.width, sr - l + 3); x++) image.data.set(bare, (y * image.width + x) * 4);
      }
      const picture = label(image, edgeColour(image), palette, null, true, true, false, pieces.map((p) => palette[paletteOf.get(p.colour) - 1]).filter(Boolean));
      if (redLabel) redPieces(picture, redLabel, 0, (pieces.some((p) => paletteOf.get(p.colour) === redLabel) ? 60 : 120) * SCALE * SCALE);
      if (pieces.some((p) => p.colour === 36)) redGlass(picture, paletteOf.get(36), image.data);
      // White is as pale as the page, so white pieces are gaps in the picture as well.
      const white = pieces.some((p) => p.colour === 15) ? paletteOf.get(15) : 0;
      if (clear.size || white) fillClear(picture, [...clear][0] ?? white, new Set(pieces.map((p) => paletteOf.get(p.colour))), clear.size ? white : 0, image.data);
      if (signOf.has(index)) picture.turned = true;
      if (image.sticker) picture.sticker = image.sticker;
      return { image, picture };
    }, crops = small.map((r, index) => { const { image, picture } = shoot(r, index, box); photos.push(image); return picture; });
    // A box within this one shows a small part of it that is built apart (34.2 of 21319).
    const inside = plain ? readSmall.filter((o) => typeof o.n === 'string' && o.page === region.page && o.box && !similar(o.box, box) && holds(box, o.box)) : [], within = (t) => inside.some((o) => over(o.box, [t.transform[4], height - t.transform[5]]));
    if (redLabel && pieces.some((p) => paletteOf.get(p.colour) === redLabel) && crops.some((c, i) => paintedArrows(c, photos[i].data, SCALE))) crops.forEach((c, i) => redFaces(c, redLabel, photos[i].data));
    if ((!plain || framedSmall) && crops.length && onePiece(region.page, box)) {
      const best = pictured(crops.reduce((a, c) => (c.w * c.h > a.w * a.h ? c : a)), loose.map((p) => ({ ...p, label: paletteOf.get(p.colour) })), { around: PARTS_VIEW[0], up: PARTS_VIEW[1] })[0];
      console.log(`  A box that shows one piece by itself${best ? `, ${best.piece.element} (${best.piece.part}) fits ${best.score.toFixed(3)}` : ''}`);
      if (best?.score > 0.6 && loose.length > 1) alone.push(...loose.splice(loose.findIndex((p) => p.element === best.piece.element), 1));
      continue;
    }
    // One piece and how many of it there are: that says nothing about where they go (step 10 of booklet 2 of 60494).
    if (!plain && crops.length === 1 && loose.length > 1 && loose.every((p) => p.element === loose[0].element) && (await page.getTextContent()).items.some((t) => t.str.trim() === `${loose.length}x` && over(box, [t.transform[4], height - t.transform[5]]))) { console.log(`  A box that only shows ${loose[0].element} (${loose[0].part})`); continue; }
    // A box can show one piece by itself: from its other side, or how a sticker goes on it.
    if (plain && crops.length) {
      const alone = pictured(crops.at(-1), loose.map((p) => ({ ...p, label: paletteOf.get(p.colour) })), { around: before[0], up: before[1] })[0];
      console.log(`  Box with ${crops.length} picture${crops.length > 1 ? 's' : ''}: as one piece, ${alone?.piece.part} fits ${alone?.score.toFixed(3)}`);
      // One piece in two pictures: first plain, then with a sticker on it.
      if (loose.length === 1 && crops.length > 1) { stuck.add(loose[0].element); console.log(`  ${loose[0].element} gets a sticker`); }
      const whole = loose.length > 1 && alone?.score > 0.7 && [PARTS_VIEW, before].some(([around, up]) => boxSteps(crops, loose.map((p) => ({ ...p, label: paletteOf.get(p.colour) })), [{ around, up, scale: before[2] * SCALE }])?.score > alone.score);
      if (whole) console.log('  Its last picture shows more than that piece');
      if (loose.length === 1 || alone?.score > 0.7 && !whole) { if (crops.length === 1) closeups.push({ crop: crops[0], element: alone.piece.element }); if (loose.filter((p) => p.element === alone.piece.element).length === 1) call([{ ...alone.piece, at: turned(0) }], box); continue; }
    }
    const begun = performance.now(), drawn = work.drawings;
    // "2x" in the box: only a half of the pieces goes into each one.
    const said = Number((await page.getTextContent()).items.find((t) => /^\dx$/.test(t.str.trim()) && !within(t) && over(box, [t.transform[4], height - t.transform[5]]))?.str.trim()[0] ?? 1), even = [...Map.groupBy(loose, (p) => p.element).values()].every((same) => same.length % said === 0), times = plain || even ? said : 1;
    const share = [...Map.groupBy(loose, (p) => p.element).values()].flatMap((same) => (same.length % times ? [] : same.slice(0, same.length / times)));
    const smaller = await Promise.all(inside.map(async (o) => ({ crop: shoot(o.rect, -1, o.box).picture, times: Number((await page.getTextContent()).items.find((t) => /^\dx$/.test(t.str.trim()) && over(o.box, [t.transform[4], height - t.transform[5]]))?.str.trim()[0] ?? 1) })));
    const quick = byHand ? asGiven(loose) : plain ? boxesInBox(crops, smaller, share.map((p) => ({ ...p, label: paletteOf.get(p.colour) })), boxViews(), { log: console.log }) : null;
    if (quick) console.log(`  Box${times > 1 ? `, ${times} times` : ''}: ${quick.made.map((p) => `${p.part} ${p.at.slice(0, 3).join(',')}`).join('; ')}, explains ${quick.score.toFixed(3)} of its picture`);
    if (byHand && quick?.score > 0.7) { const all = [...loose]; for (const p of quick.made) all.splice(all.findIndex((o) => o.element === p.element), 1); quick.left = all; }
    const labelled = (times > 1 ? share : loose).map((p) => ({ ...p, label: paletteOf.get(p.colour) })), quickly = byHand && quick?.score > 0.7 && !handStart(keptFor(new Set(smallOnes.map((p) => p.box)).size, photos[0]?.where, photos.length).all, new Set(smallOnes.map((p) => p.box)).size, labelled);
    let assembled;
    try { assembled = keepingEach(photos, labelled, (start, stages) => {
      if (quickly) return { built: quick.made, left: quick.left };
      const go = (list) => buildAssembly(crops, labelled, views, clear, console.log, { start, stages: list });
      try { return plain && !start && !byHand ? surest(quick, crops, stages, go) : go(stages); }
      catch (error) {
        const window = crops.length === 1 && !start && windowIn(crops[0], labelled, views, console.log);
        if (window) windowed = true;
        if (!window) throw error;
        return window;
      }
    }); } catch (error) {
      if (partsOnly) { console.log(`  ${error.message}`); continue; } // the other boxes may work out
      if (!paint) throw error;
      console.log(`  ${error.message}. The paint tells where its pieces go, so they are placed one by one`);
      units = [...assemblies, ...loose.map((p) => [{ ...p, at: turned(0) }])];
      continue;
    }
    const { built: made, left } = assembled;
    if (times > 1 && !quickly) { left.splice(0, left.length, ...loose); for (const p of made) left.splice(left.findIndex((o) => o.element === p.element), 1); }
    // The same piece with different prints: each spot gets the element whose picture in the parts box looks most like it.
    for (const [, same] of Map.groupBy(made.filter((p) => p.shown), (p) => `${p.part} ${p.colour}`)) {
      if (new Set(same.map((p) => p.element)).size < 2) continue;
      const grid = (image, [l, t, r, b]) => { const out = []; for (let y = 0; y < 40; y++) for (let x = 0; x < 24; x++) { let sum = 0, n = 0; for (let v = 0; v < 3; v++) for (let u = 0; u < 3; u++) { const X = Math.round(l + (x + (u + 0.5) / 3) / 24 * (r - l)), Y = Math.round(t + (y + (v + 0.5) / 3) / 40 * (b - t)), i = (Y * image.width + X) * 4; sum += image.data[i] + image.data[i + 1] + image.data[i + 2]; n++; } out.push(sum / n); } return out; };
      const boxOf = (w, h, on) => { const o = [w, h, 0, 0]; for (let i = 0; i < w * h; i++) if (on(i)) { const x = i % w, y = Math.floor(i / w); o[0] = Math.min(o[0], x); o[1] = Math.min(o[1], y); o[2] = Math.max(o[2], x); o[3] = Math.max(o[3], y); } return o; };
      const looks = same.map((p) => { const { n, camera } = p.shown, { w, h } = crops[n], ids = layer([{ ...p, label: 1 }], camera, w, h).labels; return grid(photos[n], boxOf(w, h, (i) => ids[i])); });
      const kinds = same.map((p) => { const { pixels, back } = pictureOf.get(p.element); return { p, look: grid(pixels, boxOf(pixels.width, pixels.height, (i) => Math.hypot(...[0, 1, 2].map((k) => pixels.data[i * 4 + k] - back[k])) > 40)) }; });
      // What all of them share says nothing, so only what sets each apart from the others is compared.
      const apart = (list) => { const mean = list[0].map((_, i) => list.reduce((sum, o) => sum + o[i], 0) / list.length); return list.map((o) => { const d = o.map((v, i) => v - mean[i]), m = d.reduce((x, y) => x + y, 0) / d.length, size = Math.hypot(...d.map((v) => v - m)) || 1; return d.map((v) => (v - m) / size); }); };
      const a = apart(looks), b = apart(kinds.map((k) => k.look)), pairs = a.flatMap((x, i) => b.map((y, k) => ({ i, k, like: x.reduce((sum, v, n) => sum + v * y[n], 0) }))).sort((x, y) => y.like - x.like), given = new Map();
      for (const o of pairs) if (!given.has(o.i) && ![...given.values()].some((g) => g.k === o.k)) given.set(o.i, o);
      const names = same.map((_, i) => ({ ...kinds[given.get(i).k].p }));
      same.forEach((p, i) => { const { element } = names[i], { like } = given.get(i), next = pairs.find((o) => o.i === i && o.k !== given.get(i).k).like; p.element = element; console.log(`  Print of ${element} at ${p.at.slice(0, 3).join(',')}: alike ${like.toFixed(2)}, next ${next.toFixed(2)}`); });
    }
    for (const p of made) delete p.shown;
    // Drawn upside down in the box, to show what goes underneath. On the model it is the right way up.
    if (made.length > 1 && made.every((p) => p.at[7] < -0.99)) { for (const p of made) p.at = combine([0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0, -1], p.at).map((v) => v || 0); console.log('  Drawn upside down in the box'); }
    // "2x" beside a box: the pieces left over make the same assembly again. Other pieces left over are loose ones.
    const now = [made];
    const enough = () => framed.length === 1 && made.every((p) => left.filter((l) => l.element === p.element).length >= made.filter((m) => m.element === p.element).length);
    while (enough()) { for (const p of made) left.splice(left.findIndex((l) => l.element === p.element), 1); now.push(made); }
    console.log(`Assembly of ${made.length} pieces built${now.length > 1 ? `, ${now.length} times` : ''}${left.length ? `, ${left.length} loose` : ''}: ${work.drawings - drawn} drawings, ${Math.round(performance.now() - begun)} ms`);
    work.drawings = 0;
    call(made, box);
    assemblies.push(...now);
    loose = left;
    units = [...assemblies, ...left.map((p) => [{ ...p, at: turned(0) }])];
  }
  // They were left out of what the other boxes used, and go on the model one by one.
  for (const p of alone) if (units.flat().filter((o) => o.element === p.element).length < pieces.filter((o) => o.element === p.element).length) units.push([{ ...p, at: turned(0) }]);
  if (partsOnly) { report(boxes.length ? units.filter((u) => u.length > 1) : assemblies, benched ? 1 : boxes.length); }
  if (box && (check || viewing)) { boxes.push(box); others.splice(0, others.length, ...others.filter((r) => r !== box && !holds(box, r))); }
  // The model stands below the parts box. What is above that only shows what is about to be built.
  const floor = Math.max(...callouts.map((c) => c.rect[3]));
  rect = others.filter((r) => r[3] > floor + 10).sort((a, b) => size(b) - size(a))[0];
  // A long bent arrow is a picture too, and can be larger than the model. The one with more color under it is the model (step 3 of booklet 3).
  if (rect && !joins) {
    const near = others.filter((r) => r !== rect && r[3] > floor + 10 && size(r) > 0.6 * size(rect) && Math.min(r[2], rect[2]) - Math.max(r[0], rect[0]) > 5 && Math.min(r[3], rect[3]) - Math.max(r[1], rect[1]) > 5 && !holds(r, rect) && !holds(rect, r));
    const ink = (r) => { const [l, t, rr, bb] = r.map((v) => Math.round(v * SCALE)), { data } = canvas.getContext('2d').getImageData(l, t, rr - l, bb - t), bare = edgeColour(pixels); let n = 0; for (let i = 0; i < data.length; i += 4) { const c = [data[i], data[i + 1], data[i + 2]]; if (Math.min(...c) < 235 && Math.max(...c) > 60 && Math.hypot(...c.map((v, k) => v - bare[k])) > 24) n++; } return n; };
    if (near.length) { const best = near.map((r) => ({ r, n: ink(r) })).sort((a, b) => b.n - a.n)[0]; if (best.n > 1.2 * ink(rect)) { console.log(`  The picture at ${rect.map(Math.round)} is an arrow, the model is at ${best.r.map(Math.round)}`); rect = best.r; } }
  }
  // It can come in slices on top of each other as well, exactly as wide (step 8 of booklet 3).
  if (rect && !joins && !opening) for (const r of others) if (r !== rect && Math.abs(r[0] - rect[0]) < 0.6 && Math.abs(r[2] - rect[2]) < 0.6 && (Math.abs(r[3] - rect[1]) < 1.5 || Math.abs(r[1] - rect[3]) < 1.5)) rect = [Math.min(rect[0], r[0]), Math.min(rect[1], r[1]), Math.max(rect[2], r[2]), Math.max(rect[3], r[3])];
  // A large model can come in tiles of all sizes that lie edge to edge (step 97 of set 21319).
  if (rect && plain && !joins) {
    const bounds = (list) => list.reduce((m, r) => [Math.min(m[0], r[0]), Math.min(m[1], r[1]), Math.max(m[2], r[2]), Math.max(m[3], r[3])]);
    const beside = (p, q) => [[0, 1], [1, 0]].some(([k, o]) => (Math.abs(p[k + 2] - q[k]) < 1.5 || Math.abs(q[k + 2] - p[k]) < 1.5) && Math.min(p[o + 2], q[o + 2]) - Math.max(p[o], q[o]) > 0.5 * Math.min(p[o + 2] - p[o], q[o + 2] - q[o]));
    const left = others.filter((r) => r[3] > floor + 10 && Math.min(r[2] - r[0], r[3] - r[1]) > 20), sets = [];
    while (left.length) { const set = [left.pop()]; for (let i = 0; i < set.length; i++) for (let j = left.length; j--;) if (beside(set[i], left[j])) set.push(...left.splice(j, 1)); sets.push(set); }
    const whole = sets.filter((o) => o.length > 1).map(bounds).sort((p, q) => size(q) - size(p))[0];
    if (whole && size(whole) > 1.1 * size(rect)) { console.log(`  The model comes in tiles, together ${whole.map(Math.round)}`); rect = whole; }
  }
  // A model about to be joined can be a picture of its own, beside the one it goes to.
  // The picture can come in overlapping parts, exactly as high as each other (step 68 of booklet 2).
  if (!joins && rect && !opening) for (const r of others) if (Math.abs(r[1] - rect[1]) < 0.1 && Math.abs(r[3] - rect[3]) < 0.1 && r[0] < rect[2] + 1.5 && r[2] > rect[0] - 1.5) rect = [Math.min(rect[0], r[0]), rect[1], Math.max(rect[2], r[2]), rect[3]];
  if (joins && rect) rect = others.filter((r) => size(r) > 0.03 * size(rect)).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], rect);
  // On the page that shows where a part goes there can be a glow behind it, and then the model is cut into tiles (step 60 of build 2 of booklet 1 of 60494).
  else if (rect && overPages && region.page !== regions[0].page && !callouts.length) {
    const whole = others.filter((r) => size(r) > 0.03 * size(rect)), was = size(rect), one = rect, bare = edgeColour(pixels);
    for (let more = true; more;) { more = false; for (const r of whole) if (r[0] < rect[2] + 1.5 && r[2] > rect[0] - 1.5 && r[1] < rect[3] + 1.5 && r[3] > rect[1] - 1.5 && !holds(rect, r)) { const next = [Math.min(rect[0], r[0]), Math.min(rect[1], r[1]), Math.max(rect[2], r[2]), Math.max(rect[3], r[3])]; if (next.some((v, k) => v !== rect[k])) { rect = next; more = true; } } }
    // Only on a side where the model itself is cut off: a picture beside it can also be the arrow that points to it (step 72 of booklet 2 of 76467).
    const cutAt = (k) => {
      const [l, t, r, b] = one.map((v, i) => Math.round(v * SCALE) + (i < 2 ? 2 : -3)), [x, y, w, h] = k === 0 ? [l, t, 1, b - t] : k === 2 ? [r, t, 1, b - t] : k === 1 ? [l, t, r - l, 1] : [l, b, r - l, 1], { data } = canvas.getContext('2d').getImageData(x, y, w, h);
      let ink = 0; for (let i = 0; i < data.length; i += 4) if (data[i + 3] && [0, 1, 2].some((c) => bare[c] - data[i + c] > 60)) ink++;
      return ink > 0.15 * data.length / 4;
    };
    rect = rect.map((v, k) => (v !== one[k] && cutAt(k) ? v : one[k]));
    if (size(rect) > was + 1) tiled = true, console.log(`  The picture of the model comes in tiles, together ${rect.map(Math.round)}`);
  }
  if (plain && !rect) console.log('  No picture of the model found on this page');
  const marked = ghost || submodelsOf(set, booklet).includes(step);
  // Far smaller than what is already built: this step starts something of its own, which joins the rest later.
  if (!check && !given && !joins && !overPages && rect && (marked || (pieces.length > 1 || plain && pieces.length === 1) && !box && built.length > 3)) {
    const seen = built.flatMap((p) => shape(p.part).triangles.filter((_, i) => i % 5 === 0).map((t) => project(place(p.at, t.v[0]), { around: before[0], up: before[1] })));
    const wide = (Math.max(...seen.map((s) => s[0])) - Math.min(...seen.map((s) => s[0]))) * before[2];
    // Or nothing in the picture has a color of what is built.
    const [l, t, rr, bb] = rect.map((v) => Math.round(v * SCALE)), image = canvas.getContext('2d').getImageData(l, t, rr - l, bb - t), now = label(image, edgeColour(image), palette, null, true, true);
    const ours = new Set(pieces.map((p) => paletteOf.get(p.colour))), theirs = new Set(built.map((p) => paletteOf.get(p.colour)).filter((v) => !ours.has(v)));
    let old = 0, all = 0; // blurred edges can look like any color, so only even patches count
    now.labels.forEach((v, i) => { if (v && v !== DARK && v !== RED && v !== UNSURE && [2, -2, 2 * now.w, -2 * now.w].every((d) => now.labels[i + d] === v)) { all++; if (theirs.has(v)) old++; } });
    // That says something only where a good part of what is built has a color the new pieces do not have (not the yellow and black build of step 93 of set 60500).
    const usual = () => {
      const size = Math.ceil(wide * 2) + 40, seenAt = { around: before[0], up: before[1], scale: before[2], x: 0, y: 0 }, spots = built.map((p) => project(p.at.slice(0, 3), seenAt)), mid = [0, 1].map((k) => spots.reduce((n, v) => n + v[k], 0) / spots.length);
      const labels = draw(built, { ...seenAt, x: size / 2 - mid[0] * before[2], y: size / 2 - mid[1] * before[2] }, size, size); let mine = 0, total = 0;
      for (const v of labels) { if (!v || v === DARK) continue; const own = paletteOf.get(built[v - 1].colour); if (own === DARK) { total++; continue; } total++; if (theirs.has(own)) mine++; }
      return mine / Math.max(1, total);
    };
    const shaft = pieces.find((p) => axes(p.part).some((a) => a.shaft));
    if (shaft && old < 0.1 * all) {
      apart0.push(step - 1);
      console.log(`A model of its own starts here with ${shaft.element} (${shaft.part}), an axle; step ${step - 1} waits`);
      threaded = true;
      // Both lie with their axle line upright; the page tells which way that points.
      const upright = (p) => { const [x, y, z] = axes(p.part)[0].dir; return Math.abs(x) > 0.9 ? [0, 0, 0, 0, -1, 0, 1, 0, 0, 0, 0, 1] : Math.abs(z) > 0.9 ? [0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1, 0] : turned(0); };
      built = [{ ...shaft, at: upright(shaft) }];
      units = pieces.filter((p) => p !== shaft).map((p) => [{ ...p, at: upright(p) }]);
    } else if (marked || (pieces.length === 1 ? rect[2] - rect[0] < 0.6 * wide && old < 0.1 * all : rect[2] - rect[0] < 0.6 * wide || plain && old < 0.1 * all && usual() > 0.3)) {
      apart0.push(step - 1);
      const area = (p) => { const v = shape(p.part).triangles.flatMap((t) => t.v); return [0, 2].reduce((n, k) => n * (Math.max(...v.map((c) => c[k])) - Math.min(...v.map((c) => c[k]))), 1); };
      const base = [...pieces].sort((a, b) => area(b) - area(a))[0];
      console.log(`${ghost ? 'The box with a faded picture says that a' : 'A'} model of its own starts here with ${base.element} (${base.part}); step ${step - 1} waits`);
      built = [{ ...base, at: turned(0) }];
      begins = true;
      before = [...PARTS_VIEW, ...before.slice(2)]; // drawn from the angle of the parts list, as large as the rest
      units = units.filter((u) => u[0].element !== base.element || u !== units.find((o) => o[0].element === base.element));
    }
  }
}
units = units.map((u) => u.map((p) => ({ ...p, label: paletteOf.get(p.colour) })));
for (const p of built) p.label = paletteOf.get(p.colour);
// A gray, white or tan piece with bright spots in its picture has a print, which says as little as a sticker does.
const printedOn = new Map([...pictureOf].map(([element, { pixels: { data: d }, back }]) => {
  const all = [];
  for (let i = 0; i < d.length; i += 4) { const c = [d[i], d[i + 1], d[i + 2]], m = (c[0] + c[1] + c[2]) / 3; if (Math.max(...c) >= 70 && Math.hypot(...c.map((v, k) => v - back[k])) >= 40) all.push([c[0] - m, c[1] - m]); }
  const own = [0, 1].map((k) => all.map((v) => v[k]).sort((a, b) => a - b)[all.length >> 1] ?? 0);
  // On a colored piece a print is a good part of the picture in another hue; its shaded sides keep their hue.
  const hues = all.filter((v) => Math.hypot(...v) > 50).map((v) => Math.atan2(v[1], v[0]) * 180 / Math.PI), off = (a, b) => Math.abs((a - b + 540) % 360 - 180);
  const main = Array.from({ length: 24 }, (_, i) => i * 15 - 180).map((h) => ({ h, n: hues.filter((v) => off(v, h) < 20).length })).sort((a, b) => b.n - a.n)[0].h, other = hues.filter((v) => off(v, main) > 35).length;
  if (Math.hypot(...own) >= 25) return [element, other > 0.1 * all.length];
  return [element, Math.hypot(...own) < 25 && all.filter((v) => Math.hypot(v[0] - own[0], v[1] - own[1]) > 35).length > 0.02 * all.length];
}));
for (const p of [...built, ...units.flat()]) if (stuck.has(p.element) || plain && printedOn.get(p.element)) p.sticker = true;
const group = units.flat();
const colourOf = [0, ...built.map((p) => p.label)];
const freshLabels = new Set(group.map((p) => paletteOf.get(p.colour)));

// The model is drawn under the parts box, and is the largest thing there. Beside a boxed assembly it is its own picture.
const top = Math.max(...callouts.map((c) => c.rect[3])) * SCALE - T + 12 * SCALE;
const within = (r, x, y, by) => x > (r[0] - by) * SCALE && x < (r[2] + by) * SCALE && y > (r[1] - by) * SCALE && y < (r[3] + by) * SCALE;
// Beside the parts box a new piece can be drawn lifted off, as high as the box itself (step 11 of booklet 4). Its red line tells that it is there.
const beside = (() => {
  if (rect || opening || !callouts.length) return Infinity;
  const { width: w, data: d } = pixels, back = edgeColour(pixels), y = Math.round((callouts[0].rect[1] + callouts[0].rect[3]) / 2 * SCALE - T), bare = (x) => Math.hypot(...[0, 1, 2].map((k) => d[(y * w + x) * 4 + k] - back[k])) < 12;
  let x = Math.round(Math.max(...callouts.map((c) => c.rect[2])) * SCALE - L), n = 0;
  while (x < w && n < 6 * SCALE) n = bare(x++) ? n + 1 : 0;
  if (n < 6 * SCALE) return Infinity;
  const from = x - n + 2 * SCALE; let red = 0;
  for (let j = 0; j < top; j++) for (let i = from; i < w; i++) { const k = (j * w + i) * 4; if (d[k] > 180 && d[k + 1] < 40 && d[k + 2] < 60) red++; }
  return red > 30 * SCALE * SCALE ? from : Infinity;
})();
const inside = rect ? (x, y) => within(rect, x + L, y + T, 2) && !boxes.some((b) => within(b, x + L, y + T, 1)) : (x, y) => (y > top || x > beside) && x > 3 * SCALE;
// Without outlines, the first step of a model is read like a small picture: all of it is new.
if (bare && !dry && !given && !check && !viewing && (opening || begins) && !(opening && pieces.length === 1 && pieces[0].colour < 33)) {
  const high = page.getViewport({ scale: 1 }).height, numbers = (await page.getTextContent()).items.filter((i) => /^\d+$/.test(i.str.trim()) && i.height > 12).map((i) => [i.transform[4] - 3, high - i.transform[5] - i.height - 3, i.transform[4] + i.width + 3, high - i.transform[5] + 5]);
  const seen = label(pixels, edgeColour(pixels), palette, inside, true, true), box = [pixels.width, pixels.height, 0, 0];
  seen.labels.forEach((v, i) => { const x = i % seen.w, y = Math.floor(i / seen.w); if (!v || v === UNSURE || numbers.some((n) => within(n, x + L, y + T, 0))) return; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); });
  const l = L + box[0] - 12, t = T + box[1] - 12, image = canvas.getContext('2d').getImageData(l, t, box[2] - box[0] + 24, box[3] - box[1] + 24), all = [...(opening ? [] : [[built[0]]]), ...(opening ? pieces.map((p) => [{ ...p, label: paletteOf.get(p.colour), at: turned(0) }]) : units)];
  const picture = label(image, edgeColour(image), palette, null, true, true, false, pieces.map((p) => palette[paletteOf.get(p.colour) - 1]).filter(Boolean)), clear = pieces.find((p) => p.colour > 32 && p.colour < 58), white = pieces.some((p) => p.colour === 15) ? paletteOf.get(15) : 0;
  if (redLabel) redPieces(picture, redLabel, 0, 60 * SCALE * SCALE);
  if (clear || white) fillClear(picture, clear ? paletteOf.get(clear.colour) : white, new Set(pieces.map((p) => paletteOf.get(p.colour))), clear ? white : 0, image.data);
  const found = startOnPage(picture, all, [PARTS_VIEW, [-PARTS_VIEW[0], PARTS_VIEW[1]]], opening ? 0.805 * SCALE : before[2] * SCALE, { log: console.log });
  let c = found?.camera;
  if (c) { const { camera, share, off } = settle(picture, { ...c, aim: middle(found.made) }, found.made); console.log(`  Lines: ${(100 * share).toFixed()}% found, ${(off / SCALE).toFixed(2)} points off, around ${camera.around.toFixed(1)}, up ${camera.up.toFixed(1)}, ${(camera.scale / SCALE).toFixed(3)} points per unit instead of ${(c.scale / SCALE).toFixed(3)}`); if (share > 0.4 && Math.abs(camera.around - c.around) < 3 && Math.abs(camera.up - c.up) < 3 && Math.abs(camera.scale / c.scale - 1) < 0.05) c = camera; }
  if (found) console.log(`  Read as a whole: ${found.made.map((p) => `${p.part} ${p.at.slice(0, 3).join(',')}`).join('; ')}, explains ${found.score.toFixed(3)}${found.left.length ? `, ${found.left.length} left` : ''}`);
  // On its side, a piece is on a pin or a bar and can go nearly anywhere along it (step 26 of 60447), so there this has to fit better. Otherwise the pieces are placed one by one below.
  if (found?.score > (found?.made.some((p) => p.at[7] < 0.99) ? 0.87 : BOX_SURE) && !found.left.length) {
    const file = option('--into') ? path.join(option('--into'), path.basename(stepFile(step))) : stepFile(step);
    if (fs.existsSync(file) && !flags.includes('--replace')) throw new Error(`${file} exists; add --replace to overwrite it`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [`0 Step ${step} of ${booklet}`, `0 Name: ${path.basename(file)}`, `0 // Placed by place-step.js: explains ${found.score.toFixed(3)} of the picture`,
      '0 // !PRINTED page, degrees around and up, points per LDraw unit, x and y of the origin on the page, 1 over the distance of the camera',
      `0 !PRINTED ${region.page} ${c.around.toFixed(2)} ${c.up.toFixed(2)} ${(c.scale / SCALE).toFixed(5)} ${((c.x + l) / SCALE).toFixed(2)} ${((c.y + t) / SCALE).toFixed(2)} ${(c.flat ?? 0).toFixed(6)}`,
      ...(apart0.length ? ['0 // !APART steps whose models are not shown here, and are joined later', `0 !APART ${apart0.join(' ')}`] : []),
      ...found.made.flatMap((p) => [`1 ${p.colour} ${p.at.map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' ')} ${p.part}.dat`, '0 STEP']), ''].join('\n'));
    console.log(`Wrote ${path.relative(ROOT, file)}`);
    process.exit(0);
  }
  console.log('  That does not explain it well enough, so it is read the other way');
}
tooMany();
// A first step with a red arrow is drawn like a model that begins later on, but nothing before it tells the size: the piece that lies there does.
let opens = false;
// A booklet can start with a pane going into its frame (step 1 of booklet 3). That is read like a picture in a box, and the frame tells where it stands.
if (opening && !dry && !given && pieces.some((p) => p.colour > 32 && p.colour < 58)) {
  const isClear = (p) => p.colour > 32 && p.colour < 58, glass = new Set(pieces.filter(isClear).map((p) => paletteOf.get(p.colour)));
  // Only the drawing: the parts box and the step's number are left out.
  const high = page.getViewport({ scale: 1 }).height, numbers = (await page.getTextContent()).items.filter((i) => /^\d+$/.test(i.str.trim()) && i.height > 12).map((i) => [i.transform[4] - 3, high - i.transform[5] - i.height - 3, i.transform[4] + i.width + 3, high - i.transform[5] + 5]);
  const seen = label(pixels, edgeColour(pixels), palette, inside, true, true), box = [pixels.width, pixels.height, 0, 0];
  seen.labels.forEach((v, i) => { const x = i % seen.w, y = Math.floor(i / seen.w); if (!v || v === UNSURE || numbers.some((n) => within(n, x + L, y + T, 0))) return; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); });
  const l = L + box[0] - 12, t = T + box[1] - 12, image = canvas.getContext('2d').getImageData(l, t, box[2] - box[0] + 24, box[3] - box[1] + 24);
  const picture = label(image, edgeColour(image), palette, null, true, true, false, pieces.map((p) => palette[paletteOf.get(p.colour) - 1]));
  fillClear(picture, [...glass][0], new Set(pieces.map((p) => paletteOf.get(p.colour))), 0, image.data);
  const views = [...[0, 90, 180, 270].map((by) => PARTS_VIEW[0] + by), ...Array.from({ length: 16 }, (_, k) => 32.5 + k * 22.5 - 180)].map((around) => ({ around, up: PARTS_VIEW[1], scale: 0.8 * SCALE }));
  const { built: made, left, camera } = buildAssembly([picture], pieces.map((p) => ({ ...p, label: paletteOf.get(p.colour) })), views, glass);
  if (left.length) throw new Error('The first picture does not show where the pane goes');
  const model = [...made].sort((a, b) => isClear(a) - isClear(b)), frame = model[0];
  // The frame's own color stands in one place on the page.
  const extent = (labels, w, on) => { const e = [Infinity, Infinity, -Infinity, -Infinity]; labels.forEach((v, i) => { if (!on(v)) return; const x = i % w, y = Math.floor(i / w); e[0] = Math.min(e[0], x); e[1] = Math.min(e[1], y); e[2] = Math.max(e[2], x); e[3] = Math.max(e[3], y); }); return e; };
  const page0 = { w: picture.w, h: picture.h }, solid = picture.labels.map((v, i) => (v === frame.label && [2, -2, 2 * page0.w, -2 * page0.w].every((d) => picture.labels[i + d] === v) ? 1 : 0));
  // Pale edges of the pane can look like the frame's color, so only the largest patch counts.
  let most = []; const met = new Uint8Array(solid.length);
  solid.forEach((v, s) => { if (!v || met[s]) return; const dots = [s]; met[s] = 1; for (let n = 0; n < dots.length; n++) for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) { const j = dots[n] + y * page0.w + x; if (solid[j] && !met[j]) { met[j] = 1; dots.push(j); } } if (dots.length > most.length) most = dots; });
  solid.fill(0); for (const i of most) solid[i] = 1;
  const ways = views.map((v) => {
    const drawn = draw([frame], { ...v, x: page0.w / 2, y: page0.h / 2 }, page0.w, page0.h), a = extent(solid, page0.w, Boolean), b = extent(drawn.map((c, i) => (c === 1 && [2, -2, 2 * page0.w, -2 * page0.w].every((d) => drawn[i + d] === c) ? 1 : 0)), page0.w, Boolean);
    const x = page0.w / 2 + (a[0] + a[2] - b[0] - b[2]) / 2, y = page0.h / 2 + (a[1] + a[3] - b[1] - b[3]) / 2, there = draw([frame], { ...v, x, y }, page0.w, page0.h);
    let same = 0, any = 0; there.forEach((c, i) => { const on = c === 1, is = picture.labels[i] === frame.label; if (on && is) same++; if (on || is) any++; });
    return { ...v, x, y, score: same / any };
  }).sort((a, b) => b.score - a.score), c = ways.find((o) => Math.abs(o.around - camera.around) < 0.1); // half a turn round, the frame looks the same
  console.log(`First picture: ${ways.slice(0, 6).map((o) => `${o.around} ${o.score.toFixed(3)}`).join(', ')}; the assembly was read from ${camera.around}`);
  if (c.score < 0.5 || c.score < ways[0].score - 0.01) throw new Error('The first picture does not tell the angle');
  const file = stepFile(step);
  if (fs.existsSync(file) && !flags.includes('--replace')) throw new Error(`${file} exists; add --replace to overwrite it`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [`0 Step ${step} of ${booklet}`, `0 Name: ${path.basename(file)}`, `0 // Placed by place-step.js: agreement ${c.score.toFixed(3)}, next best ${ways.find((o) => o.score < c.score - 0.001)?.score.toFixed(3)}`,
    '0 // !PRINTED page, degrees around and up, points per LDraw unit, x and y of the origin on the page, 1 over the distance of the camera',
    `0 !PRINTED ${region.page} ${c.around.toFixed(2)} ${c.up.toFixed(2)} ${(c.scale / SCALE).toFixed(5)} ${((c.x + l) / SCALE).toFixed(2)} ${((c.y + t) / SCALE).toFixed(2)} 0.000245`,
    ...model.flatMap((p) => [`1 ${p.colour} ${p.at.map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' ')} ${p.part}.dat`, '0 STEP']), ''].join('\n'));
  console.log(`Wrote ${path.relative(ROOT, file)}`);
  process.exit(0);
}
// A booklet can also start with one piece on its own. There is nothing to join it to, so only the angle it is seen from has to be found.
if (opening && pieces.length === 1) {
  const model = [{ ...pieces[0], label: paletteOf.get(pieces[0].colour), at: turned(0) }], target = { ...label(pixels, edgeColour(pixels), palette, inside) }, { w, h, labels } = target;
  target.hides = new Uint8Array(w * h);
  const seen = [Infinity, Infinity, -Infinity, -Infinity];
  labels.forEach((v, i) => { if (!v) return; const x = i % w, y = Math.floor(i / w); seen[0] = Math.min(seen[0], x); seen[1] = Math.min(seen[1], y); seen[2] = Math.max(seen[2], x); seen[3] = Math.max(seen[3], y); });
  const corners = shape(model[0].part).triangles.flatMap((o) => o.v), flat = 0.000245;
  const ways = Array.from({ length: 16 }, (_, k) => STEP_VIEW[0] + k * 22.5 - 180).map((around) => {
    const at = corners.map((v) => project(v, { around, up: STEP_VIEW[1] })), [a, b] = [0, 1].map((k) => [Math.min(...at.map((c) => c[k])), Math.max(...at.map((c) => c[k]))]);
    const scale = (seen[2] - seen[0]) / (a[1] - a[0]), camera = { around, up: STEP_VIEW[1], scale, flat, x: (seen[0] + seen[2]) / 2 - scale * (a[0] + a[1]) / 2, y: (seen[1] + seen[3]) / 2 - scale * (b[0] + b[1]) / 2 };
    return { camera, score: compare(target, model, camera) };
  }).sort((a, b) => b.score - a.score).slice(0, 4).map((o) => tune(target, model, o.camera, { around: 4, up: 2, scale: 0.04, x: 8, y: 8 })).sort((a, b) => b.score - a.score);
  const { camera: c, score } = ways[0], file = stepFile(step);
  ways.forEach((o) => console.log(`One piece on its own: around ${o.camera.around.toFixed(1)}, up ${o.camera.up.toFixed(1)}, ${(o.camera.scale / SCALE).toFixed(3)} points per unit, agreement ${o.score.toFixed(3)}`));
  if (viewFile) { fs.writeFileSync(viewFile, JSON.stringify({ page: region.page, left: L, top: T, size: SCALE, camera: c, score })); process.exit(0); }
  if (score < GOOD) { console.log('NOT WRITTEN: the best answer does not match the page well enough'); process.exit(2); }
  if (!dry) {
    if (fs.existsSync(file) && !flags.includes('--replace')) throw new Error(`${file} exists; add --replace to overwrite it`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [`0 Step ${step} of ${booklet}`, `0 Name: ${path.basename(file)}`, `0 // Placed by place-step.js: agreement ${score.toFixed(3)}, one piece on its own`,
      '0 // !PRINTED page, degrees around and up, points per LDraw unit, x and y of the origin on the page, 1 over the distance of the camera',
      `0 !PRINTED ${region.page} ${c.around.toFixed(2)} ${c.up.toFixed(2)} ${(c.scale / SCALE).toFixed(5)} ${((c.x + L) / SCALE).toFixed(2)} ${((c.y + T) / SCALE).toFixed(2)} ${flat.toFixed(6)}`,
      `1 ${model[0].colour} ${model[0].at.join(' ')} ${model[0].part}.dat`, '0 STEP', ''].join('\n'));
    console.log(`Wrote ${path.relative(ROOT, file)}`);
  }
  process.exit(0);
}
if (opening) {
  const image = label(pixels, edgeColour(pixels), palette, inside, true, false, false), { w, labels } = image;
  if (!redLabel && labels.reduce((n, v) => n + (v === RED), 0) > 30 * SCALE * SCALE) {
    const base = built[0], seen = [Infinity, Infinity, -Infinity, -Infinity], ways = [];
    labels.forEach((v, i) => { if (v !== base.label || [2, -2, 2 * w, -2 * w].some((d) => labels[i + d] !== v)) return; const x = i % w, y = Math.floor(i / w); seen[0] = Math.min(seen[0], x); seen[1] = Math.min(seen[1], y); seen[2] = Math.max(seen[2], x); seen[3] = Math.max(seen[3], y); });
    for (const by of [0, 90]) {
      const at = shape(base.part).triangles.filter((t) => !t.stud).flatMap((t) => t.v).map((v) => project(v, { around: PARTS_VIEW[0] + by, up: PARTS_VIEW[1] })), [wide, high] = [0, 1].map((k) => Math.max(...at.map((c) => c[k])) - Math.min(...at.map((c) => c[k])));
      ways.push({ by, across: (seen[2] - seen[0] + 6) / wide, down: (seen[3] - seen[1] + 6) / high });
    }
    ways.sort((a, b) => Math.abs(Math.log(a.across / a.down)) - Math.abs(Math.log(b.across / b.down)));
    opens = begins = true;
    before = [PARTS_VIEW[0] + ways[0].by, PARTS_VIEW[1], ways[0].across / SCALE, 0];
    console.log(`Starts with ${base.element} (${base.part}), ${before[2].toFixed(2)} points per unit; the other way round its width and height would differ by ${(100 * Math.abs(Math.log(ways[1].across / ways[1].down))).toFixed()}% instead of ${(100 * Math.abs(Math.log(ways[0].across / ways[0].down))).toFixed()}%`);
  }
}
const painted = redArrows(pixels, [...built, ...units.flat()].map((p) => palette[paletteOf.get(p.colour) - 1]).filter(Boolean), inside, 20 * SCALE * SCALE);
if (painted.length) console.log(`  ${painted.length} pixels of green or blue arrows`);
const whole = label(pixels, edgeColour(pixels), palette, inside, !opening || opens, false, painted.length && !joins ? 'ringed' : !!joins);
if ([...built, ...units.flat()].some((p) => p.colour === 15)) fillWhite(whole, pixels.data, edgeColour(pixels), paletteOf.get(15), Math.round(SCALE * 0.8), inside);
// A box can lie over a part of the model. What is behind it is not known.
if (plain) for (const b of [...boxes, ...coverings]) { const [l, t, r, d] = b.map((v, k) => Math.round((v + (k < 2 ? -1.5 : 1.5)) * SCALE) - (k % 2 ? T : L)); for (let y = Math.max(0, t); y < Math.min(whole.h, d); y++) for (let x = Math.max(0, l); x < Math.min(whole.w, r); x++) whole.labels[y * whole.w + x] = UNSURE; }
whole.redPiece = redLabel;
if (redLabel && !opening) redPieces(whole, redLabel, 4, 12 * SCALE * SCALE);
// Where a model of its own starts, nothing has a red line around it yet, and arrows are green beside red pieces. So what is red there belongs to the piece.
if (redLabel && ghost && begins && !opening && [...built, ...units.flat()].some((p) => paletteOf.get(p.colour) === redLabel)) { const arrows = new Set(painted); for (let round = 0; round < 40; round++) { let n = 0; whole.labels.forEach((v, i) => { if (v === RED && !arrows.has(i) && [1, -1, whole.w, -whole.w].some((d) => whole.labels[i + d] === redLabel)) { whole.labels[i] = redLabel; n++; } }); if (!n) break; } whole.labels.forEach((v, i) => { if (v === RED && !arrows.has(i)) whole.labels[i] = UNSURE; }); } // bits along its edges
for (const i of painted) if (whole.labels[i] === redLabel) whole.labels[i] = RED; // these are arrows for certain
if (plain && redLabel) arrowHeads(whole, redLabel, SCALE);
// Where an arrow crosses a red line, their mixed colors leave gaps in the line.
if (painted.length) {
  const { w, labels } = whole, red = (i) => labels[i] === RED, gaps = new Set();
  for (const i of new Set(painted)) for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) { const j = i + y * w + x; if (labels[j] && !red(j) && [1, w, w + 1, w - 1].some((d) => [1, 2].some((n) => red(j + n * d)) && [1, 2].some((n) => red(j - n * d)))) gaps.add(j); }
  for (const j of gaps) labels[j] = RED;
}
const turnsOf = (camera, model, index) => {
  const list = closeup(whole, camera, model, index), [a, b] = list;
  if (b) console.log(`  ${model[index].element} (${model[index].part}), ${a.area} pixels: ${list.map((t) => `${t.q ? `${t.q * 90} on` : 'as placed'} ${t.score.toFixed(3)}`).join(', ')}${a.q ? '  better turned' : a.score - b.score < CLEAR ? '  too alike to tell' : ''}`);
  return list;
};
if (check) {
  // Look again at the pieces this step added, or at every piece with --all, on the step's own page.
  const camera = { around: before[0], up: before[1], scale: before[2] * SCALE, x: printedAt[0] * SCALE - L, y: printedAt[1] * SCALE - T, flat: printedAt[2], aim: middle(built) };
  console.log(`Step ${step}:`);
  built.forEach((p, i) => { if (flags.includes('--all') || i >= built.length - pieces.length) turnsOf(camera, built, i); });
  process.exit(0);
}
// Two pieces drawn apart, with an arrow that runs through one along the other.
function startOnAxle() {
  const { w, h, labels } = whole, seen = new Uint16Array(w * h), found = [], before0 = new Uint16Array(labels);
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !labels[s] || labels[s] === RED || labels[s] === UNSURE) continue;
    const dots = [s], box = [w, h, 0, 0]; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) {
      const i = dots[n], x = i % w, y = Math.floor(i / w);
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
      for (const j of [i - 1, i + 1, i - w, i + w]) if (labels[j] && !seen[j] && labels[j] !== RED && labels[j] !== UNSURE) { seen[j] = 1; dots.push(j); }
    }
    if (dots.length > 60 * SCALE * SCALE) found.push({ dots, box, own: Uint16Array.from(labels, () => 0), before: before0 });
  }
  if (found.length !== 1 + units.length) throw new Error(`${found.length} shapes on the page for ${1 + units.length} pieces on an axle`);
  for (const b of found) for (const i of b.dots) b.own[i] = labels[i];
  const camera = { around: before[0], up: before[1], scale: before[2] * SCALE, flat: 0 }, frames = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]].map(([x, y, z]) => ({ at: [0, 0, 0, y ? 1 : 0, x, z, 0, y, x || z ? 1 : 0, 0, z, 0] })).map(({ at }) => {
    const down = [at[4], at[7], at[10]], side = down[1] ? [1, 0, 0] : [0, 1, 0], third = [side[1] * down[2] - side[2] * down[1], side[2] * down[0] - side[0] * down[2], side[0] * down[1] - side[1] * down[0]];
    return { at: [0, 0, 0, ...[0, 1, 2].flatMap((k) => [side[k], down[k], third[k]])] };
  });
  const ways = found.map((b) => ({ b, list: recogniseLifted(b, whole, camera, [[built[0]]], frames).filter((o) => o.frame) })).sort((a, b) => (b.list[0]?.score ?? 0) - (a.list[0]?.score ?? 0)), [{ b, list }] = ways, best = byEnds(b, list, [built[0]]);
  console.log(`The axle: agreement ${best.score.toFixed(3)}, pointing ${[best.frame[4], best.frame[7], best.frame[10]].map((v) => v || 0).join(',')}; other way ${list.find((o) => String(o.frame) !== String(best.frame))?.score.toFixed(3)}`);
  if (best.score < 0.5) throw new Error('Cannot find the axle on the page');
  built[0].at = moved([built[0]], best.q, [0, 0, 0], best.frame)[0].at;
  axleView = { ...camera, x: best.x, y: best.y };
  for (const o of found) if (o !== b) for (const i of o.dots) whole.labels[i] = 0;
  return found.filter((o) => o !== b);
}
let axleView = null;
// Painted by the user: its edge takes the place of the red line. While the view is measured, what is painted does not count, as it is not in the model yet.
let withRing = null, paintedMask = null;
if (paint && !threaded && paint.page === region.page) {
  const { w, h } = whole, mask = snapped(paintedOver(paint, { w, h, scale: SCALE, left: L, top: T }), whole, SCALE), ring = ringed(whole, mask, SCALE), much = mask.reduce((n, v) => n + v, 0);
  console.log(`Painted: ${Math.round(much / SCALE / SCALE)} square points${ring.bare > 0.95 ? ', drawn apart from the model' : ''}`);
  if (much > 6 * SCALE * SCALE) paintedMask = mask;
  if (much > 6 * SCALE * SCALE && ring.bare <= 0.95 && !flags.includes('--keep-line')) {
    withRing = ring.labels; plain = false;
    if (pictures) { fs.mkdirSync(pictures, { recursive: true }); const c = createCanvas(w, h), im = c.getContext('2d').createImageData(w, h); im.data.set(pixels.data.subarray(0, w * h * 4)); mask.forEach((v, i) => { if (v) im.data[i * 4 + 1] = Math.min(255, im.data[i * 4 + 1] + 90); if (ring.labels[i] === RED) im.data.set([255, 0, 255, 255], i * 4); }); c.getContext('2d').putImageData(im, 0, 0); fs.writeFileSync(path.join(pictures, `painted-${step}.png`), c.toBuffer('image/png')); }
    whole.labels = ring.labels.map((v, i) => (mask[i] || v === RED ? UNSURE : v));
  }
} else if (paint && paint.page !== region.page) console.log(`Painted on page ${paint.page}, but the model is on page ${region.page}`);
// A gear or an axle looks almost the same from either end; the lines on it tell which end shows.
function byEnds(blob, list, unit) {
  const ends = [...Map.groupBy(list.filter((o) => o.frame), (o) => String(o.frame.slice(3))).values()].map((l) => l[0]).filter((o) => o.score > list[0].score - 0.08);
  for (const o of ends) {
    const model = moved(unit, o.q, [0, 0, 0], [0, 0, 0, ...o.frame.slice(3)]);
    o.lines = closeup({ ...whole, labels: blob.before }, { around: before[0], up: before[1], scale: before[2] * SCALE, flat: 0, x: o.x, y: o.y }, model, 0, true).find((t) => !t.q).edges;
  }
  ends.sort((a, b) => b.lines - a.lines);
  console.log(`  By the lines on ${unit[0].element}: ${ends.map((o) => `${[o.frame[4], o.frame[7], o.frame[10]].map((v) => v || 0).join(',')} ${o.lines.toFixed(3)}`).join('; ')}`);
  if (ends.length > 1 && ends[0].lines - ends[1].lines < 0.02) throw new Error(`Cannot tell which end of ${unit[0].element} shows`);
  return ends[0];
}
// The red shapes that are lines around a piece and not arrows. An arrow has a solid head and is straight; a line is thin all over and bends around its piece, and is open where the piece meets the model.
function redLines({ w, h, labels }, unit) {
  const seen = new Uint8Array(w * h), keep = new Uint8Array(w * h), red = (i) => labels[i] === RED;
  let count = 0;
  for (let from = 0; from < w * h; from++) {
    if (!red(from) || seen[from]) continue;
    const list = [from]; seen[from] = 1;
    for (let n = 0; n < list.length; n++) { const x = list[n] % w; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const j = list[n] + dy * w + dx; if (x + dx >= 0 && x + dx < w && j >= 0 && j < w * h && red(j) && !seen[j]) { seen[j] = 1; list.push(j); } } }
    if (list.length < 8 * unit * unit) continue;
    // Its thickest place, and the room that its outer edge takes in.
    const half = (i) => { for (let r = 1; ; r++) for (const d of [-r, r, -r * w, r * w, r * w + r, r * w - r, -r * w + r, -r * w - r]) if (!red(i + d)) return r; };
    const thick = Math.max(...list.map(half)), points = list.map((i) => [i % w, Math.floor(i / w)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const side = (all) => { const out = []; for (const c of all) { while (out.length > 1 && (out.at(-1)[0] - out.at(-2)[0]) * (c[1] - out.at(-2)[1]) - (out.at(-1)[1] - out.at(-2)[1]) * (c[0] - out.at(-2)[0]) <= 0) out.pop(); out.push(c); } return out.slice(0, -1); };
    const hull = [...side(points), ...side([...points].reverse())], area = Math.abs(hull.reduce((sum, a, n) => { const b = hull[(n + 1) % hull.length]; return sum + a[0] * b[1] - a[1] * b[0]; }, 0)) / 2;
    if (thick > 1.2 * unit || area < 2.5 * list.length) continue;
    count++;
    for (const i of list) keep[i] = 1;
  }
  return { count, keep };
}
// The second picture has a red frame. What is outside it counts for nothing, as the frame cuts the model off.
const settles = folds.length + tilts.length > 0;
if (settles) {
  const { w, h, labels } = whole, reds = [...labels.keys()].filter((i) => labels[i] === RED), xs = reds.map((i) => i % w).sort((a, b) => a - b), l = xs[0], r = xs.at(-1), framed = r - l > w / 2;
  labels.forEach((v, i) => { if (framed ? i % w < l || i % w > r : v === RED) labels[i] = framed ? RED : 0; });
}
if (plain && flags.includes('--trial')) whole.labels.forEach((v, i) => { if (v === RED) whole.labels[i] = UNSURE; });
// A finished part that has a hinge in it can join at an angle, with only one half of the hinge on the model. Then most of it sticks out beside the model,
// and it looks lifted off (step 21 of the cabin of 60494).
const yawOf = (at) => ((Math.atan2(at[5], at[3]) * 180 / Math.PI) % 90 + 90) % 90, crooked = joins ? [...new Set(joins.filter((p) => p.at[7] > 0.999).map((p) => yawOf(p.at).toFixed(2)))].map(Number).filter((a) => a > 1 && a < 89) : [];
const uncut = crooked.length ? new Uint16Array(whole.labels) : null;
let blobs = settles || plain || withRing ? [] : threaded ? startOnAxle() : !opening || opens ? takeLifted(whole, 60 * SCALE * SCALE, [[0, -1], ...(before ? framesOf(built).map((f) => { const [x, y] = project(f.at.slice(3).filter((_, k) => k % 3 === 1).map((v) => -v), { around: before[0], up: before[1] }), n = Math.hypot(x, y) || 1; return [x / n, y / n]; }) : [])], begins ? units.length : 0, ghost && begins, new Set(begins ? units.flat().map((p) => p.label).filter((v) => v !== DARK && v !== built[0].label) : [])) : []; // new pieces drawn apart from the model
if (uncut && blobs.length === 1 && blobs[0].beside > 0.03) { console.log(`  It stands against the model for ${(100 * blobs[0].beside).toFixed()}% of its edge, so it is in place`); whole.labels.set(uncut); blobs = []; }
// What is left of the arrows lies over the pieces that are in place already, and is no line around them.
// Lines around the pieces that are in place already stay, though (the pins of step 124 of 6650710.pdf).
if (ghost && begins && blobs.length && blobs.length < units.length) {
  const lines = redLines(whole, SCALE);
  if (lines.count) console.log(`  ${lines.count} red lines go around pieces that are in place already`);
  whole.labels.forEach((v, i) => { if (v === RED && !lines.keep[i]) whole.labels[i] = UNSURE; });
}
// About two pixels per point, however large the model gets.
const largest = Math.max(360, Math.max(whole.box[2] - whole.box[0], whole.box[3] - whole.box[1]) / 2);
const large = shrink(whole, largest), line = !settles && !plain && (!!withRing || whole.labels.includes(RED)), matches = plain && !settles && !threaded && !onPole; // matches: the page tells by itself what is new
large.cut = Boolean(rect) && rect[3] > region.rect[3] - 1; // the picture runs off the bottom of the page
if (large.cut && plain) for (const p of [{ ...whole, from: Math.floor(whole.box[3]) - 2 }, { ...large, from: large.h - 6 }]) for (let i = p.from * p.w; i < p.labels.length; i++) p.labels[i] = UNSURE;
// Or off its left or right side (step 49 of build 2 of booklet 1 of 60494). What is beyond the edge says nothing.
large.sides = rect ? [rect[0] < region.rect[0] + 1, rect[2] > region.rect[2] - 1] : [false, false];
// A tile of the glow can reach the edge while the model itself does not.
if (tiled) large.sides = [large.sides[0] && whole.box[0] / SCALE < 1, large.sides[1] && whole.box[2] / SCALE > region.rect[2] - region.rect[0] - 1];
if (large.sides.includes(true)) {
  console.log(`  The picture runs off the ${large.sides[0] ? large.sides[1] ? 'left and right sides' : 'left side' : 'right side'} of the page`);
  for (const [p, room] of [[whole, 2], [large, 1]]) p.labels.forEach((_, i) => { const x = i % p.w; if (large.sides[0] && x < p.box[0] + room || large.sides[1] && x >= p.box[2] - room) p.labels[i] = UNSURE; });
}
// The first pieces of a model of its own can be drawn joined already, and then the whole picture is new (step 11 of the cabin of 60494).
if (!opening && !line && !settles && !matches && !begins) throw new Error('No red line around a new piece in this picture');
// Without a red line, the new piece may hide what is already built wherever its color shows.
const hides = (t) => { t.hides = t.labels.map((v) => (!line && freshLabels.has(v) ? 1 : 0)); return t; };
hides(large);

const started = performance.now(), partly = true;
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
let ownAngle = null;
const signs = joins || begins || opening ? [] : turnSigns(pixels, SCALE);
function quickView() {
  const aim = middle(built), own = showing(large);
  // A model that begins here is drawn from the parts list's angle, or a quarter turn from it, or from an eighth of the way between two of those (step 13 of booklet 2).
  // Or from an angle all its own, when its lines then fit far better than from anywhere else (step 17 of booklet 3).
  if (begins && !viewing) {
    const at = (by) => ({ around: before[0] + by, up: before[1], scale: before[2] * SCALE * large.f, flat: before[3] ?? 0, aim }), usual = Math.max(...[0, 90, 180, 270, 67.5, 157.5, 247.5, 337.5].map((by) => lay(large, built, at(by), colourOf, freshLabels).score));
    if (usual < 0.65) {
      const seen = Array.from({ length: 32 }, (_, k) => k * 11.25).map((by) => { const o = lay(large, built, at(by), colourOf, freshLabels), { camera: c, off, share } = settle(whole, toWhole({ ...o.camera, aim }), built); return { c, off: off / SCALE, share, score: o.score }; }).sort((a, b) => b.share - a.share || b.score - a.score);
      const alike = seen.filter((o) => apart(o.c.around, seen[0].c.around) < 2), other = seen.find((o) => !alike.includes(o)), score = Math.max(...alike.map((o) => o.score));
      if (seen[0].share > 0.8 && seen[0].off < 0.2 && seen[0].share > (other?.share ?? 0) + 0.15 && score > usual + 0.08) {
        console.log(`  An angle of its own: around ${seen[0].c.around.toFixed(1)}, ${(seen[0].share * 100).toFixed()}% of its lines found, from elsewhere ${((other?.share ?? 0) * 100).toFixed()}%; colors ${score.toFixed(3)}, from the usual angles ${usual.toFixed(3)}`);
        ownAngle = seen[0].c.around;
        return { camera: toLarge(seen[0].c), score };
      }
    }
  }
  if (begins) return [0, 90, 180, 270, 67.5, 157.5, 247.5, 337.5].map((by) => lay(large, built, { around: before[0] + by, up: before[1], scale: before[2] * SCALE * large.f, flat: before[3] ?? 0, aim }, colourOf, freshLabels)).map((o, i) => ({ ...o, by: i })).sort((a, b) => b.score - (b.by > 3 ? 0.05 : 0) - a.score + (a.by > 3 ? 0.05 : 0)).map((o, i, all) => { if (!i) console.log(`  Ways round: ${all.map((v) => v.score.toFixed(3)).join(', ')}`); return o; })[0];
  if (before) {
    // Same angle and size as the step before, so only the place on the page is open.
    const [around, up, perUnit, flat] = before, scale = perUnit * SCALE * large.f, leaning = wasRoll === undefined ? {} : { roll: Number(wasRoll) };
    // A sign says that the model is turned. It can be turned over as well, so that its underside is seen, and back again (steps 3 and 4 of booklet 4).
    const turnSign = signs.length > 0;
    if (turnSign) {
      // The last view can be a bit off, and a new one has to begin well: the angles are always 10 degrees more than a multiple of 22.5, and 35 up.
      const round = Math.round((around - 10) / 22.5) * 22.5 + 10, usual = Math.abs(round - around) < 4 ? round : around;
      const at = (by, over) => ({ by, over, ...lay(large, built, { around: usual + by, up: Math.abs(up - PARTS_VIEW[1]) < 4 ? PARTS_VIEW[1] : up, scale, flat: Math.max(flat ?? 0, 0.0002), aim, over, roll: 0 }, colourOf, freshLabels) }), all = [false, true].flatMap((over) => Array.from({ length: 16 }, (_, k) => at(k * 22.5, over))).sort((a, b) => b.score - a.score);
      // From below there are dark rings where studs would be, so what is printed dark says nothing, and neither does what may be new.
      for (const o of all) {
        const now = draw(built, o.camera, large.w, large.h);
        let same = 0, counted = 0;
        large.labels.forEach((a, i) => { const b = now[i] === DARK ? DARK : now[i] ? colourOf[now[i]] : 0; if ((!a && !b) || a === DARK || a === RED || a === UNSURE || (a !== b && freshLabels.has(a))) return; counted++; if (a === b) same++; });
        o.score = same / Math.max(1, counted);
      }
      all.sort((a, b) => b.score - a.score);
      const other = all.find((o) => o.over !== all[0].over);
      console.log(`  A sign to turn the model: ${all[0].over ? 'from below' : 'from above'}, turned ${all[0].by} degrees, fits ${all[0].score.toFixed(3)}; from ${other.over ? 'below' : 'above'} ${other.score.toFixed(3)}`);
      if (all[0].over !== wasOver && all[0].score > other.score + 0.05) {
        // The picture can lean a little now, so the lines are laid over it from a few beginnings, and the one that finds most of them counts.
        const c = all[0].camera, tries = [-2, 0, 2].flatMap((by) => [-2.5, 0, 2.5].flatMap((roll) => [0.98, 1.01].map((size) => {
          const from = lay(large, built, { ...c, around: c.around + by, roll, scale: scale * size }, colourOf, freshLabels), fit = settle(whole, toWhole(from.camera), built);
          return { ...fit, rank: fit.share - fit.off / SCALE };
        }))).filter((o) => apart(o.camera.around, c.around) < 4 && Math.abs(o.camera.up - c.up) < 4 && Math.abs(o.camera.roll) < 5).sort((a, b) => b.rank - a.rank);
        if (tries.length) { all[0].camera = toLarge(tries[0].camera); console.log(`  It leans ${tries[0].camera.roll.toFixed(1)} degrees on the page: ${(tries[0].share * 100).toFixed()}% of the lines found, ${(tries[0].off / SCALE).toFixed(2)} points off`); }
        all[0].camera.around = ((all[0].camera.around + 540) % 360) - 180; all[0].lined = true; return all[0];
      }
    }
    let best = lay(large, built, { around, up, scale, flat, aim, over: wasOver, ...leaning }, colourOf, freshLabels);
    if (best.score >= SURE) return best;
    // A picture in a red frame can be printed smaller than the others.
    if (framed) {
      const sizes = [0.96, 0.92, 0.88, 0.84, 0.8, 0.76].map((by) => ({ by, ...lay(large, built, { around, up, scale: scale * by, flat, aim, over: wasOver, ...leaning }, colourOf, freshLabels) })).sort((a, b) => b.score - a.score);
      if (sizes[0].score > best.score + 0.05) { console.log(`  The picture in the frame is printed at ${sizes[0].by} of the usual size: ${sizes[0].score.toFixed(3)} instead of ${best.score.toFixed(3)}`); return sizes[0]; }
    }
    // Colors say less about clear and black pieces. When the model's lines lie on the printed ones, the view is right all the same.
    const onLines = (b) => { if (!line || b.score < 0.45) return false; const { off, share } = settle(whole, toWhole(b.camera), built); return (b.lined = share > 0.72 && off < 0.3 * SCALE); };
    if (onLines(best) || settles && best.score > 0.45) return best;
    // Between steps the model is sometimes turned. So far always by a multiple of 22.5 degrees, so those come first.
    const unturned = best, straight = best.score, look = (by) => { const s = lay(large, built, { around: around + by, up, scale, flat, aim, over: wasOver, ...leaning }, colourOf, freshLabels); if (s.score > best.score) best = s; };
    for (const by of [180, 90, 270]) look(by);
    if (best.score < SURE && !(best.score > straight && onLines(best))) {
      // The turns seen so far come first. The search ends as soon as one of them puts the lines on the lines.
      for (const by of [67.5, 292.5, 22.5, 337.5, 45, 315, 112.5, 247.5, 135, 225, 157.5, 202.5]) {
        const was = best;
        look(by);
        if (best !== was && best.score > straight + 0.05 && onLines(best)) break;
      }
    }
    if (best.score < GOOD) for (const by of [6, 3, 1.5]) for (const d of [-by, by]) look(best.camera.around - around + d);
    // New pieces of the same color hide most of a small model. What has a color of its own still tells where it stands (step 3 of booklet 3).
    const own = built.filter((p) => !freshLabels.has(p.label));
    if (line && best.score < GOOD - 0.2 && built.length < 8 && own.length && own.length < built.length) {
      const alone = [0, 180, 90, 270, 67.5, 292.5, 22.5, 337.5].map((by) => lay(large, own, { around: around + by, up, scale, flat, aim, over: wasOver, ...leaning }, [0, ...own.map((p) => p.label)], freshLabels)).map((o, i) => ({ ...o, i })).sort((a, b) => b.score - (b.i ? 0.05 : 0) - a.score + (a.i ? 0.05 : 0));
      console.log(`  By the ${own.length} piece${own.length > 1 ? 's' : ''} with a color of their own: ${alone.slice(0, 3).map((o) => `${o.camera.around.toFixed(1)} ${o.score.toFixed(3)}`).join(', ')}`);
      if (alone[0].score > 0.5) { alone[0].lined = true; return alone[0]; }
    }
    // A real turn fits far better (by 0.2 or more so far). On a small, mostly black model a hair's difference says nothing.
    // A big new piece without a red line, as a red one, hides many lines of the model. With no sign to turn it, and no turn that fits better, it still stands as it did (step 126 of booklet 2 of 60494).
    if (line && !signs.length && straight > 0.5 && best.score < straight + 0.05) {
      const { off, share } = settle(whole, toWhole(unturned.camera), built);
      console.log(`  Not turned, ${(100 * share).toFixed()}% of the lines found, ${(off / SCALE).toFixed(2)} points off`);
      if (share > 0.45 && off < 0.4 * SCALE) { unturned.lined = true; return unturned; }
    }
    if (straight > 0.45 && best.score > straight && best.score < straight + 0.05) { console.log(`Not turned: ${straight.toFixed(3)}, and turned ${best.score.toFixed(3)} is hardly better`); return unturned; }
    if (best.score > straight) console.log(`The model was turned: ${apart(best.camera.around, around)} degrees fits ${best.score.toFixed(3)}, not turned ${straight.toFixed(3)}`);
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
  return tune(large, built, best.camera, { around: 2, up: 2, scale: 0.02, x: 1, y: 1 }, partly);
}

// The picture comes in two sizes: all of it, and the smaller copy most of the work is done on.
const toWhole = (c) => ({ ...c, scale: c.scale / large.f, x: (c.x - 4) / large.f + whole.box[0], y: (c.y - 4) / large.f + whole.box[1] });
const toLarge = (c) => ({ ...c, scale: c.scale * large.f, x: (c.x - whole.box[0]) * large.f + 4, y: (c.y - whole.box[1]) * large.f + 4 });
// The model's lines on the printed ones give the view far more exactly than the colors do.
function settled(camera, model, aim = middle(model)) {
  const { camera: c, off, share } = settle(whole, toWhole({ ...camera, aim }), model);
  console.log(`Lines laid over the page: around ${c.around.toFixed(2)}, up ${c.up.toFixed(2)}, ${(off / SCALE).toFixed(2)} points off on average, ${(share * 100).toFixed()}% found`);
  // A few small pieces have too few lines to measure by, and the fit can run off. A step is never drawn a few degrees beside the usual angles.
  // Only where a model of its own begins can it be a little beside them, with nearly every line found (step 53 of booklet 2).
  // Pale lines on black pieces can lead the fit astray, so the view it started from has to be the worse one.
  if (matches && explains(whole, model, toWhole({ ...camera, aim })) >= explains(whole, model, c)) { console.log('  Left as it was'); return { ...camera, aim }; }
  const sure = begins && share > 0.9 && off / SCALE < 0.2 && apart(c.around, camera.around) < 3 && Math.abs(c.up - camera.up) < 1;
  if (model.length < 5 && before && !sure && !(ownAngle !== null && apart(c.around, ownAngle) < 2) && (apart(c.around, camera.around) > 2 || Math.abs(c.up - camera.up) > 2)) { console.log('  That is too far off, so the view stays as it was'); return camera; }
  return toLarge(c);
}

// ---- 3. Turn the new piece, then read its place off the page ----
const parked = built.map((p) => body(p.part, p.at));
const turnedGroup = (q, move) => moved(group, q, move);
// Every spot where the piece, turned q quarters, joins what is built. No drawing needed.
const spots = (q) => joinSpots(parked, turnedGroup(q).map((p) => body(p.part, p.at))).map((o) => ({ ...o, q, model: [...built, ...turnedGroup(q, o.move)] }));
const judge = (o, camera) => {
  const colours = compare(large, o.model, camera, false);
  return { ...o, camera, colours, score: o.follows == null ? colours : (colours + o.follows) / 2 };
};
// With a red line, how much of it follows the edges of the new pieces counts as much as the colors.
let tries = 0;
function followLine(camera) {
  let { list, tried } = placeUnits({ target: large, camera, built, units, line: Math.round(1.4 * SCALE * large.f), many });
  tries = tried;
  if (!list.length || list[0].score < GOOD || list[0].follows < 0.75) {
    // Perhaps a piece stands between two studs, on a jumper.
    useHalves(true);
    const again = placeUnits({ target: large, camera, built, units, line: Math.round(1.4 * SCALE * large.f), many });
    tries += again.tried;
    if (again.list.length && again.list[0].score > (list[0]?.score ?? 0) + 0.05) { list = again.list; console.log('Half a stud over, on a jumper, fits better'); } else useHalves(false);
  }
  // The booklet's camera looks at the middle of the model with the new pieces. When they move that, look again from there.
  const aim = list.length ? middle(list[0].model) : camera.aim;
  if (Math.hypot(...aim.map((v, k) => v - camera.aim[k])) > 15) {
    camera = settled(camera, built, aim);
    ({ list, tried } = placeUnits({ target: large, camera, built, units, line: Math.round(1.4 * SCALE * large.f), many }));
    tries += tried;
  }
  return list.map((o) => ({ ...o, camera }));
}
// A finished part with a hinge in it: any of its pieces can be the one that stands straight on the model.
function followCrooked(camera) {
  const unit = units[0], sofar = followLine(camera), found = [];
  const hinge = hingeOf(unit), swings = hinge && sideways(hinge.axis), [px, , pz] = hinge?.base.at ?? [0, 0, 0];
  const spin = (deg, x = 0, z = 0) => { const a = deg * Math.PI / 180, c = Math.cos(a), t = Math.sin(a); return [x - c * x - t * z, 0, z + t * x - c * z, c, 0, t, 0, 1, 0, -t, 0, c]; };
  for (const deg of crooked) {
    // The hinge can be swung further when the part goes on.
    const look = (by) => {
      if (Math.abs(by) > 60 || found.some((o) => o.deg === deg && o.by === by)) return;
      const spun = [unit.map((p) => ({ ...p, at: combine(spin(-deg - by), by && Math.abs(yawOf(p.at) - deg) < 0.1 ? combine(spin(by, px, pz), p.at) : p.at) }))];
      const { list, tried } = placeUnits({ target: large, camera, built, units: spun, line: Math.round(1.4 * SCALE * large.f) });
      tries += tried;
      if (list.length) found.push({ deg, by, spun, list });
    };
    look(0);
    const order = () => found.filter((o) => o.deg === deg).sort((a, b) => b.list[0].rank - a.list[0].rank);
    if (swings) for (let by = -60; by <= 60; by += 10) look(by);
    if (swings && order().length) for (const step of [5, 2, 1, 1]) for (const { by } of [order()[0]]) { look(by - step); look(by + step); }
    const [top] = order();
    console.log(`  Turned so that what stands at ${deg.toFixed(0)} degrees is straight: ${top ? `swung ${top.by} further, red line ${top.list[0].follows.toFixed(3)}, rank ${top.list[0].rank.toFixed(3)}` : 'nothing joins'}; as it was ${sofar[0]?.rank.toFixed(3) ?? 'nothing joins'}`);
  }
  const [first] = found.sort((a, b) => b.list[0].rank - a.list[0].rank);
  if (!first || sofar[0]?.rank >= first.list[0].rank) return sofar;
  units = first.spun;
  return first.list.map((o) => ({ ...o, camera }));
}
// An assembly held by one stud can stand at any angle (the mushrooms of steps 107 to 115). When its own pieces are turned against each other,
// one of them is most likely square to the model, so those angles come first.
function followTurned(camera, u, sofar) {
  const area = Math.round(1.4 * SCALE * large.f), seen = [], unit = units[u], yaw = (at) => ((Math.atan2(at[5], at[3]) * 180 / Math.PI) % 90 + 90) % 90;
  const about = ([x, z], deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), t = Math.sin(a); return [x - c * x - t * z, 0, z + t * x - c * z, c, 0, t, 0, 1, 0, -t, 0, c]; };
  // `by` turns the piece that stands at an angle in the box a little further on its stud, as the box shows that angle only roughly.
  const loose = unit.find((p) => p.pivot);
  const look = (deg, by = 0) => {
    deg = ((deg % 90) + 90) % 90;
    if (seen.some((s) => Math.abs(s.deg - deg) < 0.5 && s.by === by)) return;
    const own = by ? unit.map((p) => (p === loose ? { ...p, at: combine(about(p.pivot, by), p.at) } : p)) : unit;
    const a = deg * Math.PI / 180, c = Math.cos(a), t = Math.sin(a), spun = units.map((v, i) => (i === u ? own.map((p) => ({ ...p, at: combine([0, 0, 0, c, 0, t, 0, 1, 0, -t, 0, c], p.at) })) : v));
    const { list, tried } = placeUnits({ target: large, camera, built, units: spun, line: area });
    tries += tried;
    if (list.length) seen.push({ deg, by, spun, list });
  };
  const order = () => seen.sort((x, y) => y.list[0].rank - x.list[0].rank);
  if (loose) {
    look(0);
    const square = (by) => look(-yaw(loose.at) - by, by);
    for (const by of [-7.5, -3.75, 0, 3.75, 7.5]) square(by);
    for (const step of [1.875, 0.9375]) { const { by, deg } = order()[0]; if (deg) for (const d of [-step, step]) square(by + d); }
  }
  if (!(order()[0]?.list[0].follows > 0.75)) {
    for (let d = 0; d < 90; d += 15) look(d);
    for (const by of [7.5, 3.75]) for (const s of order().slice(0, 2)) for (const d of [-by, by]) look(s.deg + d);
  }
  // Turned nearly straight, with a second stud just beside its place, it stands straight (step 129 of booklet 1).
  let [first] = order(), straight = false;
  if (!first) return null;
  if (offStuds(first.list[0].model, first.list[0].model.slice(built.length))[0]?.turn < 8) {
    look(Math.round(first.deg / 90) * 90, first.by);
    const square = seen.find((s) => s.by === first.by && Math.min(s.deg, 90 - s.deg) < 0.5);
    if (square && square.list[0].rank > first.list[0].rank - 0.3) { first = square; straight = true; }
  }
  console.log(`  Turned ${first.deg.toFixed(1)} degrees${loose ? ` (${first.by} more between its pieces)` : ''}: red line ${first.list[0].follows.toFixed(3)}, rank ${first.list[0].rank.toFixed(3)}; before ${sofar?.follows.toFixed(3) ?? 'nothing'}; other angles ${seen.slice(1, 4).map((s) => `${s.deg.toFixed(1)} ${s.list[0].rank.toFixed(3)}`).join(', ')}`);
  if (sofar && !straight && first.list[0].rank < sofar.rank + 0.1) return null;
  units = first.spun;
  return first.list.map((o) => ({ ...o, camera }));
}
// A hinge is tried in every position it can swing to: first roughly, then by single degrees.
function followHinge(camera, u) {
  const unit = units[u], area = Math.round(1.4 * SCALE * large.f), seen = [];
  const look = (flip, degrees) => {
    if (Math.abs(degrees) > (sideways(hingeOf(unit).axis) ? 170 : 105) || seen.some((s) => s.flip === flip && s.degrees === degrees)) return;
    const bent = units.map((v, i) => (i === u ? swing(unit, flip, degrees) : v)), { list, tried } = placeUnits({ target: large, camera, built, units: bent, line: area });
    tries += tried;
    if (list.length) seen.push({ flip, degrees, bent, best: { ...list[0], camera }, rank: list[0].rank });
  };
  const far = sideways(hingeOf(unit).axis) ? 165 : 90;
  for (const flip of [false, true]) for (let d = -far; d <= far; d += 15) look(flip, d);
  const order = () => seen.sort((a, b) => b.rank - a.rank);
  for (const by of [5, 2, 1]) for (const s of order().slice(0, by === 5 ? 3 : 1)) for (const k of by === 5 ? [-2, -1, 1, 2] : [-1, 1, -2, 2]) look(s.flip, s.degrees + k * by);
  const [first] = order(), at = (s) => s.best.placed.map((p) => [p.q, ...p.move].join()).join(';');
  // Which way it faces and where it stands must be clear. A few degrees more or less are not another answer.
  const other = seen.find((s) => Math.abs(s.degrees - first.degrees) > 12 || at(s) !== at(first) || s.flip !== first.flip);
  console.log(`Hinge swung ${first.degrees} degrees${first.flip ? ', top the other way round' : ''}: rank ${first.rank.toFixed(3)}; next answer ${other.degrees} degrees${other.flip ? ', other way round' : ''}, ${other.rank.toFixed(3)}`);
  console.log(`  around it: ${seen.filter((s) => s.flip === first.flip && Math.abs(s.degrees - first.degrees) < 9).sort((a, b) => a.degrees - b.degrees).map((s) => `${s.degrees}: ${s.rank.toFixed(3)}`).join(', ')}`);
  units = first.bent;
  return [first.best, { ...other.best, bent: other.bent }];
}
// The largest patch of marked pixels and its box. Hairlines are removed, then gaps as wide as a printed line closed.
const grow = (m, w, by) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (v || m[i - 1] || m[i + 1] || m[i - w] || m[i + w] ? 1 : 0)); return m; };
const thin = (m, w, by) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (v && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] ? 1 : 0)); return m; };
function patch(marks, w, h) {
  const core = thin(grow(thin(marks, w, 1), w, 3), w, 2), seen = new Uint16Array(w * h);
  let main = [];
  for (let s = 0; s < core.length; s++) {
    if (!core[s] || seen[s]) continue;
    const group = [s]; seen[s] = 1;
    for (let n = 0; n < group.length; n++) for (const j of [group[n] - 1, group[n] + 1, group[n] - w, group[n] + w]) if (core[j] && !seen[j]) { seen[j] = 1; group.push(j); }
    if (group.length > main.length) main = group;
  }
  const on = new Uint16Array(w * h), box = [w, h, 0, 0];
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
  return left.map((o) => judge({ ...o, placed: [{ ...o, unit: 0 }] }, camera)).sort((x, y) => y.score - x.score);
}

// ---- Without an outline: what the model so far does not explain has to be the new pieces (page-match.js) ----
let views = [], sides = []; // other ways to look at a small model
function matchedView() {
  const [around, up, perUnit, flat] = before, e = evidence(large, 1), aim = middle(built), at = (by, size = 1) => ({ around: around + by, up: Math.abs(up - PARTS_VIEW[1]) < 4 ? PARTS_VIEW[1] : up, scale: perUnit * SCALE * large.f * size, flat: flat ?? 0, aim });
  const turns = Array.from({ length: 15 }, (_, k) => (k + 1) * 22.5);
  // The view of the step before is measured, and can be a bit off when little was built. Nearly every page is drawn from the same height and as large, a multiple of 22.5 degrees round.
  const round = Math.round((around - PARTS_VIEW[0]) / 22.5) * 22.5 + PARTS_VIEW[0], usual = Math.abs(round - around) < 2 && Math.abs(up - PARTS_VIEW[1]) < 2 && Math.abs(perUnit / 0.805 - 1) < 0.025 ? [{ ...at(round - around), up: PARTS_VIEW[1], scale: 0.805 * SCALE * large.f }] : [];
  let list = [...findView(e, built, [at(0)]), ...findView(e, built, usual)];
  if (list[1]?.score > list[0].score - 0.03) list.shift();
  list.length = 1; const asIs = list[0].camera.around;
  views = [];
  if (signs.length || list[0].score < 0.6) {
    // A few more pieces hide a part of the model, so a turned view has to fit clearly better, unless a sign tells that it was turned.
    const others = findView(e, built, [...turns.map((by) => at(by)), ...(signs.length || wasOver ? [0, ...turns].map((by) => ({ ...at(by), over: true })) : [])]);
    console.log(`  ${signs.length ? 'A sign to turn the model' : 'It hardly fits'}: as it was ${list[0].score.toFixed(3)}, turned ${others.slice(0, 3).map((o) => `${((o.camera.around - around + 540) % 360 - 180).toFixed(1)}${o.camera.over ? ' turned over' : ''} ${o.score.toFixed(3)}`).join(', ')}`);
    // The new pieces can hide most of a small model. Then a few views are tried, and the finished step tells which is right.
    if (built.length <= 3) sides = others.slice(0, 6).map((o) => o.camera);
    if (built.length <= 8) views = [...findView(e, built, signs.length ? others.slice(0, 4).map((o) => o.camera) : [at(0)], true).flatMap((o) => [o, ...o.others]), ...others.slice(0, 2)].slice(0, 12).map((o) => o.camera);
    if (others[0].score > list[0].score + (signs.length ? 0 : 0.15)) list = others;
  }
  // Not every turn is one of the usual ones, and a turned model can be seen from a bit higher or lower as well.
  if (list[0].score < 0.45 && list[0].camera.around !== around && list[0].camera.around !== asIs) {
    const from = list.slice(0, 2).map((o) => o.camera), near = (c, by, ups) => by.flatMap((d) => ups.map((u) => ({ ...c, around: c.around + d, up: c.up + u })));
    // The best one that is as high as the last page goes on as well: a page is seldom drawn from another height.
    const [rough, ...more] = findView(e, built, from.flatMap((c) => near(c, [-7.5, 0, 7.5], [-6, 0, 6]))), level = [rough, ...more].find((o) => from.some((c) => Math.abs(c.up - o.camera.up) < 1));
    const fine = findView(e, built, [...new Set([rough, level ?? rough])].flatMap((o) => near(o.camera, [-4, -2, 0, 2, 4], [-3, 0, 3])))[0];
    console.log(`  Closer: ${rough.camera.around.toFixed(1)}/${rough.camera.up.toFixed(1)} ${rough.score.toFixed(3)}, ${fine.camera.around.toFixed(1)}/${fine.camera.up.toFixed(1)} ${fine.score.toFixed(3)}`);
    if (fine.score > list[0].score) list = [fine];
  }
  list[0].camera.around = ((list[0].camera.around + 540) % 360) - 180;
  return list[0];
}
function matched() {
  // A model of its own that starts with a single piece: that piece is all there is to see.
  if (!units.length) {
    const fits = compare(large, built, view.camera);
    console.log(`  The piece alone fits ${fits.toFixed(3)}`);
    return [{ score: fits, fresh: fits, close: false, placed: [], model: built, camera: view.camera, colours: fits, follows: null }];
  }
  let best0 = null;
  // What was built on the page before comes in from the side of the page.
  const edge = calls.filter((a) => a.start[0] < 3 || a.start[0] > canvas.width / SCALE - 3 || a.start[1] < 3), fromAfar = joins ? (edge.length ? edge : calls.length === units.length ? calls : []).map((a) => a.tip) : [];
  if (fromAfar.length) console.log(`  An arrow runs to ${fromAfar.map((a) => a.map(Math.round).join(',')).join(' and ')}`);
  // "4x" in a box with two arrows, or one piece in a box and the same piece without one: some of them have no arrow (steps 58 and 18 of 21319).
  // Then every arrow gets one of them, and the others can go anywhere.
  const aims = units.map((u, i) => { const tips = joins ? fromAfar : called.get(nameOf(u)) ?? [], same = units.map((o, k) => k).filter((k) => nameOf(units[k]) === nameOf(u)); return same.length > tips.length ? tips.slice(same.indexOf(i), same.indexOf(i) + 1) : tips; }).map((tips) => tips.map(([x, y]) => [x * SCALE - L, y * SCALE - T]));
  // A small build that was turned over in its box can go on the model the way it was turned, or the way it stood before.
  const upright = units.map((u) => { if (u.length < 2 || Math.abs(u[0].at[7]) > 0.9) return u; const back = inverse([0, 0, 0, ...u[0].at.slice(3)]); return u.map((p) => ({ ...p, at: combine(back, p.at).map((v, k) => (k < 3 ? v : Math.round(v * 1e4) / 1e4 || 0)) })); });
  const lookWith = (units) => {
    const all = { page: large, whole, camera: view.camera, toWhole, built, units, shown, rests, many };
    if (option('--knows') || option('--keeps')) tellKnown(all);
    if (!aims.some((a) => a.length)) return placeOnPage(all);
    const near = placeOnPage({ ...all, aims, unit: SCALE });
    return near.list.length ? near : placeOnPage(all);
  };
  const look = () => {
    const asIs = lookWith(units);
    if (upright.every((u, i) => u === units[i])) return asIs;
    const other = lookWith(upright), tried = asIs.tried + other.tried;
    for (const o of other.list) for (const p of o.placed) if (upright[p.unit] !== units[p.unit]) p.form = upright[p.unit];
    const [a, b] = [asIs.list, other.list].sort((x, y) => (y[0]?.rank ?? -Infinity) - (x[0]?.rank ?? -Infinity)), ahead = a.length && b.length ? a[0].rank - b[0].rank : Infinity;
    if (a === other.list && a.length) console.log('  Turned back to how it stood before its box turned it, the small build fits better');
    return { list: ahead < 800 ? [...a, { ...b[0], differ: 1000, lead: ahead / 1000 }] : a, tried };
  };
  // --rest "x,y,z,turn" or "x,y,z" and the nine numbers of its turn: where a piece lies that is held by nothing. Written by hand; more than one can be given to choose from.
  const rests = option('--rest')?.split(' ').map((r) => { const [x, y, z, q = 0, ...more] = r.split(',').map(Number), frame = more.length ? [0, 0, 0, q, ...more] : undefined; return frame ? { q: 0, frame, move: place(inverse(frame), [x, y, z]) } : { q, move: [x, y, z] }; }) ?? wheels?.rests;
  const shown = closeups.flatMap(({ crop, element }) => {
    const ways = pictured(crop, units.flat().filter((p) => p.element === element), view.camera), clear = ways.length > 1 && ways[0].score - ways[1].score > 0.1;
    console.log(`  The piece in the box: ${ways.slice(0, 3).map((o) => `turn ${o.q} ${o.score.toFixed(3)}`).join(', ')}`);
    return clear ? [facing(ways[0].piece)] : [];
  });
  let { list, tried } = look();
  const poor = () => !(list[0]?.fresh > 0.7 && list[0].score > 0.8);
  // One or two pieces can be hidden nearly wholly. Then every way to add the new one is looked for on the page as a whole.
  if (poor() && views.length && built.length <= 3 && units.length === 1) {
    const e = evidence(large, 1), { aim, ...angle } = view.camera, angles = [...new Map([views[0], view.camera, ...sides].map((c) => [`${c.around} ${c.over}`, { ...angle, ...c, aim }])).values()];
    const found = [0, 1, 2, 3].flatMap((q) => joinSpotsOn(built, moved(units[0], q, [0, 0, 0])).flatMap((o) => { const model = [...built, ...moved(units[0], q, o.move, o.frame)]; return findView(e, model, angles).map((v) => ({ ...v, right: explains(large, model, v.camera) })); })).sort((a, b) => b.right - a.right);
    views = [...found.slice(0, 5).map((o) => o.camera), ...views];
  }
  if (poor() && views.length) {
    const first = view.camera, key = (c) => `${c.around} ${c.over} ${Math.round(c.x / 4)} ${Math.round(c.y / 4)}`, tested = [];
    for (const c of views) { if (tested.includes(key(c))) continue; tested.push(key(c)); view.camera = { ...c, aim: middle(built) }; const again = look(); if (again.list[0]?.rank > (list[0]?.rank ?? -Infinity) + 1) { list = again.list; best0 = view.camera; } }
    view.camera = best0 ?? first;
    if (best0) console.log(`  Seen from around ${best0.around.toFixed(1)}${best0.over ? ', turned over' : ''}, the finished step fits better`);
  }
  // Another place that explains the page nearly as well can mean that neither is right, and that the piece sits half a stud over.
  const sure = list[0]?.fresh > 0.7;
  if (!sure || list.slice(1).some((o) => o.lead < 0.2 && o.differ > 500)) {
    useHalves(true);
    const again = look();
    if (again.list[0]?.rank > (list[0]?.rank ?? -Infinity) + 1) { list = again.list; console.log('Half a stud over, on a jumper, fits better'); } else useHalves(false);
  }
  tries = tried;
  // Another answer counts when it shows something else, and explains that about as well.
  // Limits from set 76467 with its outline hidden (--trial): wrong answers led by at most 620 there.
  const others = list.slice(1).filter((o) => !(list[0].told && !o.told)), close = others.filter((o) => (o.lead < 0.4 && o.lead * o.differ < 800) || o.lead < 0.025);
  // The best answer also counts when it is the same on both sides of the model and none of the close ones is.
  // What was built in pictures of its own is put on the way it was drawn there, if turning it makes hardly any difference.
  const asDrawn = (o) => benched && list[0].placed[0].q === 0 && o.placed.every((p, i) => p.unit === list[0].placed[i].unit && Math.hypot(...p.move.map((v, k) => v - list[0].placed[i].move[k])) < 1);
  const rival = close.find((o) => !asDrawn(o) && (o.lead <= 0.1 || o.even >= list[0].even));
  if (close.length && !rival) console.log('  A close second is less even on both sides of the model, or only turned');
  if (list[0]) { list[0].close = Boolean(rival); list[0].ahead = Math.min(...others.map((o) => o.lead), 9); list[0].alone = others.every((o) => o.lead > 0.4 && o.lead * o.differ > 3000); /* a sticker spoils the fit, but no other place comes near */ list[0].margin = list.slice(1).map((o) => `${o.differ}*${o.lead.toFixed(2)}`).slice(0, 6).join(' '); }
  list.slice(0, 3).forEach((o, i) => console.log(`  ${i + 1}. page explained ${o.score.toFixed(3)}${i ? `, ${o.differ} pixels differ, behind by ${o.lead.toFixed(2)} on them` : `, new pieces ${o.fresh.toFixed(3)}`}: ${o.placed.map((p) => `${units[p.unit].map((m) => m.part).join('+')} turn ${p.q} ${p.lift ? 'lifted ' : ''}${p.level} ${p.move.join(',')}${p.frame ? ' tilted' : ''}`).join('; ')}`));
  return list.map((o) => ({ ...o, camera: toLarge(o.view), colours: o.score, follows: null, placed: o.placed.map(({ pieces, ...p }) => p) }));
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
      const camera = { ...start, scale: start.scale * zoom, x: start.x + dx, y: start.y + dy }, score = compare(small, built, camera, partly);
      if (score > best.score) best = { score, camera };
    }
    const { camera, score } = tune(small, built, best.camera, { around: 6, up: 3, scale: 0.04, x: 2, y: 2 }, partly);
    sides.push({ camera: { ...camera, scale: camera.scale * enlarge, x: (camera.x - 4) * enlarge + 4, y: (camera.y - 4) * enlarge + 4 }, score });
  }
  // Only the most promising sides are worth a closer look, but never several that are nearly the same.
  const finalists = [];
  for (const s of sides.sort((x, y) => y.score - x.score)) if (finalists.length < 6 && finalists.every((f) => apart(f.camera.around, s.camera.around) > 5)) finalists.push(s);
  const seen = finalists.map((s) => tune(large, built, s.camera, { around: 3, up: 2, scale: 0.02, x: 2, y: 2 }, partly)).sort((x, y) => y.score - x.score);
  // Every page is drawn from about 35 degrees up, so anything far from that only looks alike (step 3 of booklet 3).
  const level = seen.filter((s) => Math.abs(s.camera.up - PARTS_VIEW[1]) < 4);
  if (flags.includes('--thorough') || level.length) console.log(`  Sides: ${seen.map((s) => `${s.camera.around.toFixed(0)}/${s.camera.up.toFixed(0)} ${s.score.toFixed(3)}`).join(', ')}`);
  return level[0] ?? seen[0];
}
const thoroughPlace = (camera) => [0, 1, 2, 3].flatMap(spots).map((o) => judge({ ...o, placed: [{ ...o, unit: 0 }] }, camera)).sort((x, y) => y.score - x.score).slice(0, 8)
  .map((o) => judge(o, tune(large, o.model, camera, { around: 1, up: 1, scale: 0.01, x: 1, y: 1 }, false).camera)).sort((x, y) => y.score - x.score);

// The same picture as on a page before, moved along on the paper: the view of that step, moved as far. Up to four steps back, as the view that was saved with a step
// can be that of the page before it, when its pieces were placed in another way. Each is laid over the page with its lines; "which" are the pieces to do that with.
let pagesBefore = null, pagesDone = 0, pageNow = null;
async function alongViews(most = 4) {
  if (pagesBefore && pagesDone >= most) return pagesBefore;
  pagesBefore ??= [];
  if (opening || begins || threaded || matches || signs.length || option('--from') || standIn || option('--base') && !given || !before) return pagesBefore;
  const sheet = async (n) => { const p = await openPage(doc, n), viewport = p.getViewport({ scale: 2 }), c = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)); await p.render({ canvas: c, canvasContext: c.getContext('2d'), viewport }).promise; return c.getContext('2d').getImageData(0, 0, c.width, c.height); };
  pageNow ??= await sheet(region.page);
  for (const seen = new Set(pagesBefore.map((v) => v.page)); pagesDone < most; ) {
    const back = step - ++pagesDone;
    if (!fs.existsSync(stepFile(back))) { pagesDone = 4; break; }
    const [n, around, up, scale, x, y, flat, ...more] = fs.readFileSync(stepFile(back), 'utf8').match(/^0 !PRINTED (.*)$/m)?.[1].trim().split(/\s+/) ?? [];
    if (!n || more.length || Number(n) === region.page || seen.has(n)) continue; // a view from below or a leaning one has other ways
    seen.add(n);
    const camera = { around: Number(around), up: Number(up), scale: Number(scale), x: Number(x), y: Number(y), flat: Number(flat ?? 0) }, by = movedAlong(await sheet(Number(n)), pageNow, built, camera, 2);
    console.log(`  Page ${n} (step ${back}) ${by?.sure ? `is the same picture, ${by.x} and ${by.y} points along` : 'is no picture of the same'}: ${by ? `${(100 * by.share).toFixed()}% of its lines` : 'too few lines'}`);
    if (!by?.sure) { pagesDone = 4; break; }
    pagesBefore.push({ ...camera, page: n, scale: camera.scale * SCALE, x: (camera.x + by.x) * SCALE - L, y: (camera.y + by.y) * SCALE - T });
  }
  return pagesBefore;
}

// A hinge can stand at another angle on this page than in the model (step 55 of build 2 of booklet 1 of 60494). Then the model as a whole fits from no side.
// What was placed while it was turned, as it goes into the model: back with the half it sits on.
const asSaved = (unit) => { if (!swung) return unit; const back = swung.home(unit); return back ? unit.map((p) => ({ ...p, at: combine(back, p.at) })) : null; };
const eachSaved = (list) => asSaved(list) ?? list.flatMap((p) => asSaved([p]) ?? [p]);
let swung = null;
const hinged = before && !opening && !begins && !threaded && !joins && !matches && (!given || (await alongViews(1)).length) && !flags.includes('--as-saved') ? halves(built) : null;
if (hinged) {
  // The same picture as on a page before is the quickest way, and it also tells where the model stands when a part of it is off the paper (step 69 of the same build).
  // New pieces are looked for along the studs, so the half that stands square stays, and the other one is turned.
  const askew = (half) => { const by = new Map(); for (const p of half) if (p.at[7] > 0.999) { const a = Math.round(yawOf(p.at)) % 90; by.set(a, (by.get(a) ?? 0) + 1); } return [...by].sort((a, b) => b[1] - a[1])[0]?.[0] > 0; };
  const both = [true, false].map((on) => askew(built.filter((_, i) => hinged.swings.has(i) === on))), free = both[0] === both[1];
  let o = null;
  for (const most of [1, 4]) { const views = o?.sure ? [] : await alongViews(most); if (views.length) o = swingOnPage(whole, built, hinged, (half) => (free || !askew(half) ? views.map((v) => ({ ...v, aim: middle(half) })) : [])); }
  if (!o?.sure) { const tried = swingOnPage(whole, built, hinged, (half, turned, wide) => { // each half by itself, from the angle of the step before or a quarter turn from it
    const labels = [0, ...half.map((p) => p.label)], [around, up, perUnit, flat] = before;
    if (wide) {
      const see = (by) => ({ by, o: lay(large, half, { around: around + by, up: PARTS_VIEW[1], scale: 0.805 * SCALE * large.f, flat: 0.00024, aim: middle(half), over: wasOver }, labels, freshLabels) }), best = (list) => list.sort((a, b) => b.o.score - a.o.score)[0]; // the size and angle that nearly every page has
      const about = best([-25, -20, -15, -10, -5, 0, 5, 10, 15, 20, 25].map(see)), closer = best([about, see(about.by - 2.5), see(about.by + 2.5)]);
      return [toWhole(closer.o.camera)];
    }
    return (turned ? [90, 180, 270] : [0]).map((by) => lay(large, half, { around: around + by, up, scale: perUnit * SCALE * large.f, flat, aim: middle(half), over: wasOver }, labels, freshLabels)).sort((a, b) => b.score - a.score).slice(0, 1).map((o) => toWhole(o.camera));
  }); if (!o || tried.sure || tried.stays > o.stays) o = tried; }
  console.log(`A hinge swings ${hinged.swings.size} of ${built.length} pieces. As it is in the model ${(100 * o.was).toFixed()}% of the lines of the half that turns are on the page, ${o.degrees.toFixed(1)} degrees further ${(100 * o.now).toFixed()}%, any other way ${(100 * o.next).toFixed()}%; of the other half ${(100 * o.stays).toFixed()}%`);
  if (o.sure) {
    swung = { ...posed(built, { ...hinged, swings: o.swings }, o.degrees), told: { saved: built, swings: [...o.swings], axis: hinged.axis, degrees: o.degrees }, camera: o.camera };
    swung.saved = built;
    built = swung.model;
    before = [o.camera.around, o.camera.up, o.camera.scale / SCALE, o.camera.flat];
    console.log('  So it is turned that far while looking at this page');
  }
}

// A piece can cover most of a model of a few pieces, so there the angle of the step before counts for more.
// --from around,up[,over[,roll]]: look at the page from there, instead of from where the step before was seen.
const from = option('--from')?.split(',');
if (from) { before = [Number(from[0]), Number(from[1]), ...before.slice(2)]; wasOver = from[2] === 'over'; wasRoll = from[3]; signs.length = 0; }
// Seen from the right side, mostly four in ten or more of the model's lines are on the page. With far fewer the model may be turned, or turned over, in a way that
// the colors do not tell (steps 147 of booklet 2 and 14 of booklet 3 of 60494). Another side counts only when it finds far more of the lines.
function betterSeen(view) {
  const lines = (camera) => settle(whole, toWhole({ ...camera, aim: middle(built) }), built), now = lines(view.camera);
  if (now.share >= 0.34) return view; // 36 to 39 in a hundred was right every time
  const [around, up, perUnit, flat] = before, scale = perUnit * SCALE * large.f, usual = Math.abs(up - PARTS_VIEW[1]) < 4 ? PARTS_VIEW[1] : up, sides = [];
  for (const over of [false, true]) {
    const all = Array.from({ length: 32 }, (_, k) => lay(large, built, { around: around + k * 11.25, up: usual, scale, flat, aim: middle(built), over, roll: 0 }, colourOf, freshLabels)).sort((a, b) => b.score - a.score);
    sides.push(...all.slice(0, 8));
  }
  const good = (list) => list.filter((s) => apart(s.camera.around, s.o.camera.around) < 6 && Math.abs(s.camera.up - s.o.camera.up) < 6 && Math.abs(s.camera.roll ?? 0) < 5).sort((a, b) => b.share - a.share);
  let seen = good(sides.map((o) => ({ o, ...lines(o.camera) })));
  // The picture can lean a little, mostly when it is seen from below, so the best sides get a few more beginnings.
  if (!(seen[0]?.share >= 0.5)) {
    const tops = [false, true].flatMap((over) => seen.filter((s) => !!s.o.camera.over === over).slice(0, 3));
    seen = good([...seen, ...tops.flatMap(({ o }) => [-2, 0, 2].flatMap((by) => [-2.5, 0, 2.5].flatMap((roll) => [0.98, 1.01].map((size) => {
      const near = lay(large, built, { ...o.camera, around: o.camera.around + by, roll, scale: scale * size }, colourOf, freshLabels);
      return { o, ...lines(near.camera) };
    }))))]);
  }
  const [best] = seen;
  console.log(`  Only ${(100 * now.share).toFixed()}% of the model's lines are on the page from there. From elsewhere: ${seen.slice(0, 4).map((s) => `${s.camera.around.toFixed(1)}${s.o.camera.over ? ' from below' : ''} ${(100 * s.share).toFixed()}%`).join(', ')}`);
  if (!best || best.share < 0.38 || best.share < now.share + 0.1) return view;
  const camera = { ...toLarge(best.camera), over: best.o.camera.over };
  camera.around = ((camera.around + 540) % 360) - 180;
  return { ...best.o, camera };
}
// The same picture as on a page before: then the lines tell whether the model stands there. Null when they do not.
async function alongView() {
  if (!line || built.length < 5) return null;
  const best = (swung ? [swung.camera] : await alongViews()).map((v) => settle(whole, { ...v, aim: middle(built) }, built)).sort((a, b) => b.share - a.share)[0];
  if (!best) return null;
  console.log(`  As on that page ${(100 * best.share).toFixed()}% of the model's lines are on this one, ${(best.off / SCALE).toFixed(2)} points off`);
  if (best.share < 0.4) return null;
  const camera = toLarge(best.camera);
  return { camera, score: compare(large, built, camera, partly), lined: true };
}
let slow = flags.includes('--thorough') && !matches, along = pagesBefore?.length && !slow ? await alongView() : null, view = along ?? (matches ? matchedView() : threaded ? { camera: { ...toLarge(axleView), aim: middle(built) }, score: compare(large, built, toLarge(axleView), true) } : slow ? null : quickView());
if (view && !along && !slow && !threaded && !matches && !view.lined && !settles && view.score < GOOD - 0.1) view = await alongView() ?? view; // the colors hardly agree
if (!threaded && !matches && !(ghost && begins && view?.score > 0.55) && (!view || (!settles && view.score < GOOD - (line ? before && built.length < 5 ? 0.2 : 0.1 : 0) && !view.lined))) { if (view) console.log(`Quick view only agrees ${view.score.toFixed(3)}, so looking from every side`); view = thoroughView(); }
console.log(`Already built, alone: ${angles(view)}`);
// Seen from below, the insides of tubes and hollows are printed dark, which the drawing does not have.
if (view.camera.over) large.labels = large.labels.map((v) => (v === DARK ? UNSURE : v));
if ((line || matches || tilts.length) && !threaded) view.camera = settled(view.camera, built); // an axle alone has too few lines to measure by
if (matches && built.length > 40 && !view.camera.over && Math.abs(view.camera.scale / (0.805 * SCALE * large.f) - 1) < 0.03 && Math.abs(view.camera.up - PARTS_VIEW[1]) < 3) {
  const nearer = nearestLines(large, whole, built, view.camera, toWhole, 0.805 * SCALE * large.f);
  if (nearer) { view.camera = { ...view.camera, ...toLarge(nearer.camera) }; console.log(`  A bit off: ${(100 * nearer.was).toFixed()}% of its lines are on the page, nearby ${(100 * nearer.share).toFixed()}%, around ${view.camera.around.toFixed(2)}, up ${view.camera.up.toFixed(2)}`); }
}
if (line && !threaded && !matches && !begins && !opening && !swung && before && !from && built.length >= 5) view = betterSeen(view);
if (withRing) {
  whole.labels = withRing; large.labels = shrink(whole, largest).labels; hides(large);
  if (view.camera.over) large.labels = large.labels.map((v) => (v === DARK ? UNSURE : v));
}
if (!view.camera.aim) view.camera = { ...view.camera, aim: middle(built) };
if (rankFile) {
  if (swung) throw new Error('The model stands with its hinge at another angle here');
  const models = rankFile.options.map((l) => [...built, ...l.map((p) => ({ ...p, label: paletteOf.get(p.colour) }))]);
  fs.writeFileSync(`${option('--rank')}.out`, JSON.stringify({ view: view.score, ranks: rankModels(whole, models, toWhole(view.camera)) }));
  process.exit(0);
}
if (viewFile) {
  fs.writeFileSync(viewFile, JSON.stringify({ page: region.page, left: L, top: T, size: SCALE, camera: toWhole(view.camera), score: view.score, w: whole.w, h: whole.h, box: whole.box, colours: [...paletteOf], labels: Buffer.from(whole.labels.buffer, whole.labels.byteOffset, whole.labels.byteLength).toString('base64') }));
  process.exit(0);
}
// Also kept this early, for when the program gives up on the way to the places: then there is something to ask about all the same.
if ((option('--knows') || option('--keeps')) && !matches && !opening && built.length && units.length) tellKnown({ page: large, whole, camera: view.camera, toWhole, built, units }, true);
// The pins and holes that a pulled out unit is in line with, on the side it is pulled out to.
function alongPins(model, pulled, seen, camera, home = false) { // home: it is on the pin already
  const page = { ...camera, flat: 0 };
  return pinSpots(model, pulled).map((o) => {
    const [x, y] = project(o.move, camera), [dx, dy] = project(o.way, page), size = Math.hypot(dx, dy) || 1, px = seen.x - camera.x - x * camera.scale, py = seen.y - camera.y - y * camera.scale;
    return { ...o, back: -(px * dx + py * dy) / size / camera.scale, aside: Math.abs(px * dy - py * dx) / size / camera.scale };
  }).filter((o) => (home ? Math.abs(o.back) < 3 && o.aside < 3 : o.back > 5 && o.aside < 5)).sort((a, b) => a.aside - b.aside);
}
const pulledPeg = !joins && blobs.length === 1 && units.length === 1 && freePegs(units[0]).length ? blobs[0] : null;
const lifted = (pulledPeg ? [] : blobs).map((blob) => {
  const list = recogniseLifted(blob, whole, toWhole(view.camera), units, joins ? [] : [...framesOf(built), ...(units.some(onAxle) ? axleFrames(built) : [])]).filter((o, i, all) => all.findIndex((p) => p.unit === o.unit && p.q === o.q && p.frame === o.frame) === i)
    .filter((o) => !o.frame || threaded || !onAxle(units[o.unit]) || !onAxle(built) || slides(built, moved(units[o.unit], o.q, [0, 0, 0], [0, 0, 0, ...o.frame.slice(3)]), { ...toWhole(view.camera), flat: 0 }, o).some((s) => s.aside < 4));
  let best = threaded ? byEnds(blob, list, units[0]) : list[0];
  const unit = units[best?.unit]; // the best spot of each turn
  const alike = (q) => unit.length === 1 && !turnsOnTheSpot(unit[0]).some((t) => t.q === (q - best.q + 4) % 4);
  // A half turn of a symmetric piece gives the same drawing, which is no other answer.
  const other = list.find((o) => units[o.unit][0].element !== unit[0].element || o.frame !== best.frame || (o.q !== best.q && !(alike(o.q) && best.score - o.score < 0.01) && !threaded && !(best.frame && onAxle(unit) && best.score - o.score < 0.01))) ?? // round about an axle, so its turn does not matter
    { score: 0 };
  if (!best) throw new Error('A lifted piece looks like none of the new pieces');
  console.log(`Lifted off the model: ${unit.map((p) => p.element).join('+')}, turn ${best.q}, agreement ${best.score.toFixed(3)}, next ${other.score.toFixed(3)}`);
  // A small shape seldom agrees well, so a clear lead counts too. Its arrows must fit as well.
  // The same piece lying another way can look much alike. Then its arrow tells: it has to run along the studs and end at one.
  let told = false;
  // A brick with a hole can look the same whichever way it is turned. It goes on a pin, so its hole is in line with one.
  if (!threaded && !joins && best.score >= 0.5 && best.score - other.score < 0.08 && freeTips([...built, ...unit]).length) {
    const near = list.filter((o) => o.score > best.score - 0.08), fits = near.filter((o) => alongPins(built, moved(units[o.unit], o.q, [0, 0, 0], o.frame && [0, 0, 0, ...o.frame.slice(3)]), o, toWhole(view.camera)).length);
    // Half a turn puts the same hole on the same pin.
    if (fits.length && near.every((o) => units[o.unit][0].element === unit[0].element) && fits.every((o) => String(o.frame) === String(fits[0].frame) && (o.q - fits[0].q) % 2 === 0)) {
      console.log(`  Of ${near.length} ways it could be turned, ${fits.length} put${fits.length === 1 ? 's' : ''} it in line with a pin: turn ${fits.map((o) => o.q).join(' or ')}`);
      best = fits[0]; told = true;
    }
  }
  // An axle with a head goes in tip first: the other way round its head stops it right away (step 159).
  if (!told && !threaded && !joins && unit.length === 1 && isShaft(unit[0].part) && best.score >= 0.5 && best.score - other.score < 0.08) {
    const near = list.filter((o) => o.score > best.score - 0.08).map((o) => ({ o, far: slides(built, moved(units[o.unit], o.q, [0, 0, 0], o.frame && [0, 0, 0, ...o.frame.slice(3)]), { ...toWhole(view.camera), flat: 0 }, o).find((s) => s.aside < 6)?.far ?? 0 })).sort((a, b) => b.far - a.far || b.o.score - a.o.score);
    const deepest = near.filter((n) => n.far > near[0].far - 1).sort((a, b) => b.o.score - a.o.score), rest = near.filter((n) => !deepest.includes(n));
    console.log(`  Slides in ${near.map((n) => `${n.far.toFixed(0)} (turn ${n.o.q})`).join(', ')}`);
    if (near.every((n) => units[n.o.unit][0].element === unit[0].element) && near[0].far > 0 && rest.every((n) => n.far < near[0].far - 15) && deepest.every((n) => String(n.o.frame) === String(deepest[0].o.frame))) { best = deepest[0].o; told = true; }
  }
  if (!told && !threaded && !joins && best.score >= 0.5 && best.score - other.score < 0.08 && list.filter((o) => o.score > best.score - 0.08).every((o) => units[o.unit][0].element === unit[0].element)) {
    const ways = [...Map.groupBy(list.filter((o) => o.score > best.score - 0.08), (o) => String(o.frame)).values()].map(([o]) => ({ o, miss: seat(blob, o, whole, toWhole(view.camera), built, unit)[0]?.miss ?? Infinity })).sort((a, b) => a.miss - b.miss);
    told = ways[0].o === best && ways[0].miss < 8 && (ways[1]?.miss ?? Infinity) > 12;
    console.log(`  Its arrow ends ${ways.map((w) => w.miss.toFixed(1)).join(', ')} off, by the way it lies${told ? ': that settles it' : ''}`);
  }
  // Upright arrows below it: it comes straight down, so it does not lie on its side, whatever it goes on (step 25 of booklet 2, on a piece that is new as well).
  if (!told && !threaded && !joins && !best.frame && best.score >= GOOD && best.score - other.score < CLEAR) {
    const { w, h } = whole, upright = Array.from({ length: blob.box[2] - blob.box[0] }, (_, k) => blob.box[0] + k).filter((x) => { let run = 0; for (let y = blob.box[3] - 10; y < Math.min(h, blob.box[3] + 40 * SCALE); y++) { if (blob.before[y * w + x] === RED) { if (++run > 7 * SCALE) return true; } else run = 0; } return false; }).length;
    told = upright > 1 && list.filter((o) => o.score > best.score - CLEAR && !o.frame).every((o) => units[o.unit][0].element === unit[0].element && (o.q === best.q || alike(o.q)));
    if (told) console.log('  Its arrows are upright, so it stands upright as well');
  }
  if (!told && (best.score < (threaded ? 0.4 : 0.5) || !threaded && best.score - other.score < (best.score < GOOD ? 0.08 : CLEAR))) throw new Error('Cannot tell which piece is lifted off the model');
  units.splice(best.unit, 1);
  return { blob, seen: best, unit };
});
if (joins && !lifted.length && !settles && !line && !matches) throw new Error('Cannot find the model that joins on the page');
function hungChain(camera) {
  const list = hangChain(built, units[0][0], camera, large), kept = [];
  for (const o of list) {
    console.log(`  Chain, studs ${o.up > 0 ? 'up' : 'down'}, from ${o.model[0].at.slice(0, 3).join(',')} to ${o.model.at(-1).at.slice(0, 3).join(',')}: red line ${o.follows.toFixed(3)}, colors ${o.colours.toFixed(3)}, lines on the rings ${o.lines.toFixed(3)}`);
    const start = o.model[0].at.slice(0, 3), unit = o.model.map((p) => ({ ...p, at: [...p.at.slice(0, 3).map((v, k) => v - start[k]), ...p.at.slice(3)] }));
    kept.push({ ...judge({ model: [...built, ...o.model], follows: o.follows }, camera), rank: o.rank, unit, placed: [{ unit: kept.length, q: 0, move: start, level: 'hanging', covers: [], holds: [] }] });
  }
  if (kept.length) units = kept.map((o) => o.unit);
  return kept;
}
// Red pieces already built have the color of the red line, but the model shows where they are (the mushrooms from step 107 on).
if (line && !joins) {
  const reds = new Set(built.filter((p) => p.label !== DARK && isRed(palette[p.label - 1])).map((p) => p.label));
  if (reds.size) for (const [t, camera] of [[large, view.camera], [whole, toWhole(view.camera)]]) {
    const mine = draw(built, camera, t.w, t.h).map((v) => (v && v !== DARK && reds.has(colourOf[v]) ? colourOf[v] : 0));
    // The caps' own edges are left alone, except for the pixel or two that a drawing can be off.
    let wide = mine;
    for (let n = 0; n < 2; n++) wide = wide.map((v, i) => v || wide[i - 1] || wide[i + 1] || wide[i - t.w] || wide[i + t.w] || 0);
    let count = 0;
    t.printed = Uint16Array.from(t.labels);
    t.labels.forEach((v, i) => { if (v === RED && wide[i]) { t.labels[i] = wide[i]; count++; } });
    if (t === large && count) console.log(`  ${count} red pixels belong to red pieces that are there already`);
  }
}
const viewed = { drawings: work.drawings, time: performance.now() };
// A chain hangs loosely between two posts, so its links are placed one by one.
const chained = line && units.length === 1 && units[0].length === 1 && isChain(units[0][0].part);
// Most of the page looks the same either way, so only where two answers differ counts.
const duelOf = (best, next) => {
  const [a, b] = [best, next].map((o) => draw(o.model, view.camera, large.w, large.h).map((v) => (v && v !== DARK ? o.model[v - 1].label : v)));
  let mine = 0, theirs = 0, differ = 0;
  a.forEach((v, i) => { const t = large.labels[i]; if (v === b[i] || t === UNSURE || t === RED) return; differ++; if (v === t) mine++; if (b[i] === t) theirs++; });
  return { differ, mine: mine / Math.max(1, differ), theirs: theirs / Math.max(1, differ) };
};
// Every place on a pin, tilted all the way round in rough steps, and the best ones ever finer.
const tilted = () => {
  const own = joins.map((p) => ({ ...p, label: paletteOf.get(p.colour) })), tried = new Map();
  const look = (k, angle) => {
    const key = `${k} ${angle}`, frame = tilts[k].at(angle);
    if (!tried.has(key)) tried.set(key, { k, angle, ...judge({ model: [...built, ...moved(own, 0, [0, 0, 0], frame)], placed: [{ unit: 0, own, q: 0, move: [0, 0, 0], frame, level: 'on a pin', covers: [], holds: [] }] }, view.camera) });
    return tried.get(key);
  };
  const ranked = () => [...tried.values()].sort((x, y) => y.score - x.score);
  tilts.forEach((_, k) => { for (let a = -180; a < 180; a += 20) look(k, a); });
  for (const by of [10, 5, 2, 1, 0.5]) for (const o of ranked().filter((o, i, all) => i < 40 && all.findIndex((p) => p.k === o.k) === i)) for (const d of [-by, by]) look(o.k, o.angle + d);
  // When a hole of it comes in line with one in the model, or with a rod, that gives the angle exactly (step 158).
  {
    const [o] = ranked(), off = (a) => outOfLine(built, moved(own, 0, [0, 0, 0], tilts[o.k].at(a)), tilts[o.k].line), near = Array.from({ length: 121 }, (_, i) => o.angle + (i - 60) / 40).sort((a, b) => off(a) - off(b))[0];
    if (off(near) < 0.2) { const exact = look(o.k, near); if (exact.score > o.score - 0.01) { exact.score = o.score + 1e-6; console.log(`  At ${near.toFixed(2)} degrees its other hole is in line with the model, ${off(near).toFixed(2)} units off`); } }
  }
  const best = ranked().filter((o, i, all) => all.findIndex((p) => p.k === o.k) === i);
  for (const o of best) console.log(`  On the pin at ${tilts[o.k].move.join(',')}, turn ${tilts[o.k].q}: tilted ${o.angle} degrees, agreement ${o.score.toFixed(3)}`);
  units = [own];
  if (best[1]) best[0].duel = duelOf(best[0], best[1]);
  return best;
};
const folded = () => {
  const list = folds.map((o) => {
  const placed = [[o.arm, o.armAt], [o.end, o.endAt]].map(([unit, frame], k) => ({ unit: k, own: unit.map((p) => ({ ...p, label: paletteOf.get(p.colour) })), q: 0, move: [0, 0, 0], frame, level: k ? 'on a stud' : 'on a pin', covers: [], holds: [] }));
  const judged = judge({ placed, model: [...built, ...placed.flatMap((p) => moved(p.own, 0, [0, 0, 0], p.frame))] }, view.camera);
  console.log(`  Folded ${o.angle.toFixed(1)} degrees, ${o.off.toFixed(2)} units off, its end on ${o.on} stud${o.on === 1 ? '' : 's'}: agreement ${judged.score.toFixed(3)}`);
  return judged;
  }).sort((x, y) => y.score - x.score), [best, next] = list;
  units = [folds[0].arm, folds[0].end].map((u) => u.map((p) => ({ ...p, label: paletteOf.get(p.colour) })));
  if (next) best.duel = duelOf(best, next);
  return list;
};
// Windows that were built in boxes of their own go on the studs, often side by side within one red line, and the glass of some stands open (step 49 of build 2 of 6650709.pdf).
function glaze() {
  const own = units.map((u) => u.map((p) => ({ ...p, label: paletteOf.get(p.colour) }))), fit = redFit(built, view.camera, { ...large, labels: large.printed ?? large.labels }), bodies = built.map((p) => body(p.part, p.at));
  const open = (u, deg) => [own[u][0], { ...own[u][1], at: combine(own[u][0].at, swungGlass(deg)) }], put = (o) => moved(open(o.u, o.deg), o.q, o.move);
  const clear = (a, b) => { const o = overlap({ part: a[0].part, at: a[0].at }, b[0], 1); return !o.count || o.depth < 2; };
  const seen = (set) => { const parts = set.map(put), model = parts.flat(), s = fit.look(model); return s && { set, ...s, ...judge({ model: [...built, ...model], follows: s.follows }, view.camera), rank: s.rank }; };
  // Its middle lies within what the red line takes in.
  const reds = [...(large.printed ?? large.labels).keys()].filter((i) => (large.printed ?? large.labels)[i] === RED), xs = reds.map((i) => i % large.w).sort((a, b) => a - b), ys = reds.map((i) => Math.floor(i / large.w)).sort((a, b) => a - b), ends = [xs[0], ys[0], xs.at(-1), ys.at(-1)];
  const inside = (o) => { const [p] = put(o), [x, y] = project(place(p.at, [0, 36, 0]), view.camera), X = view.camera.x + x * view.camera.scale, Y = view.camera.y + y * view.camera.scale; return X > ends[0] && X < ends[2] && Y > ends[1] && Y < ends[3]; };
  const t0 = performance.now();
  const better = (a, b) => b.score + b.follows - a.score - a.follows;
  const lists = own.map((unit, u) => [0, 1, 2, 3].flatMap((q) => joinSpots(bodies, moved([unit[0]], q, [0, 0, 0]).map((p) => body(p.part, p.at))).map((o) => ({ u, q, deg: 0, move: o.move, covers: o.covers, holds: o.holds })))
    .filter((o) => o.covers.length >= (own[u][0].part.startsWith('60593') ? 2 : 4) && inside(o)).map((o) => seen([o])).filter(Boolean).sort((a, b) => b.follows - a.follows).slice(0, 10).map((o) => o.set[0]));
  console.log(`  Places for the windows: ${lists.map((l) => l.length).join(', ')}; ${Math.round(performance.now() - t0)} ms`);
  let sets = [[]];
  for (const list of lists) sets = sets.flatMap((set) => list.filter((o) => set.every((s) => clear(put(s), put(o)))).map((o) => [...set, o]));
  let list = sets.map(seen).filter(Boolean).sort(better).slice(0, 4);
  // Under glass that stands open there is a gap, and the red line goes around that as well.
  const camera = toWhole(view.camera), printed = whole.printed ?? whole.labels, { w, h } = whole;
  const enclosed = (drawn) => { // the empty places that nothing leads to from outside
    const out = new Uint8Array(w * h), next = [0];
    out[0] = 1;
    while (next.length) { const n = next.pop(), x = n % w; for (const m of [x ? n - 1 : -1, x < w - 1 ? n + 1 : -1, n - w, n + w]) if (m >= 0 && m < w * h && !out[m] && !drawn[m]) { out[m] = 1; next.push(m); } }
    return out.map((v, n) => (v || drawn[n] ? 0 : 1));
  };
  const near = (all, n, r) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (all(n + dy * w + dx)) return true; return false; };
  const gapOf = (s, reach = Math.round(1.2 * SCALE)) => {
    const inner = enclosed(draw([put(s)[0]], camera, w, h)), red = [];
    inner.forEach((v, n) => { if (v && printed[n] === RED && !near((m) => !inner[m], n, reach)) red.push(n); });
    if (red.length < 10 * SCALE) return null; // no red line in the opening: it is closed
    const look = (deg) => {
      const gap = enclosed(draw(put({ ...s, deg }), camera, w, h)), edge = [], on = new Uint8Array(w * h);
      gap.forEach((v, n) => { if (v && !(gap[n - 1] && gap[n + 1] && gap[n - w] && gap[n + w])) { edge.push(n); on[n] = 1; } });
      return { deg, fits: edge.length < 10 * SCALE ? 0 : Math.min(edge.filter((n) => near((m) => printed[m] === RED, n, 2)).length / edge.length, red.filter((n) => near((m) => on[m], n, reach)).length / red.length) };
    };
    const best = (all) => all.map(look).sort((a, b) => b.fits - a.fits)[0];
    let found = best([-75, -60, -50, -40, -30, -20, -10, 10, 20, 30, 40, 50, 60, 75]);
    for (const by of [5, 2.5, 1]) found = best([-by, 0, by].map((d) => found.deg + d));
    return found;
  };
  if (list[0]?.follows > 0.5) list = list.map((o) => ({ ...o, set: o.set.map((s) => {
    const gap = windowOf(own[s.u][0].part, own[s.u][1].part).tilts && gapOf(s);
    if (gap) console.log(`  The glass of the window at ${s.move.map((v) => Math.round(v * 10) / 10).join(',')} fits the red line in it when it is ${gap.deg} degrees open: ${gap.fits.toFixed(3)}`);
    return gap && gap.fits > 0.6 ? { ...s, deg: gap.deg } : s;
  }) })).map((o) => ({ ...o, ...seen(o.set) })).sort(better);
  for (const o of list.slice(0, 5)) console.log(`  Windows ${o.set.map((s) => `at ${s.move.map((v) => Math.round(v * 10) / 10).join(',')} turn ${s.q}${s.deg ? `, ${s.deg} degrees open` : ''}`).join('; ')}: red line ${o.follows.toFixed(3)}, colors ${o.colours.toFixed(3)}, agreement ${o.score.toFixed(3)}`);
  if (!(list[0]?.follows > 0.5)) return [];
  units = list[0].set.map((s) => open(s.u, s.deg));
  return list.slice(0, 5).map((o) => ({ ...o, placed: o.set.map((s) => ({ unit: s.u, q: s.q, move: s.move, level: 'on top', covers: s.covers, holds: s.holds })) }));
}
const asBuilt = units[0]; // before any other way to turn it is tried
const stemmed = !pulledPeg && line && !joins && units.length === 1 && units[0].some((p) => stalk(p.part)); // no studs hold it, so it has a way of its own below
const roof = line && !joins && !onPole && ontoHinges(built, units); // onto hinges that are there already, at an angle
const glazed = windowed && line && !joins && !slow && units.length < 4 && units.every((u) => u.length === 2 && windowOf(u[0].part, u[1].part)) ? glaze() : []; // windows with their glass
if ((option('--knows') || option('--keeps')) && !matches && !opening && built.length && units.length && view) tellKnown({ page: large, whole, camera: view.camera, toWhole, built, units });
let options = glazed.length ? glazed : matches ? matched() : stemmed || pulledPeg || onPole || roof ? [] : tilts.length ? tilted() : folds.length ? folded() : chained ? hungChain(view.camera) : slow && !line ? [] : line || begins && !units.length ? (crooked.length ? followCrooked(view.camera) : units.some(hingeOf) ? followHinge(view.camera, units.findIndex(hingeOf)) : followLine(view.camera)) : quickPlace(view.camera);
if (units.length && !line && !matches && !settles && !pulledPeg && (!options.length || options[0].score < GOOD)) {
  if (!slow) { console.log(`Quick placing does not fit the page (${options[0]?.score.toFixed(3) ?? 'nothing joins'}), so looking from every side`); }
  slow = true; options = thoroughPlace(view.camera);
}
if (line && !joins && !chained && !stemmed && !pulledPeg && !onPole && !roof && !units.some(hingeOf) && !(options[0]?.follows > 0.75) && units.length && (units.every((u) => u.length > 1) || units.length === 1 && options[0]?.placed[0]?.covers.length === 1 && options[0].follows < 0.65)) { // a single piece on one stud as well, such as the tile of step 33 of booklet 2
  const t0 = performance.now(), { found, hosts } = swivelOn(built, units.map((u) => u.map((p) => ({ ...p, label: paletteOf.get(p.colour) }))), view.camera, large);
  for (const o of found) console.log(`  Swivelled on one stud at ${o.frame.slice(0, 3).map((v) => v.toFixed(1)).join(',')}, ${o.deg.toFixed(1)} degrees: red line ${o.follows.toFixed(3)}, colors ${o.colours.toFixed(3)}, rank ${o.rank.toFixed(3)}, next ${o.next.toFixed(3)}`);
  console.log(`  ${hosts} studs stand alone; tried in ${Math.round(performance.now() - t0)} ms`);
  if (found.length === units.length && found.every((o) => o.follows > 0.7 || (o.follows > 0.5 && o.colours > 0.8 && o.rank > o.next + 0.5))) { // other pieces can hide part of the line
    const model = [...built, ...found.flatMap((o) => moved(units[o.u], 0, [0, 0, 0], o.frame))], follows = found.reduce((sum, o) => sum + o.follows, 0) / found.length;
    if (follows > (options[0]?.follows ?? 0) + 0.1) options = [{ ...judge({ model, follows }, view.camera), rank: found.reduce((sum, o) => sum + o.rank, 0), placed: found.map((o) => ({ unit: o.u, q: 0, move: [0, 0, 0], frame: o.frame, level: 'on one stud', covers: [], holds: [] })) }];
  }
}
if (line && !joins && !chained && !stemmed && !pulledPeg && !onPole && !roof && !units.some(hingeOf) && !(options[0]?.follows > 0.75) && options[0]?.placed[0]?.level !== 'on one stud') for (const [u, unit] of units.entries()) {
  if (unit.length < 2 || options[0]?.follows > 0.75) continue;
  const turnedTo = followTurned(options[0]?.camera ?? view.camera, u, options[0]);
  if (turnedTo) options = turnedTo;
}
// A pin goes straight into a hole of the model, up to its collar (step 149). A rod goes through a hollow pin, and a tube over a rod (steps 153 and 154).
// Several of the same pin can go in at once.
if (line && !joins && units.length > 0 && units.every((u) => u.length === 1 && u[0].element === units[0][0].element) && (pin(units[0][0].part) || (units.length === 1 && long(units[0][0].part))) && !(options[0]?.follows > 0.75)) {
  const [own] = units[0], piece = { ...own, label: paletteOf.get(own.colour) }, fit = redFit(built, view.camera, { ...large, labels: large.printed ?? large.labels }); // over a red piece its line cannot be told from the piece
  // Two pins cannot be in the same stretch of a hole.
  const size = (p) => { const [a, b] = pin(p.part).span; return b - a; }, meet = (p, at) => { const d = at.slice(0, 3).map((v, k) => v - p.at[k]), along = Math.abs(d.reduce((sum, v, k) => sum + v * p.at[3 + 3 * k], 0)); return along < (size(p) + size(own)) / 2 - 1 && Math.hypot(...d) ** 2 - along ** 2 < 100; };
  const list = (long(own.part) ? threadSpots(built, own.part) : built.flatMap((host) => pinned(host.part, own.part).filter((o) => o.roll === 0).map((o) => combine(host.at, o.at))).filter((at) => !built.some((p) => pin(p.part) && meet(p, at))))
    .filter((at, i, all) => all.findIndex((o) => Math.hypot(...[0, 1, 2].map((k) => o[k] - at[k])) < 1) === i)
    .map((at) => ({ at, ...fit.look([{ ...piece, at }], units.length > 1) })).filter((o) => o.model).sort((x, y) => y.rank - x.rank);
  for (const o of list.slice(0, 3)) console.log(`  ${pin(own.part) ? 'Pin in a hole' : 'Along a line'}, at ${o.at.slice(0, 3).map((v) => Math.round(v * 10) / 10).join(',')}: red line ${o.follows.toFixed(3)}, colors ${o.colours.toFixed(3)}, rank ${o.rank.toFixed(3)}`);
  // Each pin is judged by its own outline, so the best ones that do not get in each other's way go in together, and the next one of them is the rival.
  const sets = [], free = (some, o) => !pin(own.part) || !some.some((s) => meet({ ...piece, at: s.at }, o.at)), first = [];
  for (const o of list) if (first.length < units.length && free(first, o)) first.push(o);
  if (first.length === units.length) {
    sets.push(first);
    for (const o of list) if (!first.includes(o) && sets.length < 5 && free(first.slice(0, -1), o)) sets.push([...first.slice(0, -1), o]);
    // For a long list, every way to spread them over the best holes, not only another hole for the last one (step 10 of booklet 2 of 60494).
    if (many) {
      let ways = [[]];
      for (let k = 0; k < units.length; k++) ways = ways.flatMap((w) => list.slice(0, 16).slice(w.length ? list.indexOf(w.at(-1)) + 1 : 0).filter((o) => free(w, o)).map((o) => [...w, o])).slice(0, 5000);
      const told = new Set(sets.map((s) => s.map((o) => list.indexOf(o)).sort((x, y) => x - y).join()));
      sets.push(...ways.filter((w) => !told.has(w.map((o) => list.indexOf(o)).join())).map((w) => ({ w, rank: w.reduce((sum, o) => sum + o.rank, 0) })).sort((x, y) => y.rank - x.rank).slice(0, 79 - sets.length).map((o) => o.w));
    }
  }
  const mean = (set, of) => set.reduce((sum, o) => sum + o[of], 0) / set.length;
  if (sets.length && mean(first, 'follows') > (options[0]?.follows ?? 0) + 0.1) options = sets.map((set) => ({ ...judge({ model: [...built, ...set.flatMap((o) => o.model)], follows: mean(set, 'follows') }, view.camera), rank: set.reduce((sum, o) => sum + o.rank, 0), placed: set.map((o, unit) => ({ unit, q: 0, move: [0, 0, 0], frame: o.at, level: 'in a hole', covers: [], holds: [] })) }));
}
// A piece with a bar of its own can sit in a clip, either end up (the tile with a pin of step 19 of the cabin in 60494).
if (line && !joins && units.length === 1 && units[0].length === 1 && !(options[0]?.follows > 0.75) && !pulledPeg && !stemmed && !onPole && clipsIn(built).length && !pin(units[0][0].part) && clipBars(units[0][0].part).length) {
  const [own] = units[0], piece = { ...own, label: paletteOf.get(own.colour) }, fit = redFit(built, view.camera, { ...large, labels: large.printed ?? large.labels }), seen = new Set();
  const list = clipsIn(built).flatMap((c) => Array.from({ length: 8 }, (_, k) => inClip(c, own.part, k * 45)).flat().map((o) => ({ at: o.at, c })))
    .filter(({ at }) => { const key = solid({ ...piece, at }); return !seen.has(key) && seen.add(key); })
    .map((o) => ({ ...o, ...fit.look([{ ...piece, at: o.at }]) })).filter((o) => o.model).sort((x, y) => y.rank - x.rank).slice(0, 12)
    .filter(({ at, c }) => built.every((p, i) => { const o = overlap({ part: own.part, at }, p, 1); return !o.count || o.depth < (i === c.piece ? 4 : 2); }));
  for (const o of list.slice(0, 3)) console.log(`  In the clip of ${built[o.c.piece].part}, at ${o.at.slice(0, 3).map((v) => Math.round(v * 10) / 10).join(',')}${o.at[7] < -0.9 ? ', upside down' : ''}: red line ${o.follows.toFixed(3)}, colors ${o.colours.toFixed(3)}, rank ${o.rank.toFixed(3)}`);
  if (list[0]?.follows > (options[0]?.follows ?? 0) + 0.1) options = list.slice(0, 5).map((o) => ({ ...judge({ model: [...built, ...o.model], follows: o.follows }, view.camera), rank: o.rank, placed: [{ unit: 0, q: 0, move: [0, 0, 0], frame: o.at, level: 'in a clip', covers: [], holds: [] }] }));
}
// Tools hang in clips by their handles, one in each clip, at any height and turned any way (step 57 of build 2 of booklet 1 of 60494).
if (line && !joins && units.length && units.every((u) => u.length === 1 && grips(u[0].part).length) && !(options[0]?.follows > 0.75) && !pulledPeg && !stemmed && !onPole && clipsIn(built).length >= units.length) {
  const fit = redFit(built, view.camera, { ...large, labels: large.printed ?? large.labels }), clips = clipsIn(built).filter((c, i, all) => all.findIndex((o) => Math.hypot(...o.at.map((v, k) => v - c.at[k])) < 1) === i), begun = performance.now();
  const free = (own, at, c) => built.every((p, i) => { const o = overlap({ part: own.part, at }, p, 1); return !o.count || o.depth < (i === c.piece ? 4 : 2); });
  const lists = units.map(([own]) => {
    const piece = { ...own, label: paletteOf.get(own.colour) }, seen = new Map();
    const look = (o) => { const key = [clips.indexOf(o.c), o.h, o.side, o.t.toFixed(1), (o.deg + 360) % 360].join(' '); if (!seen.has(key)) { const at = atHandle(o.c, grips(own.part)[o.h], o.t, o.side, o.deg), s = fit.look([{ ...piece, at }], units.length > 1); seen.set(key, s?.model ? { ...o, at, ...s } : null); } return seen.get(key); };
    const some = (list, n) => list.map(look).filter(Boolean).sort((a, b) => b.rank - a.rank).slice(0, n);
    return clips.flatMap((c) => {
      const from = grips(own.part).flatMap(({ long }, h) => { const room = Math.max(0, long - 2 * c.half), steps = Math.ceil(room / 6); return Array.from({ length: steps + 1 }, (_, n) => long / 2 - room / 2 + (steps ? room * n / steps : 0)).flatMap((t) => [1, -1].flatMap((side) => Array.from({ length: 8 }, (_, k) => ({ c, h, t, side, deg: k * 45 })))); });
      let best = some(from, 12);
      for (const [by, turn] of [[3, 22.5], [1.5, 15], [0.75, 7.5]]) best = some([...best, ...best.slice(0, 4).flatMap((o) => [[by, 0], [-by, 0], [0, turn], [0, -turn], [by, turn], [-by, -turn]].map(([d, r]) => ({ c: o.c, h: o.h, side: o.side, t: o.t + d, deg: o.deg + r })).filter((q) => { const { long } = grips(own.part)[q.h], half = Math.min(c.half, long / 2); return q.t >= half - 0.01 && q.t <= long - half + 0.01; }))], 12);
      return best.filter((o) => free(own, o.at, c)).slice(0, 4);
    }).sort((a, b) => b.rank - a.rank);
  });
  units.forEach(([own], i) => { for (const o of lists[i].slice(0, 3)) console.log(`  ${own.element} (${own.part}) in clip ${clips.indexOf(o.c) + 1}, held at ${o.t.toFixed(1)}${o.side < 0 ? ', the other way up' : ''}, turned ${o.deg}: red line ${o.follows.toFixed(3)}, colors ${o.colours.toFixed(3)}, rank ${o.rank.toFixed(3)}`); });
  // One in each clip: every way to share them out.
  const sets = [], share = (set) => { if (set.length === units.length) { sets.push(set); return; } const tried = new Set(); for (const o of lists[set.length]) if (!set.some((s) => s.c === o.c) && !tried.has(o.c)) { tried.add(o.c); share([...set, o]); } };
  if (clips.length <= 8 && units.length <= 5) share([]);
  const sum = (set, of) => set.reduce((n, o) => n + o[of], 0);
  sets.sort((a, b) => sum(b, 'rank') - sum(a, 'rank'));
  // The rival can also be the best set with one tool held in another way.
  if (sets.length) for (const [i, list] of lists.entries()) for (const o of list) if (o !== sets[0][i] && o.c === sets[0][i].c && (o.side !== sets[0][i].side || Math.abs(o.t - sets[0][i].t) > 6)) sets.push(sets[0].map((s, k) => (k === i ? o : s)));
  sets.sort((a, b) => sum(b, 'rank') - sum(a, 'rank'));
  console.log(`  Tools tried in ${clips.length} clips in ${Math.round(performance.now() - begun)} ms`);
  if (sets.length && sum(sets[0], 'follows') / units.length > (options[0]?.follows ?? 0) + 0.1) options = sets.slice(0, 5).map((set) => ({ ...judge({ model: [...built, ...set.flatMap((o) => o.model)], follows: sum(set, 'follows') / set.length }, view.camera), rank: sum(set, 'rank'), placed: set.map((o, unit) => ({ unit, q: 0, move: [0, 0, 0], frame: o.at, level: 'in a clip', covers: [], holds: [] })) }));
}
// A finished door can stand open in the model's picture, and then its outline is that of the open door (step 46 of build 2 of 6650709.pdf).
if (doorway && line && !joins && units.length === 1) {
  const own = asBuilt, fit = redFit(built, view.camera, { ...large, labels: large.printed ?? large.labels }), bodies = built.map((p) => body(p.part, p.at));
  const open = (deg) => own.map((p, i) => ({ ...p, label: paletteOf.get(p.colour), at: doorway.on.includes(i) ? swingDoor(p.at, doorway, deg - doorway.deg) : p.at }));
  const look = ({ q, move, covers, holds }, deg) => { const unit = open(deg), model = moved(unit, q, move), seen = fit.look(model); return seen && { q, move, covers, holds, deg, unit, ...seen, model, ...judge({ model: [...built, ...model], follows: seen.follows }, view.camera) }; };
  const frame = own.filter((_, i) => !doorway.on.includes(i));
  const spots = [0, 1, 2, 3].flatMap((q) => joinSpots(bodies, moved(frame, q, [0, 0, 0]).map((p) => body(p.part, p.at))).map((o) => ({ q, move: o.move, covers: o.covers, holds: o.holds }))), held = Math.max(0, ...spots.map((o) => o.covers.length + o.holds.length));
  let list = spots.filter((o) => o.covers.length + o.holds.length >= held / 2).map((o) => look(o, 0)).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 8);
  list = list.flatMap((o) => [0, 7.5, 15, 22.5, 30, 45, 60, 75, 90].map((deg) => look(o, deg))).filter(Boolean).sort((a, b) => b.score - a.score);
  const other = (a, b) => a.q !== b.q || String(a.move) !== String(b.move), ways = [];
  for (const o of list) if (ways.every((w) => other(w, o))) ways.push([-5, -2.5, 0, 2.5, 5].filter((by) => o.deg + by >= 0).map((by) => look(o, o.deg + by)).filter(Boolean).sort((a, b) => b.score - a.score)[0]);
  ways.sort((a, b) => b.score - a.score);
  for (const o of ways.slice(0, 4)) console.log(`  With the door ${o.deg} degrees open, turn ${o.q} at ${o.move.join(',')}, over ${o.covers.length} studs: red line ${o.follows.toFixed(3)}, colors ${o.colours.toFixed(3)}, agreement ${o.score.toFixed(3)}`);
  if (ways[0]?.score > (options[0]?.score ?? 0)) {
    units[0] = ways[0].unit;
    options = ways.slice(0, 5).map((o) => ({ ...judge({ model: [...built, ...o.model], follows: o.follows }, view.camera), rank: o.rank, placed: [{ unit: 0, q: o.q, move: o.move, level: 'on top', covers: o.covers, holds: o.holds }] }));
  }
}
// The same, with the piece drawn pulled out along the stud (step 166).
if (pulledPeg) {
  const { list, hosts } = plantPulled(built, units[0].map((p) => ({ ...p, label: paletteOf.get(p.colour) })), toWhole(view.camera), pulledPeg, whole);
  console.log(`  ${hosts} hollow studs in line with the pulled out peg`);
  for (const o of list.slice(0, 4)) console.log(`  Peg in the stud at ${o.top.map((v) => Math.round(v)).join(',')}, turned ${o.deg.toFixed(1)} degrees, its own piece ${o.own.toFixed(1)}: agreement ${o.score.toFixed(3)}, another way ${o.next.toFixed(3)}, pulled out ${o.out.toFixed(0)}, ${o.aside.toFixed(1)} aside`);
  pulledPeg.sure = list[0]?.score > 0.5 && list[0].score - Math.max(list[0].next, list[1]?.score ?? 0) > 0.1;
  options = list.slice(0, 5).map((o) => ({ ...judge({ model: [...built, ...o.model], follows: o.score }, view.camera), rank: o.score, placed: [{ unit: 0, q: 0, move: [0, 0, 0], frame: o.frame, level: 'in a stud', covers: [], holds: [] }] })).sort((x, y) => y.rank - x.rank);
}
// A stem's peg goes into a hollow stud, turned to any angle (step 164).
if (stemmed) {
  const { list, hosts } = plant(built, units[0].map((p) => ({ ...p, label: paletteOf.get(p.colour) })), view.camera, large);
  console.log(`  ${hosts} studs in sight for the stem's peg`);
  for (const o of list.slice(0, 3)) console.log(`  Peg in the stud at ${o.top.map((v) => Math.round(v)).join(',')}, turned ${o.deg.toFixed(1)} degrees: red line ${o.follows.toFixed(3)}, colors ${o.colours.toFixed(3)}, rank ${o.rank.toFixed(3)}`);
  if (list[0]?.follows > (options[0]?.follows ?? 0) + 0.1) options = list.slice(0, 5).map((o) => ({ ...judge({ model: [...built, ...o.model], follows: o.follows }, view.camera), rank: o.rank, placed: [{ unit: 0, q: 0, move: [0, 0, 0], frame: o.frame, level: 'in a stud', covers: [], holds: [] }] }));
}
if (roof) {
  const given = units.map((u) => u.map((p) => ({ ...p, label: paletteOf.get(p.colour) }))), fit = redFit(built, view.camera, large), seen = new Map(), put = (frame, unit) => unit.map((p) => ({ ...p, at: combine(frame, p.at) }));
  const look = (flip, degrees) => { if (Math.abs(degrees) > 135 || seen.has(`${flip} ${degrees}`)) return; seen.set(`${flip} ${degrees}`, hung(built, given, flip, degrees).map((set) => ({ set, flip, degrees, seen: fit.look(set.flatMap((o, i) => put(o.frame, given[i]))) })).filter((o) => o.seen).sort((a, b) => b.seen.rank - a.seen.rank)[0]); };
  const order = () => [...seen.values()].filter(Boolean).sort((a, b) => b.seen.rank - a.seen.rank);
  for (const flip of [false, true]) for (let d = -135; d <= 135; d += 15) look(flip, d);
  for (const by of [5, 2, 1]) for (const o of order().slice(0, 3)) for (const k of [-2, -1, 1, 2]) look(o.flip, o.degrees + k * by);
  const list = order(), other = list.find((o) => o.flip !== list[0].flip || Math.abs(o.degrees - list[0].degrees) > 12);
  if (!list.length) throw new Error('No hinges for these to go on');
  console.log(`  On ${list[0].set.flatMap((o) => o.on).length} hinges, swung ${list[0].degrees} degrees${list[0].flip ? ', the other way round' : ''}: red line ${list[0].seen.follows.toFixed(3)}, colors ${list[0].seen.colours.toFixed(3)}, rank ${list[0].seen.rank.toFixed(3)}; next ${other?.degrees}${other?.flip ? ' the other way round' : ''} ${other?.seen.rank.toFixed(3)}; around it ${list.filter((o) => o.flip === list[0].flip && Math.abs(o.degrees - list[0].degrees) < 8).sort((a, b) => a.degrees - b.degrees).map((o) => `${o.degrees}: ${o.seen.rank.toFixed(3)}`).join(', ')}`);
  options = [list[0], other].filter(Boolean).map((o) => ({ ...judge({ model: [...built, ...o.seen.model], follows: o.seen.follows }, view.camera), rank: o.seen.rank, placed: o.set.map(({ frame }, unit) => ({ unit, q: 0, move: [0, 0, 0], frame, level: 'on hinges', covers: [], holds: [] })) }));
}
if (onPole) {
  const kit = { main: units[0][0], rod: units[0][1], round: units[0].slice(2) }, list = raise(built, kit, units[1], view.camera, large, console.log);
  for (const o of list.slice(0, 3)) console.log(`  Pole in ${o.h.part} at ${o.h.at.map(Math.round)}, turned ${o.deg}, on it ${o.angles.join(' and ')} degrees${o.held ? ', the clip as well' : ''}: red line ${o.seen.follows.toFixed(3)}, colors ${o.seen.colours.toFixed(3)}, rank ${o.seen.rank.toFixed(3)}`);
  if (units.length > 2) throw new Error('More pieces than the pole holds');
  options = list.map((o) => ({ ...judge({ model: [...built, ...o.seen.model], follows: o.seen.follows }, view.camera), rank: o.seen.rank, posed: o.held ? [o.unit, o.held] : [o.unit],
    placed: (o.held ? [0, 1] : [0]).map((unit) => ({ unit, q: 0, move: [0, 0, 0], frame: o.frame, level: 'in an axle hole', covers: [], holds: [] })) }));
}
if (!options.length) throw new Error('Nothing can join here');
// Answers that cover the same ground, such as two tiles side by side one way or the other, differ only in the lines between their faces.
let byLines = null;
if (line && options[1]?.rank > options[0].rank - 0.05) {
  // Only the pieces that two answers do not share are looked at.
  const fresh = (o) => o.model.map((p, i) => ({ key: `${p.element} ${p.at.map((v) => v.toFixed(1))}`, i })).slice(built.length);
  const look = (o, other) => {
    const shared = new Set(fresh(other).map((f) => f.key)), seen = fresh(o).filter((f) => !shared.has(f.key)).map(({ i }) => closeup(whole, toWhole(o.camera), o.model, i, true).find((t) => !t.q));
    return seen.reduce((a, t) => a + t.score * t.area, 0) / Math.max(1, seen.reduce((a, t) => a + t.area, 0));
  };
  const near = options.filter((o) => o.rank > options[0].rank - 0.05), lead = (a, b) => look(a, b) - look(b, a);
  let first = near[0];
  for (const o of near.slice(1)) if (lead(o, first) > 0) first = o;
  const leads = near.filter((o) => o !== first).map((o) => ({ o, by: lead(first, o) })).sort((a, b) => a.by - b.by);
  byLines = leads[0].by;
  console.log(`Close answers by their lines: ${first === options[0] ? 'the first' : 'another one'} wins by ${byLines.toFixed(3)}`);
  if (byLines > 0.02) options = [first, leads[0].o, ...options.filter((o) => o !== first && o !== leads[0].o)];
}
// The first pieces of a model of its own, without a red line: often all of one color, so the lines on them tell the places apart.
let firstLead = null;
if (begins && !line && !matches && units.length && options.length) {
  const near = options.filter((o) => o.score > options[0].score - 0.1).slice(0, 24).map((o) => {
    const camera = settled(o.camera, o.model), at = toWhole(camera), now = compare(large, o.model, camera), fresh = o.model.map((_, i) => i).slice(built.length);
    const seen = fresh.map((i) => closeup(whole, at, o.model, i, true).find((t) => !t.q)), area = seen.reduce((n, t) => n + t.area, 0);
    return { ...o, camera, keep: true, score: now, lines: seen.reduce((n, t) => n + t.score * t.area, 0) / Math.max(1, area) };
  }).sort((a, b) => b.score + b.lines - a.score - a.lines);
  // A piece that looks the same after half a turn is the same answer either way.
  const looks = (o) => draw(o.model, near[0].camera, large.w, large.h), first = looks(near[0]), other = near.slice(1).find((o) => { const d = looks(o); let n = 0; d.forEach((v, i) => { if (v !== first[i]) n++; }); return n > 0.002 * first.filter(Boolean).length; });
  firstLead = other ? near[0].score + near[0].lines - other.score - other.lines : Infinity;
  console.log(`By the lines on the first pieces: ${near.slice(0, 4).map((o) => `${o.placed.map((p) => `${p.move.join(',')} turn ${p.q}`).join(' + ')} ${o.score.toFixed(3)} and ${o.lines.toFixed(3)}`).join('; ')}; ahead by ${firstLead.toFixed(3)}`);
  options = [near[0], ...(other ? [other] : []), ...near.slice(1).filter((o) => o !== other)];
}
// Stickers and prints can hold red too (step 90): specks and filled patches, where the red line is thin and goes around something.
if (line && !joins && !chained && options[0].follows < 0.75 && !units.some(hingeOf)) {
  const { w, h, labels } = large, seen = new Uint16Array(w * h), drop = [];
  let all = 0;
  for (let s = 0; s < w * h; s++) {
    if (labels[s] !== RED || seen[s]) continue;
    const dots = [s], b = [w, h, 0, 0]; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) { const i = dots[n], x = i % w, y = Math.floor(i / w); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x + 1); b[3] = Math.max(b[3], y + 1); for (const j of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) if (labels[j] === RED && !seen[j]) { seen[j] = 1; dots.push(j); } }
    all += dots.length;
    const wide = 12 * view.camera.scale;
    if (Math.max(b[2] - b[0], b[3] - b[1]) < wide || (dots.length > 0.45 * (b[2] - b[0]) * (b[3] - b[1]) && Math.min(b[2] - b[0], b[3] - b[1]) > 0.4 * wide)) drop.push(...dots);
  }
  if (drop.length > 0.05 * all && drop.length < 0.95 * all) {
    for (const i of drop) labels[i] = UNSURE;
    const again = followLine(view.camera);
    if (again[0]?.follows > options[0].follows + 0.1) { console.log(`Without ${drop.length} of ${all} red pixels that are no line: red line ${options[0].follows.toFixed(3)} becomes ${again[0].follows.toFixed(3)}`); options = again; } else for (const i of drop) labels[i] = RED;
  }
}
// No studs fit an assembly: perhaps it only lies there.
if (line && !joins && !chained && units.length === 1 && units[0].length > 1 && options[0].follows < 0.75) {
  const t0 = performance.now(), found = restOn(built, units[0].map((p) => ({ ...p, label: paletteOf.get(p.colour) })), view.camera, large, new Set(units[0].filter((p) => p.colour > 32 && p.colour < 58).map((p) => paletteOf.get(p.colour))));
  const first = found[0], second = first && found.find((o) => Math.hypot(...o.at.slice(0, 3).map((v, k) => v - first.at[k])) > 12 || String(o.at.slice(3)) !== String(first.at.slice(3)));
  for (const o of [first, second]) if (o) console.log(`  Lying at ${o.at.map((v) => Math.round(v * 10) / 10 || 0).join(' ')}: red line ${o.follows.toFixed(3)}, colors ${o.colours.toFixed(3)}`);
  if (first?.follows > options[0].follows + 0.1) {
    options = [first, second].filter(Boolean).map((o) => {
      const frame = o.at, model = [...built, ...moved(units[0], 0, [0, 0, 0], frame)];
      return { ...judge({ model, follows: o.follows }, view.camera), rank: o.rank, placed: [{ unit: 0, q: 0, move: [0, 0, 0], frame, level: 'lying', covers: [], holds: [] }] };
    });
    byLines = null;
  }
}
// Or they hang on bars that stick out of the model.
if (line && !joins && !chained && options[0].follows < 0.75 && units.length) {
  const t1 = performance.now(), found = hangOn(built, units.map((u) => u.map((p) => ({ ...p, label: paletteOf.get(p.colour) }))), view.camera, large);
  if (found.length) console.log(`  Bars tried in ${Math.round(performance.now() - t1)} ms`);
  for (const o of found) console.log(`  On a bar: ${units[o.u].map((p) => p.element).join(' + ')} at ${o.frame.map((v) => Math.round(v * 100) / 100 || 0).join(' ')}, ${o.on} on, turned ${o.deg}: red line ${o.follows.toFixed(3)}, colors ${o.colours.toFixed(3)}, next ${o.next.toFixed(3)} of ${o.rank.toFixed(3)}`);
  if (found.length === units.length && found.every((o) => o.follows > 0.75)) {
    const model = [...built, ...found.flatMap((o) => moved(units[o.u], 0, [0, 0, 0], o.frame))];
    options = [{ ...judge({ model, follows: found.reduce((sum, o) => sum + o.follows, 0) / found.length }, view.camera), rank: found.reduce((sum, o) => sum + o.rank, 0), placed: found.map((o) => ({ unit: o.u, q: 0, move: [0, 0, 0], frame: o.frame, level: 'on a bar', covers: [], holds: [] })) }];
    byLines = null;
  }
}
// Few pieces have few lines to measure the view by, so it can be a few pixels off. With the new pieces it is measured better, and then the red line fits (steps 1 and 4 of 60494).
if (line && !joins && !threaded && !chained && built.length < 8 && options[0]?.score < GOOD && options[0].follows != null && !units.some(hingeOf) && !tilts.length && !folds.length && !options.some((o) => o.posed || o.placed.some((p) => p.frame))) {
  for (let round = 0; round < 3; round++) {
    // The lines of a print can pull the view aside, so the colors have a say as well.
    const { camera, model } = options[0], laid = settled(camera, model), views = [laid, tune(large, model, laid, { around: 1, up: 1, scale: 0.01, x: 4, y: 4 }, false).camera];
    const [byLines, byColors] = views.map((v) => followLine(v)), again = byColors[0]?.score > (byLines[0]?.score ?? 0) + 0.05 ? byColors.map((o) => ({ ...o, keep: true })) : byLines;
    if (!(again[0]?.score > options[0].score + 0.02)) break;
    console.log(`Looked again from the view with the new pieces: agreement ${again[0].score.toFixed(3)} instead of ${options[0].score.toFixed(3)}`);
    options = again;
  }
}
// How much of what was painted the new pieces of an answer cover, and how much they show beside it.
if (paintedMask) {
  const { w, h } = whole;
  for (const o of options) {
    const camera = toWhole(o.camera), own = layer(o.model, camera, w, h), rest = layer(built, camera, w, h);
    let both = 0, any = 0;
    paintedMask.forEach((v, i) => { const on = own.labels[i] && (!rest.labels[i] || own.depth[i] > rest.depth[i] + 0.05); if (v && on) both++; if (v || on) any++; });
    o.cover = both / Math.max(1, any);
  }
  const worth = (o) => o.cover + (o.rank ?? o.score) / 4;
  if (withRing || options[0]?.follows != null) options.sort((a, b) => worth(b) - worth(a));
  console.log(`Covers what was painted: ${options.slice(0, 5).map((o) => o.cover.toFixed(3)).join(', ')}`);
}
// On a turned half the studs do not lie on whole units, so one place comes up as several a unit apart. Put back on the studs they are the same (step 64 of
// build 2 of booklet 1 of 60494).
if (swung && options.length > 1) {
  const back = (o) => o.placed.flatMap((p) => eachSaved(moved(units[p.unit], p.q, p.move, p.frame)));
  const first = back(options[0]), same = (o) => { const list = back(o); return list.length === first.length && list.every((p, i) => p.part === first[i].part && p.at.every((v, k) => Math.abs(v - first[i].at[k]) < 0.1)); };
  options = options.filter((o, i) => !i || !same(o));
}
let best = options[0];
const tried = line ? tries : slow ? [0, 1, 2, 3].flatMap(spots).length : options.length;
console.log(`New: ${units.length} to place, ${tried} spots compared with the page${best.margin ? `; others behind by ${best.margin}` : ''}`);
const name = (u) => (units[u].length > 1 ? 'assembly' : `${units[u][0].element} (${units[u][0].part})`);
if (!matches) options.slice(0, 3).forEach((o, i) => {
  console.log(`  ${i + 1}. ${angles(o)}${o.follows == null ? '' : ` (colors ${o.colours.toFixed(3)}, red line ${o.follows.toFixed(3)}, rank ${o.rank.toFixed(3)})`}`);
  for (const p of o.placed) console.log(`     ${name(p.unit)}: turn ${p.q} ${p.level} at ${p.move.join(',')}${p.frame ? ' in a frame of its own' : ''}, over ${p.covers.length} studs, under ${p.holds.length}`);
});
const placed = { drawings: work.drawings, time: performance.now() };
if (!threaded && !matches && !best.keep) best = { ...best, camera: settled(best.camera, best.model) };
if (best.posed) units = best.posed; // each piece on the pole turned to its own angle
for (const o of best.placed) o.unit = o.form ?? units[o.unit];
// Then a close look at each new piece on its own: one that is turned on the spot hardly changes the page as a whole.
if (line && !chained && !pulledPeg) {
  const camera = toWhole(best.camera);
  console.log('Close look at each new piece:');
  let index = built.length;
  for (const o of best.placed) {
    const start = index, before1 = o.unit;
    o.unit = o.unit.map((p) => {
      const i = index++;
      if (isTop(p.part)) return p; // held by its hinge
      if (o.unit.length > 1 && p.colour > 32 && p.colour < 58) return p; // its box showed the turn, and a clear piece shows little here
      const [first, second] = turnsOf(camera, best.model, i);
      // On a single stud a piece turns freely, so it may be drawn at any angle, such as the leaves of step 79.
      const { cells } = body(p.part, turned(0));
      if (o.unit.length === 1 && cells.length === 1 && turnsOnTheSpot(p).length === 4 && first.score < 0.8) {
        const [cx, , cz] = cells[0], spun = (deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [cx - c * cx - s * cz, 0, cz + s * cx - c * cz, c, 0, s, 0, 1, 0, -s, 0, c]; };
        const from = best.model[i].at, look = (deg) => ({ deg, score: closeup(whole, camera, best.model.map((m, k) => (k === i ? { ...m, at: combine(from, spun(deg)) } : m)), i, true).find((t) => !t.q).score });
        let list = Array.from({ length: 24 }, (_, k) => look(k * 15)).sort((a, b) => b.score - a.score);
        const next = list.find((l) => Math.abs(((l.deg - list[0].deg + 540) % 360) - 180) > 30);
        list = [list[0], ...[-7.5, 7.5].map((d) => look((list[0].deg + d + 360) % 360))].sort((a, b) => b.score - a.score);
        console.log(`    on one stud it turns freely: ${list[0].deg} degrees on fits ${list[0].score.toFixed(3)}, another way ${next.score.toFixed(3)}`);
        if (list[0].score > first.score + 0.03 && list[0].score > next.score + 0.03) {
          best.model[i] = { ...best.model[i], at: combine(from, spun(list[0].deg)) };
          best.freely = true;
          return { ...p, at: combine(p.at, spun(list[0].deg)) };
        }
      }
      // A stud on its side can be out of sight here. Turns that look alike differ on the next picture, or in a sliver beside the piece.
      const near = o.unit.length === 1 && p.at[7] > 0.999 && shape(p.part).allStuds.some((s) => Math.abs(s.down[1]) < 0.1) ? closeup(whole, camera, best.model, i).filter((t) => first.score - t.score < 0.02) : [];
      if (near.length > 1) {
        const ranked = byNextPicture(near.map((t) => ({ q: t.q, model: best.model.map((m, k) => (k === i ? { ...m, at: turnsOnTheSpot(best.model[i]).find((x) => x.q === t.q).at } : m)) })), step - 1);
        console.log(`    step ${step + 1} shows it: ${ranked.map((t) => `${t.q * 90} on ${(t.next * 100).toFixed()}%`).join(', ')}`);
        if (ranked[0].next > 0.5 && ranked[0].next - ranked[1].next > 0.1) {
          const same = turnsOnTheSpot(p).find((t) => t.q === ranked[0].q);
          if (!same) return p;
          best.model[i] = ranked[0].model[i];
          return ranked[0].q ? { ...p, at: same.at } : p;
        }
      }
      if (!first.q || first.score - second.score < 0.01) return p;
      // A piece that swings along with a door does not have the same turns by itself as in the model.
      const same = turnsOnTheSpot(p).find((t) => t.q === first.q);
      if (!same) return p;
      best.model[i] = { ...best.model[i], at: first.at };
      return { ...p, at: same.at };
    });
    // A pane stands in its frame, so it turns along with it.
    before1.forEach((p, k) => {
      const frame = p.colour > 32 && p.colour < 58 ? before1.findIndex((f, n) => n !== k && String(f.at) === String(p.at)) : -1;
      if (frame < 0) return;
      o.unit[k] = { ...o.unit[k], at: o.unit[frame].at };
      best.model[start + k] = { ...best.model[start + k], at: best.model[start + frame].at };
    });
  }
}
// This page also shows how the step before ended up, which confirms it, above all for a piece that was drawn lifted off.
// If one of its pieces is not there, the step before is wrong, and nothing is built on it.
let wrongBefore = null;
if ((line || matches) && numberOf(step) > 2 && !standIn) {
  // Where a finished model was joined, the model that waited is what was there before.
  const waits = (n) => (fs.existsSync(stepFile(n)) ? fs.readFileSync(stepFile(n), 'utf8').match(/^0 !APART (.*)$/m)?.[1].trim().split(' ').map(Number) ?? [] : []);
  const was = waits(step - 2).length > waits(step - 1).length ? waits(step - 2).at(-1) : step - 2, started = waits(step - 1).length > waits(step - 2).length;
  const earlier = started ? 0 : fs.existsSync(stepFile(was)) ? countPieces(stepFile(was)) : built.length;
  // Dark brown on brown prints as one color, so such a piece cannot be told from what it sits in.
  const alike = (p) => built.slice(earlier).some((o) => o.label !== p.label && p.label !== DARK && o.label !== DARK && Math.hypot(...palette[p.label - 1].map((v, k) => v - palette[o.label - 1][k])) < 60);
  const camera = toWhole(best.camera), seen = built.slice(earlier).map((p, i) => ({ p, ...closeup(whole, camera, best.model, earlier + i, true)[0] })).filter((s) => s.area > 150 && s.p.colour !== 0 && !s.p.sticker && !alike(s.p)); // black pieces are printed with white lines, which says little
  if (seen.length) console.log(`The step before, seen on this page: ${seen.map((s) => `${s.p.element} ${s.score.toFixed(2)}${s.score < 0.4 ? ' LOOKS WRONG' : ''}`).join(', ')}`);
  // Leaves and flowers on a single stud only need the right stud and about the right direction.
  const loose = (p) => isChain(parts[p.element].part) || p.at[7] > 0.999 && body(p.part, turned(0)).cells.length === 1;
  // The page with those pieces and without them: where that makes a difference, it has to fit better with them.
  const old = built.slice(earlier).filter((p) => p.colour !== 0 && !p.sticker && !(p.colour > 32 && p.colour < 58) && !loose(p)); // clear pieces (LDraw 33 to 57) are printed nearly white
  if (old.length && earlier && !threaded && !joins) {
    const paint = (model) => draw(model, best.camera, large.w, large.h).map((v) => (v && v !== DARK ? model[v - 1].label : v));
    const withThem = paint(best.model), without = paint(best.model.filter((p) => !old.some((o) => o.part === p.part && String(o.at) === String(p.at))));
    let all = 0, right = 0, other = 0;
    withThem.forEach((v, i) => { const a = large.labels[i], b = without[i]; if (v === b || [a, v].includes(DARK) || a === RED || a === UNSURE) return; all++; if (a === v) right++; if (a === b) other++; });
    if (all > 60) console.log(`Step ${step - 1} on this page: ${all} pixels, right ${(100 * right / all).toFixed()}% with its pieces and ${(100 * other / all).toFixed()}% without`);
    if (all > 200 && right < other && (other > 0.5 * all || other - right > 0.1 * all)) wrongBefore = { p: old[0] };
  }
  if (!(matches && best.score > 0.85 && best.fresh > 0.9)) wrongBefore ??= seen.find((s) => s.score < 0.4 && s.area > 500 && old.includes(s.p));
  // The user has looked at that step and marked it as right, which counts for more: a print that the parts library does not have (the clock of step 60
  // of build 2 of booklet 1 of 60494) looks as wrong as a wrong piece.
  const marked = wrongBefore && json(path.join(data, 'checks.json'), {})[`${booklet}/${step - 1}`]?.checked?.pieces?.map((l) => l.split(' '));
  if (marked) {
    const now = swung?.saved ?? built, same = (p) => marked.some((m) => m.at(-1) === `${p.part}.dat` && Number(m[0]) === p.colour && p.at.every((v, k) => Math.abs(v - Number(m[k + 1])) < 0.05));
    if (marked.length === now.length && now.every(same)) { console.log(`Step ${step - 1} was marked as checked, so ${wrongBefore.p.element} stays as it is`); wrongBefore = null; }
  }
}
// The step after shows this one finished: apart from its own new pieces, nothing may differ. So it tells the options apart.
// Each gets the share of the page that is right, where any two of the options differ.
function byNextPicture(list) {
  if (!list.length) return list;
  if (!scan.steps.some((s) => s.step === step + 1)) return list.map((o) => ({ ...o, next: 0 })); // the last step of a build
  const file = path.join(os.tmpdir(), `step-${step + 1}-view-${process.pid}.json`);
  execFileSync(process.execPath, [fileURLToPath(import.meta.url), set, booklet, String(step + 1), '--dry', '--base', String(joins ? apart0Before : step - 1), '--view', file, ...(trying ? ['--on', trying] : [])], { stdio: 'ignore' });
  const v = JSON.parse(fs.readFileSync(file, 'utf8')); fs.rmSync(file);
  const page = new Uint16Array(Uint8Array.from(Buffer.from(v.labels, 'base64')).buffer), label = new Map(v.colours), k = 0.5, w = Math.ceil(v.w * k), h = Math.ceil(v.h * k), camera = { ...v.camera, scale: v.camera.scale * k, x: v.camera.x * k, y: v.camera.y * k };
  const seenAt = (i) => page[Math.floor(Math.floor(i / w) / k) * v.w + Math.floor((i % w) / k)];
  const drawn = list.map((o) => draw(o.model, camera, w, h).map((n) => (n && n !== DARK ? label.get(o.model[n - 1].colour) ?? 250 : n)));
  const right = list.map(() => 0);
  let all = 0;
  for (let i = 0; i < w * h; i++) {
    if (drawn.every((d) => d[i] === drawn[0][i])) continue;
    const a = seenAt(i);
    if (a === RED || a === UNSURE || a === DARK) continue;
    all++; drawn.forEach((d, n) => { if (d[i] === a) right[n]++; });
  }
  return list.map((o, n) => ({ ...o, next: all ? right[n] / all : 0 })).sort((a, b) => b.next - a.next);
}
// For ask-step.js: the page, the camera, the model so far and the new pieces, right before the pieces are placed. --knows ends the program there, --keeps goes on, so that the page is not read twice.
function tellKnown({ page: small, whole: large, camera, toWhole, built: before, units: own }, early = false) {
  const file = option('--knows') ?? option('--keeps');
  const packed = (o) => ({ w: o.w, h: o.h, cut: o.cut, labels: Buffer.from(Uint16Array.from(o.labels).buffer).toString('base64') });
  const [l, t] = region.rect.map((v) => Math.round(v * SCALE)), look = createCanvas(large.w, large.h);
  look.getContext('2d').drawImage(canvas, -l, -t);
  fs.writeFileSync(file, JSON.stringify({ built: before, units: own, swung: swung?.told ?? null, paper: { page: region.page, left: l, top: t, size: SCALE }, camera, big: toWhole(camera), page: packed(small), whole: packed(large), picture: look.toBuffer('image/png').toString('base64') }));
  if (option('--knows') && !early) process.exit(0);
}
// What practice.js compares with the model that was made by hand: the likely places, best first, and at the end why the best one was refused.
var answer;
function tell() { fs.writeFileSync(option('--answer'), JSON.stringify(answer)); }
// The likely places, for someone who places the pieces by hand (see by-hand.js): the best answer first. Each lists the pieces that the step before does not have.
function keepPlaces(list) {
  if (option('--answer')) { answer.places = list.map((model) => eachSaved(model.slice(begins || threaded || opening ? 0 : built.length)).map(({ part, colour, at }) => ({ part, colour, at }))); return tell(); }
  if (dry || viewFile) return;
  const file = path.join(data, 'places', `${path.basename(booklet, '.pdf')}-step-${String(step).padStart(3, '0')}.json`), alone = begins || threaded, from = alone || opening ? 0 : built.length, told = new Set();
  const places = list.map((model) => ({ ...(alone && { alone }), pieces: eachSaved(model.slice(from)).map((p) => ({ part: p.part, colour: p.colour, at: p.at.map((v) => Math.round(v * 1e4) / 1e4 || 0) })) })).filter((o) => { const key = JSON.stringify(o); return !told.has(key) && told.add(key); }).slice(0, 8);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ before: fs.existsSync(stepFile(step - 1)) && !opening ? stampOf(fs.readFileSync(stepFile(step - 1), 'utf8')) : null, places }));
}
answer = { places: [], done: false, refused: null };
const others = options.slice(1, many ? 80 : 6), placedSoFar = best.model.length;
keepPlaces([best, ...others].map((o) => o.model));
// Pieces drawn apart from the model go on last, where their arrows point.
for (const { blob, seen, unit } of lifted) {
  const whereSeen = toWhole(best.camera), pulled = moved(unit, seen.q, [0, 0, 0], seen.frame && [0, 0, 0, ...seen.frame.slice(3)]);
  const slid = onAxle(unit) ? slides(best.model, pulled, { ...whereSeen, flat: 0 }, seen).filter((o) => o.aside < 6)[0] : null;
  if (slid) {
    console.log(`  ${unit.map((p) => `${p.element} (${p.part})`).join(' + ')}: turn ${seen.q}, slid ${slid.far.toFixed(0)} units along the axle until it touches, to ${slid.move.join(',')}, ${slid.aside.toFixed(1)} aside`);
    // A pin or an axle with a stop goes in as far as its stop, which can lie a little into the hole.
    if (unit.length === 1 && pin(unit[0].part)) {
      const now = moved(unit, seen.q, seen.frame ? [0, 0, 0] : slid.move, seen.frame && [...slid.move, ...seen.frame.slice(3)])[0].at, seat = best.model.flatMap((host) => pinned(host.part, unit[0].part).map((o) => combine(host.at, o.at))).filter((at) => at[3] * now[3] + at[6] * now[6] + at[9] * now[9] > 0.99).map((at) => at.slice(0, 3).map((v, k) => v - now[k])).find((d) => Math.hypot(...d) < 3);
      if (seat) slid.move = slid.move.map((v, k) => Math.round((v + seat[k]) * 100) / 100);
    }
    const at = seen.frame ? { move: [0, 0, 0], frame: [...slid.move, ...seen.frame.slice(3)] } : { move: slid.move };
    best.placed.push({ q: seen.q, ...at, covers: [], holds: [], unit, slid: seen.score });
    best.model = [...best.model, ...moved(unit, seen.q, at.move, at.frame)];
    continue;
  }
  // Pulled out in line with a pin or a pin's hole (steps 133 and 134).
  if (freeTips([...best.model, ...unit]).length) {
    // A big piece that hangs on pins only just touches the model, so it was taken for one that is lifted off (step 129 of booklet 2 of 60494).
    const home = alongPins(best.model, pulled, seen, whereSeen, true)[0];
    if (home && line && seen.score > GOOD) {
      console.log(`  ${unit.map((p) => `${p.element} (${p.part})`).join(' + ')}: turn ${seen.q}, already on its pin, at ${home.move.join(',')}, ${Math.hypot(home.back, home.aside).toFixed(1)} units off`);
      const at = seen.frame ? { move: [0, 0, 0], frame: [...home.move, ...seen.frame.slice(3)] } : { move: home.move };
      best.placed.push({ q: seen.q, ...at, covers: [], holds: [], unit, slid: seen.score });
      best.model = [...best.model, ...moved(unit, seen.q, at.move, at.frame)];
      continue;
    }
    const spots = alongPins(best.model, pulled, seen, whereSeen);
    if (spots.length) {
      const [o, second] = spots;
      console.log(`  ${unit.map((p) => `${p.element} (${p.part})`).join(' + ')}: turn ${seen.q}, by a pin ${o.deep} deep, at ${o.move.join(',')}, pulled out ${o.back.toFixed(0)} units, ${o.aside.toFixed(1)} aside; next ${second ? `${second.aside.toFixed(1)} aside at ${second.move.join(',')}` : 'none'}`);
      if (second && second.aside - o.aside < 2) throw new Error('Cannot tell which pin or hole the lifted piece goes to');
      const at = seen.frame ? { move: [0, 0, 0], frame: [...o.move, ...seen.frame.slice(3)] } : { move: o.move };
      best.placed.push({ q: seen.q, ...at, covers: [], holds: [], unit, slid: seen.score });
      best.model = [...best.model, ...moved(unit, seen.q, at.move, at.frame)];
      continue;
    }
  }
  if (joins && seat(blob, seen, whole, toWhole(best.camera), best.model, unit).every((o) => o.miss > 8)) {
    const spots = slideIn(best.model, pulled, whereSeen, seen).filter((o) => o.aside < 4);
    const ranked = byNextPicture(spots.map((o) => ({ ...o, model: [...best.model, ...moved(unit, seen.q, o.move)] }))), [first, second] = ranked;
    ranked.slice(0, 4).forEach((o) => console.log(`  Slides ${o.far} units along ${o.axis} to ${o.move.join(',')}, standing on ${o.under} squares, ${o.aside.toFixed(1)} aside: step ${step + 1} shows it ${(o.next * 100).toFixed(1)}%`));
    if (!first || first.next < 0.5 || second && first.next - second.next < 0.02) throw new Error('Cannot tell where the model slides to');
    best.placed.push({ q: seen.q, move: first.move, covers: [], holds: [], unit, slid: seen.score });
    best.model = [...best.model, ...moved(unit, seen.q, first.move)];
    continue;
  }
  let list = seat(blob, seen, whole, toWhole(best.camera), best.model, unit);
  // A long piece can have an arrow at each end only (step 82's 1x6 plate).
  if (list[0]?.miss > 8 && list.some((o) => o.covers.length + o.holds.length > 2)) list = seat(blob, seen, whole, toWhole(best.camera), best.model, unit, 2);
  // The model can hide the end of one of them. Then the other one has to end right there, and no other place may come near.
  if (list[0]?.miss > 8 && (list[1]?.miss ?? Infinity) - list[0].miss > 20) {
    const one = seat(blob, seen, whole, toWhole(best.camera), best.model, unit, 1).find((o) => String(o.move) === String(list[0].move) && String(o.frame) === String(list[0].frame));
    console.log(`  One arrow in sight, ends ${one.miss.toFixed(1)} units off`);
    if (one.miss < 8) list[0].miss = one.miss;
  }
  const [first, second] = list;
  list.slice(0, 3).forEach((o) => console.log(`  ${unit[0].element} (${unit[0].part}): turn ${o.q} ${o.level} at ${o.move.join(',')}, over ${o.covers.length} studs, under ${o.holds.length}: arrows end ${o.miss.toFixed(1)} units off, ${o.aside.toFixed(1)} aside`));
  // Another new piece can hide the arrow's end; then any other place has to be far off (step 10 of booklet 3).
  // The first piece on a model of its own can have only one place in line with its arrows, and then these may end a little short.
  // Below the model, its front edge hides where the arrows begin. Then the place that takes more studs is it, as every arrow has one (step 2 of booklet 3).
  const fuller = second && first.level === 'underneath' && first.aside < 1 && first.holds.length > second.holds.length && first.miss < second.miss;
  // Behind a wall no arrow can show its end. Then every stud there has to be out of sight, and any other place far off (step 19 of booklet 4).
  const behind = first && first.miss > 8 && first.aside < 1 && !(second && second.miss - first.miss < 60) && (() => {
    const { depth } = layer(best.model, whereSeen, whole.w, whole.h);
    return first.points.every((v) => { const [x, y, z] = project(v, whereSeen), X = Math.round(x * whereSeen.scale + whereSeen.x), Y = Math.round(y * whereSeen.scale + whereSeen.y); return X >= 0 && Y >= 0 && X < whole.w && Y < whole.h && z < depth[Y * whole.w + X] - 15; });
  })();
  if (behind) console.log('  Its studs are out of sight behind the model, and no other place is in line');
  keepPlaces(list.slice(0, 6).map((o) => [...best.model, ...moved(unit, o.q, o.move, o.frame)]));
  if (!first || !behind && first.miss > (first.aside < 1 ? (begins && !second || second && second.miss - first.miss > 60 ? 18 : 12) : 8) || second && second.miss - first.miss < 4 && !fuller) throw new Error('Cannot tell where the arrows of the lifted piece point');
  best.placed.push({ ...first, unit });
  best.model = [...best.model, ...moved(unit, first.q, first.move, first.frame)];
}
const finished = performance.now();
if (lifted.length) keepPlaces([best.model, ...others.map((o) => [...o.model, ...best.model.slice(placedSoFar)])]);
// Answers that look the same from this side cannot be told apart by how much of the page they get right.
const rival = options[1];
let closeCall = false, farAhead = false;
if (rival && !matches) {
  const by = rival.rank === undefined ? options[0].score - rival.score : options[0].rank - rival.rank, duel = options[0].duel;
  // The same unit in the same spot, turned halfway, that looks the same to the last pixel and line, is the same answer.
  const twin = duel?.differ === 0 && byLines === 0 && options[0].placed.length === rival.placed.length && options[0].placed.every((o, i) => String(o.move) === String(rival.placed[i].move) && String(o.frame) === String(rival.placed[i].frame));
  closeCall = by < CLEAR && !twin && !(byLines > 0.02) && !(duel?.differ > 100 && duel.mine - duel.theirs > 0.3);
  farAhead = by > 0.4 && best.follows > 0.7 && best.score > GOOD - 0.1; // a print over the whole piece spoils the colors (step 16 of booklet 2)
  console.log(`Next best is behind by ${by.toFixed(3)}${duel ? `; where they differ (${duel.differ} pixels), the best is right in ${(duel.mine * 100).toFixed()}% and the next in ${(duel.theirs * 100).toFixed()}%` : ''}${closeCall ? '  TOO CLOSE TO CALL' : ''}`);
  if (duel) answer.duel = { mine: duel.mine, theirs: duel.theirs };
}
console.log(`Cost: view ${viewed.drawings} drawings, ${Math.round(viewed.time - started)} ms; new piece ${placed.drawings - viewed.drawings} drawings, ${Math.round(placed.time - viewed.time)} ms; measuring the view ${work.drawings - placed.drawings} drawings, ${Math.round(finished - placed.time)} ms`);

if (pictures) {
  const { w, h } = large, sheet = createCanvas(w * 3, h), c = sheet.getContext('2d');
  const byColour = (model, camera) => draw(model, camera, w, h).map((v) => (v && v !== DARK ? model[v - 1].label : v));
  [large.labels, byColour(built, view.camera), byColour(best.model, best.camera)].forEach((labels, n) => {
    const im = c.createImageData(w, h);
    labels.forEach((v, i) => im.data.set([...(v === 0 ? [235, 235, 235] : v === DARK ? [0, 0, 0] : v === RED ? [220, 0, 0] : v === UNSURE ? [255, 255, 255] : palette[v - 1]), 255], i * 4));
    c.putImageData(im, w * n, 0);
  });
  fs.writeFileSync(path.join(pictures, `compare-${step}.png`), sheet.toBuffer('image/png'));
}
// A wrong piece throws off every step after it, so a doubtful one is not written down.
// With every new piece drawn lifted off, its arrows gave the place, and there is no red line around it to go by.
// Pieces turned freely had their red line compared before they were turned, so that is done again.
if (best.freely) {
  const camera = toWhole(best.camera), { w, h } = whole, mine = new Uint16Array(w * h);
  const { labels: ids } = layer(best.model, camera, w, h);
  ids.forEach((v, i) => { const n = v === DARK ? 0 : v; if (n > built.length) mine[i] = 1; });
  let red = 0, near = 0;
  for (let y = 8; y < h - 8; y++) for (let x = 8; x < w - 8; x++) {
    const i = y * w + x;
    if (whole.labels[i] !== RED) continue;
    red++;
    if (!mine[i] && [2, 4, 6, 8].some((d) => mine[i + d] || mine[i - d] || mine[i + d * w] || mine[i - d * w])) near++;
  }
  best.follows = near / Math.max(1, red); best.score = (compare(large, best.model, best.camera) + best.follows) / 2;
  console.log(`After turning freely: red line ${best.follows.toFixed(3)}, agreement ${best.score.toFixed(3)}`);
}
// Black pins on a black piece have no colors to compare. There the pins have to account for the red lines on the page instead.
const lined = (() => {
  if (!(line && begins && built[0].label === DARK && best.placed.length && best.placed.every((o) => o.level === 'in a hole' || o.slid != null) && best.placed.some((o) => o.level === 'in a hole'))) return 0;
  const { w, h } = whole, seenFrom = toWhole(best.camera), all = layer(best.model, seenFrom, w, h).depth, old = layer(built, seenFrom, w, h).depth, far = 2 * SCALE, mine = (i) => all[i] > old[i] + 0.05;
  let red = 0, near = 0;
  for (let y = far; y < h - far; y++) for (let x = far; x < w - far; x++) {
    const i = y * w + x;
    if (whole.labels[i] !== RED) continue;
    red++;
    for (let d = 0; d <= far; d++) if ([d, -d, d * w, -d * w, d * w + d, d * w - d, -d * w + d, -d * w - d].some((k) => mine(i + k))) { near++; break; }
  }
  console.log(`The new pieces account for ${(100 * near / Math.max(1, red)).toFixed()}% of the red lines`);
  return red ? near / red : 0;
})();
// What tells how sure an answer is, compared with the next one (see judge.js, which learns from it).
const clueOf = (o, next, first) => {
  if (o.rank === undefined || o.follows == null || !units.length) return null;
  const duel = next && duelOf(o, next), before = first ? best.score : o.score;
  return { score: before, colours: o.colours, follows: first ? best.follows ?? o.follows : o.follows, lead: next ? Math.min(1.5, o.rank - next.rank) : 1.5, differ: duel ? duel.differ : 0, mine: duel ? duel.mine : 1, theirs: duel ? duel.theirs : 0, pieces: o.model.length - built.length, view: view.score, over: view.camera.over ? 1 : 0 };
};
const byLine = line && !matches && units.length > 0;
if (option('--answer') && byLine) answer.clues = options.slice(0, 5).map((o, i) => ({ ...clueOf(o, options[i + 1], !i), pieces: o.model.slice(built.length).map(({ part, colour, at }) => ({ part, colour, at })) }));
// What slid along an axle was recognised by itself, and stood in line with that axle.
let doubt = firstLead !== null ? (best.score < GOOD || best.lines < 0.5 ? 'does not match the page well enough' : firstLead < CLEAR ? 'has a rival that fits about as well' : null) : matches ? best.fresh < (best.alone ? 0.6 : 0.72) || best.score < 0.3 || (best.score < 0.8 && best.fresh < 0.8 && !(best.ahead > 0.3)) ? 'does not match the page well enough' : best.close ? 'has a rival that fits about as well' : best.miss > 7.5 && !(best.score > 0.85 && best.fresh > 0.9) ? 'puts the lifted piece where its arrows do not end' : null : tilts.length && best.score < 0.4 ? 'does not match the page well enough' : pulledPeg ? (pulledPeg.sure ? null : 'does not match the page well enough') : threaded || !units.length && best.placed.every((o) => o.slid > 0.6) ? null : line && !units.length ? (best.colours < (begins && built[0].label === DARK && lifted.every((l) => l.seen.score > 0.6) || lifted.every((l) => l.seen.score > 0.7) ? 0.4 : 0.5) ? // black pieces are printed with white lines, which count as wrong
   'does not match the page well enough' : null) : line && (best.score < GOOD - (lined > 0.8 ? 0.1 : view.camera.over ? 0.08 : 0) && !farAhead ? 'does not match the page well enough' : rival && closeCall ? 'has a rival that fits about as well' : null);
if (matches && (flags.includes('--trial') || flags.includes('--compare'))) {
  const mine = best.model.slice(built.length), kept = built.length;
  load(stepFile(step)); // built is now the saved model of this step
  const key = (p) => solid(p), saved = built.slice(kept).map(key), off = mine.filter((p) => { const k = saved.indexOf(key(p)); if (k >= 0) saved.splice(k, 1); return k < 0; });
  if (saved.length) console.log(`  The saved model has ${saved.length} more new pieces`);
  console.log(`TRIAL step ${step}: ${off.length || saved.length ? `WRONG, ${off.length} of ${mine.length} differ from the saved model` : 'same as the saved model'}${doubt || wrongBefore || askew ? ', and refused' : ''}; new pieces ${best.fresh.toFixed(3)}, next ${best.margin ?? 'none'}`);
}
// A piece held by studs sits exactly on them, turned the same way as what it is on.
// The limits above refuse many answers that are right. What was learned from the steps placed by hand can overrule them (see learn.js), but never the other way round.
if (doubt && byLine && firstLead === null && !tilts.length && !pulledPeg && !threaded) {
  const clue = clueOf(options[0], options[1], true), judge = clue && refused(clue) && learned(lessonsLearned(ROOT, `${set} ${path.basename(booklet, '.pdf')}/${step}`)), sure = judge ? sureness(judge, clue) : 0;
  if (judge) console.log(`By ${judge.steps} steps placed by hand or checked, this answer is right with ${(100 * sure).toFixed()}% (${(100 * judge.limit).toFixed()}% is enough)${sure > judge.limit ? ', so it counts, though by itself it ' + doubt : ''}`);
  if (sure > judge?.limit) doubt = null;
}
const both = swung && best.placed.some((o) => !asSaved(moved(o.unit, o.q, o.move, o.frame)));
if (both) console.log('NOT WRITTEN: the best answer holds both halves of the hinge, which stands at another angle in the model');
const askew = offStuds(best.model, best.model.slice(built.length))[0];
if (askew) console.log(`NOT WRITTEN: the best answer has ${askew.piece.element} (${askew.piece.part}) turned ${askew.turn.toFixed(1)} degrees away from the piece it sits on`);
if (doubt) console.log(`NOT WRITTEN: the best answer ${doubt}`);
if (wrongBefore) console.log(`NOT WRITTEN: this picture does not show ${wrongBefore.p.element} (${wrongBefore.p.part}) where step ${step - 1} has it, so look at that step first`);
// How the step is seen on its page, as it goes into the model's file.
function seenFrom(camera) {
  const c = toWhole(camera);
  return { around: c.around, up: c.up, scale: c.scale / SCALE, flat: c.flat ?? 0, over: !!c.over, roll: c.roll };
}
if (option('--answer')) { answer.places[0] = [...(begins || threaded || opening ? built : []), ...best.placed.flatMap((o) => eachSaved(moved(o.unit, o.q, o.move, o.frame)))].map(({ part, colour, at }) => ({ part, colour, at })); answer.done = true; answer.seen = seenFrom(best.camera); answer.alone = Boolean(begins || threaded); answer.score = best.score; answer.fresh = best.fresh; answer.cover = best.cover ?? options[0]?.cover; answer.nextCover = options[1]?.cover; answer.refused = both ? 'both halves' : wrongBefore ? 'before' : askew ? 'askew' : doubt || null; tell(); }
if (both && !dry || (doubt || wrongBefore || askew) && !dry && !flags.includes('--accept')) process.exit(2);
if (swung) built = swung.saved;
if (!dry) {
  const file = option('--into') ? path.join(option('--into'), path.basename(stepFile(step))) : stepFile(step);
  if (fs.existsSync(file) && !flags.includes('--replace')) throw new Error(`${file} exists; add --replace to overwrite it`);
  // Where the drawing sits on the page, in PDF points, so the viewer can lay the two over each other.
  const c = toWhole(best.camera), x = (c.x + L) / SCALE, y = (c.y + T) / SCALE;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const row = (p, at) => `1 ${p.colour} ${at.map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' ')} ${p.part}.dat`;
  // An assembly is a model of its own, and takes one line in the step. "0 STEP" after each piece keeps the order they were placed in.
  let assemblies = 0;
  const added = best.placed.flatMap((o) => {
    const unit = o.unit, back = swung?.home(moved(unit, o.q, o.move, o.frame)), home = (m) => (back ? combine(back, m) : m), at = home(landing(o.q, o.move, o.frame));
    if (unit.length === 1) return moved(unit, o.q, o.move, o.frame).map((p) => ({ ...p, at: home(p.at) }));
    const from = { name: `step-${String(step).padStart(3, '0')}-assembly${assemblies++ ? `-${assemblies}` : ''}.ldr`, at };
    return moved(unit, o.q, o.move, o.frame).map((p, i) => ({ ...p, at: home(p.at), assembly: { ...from, own: unit[i].at } }));
  });
  const all = [...built, ...added];
  // The same assembly can be there more than once: a line for each, and its pieces written down once.
  const copy = (p) => `${p.assembly.name} ${p.assembly.at.join()}`, firstOf = new Map();
  for (const p of all) if (p.assembly && !firstOf.has(p.assembly.name)) firstOf.set(p.assembly.name, copy(p));
  const inner = Map.groupBy(all.filter((p) => p.assembly && copy(p) === firstOf.get(p.assembly.name)), (p) => p.assembly.name), used = new Set(), rows = [];
  for (const p of all) {
    if (!p.assembly) rows.push(row(p, p.at), '0 STEP');
    else if (!used.has(copy(p))) { used.add(copy(p)); rows.push(`1 16 ${p.assembly.at.map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' ')} ${p.assembly.name}`, '0 STEP'); }
  }
  fs.writeFileSync(file, [...(inner.size ? [`0 FILE ${path.basename(file)}`] : []), `0 Step ${step} of ${booklet}`, `0 Name: ${path.basename(file)}`,
    `0 // Placed by place-step.js: agreement ${best.score.toFixed(3)}, ${rival ? `next best ${rival.score.toFixed(3)}` : 'the only spot that fits'}`,
    '0 // !PRINTED page, degrees around and up, points per LDraw unit, x and y of the origin on the page, 1 over the distance of the camera',
    `0 !PRINTED ${region.page} ${c.around.toFixed(2)} ${c.up.toFixed(2)} ${(c.scale / SCALE).toFixed(5)} ${x.toFixed(2)} ${y.toFixed(2)} ${(c.flat ?? 0).toFixed(6)}${c.over ? ' over' : ''}${c.roll !== undefined ? ` roll ${c.roll.toFixed(2)}` : ''}`,
    ...(apart0.length ? ['0 // !APART steps whose models are not shown here, and are joined later', `0 !APART ${apart0.join(' ')}`] : []),
    ...(stuck.size ? ['0 // !STICKERS pieces that get a sticker', `0 !STICKERS ${[...stuck].join(' ')}`] : []),
    ...without.map((e) => `0 // Left out: ${e} (${parts[e]?.number ?? 'unknown'})`),
    ...rows, ...[...inner].flatMap(([file, list]) => [`0 FILE ${file}`, `0 Assembly from ${file.replace(/^step-0*(\d+)-.*/, 'step $1')} of ${booklet}`, `0 Name: ${file}`, ...list.flatMap((p) => [row(p, p.assembly.own), '0 STEP'])]), ''].join('\n'));
  console.log(`Wrote ${path.relative(ROOT, file)}`);
}
process.exit(0);
