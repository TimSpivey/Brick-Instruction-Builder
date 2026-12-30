// A step can add no pieces and move a part of the model instead: thick red arrows show the cabin of set 60494 swinging shut (step 74 of build 2 of its
// first booklet). The page draws it on its way, so where it ends up is read from the pages after it, which show the model as it stays.
// From this step on the saved models have the part in its new place. The steps before it keep it where it was.
// For now only for a part that swings sideways on hinge bricks (3831 with 3830).
// node movement.js <set> <booklet.pdf> <step> [--dry] [--accept] [--degrees <how far> [--by-hand]]
// --degrees: how far is known. --by-hand: the viewer's slider told it, which may also change a step that has a model.
// Ends with 0 when it was written, 2 when it is not sure how far, 3 when it finds nothing here that it can move.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { DARK, combine, inverse, place, project, shape } from './ldraw-shape.js';
import { settle } from './closeup.js';
import { halves, hingeAngle, turnAbout } from './hinge-pose.js';
import { RED, UNSURE, edgeColour, label, shrink } from './page-labels.js';
import { overlap } from './overlaps.js';
import { movedIn, readPlacement, readPlacements, stepFiles } from './placements.js';
import { submodelsOf } from './submodels.js';
import { buildOf, stepName } from './public/step-name.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const PAGES = 3;     // how many of the pages after it are looked at
const DEEP = 6;      // LDraw units that two halves may go into each other where they meet, as a clip does on its bar
const LEAD = 0.08;   // how much more of its lines the best end has to find there than the next one
const CLEAR = 0.2;   // two pages that each lead by this much are enough
const SHOWN = 0.4;   // and how many of them at least
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const json = (file, none) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return none; } };
const number = (step) => String(step).padStart(3, '0');
const folderOf = (set, booklet) => path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'));
const row = (at) => at.map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' ');
const around = (degrees) => ((degrees % 360) + 540) % 360 - 180;

// The steps of a booklet and what each has in its parts box.
function stepsOf(set, booklet) {
  const data = path.join(ROOT, 'data', set), own = json(path.join(data, 'scan.json'), {}).booklets?.find((b) => b.booklet === booklet), moved = json(path.join(data, 'step-rectangles.json'), {});
  const lies = (p, { page, rect: [l, t, r, b] }) => { const x = (p.rect[0] + p.rect[2]) / 2, y = (p.rect[1] + p.rect[3]) / 2; return p.page === page && x > l && x < r && y > t && y < b; };
  return (own?.steps ?? []).filter((s) => Number.isInteger(s.step)).map(({ step, regions }) => { const all = moved[`${booklet}/${step}`]?.regions ?? regions; return { step, regions: all, bare: !own.pieces.some((p) => all.some((r) => lies(p, r))) }; });
}

// The model before a step that adds no pieces, and the part of it that can swing. Null when this is no such step.
async function before(set, booklet, step) {
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/i.test(booklet ?? '') || !Number.isInteger(step) || step < 2) return null;
  if (!stepsOf(set, booklet).find((s) => s.step === step)?.bare) return null;
  const files = await stepFiles(folderOf(set, booklet)), file = files.get(step - 1);
  if (!file) return null;
  const text = await fsp.readFile(file, 'utf8');
  if (/^0 !APART /m.test(text)) return null; // a part that was built apart is joined here
  const model = (await readPlacements(file, text)).map((line) => { const { colour, place, part } = readPlacement(line); return { part: part.replace(/\.dat$/, ''), colour: Number(colour), at: place }; });
  const parts = halves(model);
  return { files, file, text, model, parts, angle: parts && hingeAngle(model, parts) };
}

// The text of a model in which some pieces, by their number in the order of readPlacements(), are turned. An assembly that has both kinds gets its
// own pieces changed, so that it stays one line of the step.
export function turnRows(text, turns, by) {
  const [main, ...rest] = text.split(/^(?=0 FILE )/m).filter((t) => t.trim()), nameOf = (line) => line.match(/^\s*1\s+(?:\S+\s+){13}(.+?)\s*$/)?.[1].toLowerCase();
  const inner = new Map(rest.map((t) => [t.match(/^0 FILE (.*?)\s*$/m)[1].toLowerCase(), t.trimEnd().split(/\r?\n/)]));
  const rowsIn = (lines) => lines.map(nameOf).filter(Boolean), count = (name) => (inner.has(name) ? rowsIn(inner.get(name)).reduce((n, own) => n + count(own), 0) : 1);
  const uses = (name) => [main.split(/\r?\n/), ...inner.values()].flatMap(rowsIn).filter((n) => n === name).length;
  const turnLine = (line, t) => line.replace(/^(\s*1\s+\S+\s+)((?:\S+\s+){12})/, (_, head, numbers) => `${head}${row(combine(t, numbers.trim().split(/\s+/).map(Number)))} `);
  const loose = (line, first) => { // an assembly that is there more than once, or has others in it, as single pieces
    const words = line.trim().split(/\s+/), at = words.slice(2, 14).map(Number);
    let n = first;
    const walk = (name, frame, colour) => inner.get(name).flatMap((l) => { const own = nameOf(l); if (!own) return []; const w = l.trim().split(/\s+/), here = combine(frame, w.slice(2, 14).map(Number)), ink = w[1] === '16' ? colour : w[1]; return inner.has(own) ? walk(own, here, ink) : [`1 ${ink} ${row(turns.has(n++) ? combine(by, here) : here)} ${own}`, '0 STEP']; });
    return walk(nameOf(line), at, words[1]).slice(0, -1);
  };
  let at = 0;
  const out = main.trimEnd().split(/\r?\n/).flatMap((line) => {
    const name = nameOf(line);
    if (!name) return [line];
    const first = at, n = count(name), own = Array.from({ length: n }, (_, k) => turns.has(first + k)), all = own.filter(Boolean).length;
    at += n;
    if (all === n) return [turnLine(line, by)];
    if (!all) return [line];
    if (uses(name) > 1 || rowsIn(inner.get(name)).some((o) => inner.has(o))) return loose(line, first);
    const frame = line.trim().split(/\s+/).slice(2, 14).map(Number), within = combine(combine(inverse(frame), by), frame);
    let k = 0;
    inner.set(name, inner.get(name).map((l) => (nameOf(l) && own[k++] ? turnLine(l, within) : l)));
    return [line];
  });
  const used = new Set(), walk = (lines) => { for (const name of rowsIn(lines)) if (inner.has(name) && !used.has(name)) { used.add(name); walk(inner.get(name)); } };
  walk(out);
  return [out, ...[...inner].filter(([name]) => used.has(name)).map(([, lines]) => lines)];
}

// The model of the step, with the part turned so many degrees further. The half with the lower hinge brick stays where it is.
function moved(own, { booklet, step, degrees, printed, by }) {
  const { parts, text } = own, [main, ...inner] = turnRows(text, parts.swings, turnAbout(parts.axis, degrees)), name = `step-${number(step)}.ldr`;
  const kept = main.filter((l) => !/^0 (FILE |Step \d+ of |Name: |\/\/ (Placed |Settled |Moved |Left out: |!PRINTED |!MOVED )|!PRINTED |!MOVED )/.test(l));
  const seen = printed ?? text.match(/^0 !PRINTED .*$/m)?.[0].replace(/^(0 !PRINTED )\S+/, (_, head) => `${head}${own.regions[0].page}`);
  return [[...(inner.length ? [`0 FILE ${name}`] : []), `0 Step ${step} of ${booklet}`, `0 Name: ${name}`, `0 // ${by}${printed ? '' : '; how it stands on the page is a guess'}`,
    '0 // !PRINTED page, degrees around and up, points per LDraw unit, x and y of the origin on the page, 1 over the distance of the camera', ...(seen ? [seen] : []),
    '0 // !MOVED x and z of the upright axis that a part of the model turned about in this step, and how many degrees', `0 !MOVED ${row([...parts.axis, degrees])}`, ...kept].join('\n'), ...inner.map((l) => l.join('\n')), ''].join('\n');
}
const turnedBy = ({ model, parts }, degrees) => { const t = turnAbout(parts.axis, degrees); return model.map((p, i) => (parts.swings.has(i) ? { ...p, at: combine(t, p.at) } : p)); };

// ---- Looking at a page ----
const SCALE = 4; // pixels per PDF point
let doc = null, tones = null;
// The model on a step's page, as numbers for the colors of its pieces. "model" gets the same numbers.
async function readPage(set, booklet, { page: n, rect }, model) {
  if (!doc) { const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); doc = await pdfjs.getDocument({ url: path.join(ROOT, 'booklets', set, booklet), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise; }
  tones ??= new Map([...fs.readFileSync(path.join(ROOT, 'ldraw', 'LDConfig.ldr'), 'utf8').matchAll(/^0 !COLOUR .*?CODE\s+(\d+)\s+VALUE\s+#(\w{6})/gm)].map((m) => [Number(m[1]), [0, 2, 4].map((k) => parseInt(m[2].slice(k, k + 2), 16))]));
  const sheet = await doc.getPage(n), viewport = sheet.getViewport({ scale: SCALE }), canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)), look = canvas.getContext('2d');
  await sheet.render({ canvas, canvasContext: look, viewport }).promise;
  const [l, t, r, b] = rect.map((v) => Math.round(v * SCALE)), pixels = look.getImageData(l, t, Math.min(r, canvas.width) - l, Math.min(b, canvas.height) - t);
  const inks = [...new Set(model.map((p) => p.colour))].filter((c) => Math.max(...(tones.get(c) ?? [0])) > 60), whole = label(pixels, edgeColour(pixels), inks.map((c) => tones.get(c)), null, true);
  // Only the part with the model in it, with some room, as drawing it takes less time then.
  const [x0, y0, x1, y1] = [whole.box[0] - 40, whole.box[1] - 40, whole.box[2] + 40, whole.box[3] + 40].map((v, k) => Math.max(0, Math.min(k % 2 ? whole.h : whole.w, v))), w = x1 - x0, h = y1 - y0, labels = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) labels.set(whole.labels.subarray((y + y0) * whole.w + x0, (y + y0) * whole.w + x1), y * w);
  return { w, h, labels, box: whole.box.map((v, k) => v - (k % 2 ? y0 : x0)), page: n, left: l + x0, top: t + y0, inks };
}
const labelled = (page, model) => model.map((p) => ({ ...p, label: page.inks.indexOf(p.colour) + 1 || DARK }));
// A small drawing of a model, for finding out from where it is seen. Studs and other small faces do not show in it, and leaving them out makes it many times faster.
function sketch(model) {
  const points = [], inks = [];
  for (const { part, at, label } of model) for (const { v, side, stud } of shape(part).triangles) {
    const [a, b, c] = v, u = a.map((q, k) => b[k] - q), w = a.map((q, k) => c[k] - q);
    if (stud || Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) < 40) continue;
    points.push(...v.flatMap((p) => place(at, p)));
    inks.push(side ? DARK : label);
  }
  const seen = new Float32Array(points.length);
  // Turns it to a view; then it can be drawn at any place and size.
  const view = (v) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i += 3) { const [x, y, z] = project([points[i], points[i + 1], points[i + 2]], v); seen[i] = x; seen[i + 1] = y; seen[i + 2] = z; if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y; }
    return { box, seen: seen.slice() };
  };
  const draw = ({ seen }, { scale, x: ox, y: oy }, W, H) => {
    const out = new Uint16Array(W * H), depth = new Float32Array(W * H).fill(-Infinity);
    for (let n = 0, i = 0; n < inks.length; n++, i += 9) {
      const ax = seen[i] * scale + ox, ay = seen[i + 1] * scale + oy, az = seen[i + 2], bx = seen[i + 3] * scale + ox, by = seen[i + 4] * scale + oy, bz = seen[i + 5], cx = seen[i + 6] * scale + ox, cy = seen[i + 7] * scale + oy, cz = seen[i + 8], area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-6) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(W - 1, Math.floor(Math.max(ax, bx, cx) - 0.5)), y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(H - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5, p = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area, q = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area, r = 1 - p - q;
        if (p < 0 || q < 0 || r < 0) continue;
        const z = p * az + q * bz + r * cz, k = y * W + x;
        if (z > depth[k]) { depth[k] = z; out[k] = inks[n]; }
      }
    }
    return out;
  };
  return { view, draw };
}
// How much of the page and the drawing is the same.
function agree(page, labels) {
  let same = 0, all = 0;
  for (let i = 0; i < labels.length; i++) { const a = page.labels[i], b = labels[i]; if (!a && !b || a === RED || a === UNSURE) continue; all++; if (a === b) same++; }
  return same / Math.max(1, all);
}
// How a model stands on a page: from each of some directions it is made to fill the picture, and what is most like it is turned and moved a little further.
function guesses(page, plain, views, most, rough = false) { // rough: only from those directions
  const small = page.small ??= shrink(page, 110), drawing = sketch(labelled(page, plain)), box = small.box;
  const score = (turned, camera) => agree(small, drawing.draw(turned, camera, small.w, small.h));
  const look = (v) => { const turned = drawing.view(v), b = turned.box, scale = Math.sqrt((box[2] - box[0]) * (box[3] - box[1]) / ((b[2] - b[0]) * (b[3] - b[1]))), camera = { ...v, scale, x: (box[0] + box[2]) / 2 - scale * (b[0] + b[2]) / 2, y: (box[1] + box[3]) / 2 - scale * (b[1] + b[3]) / 2 }; return { v, turned, camera, score: score(turned, camera) }; };
  return views.map(look).sort((a, b) => b.score - a.score).slice(0, most).map((o) => {
    if (!rough) for (const [turn, move] of [[6, 2], [3, 1], [1.5, 0.5]]) for (let round = 0, was = null; round < 6 && was !== o; round++) {
      was = o;
      for (const [k, d] of [['around', turn], ['around', -turn], ['up', turn], ['up', -turn]]) { const n = look({ ...was.v, [k]: was.v[k] + d }); if (n.score > o.score) o = n; }
      for (const [k, d] of [['x', move], ['x', -move], ['y', move], ['y', -move], ['scale', move], ['scale', -move]]) { const camera = { ...was.camera, [k]: k === 'scale' ? was.camera.scale * (1 + d / 100) : was.camera[k] + d }, s = score(was.turned, camera); if (s > o.score) o = { ...was, camera, score: s }; }
    }
    return { score: o.score, camera: { ...o.camera, scale: o.camera.scale / small.f, x: (o.camera.x - 4) / small.f + small.from[0], y: (o.camera.y - 4) / small.f + small.from[1] } };
  });
}
// Then the best ones are settled on the printed lines.
const settled = (page, model, list) => list.map(({ camera, score }) => ({ score, ...settle(page, camera, model) })).filter((o) => Number.isFinite(o.share) && Math.abs(o.camera.up - 35) < 20).sort((a, b) => b.share - a.share)[0] ?? { share: 0 };
const standsOn = (page, model, views) => settled(page, model, guesses(page, model, views, 4));
const SIDES = [false, true].flatMap((over) => Array.from({ length: 24 }, (_, i) => ({ around: i * 15, up: 35, ...(over && { over }) })));
// How far the part is turned on the step's own page, where it is on its way: { degrees, share, camera }, or null when that cannot be told.
async function onItsWay(set, booklet, own) {
  const page = await readPage(set, booklet, own.regions[0], own.model), seen = own.text.match(/^0 !PRINTED \S+ (\S+) (\S+)/m)?.slice(1).map(Number) ?? [35, 35], over = /^0 !PRINTED .* over\b/m.test(own.text);
  const views = [-30, -20, -10, 0, 10, 20, 30].map((by) => ({ around: seen[0] + by, up: seen[1], ...(over && { over }) })), better = (a, b) => (b.share > a.share ? b : a);
  const poses = Array.from({ length: 24 }, (_, i) => i * 15 - 180).map((degrees) => ({ degrees, list: guesses(page, turnedBy(own, degrees), views, 1, true) })).sort((a, b) => b.list[0].score - a.list[0].score).slice(0, 6);
  let best = poses.map(({ degrees, list }) => ({ degrees, ...settled(page, turnedBy(own, degrees), guesses(page, turnedBy(own, degrees), list.map((o) => ({ around: o.camera.around, up: o.camera.up, ...(over && { over }) })), 1)) })).reduce(better);
  if (!(best.share > 0.2)) return null;
  for (const step of [5, 2, 1, 0.25]) for (let round = 0, was = null; round < 4 && was !== best; round++) { was = best; for (const d of [step, -step]) best = better(best, { degrees: was.degrees + d, ...settle(page, was.camera, turnedBy(own, was.degrees + d)) }); }
  const c = best.camera;
  return best.share > SHOWN ? { ...best, printed: `0 !PRINTED ${page.page} ${c.around.toFixed(2)} ${c.up.toFixed(2)} ${(c.scale / SCALE).toFixed(5)} ${((c.x + page.left) / SCALE).toFixed(2)} ${((c.y + page.top) / SCALE).toFixed(2)} ${(c.flat ?? 0).toFixed(6)}${c.over ? ' over' : ''}` } : null;
}

// How deep the two halves go into each other. The hinges themselves always do.
function clash(model, swings) {
  let worst = 0;
  const hinge = (p) => ['3830', '3831'].includes(p.part);
  for (const [i, a] of model.entries()) if (swings.has(i)) for (const [k, b] of model.entries()) if (!swings.has(k) && !(hinge(a) && hinge(b))) { const o = overlap(a, b, 1); if (o.count) worst = Math.max(worst, o.depth); }
  return worst;
}

// Where the part ends up: { degrees, sure, own }, "own" being how the step's own page shows it on its way.
async function findEnd(set, booklet, step, own) {
  const { model, parts, angle } = own, steps = stepsOf(set, booklet), starts = submodelsOf(set, booklet);
  const later = steps.filter((s) => s.step > step && buildOf(s.step) === buildOf(step) && !s.bare).slice(0, PAGES).filter((s) => !starts.some((n) => n > step && n <= s.step)).map((s) => s.step);
  // Two halves that meet stand square to each other.
  const ends = [0, 90, 180, 270].map((to) => around(to - angle)).filter((d) => Math.abs(d) > 10).map((degrees) => ({ degrees, into: clash(turnedBy(own, degrees), parts.swings) }));
  const list = [{ degrees: 0, into: 0 }, ...ends.filter((e) => e.into < DEEP)];
  console.log(`The hinge stands at ${angle.toFixed(1)} degrees. It can go to ${ends.map((e) => `${around(angle + e.degrees).toFixed()}${e.into < DEEP ? '' : ` (no, there its halves go ${e.into.toFixed(1)} into each other)`}`).join(', ')}`);
  const self = await onItsWay(set, booklet, own);
  console.log(self ? `On its own page it is ${self.degrees.toFixed(1)} degrees further: ${(100 * self.share).toFixed()}% of its lines are there` : 'How far it is on its own page cannot be told');
  for (const [k, n] of later.entries()) {
    const page = await readPage(set, booklet, steps.find((s) => s.step === n).regions.at(-1), model);
    for (const end of list) { const seen = standsOn(page, turnedBy(own, end.degrees), SIDES); (end.shares ??= []).push(seen.share); }
    console.log(`${stepName(n).replace(/^s/, 'S')}: ${list.map((e) => `turned ${e.degrees.toFixed()} ${(100 * e.shares.at(-1)).toFixed()}%`).join(', ')}`);
    if (k && k < later.length - 1 && list.some((e) => list.every((o) => o === e || e.shares.every((s, i) => s > o.shares[i] + CLEAR)))) { later.length = k + 1; break; }
  }
  for (const end of list) end.share = (end.shares ?? []).reduce((a, b) => a + b, 0) / Math.max(1, later.length);
  const order = [...list].sort((a, b) => b.share - a.share), [best, next] = order;
  const sure = later.length > 0 && best.share > SHOWN && best.share > next.share + LEAD && later.every((_, n) => list.every((e) => e === best || e.shares[n] < best.shares[n]));
  // Its own page has to show it on the way there, if that can be told.
  const way = self && Math.abs(self.degrees) > 5 && best.degrees ? Math.sign(self.degrees) : 0, there = best.degrees && way ? (Math.sign(best.degrees) === way ? best.degrees : best.degrees + 360 * way) : best.degrees;
  return { degrees: best.degrees, there, sure, self, later };
}

const writeWhole = async (file, text) => { await fsp.writeFile(file + '.tmp', text); await fsp.rename(file + '.tmp', file); };

// ---- For the viewer: setting the angle by hand ----
// Whether that can be done in this step.
export async function canMove(set, booklet, step) { return !!(await before(set, booklet, step))?.parts; }
// The model before the step, which of its pieces swing, about what, and the angles at which the halves are square.
export async function moveView({ set, booklet, step }) {
  const own = await before(set, booklet, step);
  if (!own?.parts) throw bad('There is no hinge in this step that I can turn');
  const now = own.files.get(step), saved = now ? movedIn(await fsp.readFile(now, 'utf8')) : null, printed = (now ? await fsp.readFile(now, 'utf8') : own.text).match(/^0 !PRINTED .*$/m)?.[0];
  return { lines: await readPlacements(own.file, own.text), printed, swings: [...own.parts.swings], axis: own.parts.axis, degrees: saved?.degrees ?? 0, square: [0, 90, 180, 270].map((to) => around(to - own.angle)), exists: !!now };
}
export async function saveMove({ set, booklet, step, degrees }) {
  if (!Number.isFinite(degrees) || Math.abs(degrees) > 360) throw bad('Bad angle');
  const own = await before(set, booklet, step);
  if (!own?.parts) throw bad('There is no hinge in this step that I can turn');
  const later = [...own.files.keys()].filter((n) => n > step && buildOf(n) === buildOf(step));
  if (later.length) throw bad(`${stepName(later[0]).replace(/^s/, 'S')} and what comes after it stand on this angle already, so I left it as it is`);
  // Finding how it stands on the page takes a while, so that is a program of its own.
  await new Promise((done, failed) => {
    const child = spawn(process.execPath, ['movement.js', set, booklet, String(step), '--degrees', String(degrees), '--by-hand'], { cwd: HERE, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let errors = '';
    child.stderr.on('data', (d) => { errors += d; });
    child.on('error', failed);
    child.on('close', (code) => (code ? failed(new Error(errors.match(/^\w*Error.*$/m)?.[0] ?? 'the angle was not saved')) : done()));
  });
  return { step, viewed: true, changed: [], stale: [] };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [set, booklet, text, ...flags] = process.argv.slice(2), step = Number(text), own = await before(set, booklet, step), given = flags.includes('--degrees') ? Number(flags[flags.indexOf('--degrees') + 1]) : null;
  if (!own) { console.log('Nothing moves here'); process.exit(3); }
  if (!own.parts) { console.log('NO HINGE: no part of this model swings on a hinge that is known here'); process.exit(3); }
  const hand = flags.includes('--by-hand'), file = own.files.get(step) ?? path.join(folderOf(set, booklet), `step-${number(step)}.ldr`);
  if (fs.existsSync(file) && !hand && !flags.includes('--dry')) { console.log(`Step ${step} has a model already`); process.exit(1); }
  own.regions = stepsOf(set, booklet).find((s) => s.step === step).regions;
  const end = given === null ? await findEnd(set, booklet, step, own) : { degrees: given, there: given, sure: true, self: await onItsWay(set, booklet, own) };
  console.log(`Turned ${end.there.toFixed(1)} degrees${end.sure ? '' : ', but that is not sure'}`);
  const refused = given !== null ? null : !end.degrees ? 'the pages after it show the model as it was' : !end.sure ? 'the pages after it do not tell well enough how far it moves' : null;
  if (refused) console.log(`NOT WRITTEN: ${refused}`);
  if (refused && !(end.degrees && flags.includes('--accept'))) process.exit(2);
  const out = moved(own, { booklet, step, degrees: end.degrees, printed: end.self?.printed, by: hand ? 'Moved by hand in the viewer' : 'Moved by movement.js' });
  if (flags.includes('--dry')) { console.log(out.split('\n').slice(0, 9).join('\n')); process.exit(0); }
  if (fs.existsSync(file)) { // what was there is kept
    const keep = path.join(ROOT, 'data', set, 'by-hand', `${path.basename(booklet, '.pdf')}-step-${number(step)}-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}`);
    await fsp.mkdir(keep, { recursive: true });
    await fsp.copyFile(file, path.join(keep, path.basename(file)));
  }
  await writeWhole(file, out);
  console.log(`Wrote ${path.relative(ROOT, file)}`);
  process.exit(0);
}
