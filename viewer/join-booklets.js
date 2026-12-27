// node join-booklets.js <set> <booklet.pdf> [--dry] [--replace] [--pictures <folder>]
// The last steps of a later booklet add no pieces: they set its finished model on what the booklets before it built.
// The step after the join shows everything in place and in full color. Both models are found there, each by itself, which tells
// how one is turned against the other and where it stands on the page. Of the places where studs meet, the one that fits both is it.
// The booklet's own model keeps its place in the files, and what was built before goes in as one submodel.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { combine, inverse, turned, draw, layer, project, place, shape, middle, DARK } from './ldraw-shape.js';
import { printed, label, edgeColour, lay, RED, UNSURE } from './page-labels.js';
import { body } from './joints.js';
import { moved } from './place-units.js';
import { settle } from './closeup.js';
import { readPlacements, readPlacement, splitSections, stepFiles } from './placements.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [set, booklet, ...flags] = process.argv.slice(2), dry = flags.includes('--dry');
if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/.test(booklet ?? '')) { console.error('Usage: node join-booklets.js <set> <booklet.pdf> [--dry] [--replace]'); process.exit(1); }
const json = (f, fallback) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback), data = path.join(ROOT, 'data', set);
const scan = json(path.join(data, 'scan.json')), fixed = json(path.join(data, 'pieces.json'), {}), parts = { ...json(path.join(data, 'parts.json')), ...fixed.parts };
const index = scan.booklets.findIndex((b) => b.booklet === booklet), rectangles = json(path.join(data, 'step-rectangles.json'), {});
if (index < 1) throw new Error('There is no booklet before this one');
const folder = (b) => path.join(ROOT, 'models', set, path.basename(b, '.pdf')), regionsOf = (n) => rectangles[`${booklet}/${n}`]?.regions ?? scan.booklets[index].steps.find((s) => s.step === n).regions;

// A step adds no pieces when the scan found none on its part of the page.
const empty = (n) => regionsOf(n).every(({ page, rect: [l, t, r, b] }) => !scan.booklets[index].pieces.some((p) => p.page === page && (p.rect[0] + p.rect[2]) / 2 > l && (p.rect[0] + p.rect[2]) / 2 < r && (p.rect[1] + p.rect[3]) / 2 > t && (p.rect[1] + p.rect[3]) / 2 < b));
const steps = scan.booklets[index].steps.map((s) => s.step), shown = steps.at(-1), join = steps.at(-2);
if (!empty(shown) || !empty(join)) throw new Error('This booklet does not end with a step that joins its model to the others');
// The last step that place-step.js wrote is the booklet's own model, finished.
const last = [...await stepFiles(folder(booklet))].filter(([, f]) => !/^0 .*join-booklets\.js/m.test(fs.readFileSync(f, 'utf8'))).at(-1)[0];

const read = async (file) => (await readPlacements(file)).map(readPlacement).map((p) => ({ part: p.part.replace(/\.dat$/, ''), colour: Number(p.colour), at: p.place }));
const ownFile = (await stepFiles(folder(booklet))).get(last), beforeFile = [...(await stepFiles(folder(scan.booklets[index - 1].booklet))).values()].at(-1);
const own = await read(ownFile), base = await read(beforeFile);
console.log(`${booklet}: step ${last} (${own.length} pieces) goes on ${path.relative(ROOT, beforeFile)} (${base.length} pieces); step ${shown} shows them joined`);

// ---- The colors they are printed in ----
const palette = [], paletteOf = new Map([[0, DARK]]);
for (const [element, p] of Object.entries(parts)) {
  const picture = path.join(data, 'pieces', `${element}.png`);
  if (paletteOf.has(p.colour) || ![...own, ...base].some((o) => o.colour === p.colour && o.part === p.part) || !fs.existsSync(picture)) continue;
  const image = await loadImage(picture), context = createCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, image.width, image.height), ink = printed(pixels, edgeColour(pixels));
  // Clear pieces can show the gray of the page or of what is behind them, so colors that look alike count as one.
  const alike = ink ? palette.findIndex((c) => Math.hypot(...c.map((v, k) => v - ink[k])) < 22) + 1 : 0;
  paletteOf.set(p.colour, alike || (ink ? palette.push(ink) : DARK));
}
for (const p of [...own, ...base]) p.label = paletteOf.get(p.colour);

// ---- The page ----
const doc = await pdfjs.getDocument({ url: path.join(ROOT, 'booklets', set, booklet), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise;
async function picture({ page: number, rect }, SCALE, faded = false) {
  const page = await doc.getPage(number), viewport = page.getViewport({ scale: SCALE }), canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
  const [l, t, r, b] = rect.map((v) => Math.round(v * SCALE)), pixels = canvas.getContext('2d').getImageData(l, t, r - l, b - t);
  // What was built before is printed pale where the next model hovers over it, so its colors are brought back.
  if (faded) {
    const back = edgeColour(pixels), d = pixels.data;
    for (let i = 0; i < d.length; i += 4) if (Math.min(d[i], d[i + 1], d[i + 2]) > 110) for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(255, back[k] + (d[i + k] - back[k]) / 0.31));
  }
  return { ...label(pixels, edgeColour(pixels), palette, null, true), l, t, SCALE, pixels };
}
const region = regionsOf(shown)[0], rough = await picture(region, 1), fine = await picture(region, 4);
function save({ w, h, labels }, file) {
  const canvas = createCanvas(w, h), context = canvas.getContext('2d'), image = context.createImageData(w, h);
  labels.forEach((v, i) => image.data.set([...(!v ? [235, 235, 235] : v === DARK ? [0, 0, 0] : v === RED ? [255, 0, 0] : v === UNSURE ? [255, 0, 255] : palette[v - 1]), 255], i * 4));
  context.putImageData(image, 0, 0);
  fs.writeFileSync(file, canvas.toBuffer('image/png'));
}
const coloursOf = (model) => [0, ...model.map((p) => p.label)];
// How a model stands on the page. It is looked for small and at every angle first, then settled on the printed lines.
function stands(model, other, views, name, rough0 = rough, fine0 = fine) {
  const seen = views.map((v) => lay(rough0, model, v, coloursOf(model), new Set(other.map((p) => p.label)))).sort((a, b) => b.score - a.score);
  const ways = seen.slice(0, 4).map(({ camera: c, score }) => ({ ...settle(fine0, { ...c, scale: c.scale * 4, x: c.x * 4, y: c.y * 4, roll: 0 }, model), rough: score })).sort((a, b) => b.share - b.off / 20 - a.share + a.off / 20);
  console.log(`  ${name}: ${seen.slice(0, 6).map((o) => `${o.camera.around} at ${o.camera.scale} ${o.score.toFixed(3)}`).join(', ')}; page ${rough0.box}`);
  for (const o of ways) console.log(`  ${name}: around ${o.camera.around.toFixed(2)}, up ${o.camera.up.toFixed(2)}, ${(o.camera.scale / 4).toFixed(4)} points per unit, leaning ${o.camera.roll.toFixed(2)}, ${(o.share * 100).toFixed()}% of the lines, ${(o.off / 4).toFixed(2)} points off, colors ${o.rough.toFixed(3)}`);
  return ways[0].camera;
}
if (flags.includes('--pictures')) save(fine, path.join(flags[flags.indexOf('--pictures') + 1], `${booklet}-page.png`));
const sizes = [0.4, 0.43, 0.46, 0.49, 0.52, 0.56, 0.6, 0.65, 0.7, 0.75, 0.8].filter((_, i) => !flags.includes('--quick') || i < 7), views = Array.from({ length: 16 }, (_, k) => 32.4 + k * 22.5).filter((a) => !flags.includes('--quick') || a === 302.4).flatMap((around) => sizes.map((scale) => ({ around, up: 35, scale, flat: 0.00025 })));
// The booklet's camera looks at the middle of the whole, which is higher than the middle of what is below, and lower than that of what goes on top.
const tall = (model) => { const ys = model.flatMap((p) => shape(p.part).triangles.map((t) => place(p.at, t.v[0])[1])); return ys.reduce((a, b) => Math.max(a, b)) - ys.reduce((a, b) => Math.min(a, b)); };
const raisedBy = (model, by) => middle(model).map((v, k) => (k === 1 ? v + by : v));
const under = stands(base, own, views.map((v) => ({ ...v, aim: raisedBy(base, -tall(own) / 2) })), 'built before');
const target = await picture(region, 2), small = (c, model) => ({ ...c, scale: c.scale / 2, x: c.x / 2, y: c.y / 2 });
// Share of the page that a model explains, colors and all.
const below = layer(base, small(under), target.w, target.h);
function agrees(model, camera) {
  // What was built before is drawn once, and each try goes in front of or behind it.
  const own = layer(model, camera, target.w, target.h), all0 = [...base, ...model], labels = own.labels.map((v, i) => (v && own.depth[i] > below.depth[i] ? (v === DARK ? DARK : v + base.length) : below.labels[i]));
  model = all0;
  let same = 0, all = 0;
  target.labels.forEach((a, i) => { const b = labels[i] && labels[i] !== DARK ? model[labels[i] - 1].label : labels[i]; if ((!a && !b) || a === RED || a === UNSURE) return; all++; if (a === b) same++; });
  return same / all;
}
const alone = agrees([], small(under));
// Both models are large, so the moves that bring a stud to a stud are only counted, and those that leave the printed shape are dropped.
const [L, T, R, B] = target.box, points = (model) => model.flatMap((p) => shape(p.part).triangles.filter((_, i) => i % 7 === 0).map((t) => place(p.at, t.v[0]))), spots = points(own), room = 5;
const boxOf = (list) => { const o = [Infinity, Infinity, -Infinity, -Infinity], c = small(under); for (const v of list) { const [x, y] = project(v, c), X = x * c.scale + c.x, Y = y * c.scale + c.y; o[0] = Math.min(o[0], X); o[1] = Math.min(o[1], Y); o[2] = Math.max(o[2], X); o[3] = Math.max(o[3], Y); } return o; };
const baseBox = boxOf(points(base));
// A floor can lean on the one below it, on studs that point a few degrees aside (the hinged plates on top of booklet 1).
// Only studs with nothing on them yet can take anything, and the same goes for the hollows underneath.
const free = (bodies) => {
  const at = (p) => [0, 1, 2].map((k) => Math.round(p[k])), near = (map, [x, y, z]) => [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => [-1, 0, 1].some((c) => map.has([x + a, y + b, z + c].join())))), studs = bodies.flatMap((b) => b.studs), cells = bodies.flatMap((b) => b.cells), S = new Set(studs.map((s) => at(s).join())), C = new Set(cells.map((c) => at(c).join()));
  return { studs: studs.filter((s) => !near(C, at(s))), cells: cells.filter((c) => !near(S, at(c))), all: cells };
};
// Pieces that lean the same way belong together, however little they lean.
const groups = [];
for (const p of base) {
  const up = [p.at[4], p.at[7], p.at[10]], group = groups.find((g) => up[0] * g.up[0] + up[1] * g.up[1] + up[2] * g.up[2] > 0.9995);
  if (up[1] > 0.9) group ? group.pieces.push(p) : groups.push({ up, pieces: [p] });
}
const [level, ...tilted] = [{ up: [0, 1, 0], pieces: [] }, ...groups].filter((g, i, all) => i || !all.slice(1).some((x) => x.up[1] > 0.99995)).sort((a, b) => b.up[1] - a.up[1]).map(({ up, pieces }) => {
  if (up[1] > 0.99995) return free(pieces.map((p) => body(p.part, p.at)));
  const flat = Math.hypot(up[0], up[2]), side = [up[2] / flat, 0, -up[0] / flat].map((v) => v * Math.sign(up[2] || -up[0])), third = [side[1] * up[2] - side[2] * up[1], side[2] * up[0] - side[0] * up[2], side[0] * up[1] - side[1] * up[0]];
  const frame = [...pieces[0].at.slice(0, 3), ...[0, 1, 2].flatMap((k) => [side[k], up[k], third[k]])], back = inverse(frame);
  return { frame, ...free(pieces.map((p) => body(p.part, combine(back, p.at)))) };
}).filter((f) => !f.frame || f.studs.length > 1);
for (const f of tilted) console.log(`  ${f.studs.length} studs point ${(Math.acos(f.frame[7]) * 180 / Math.PI).toFixed(1)} degrees aside`);
const ways = [level, ...tilted].flatMap(({ frame, studs, cells, all }) => [0, 1, 2, 3].flatMap((q) => {
  const unit = moved(own, q, [0, 0, 0]), mine = free(unit.map((p) => body(p.part, p.at))), votes = new Map(), few = points(unit).filter((_, i, all) => i % Math.ceil(all.length / 1500) === 0);
  for (const [fixed, moving] of [[studs, mine.cells], [cells, mine.studs]]) for (const s of fixed) for (const t of moving) {
    const move = [0, 1, 2].map((k) => s[k] - t[k]), id = move.map(Math.round).join();
    if (!votes.has(id)) votes.set(id, { move: move.map((v) => Math.round(v * 100) / 100), studs: 0 });
    votes.get(id).studs++;
  }
  return [...votes.values()].filter((o) => o.studs > 1).map((o) => ({ ...o, q, frame })).filter((o) => {
    const b = boxOf(few.map((v) => { const at = v.map((c, k) => c + o.move[k]); return frame ? place(frame, at) : at; }));
    return b[0] > L - room && b[1] > T - room && b[2] < R + room && b[3] < B + room && Math.abs(Math.min(b[1], baseBox[1]) - T) < 4 * room;
  });
})).sort((a, b) => b.studs - a.studs).slice(0, 4000);
for (const o of ways) { const f = [level, ...tilted].find((t) => t.frame === o.frame), unit = moved(own, o.q, o.move).flatMap((p) => body(p.part, p.at).cells); o.clash = unit.reduce((n, c) => n + f.all.filter((d) => c[3] < d[1] - 1 && c[1] > d[3] + 1 && Math.abs(c[0] - d[0]) < 19 && Math.abs(c[2] - d[2]) < 19).length, 0); }
console.log(`${ways.length} places where studs meet; what was built before alone explains ${alone.toFixed(3)} of the page`);
for (const o of ways) { o.model = moved(own, o.q, o.move, o.frame); o.score = agrees(o.model, small(under)); }
ways.sort((a, b) => b.score - a.score);
// Places along the line of sight look much alike, but the printed lines tell them apart.
if (process.env.SHOW) for (const o of ways.slice(0, 14)) console.log(`  by colors: turn ${o.q} at ${o.move} ${o.frame ? (Math.acos(o.frame[7]) * 180 / Math.PI).toFixed(1) : 0} ${o.studs} studs, ${o.clash} in the way, ${o.score.toFixed(3)}`);
const close = ways.filter((o) => o.clash < 8).slice(0, 24);
if (!close.length) throw new Error('No place fits the page');
for (const o of close) { o.seen = settle(fine, { ...under, aim: middle([...base, ...o.model]) }, [...base, ...o.model]); o.lines = 2 * o.score + o.seen.share - o.seen.off / 10 - o.clash / 100; }
close.sort((a, b) => b.lines - a.lines);
for (const o of close.slice(0, 6)) console.log(`  turn ${o.q} at ${o.move}${o.frame ? `, leaning ${(Math.acos(o.frame[7]) * 180 / Math.PI).toFixed(1)} degrees` : ''}, ${o.studs} studs, ${o.clash} in the way, colors ${o.score.toFixed(3)}, ${(o.seen.share * 100).toFixed()}% of the lines, ${(o.seen.off / 4).toFixed(3)} points off`);
const [best] = close;
// Leaning studs sit on a pin that can turn, and the page shows where it ends up now.
const isPin = (part) => { const f = ['ldraw', 'ldraw-unofficial', 'ldraw-own'].map((d) => path.join(ROOT, d, 'parts', `${part.replace(/\.dat$/, '')}.dat`)).find((x) => fs.existsSync(x)); return !!f && /\bPin\b/.test(fs.readFileSync(f, 'utf8').split('\n', 1)[0]); };
const same = (at) => best.frame && [4, 7, 10].every((k) => Math.abs(at[k] - best.frame[k]) < 0.002);
const pin = best.frame && base.find((p) => same(p.at) && isPin(p.part) && Math.abs(p.at[6]) < 0.01 && Math.abs(best.frame[4]) < 0.01 && Math.abs(p.at[3]) > 0.99);
let hinge = null;
if (pin) {
  const [, py, pz] = pin.at, turn = (degrees) => { const a = degrees * Math.PI / 180, c = Math.cos(a), n = Math.sin(a); return [0, py - c * py + n * pz, pz - n * py - c * pz, 1, 0, 0, 0, c, -n, 0, n, c]; };
  for (const degrees of [-2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2]) {
    const by = turn(degrees), model = best.model.map((p) => ({ ...p, at: combine(by, p.at) })), under1 = base.map((p) => (same(p.at) ? { ...p, at: combine(by, p.at) } : p)), all = [...under1, ...model], seen = settle(fine, { ...under, aim: middle(all) }, all), lines = 2 * best.score + seen.share - seen.off / 10 - best.clash / 100;
    if (lines > (hinge?.lines ?? best.lines) + 0.005) hinge = { degrees, by, model, base: under1, seen, lines };
  }
  if (hinge) { console.log(`The hinge under it turned ${hinge.degrees} degrees: ${(hinge.seen.share * 100).toFixed()}% of the lines, ${(hinge.seen.off / 4).toFixed(3)} points off`); Object.assign(best, { model: hinge.model, seen: hinge.seen, lines: hinge.lines }); }
}
const { seen } = best, standing = hinge?.base ?? base;
console.log(`Together: around ${seen.camera.around.toFixed(2)}, up ${seen.camera.up.toFixed(2)}, ${(seen.camera.scale / 4).toFixed(4)} points per unit, leaning ${seen.camera.roll.toFixed(2)}, ${(seen.share * 100).toFixed()}% of the lines, ${(seen.off / 4).toFixed(2)} points off`);
if (flags.includes('--pictures')) { const labels = draw([...standing, ...best.model], seen.camera, fine.w, fine.h), all = [...standing, ...best.model]; save({ ...fine, labels: labels.map((v) => (v && v !== DARK ? all[v - 1].label : v)) }, path.join(flags[flags.indexOf('--pictures') + 1], `${booklet}-model.png`)); }
if (close[1] && best.lines - close[1].lines < 0.05 && !flags.includes('--accept')) throw new Error('Two places fit the page about as well');
if (dry) process.exit(0);

// ---- The files ----
const row = (at) => at.map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' '), sections = (file) => splitSections(fs.readFileSync(file, 'utf8'), path.basename(file)), mine = path.basename(booklet, '.pdf'), before = path.basename(scan.booklets[index - 1].booklet, '.pdf');
const isRow = (l) => /^\s*(1\s|0\s+STEP\b)/i.test(l), viewOf = (number, r, c) => ['0 // !PRINTED page, degrees around and up, points per LDraw unit, x and y of the origin on the page, 1 over the distance of the camera',
  `0 !PRINTED ${number} ${(((c.around % 360) + 360) % 360).toFixed(2)} ${c.up.toFixed(2)} ${(c.scale / 4).toFixed(5)} ${(c.x / 4 + r[0]).toFixed(2)} ${(c.y / 4 + r[1]).toFixed(2)} ${(c.flat ?? 0).toFixed(6)}${c.roll ? ` roll ${c.roll.toFixed(2)}` : ''}`];
const write = (n, lines) => {
  const file = path.join(folder(booklet), `step-${String(n).padStart(3, '0')}.ldr`);
  if (fs.existsSync(file) && !flags.includes('--replace')) throw new Error(`${file} exists; add --replace to overwrite it`);
  fs.writeFileSync(file, [`0 FILE ${path.basename(file)}`, `0 Step ${n} of ${booklet}`, `0 Name: ${path.basename(file)}`, ...lines, ''].join('\n'));
  console.log(`Wrote ${path.relative(ROOT, file)}`);
};
// Assemblies of the earlier booklets are named after their booklet, so that no two have the same name.
const [baseMain, ...baseRest] = sections(beforeFile), [ownMain, ...ownRest] = sections(ownFile), names = new Map(baseRest.map((x) => [x.name, /^\d{7}/.test(x.name) ? x.name : `${before}-${x.name}`]));
const renamed = (lines) => lines.map((l) => { const m = l.match(/^(\s*1\s+(?:\S+\s+){13})(.+?)\s*$/), to = m && names.get(m[2].toLowerCase()); return to ? m[1] + to : l; }), kept = (lines) => lines.filter((l) => l.trim());
const placed = best.frame ? combine(best.frame, turned(best.q, best.move)) : turned(best.q, best.move), at = hinge ? combine(hinge.by, placed) : placed;
const hinged = (lines) => lines.map((l) => { const m = hinge && l.match(/^(\s*1\s+\S+\s+)((?:\S+\s+){12})(.+)$/), was = m && m[2].trim().split(/\s+/).map(Number); return was && same(was) ? `${m[1]}${row(combine(hinge.by, was))} ${m[3]}` : l; });
const rest = [
  `0 FILE ${mine}.ldr`, `0 The model of ${booklet}`, `0 Name: ${mine}.ldr`, ...ownMain.lines.filter(isRow),
  ...ownRest.flatMap((x) => [`0 FILE ${x.name}`, ...kept(x.lines)]),
  ...baseRest.flatMap((x) => [`0 FILE ${names.get(x.name)}`, ...renamed(kept(x.lines)).map((l) => (/^0 Name:/.test(l) ? `0 Name: ${names.get(x.name)}` : l))])];
const joined = (view) => [`0 // Placed by join-booklets.js: ${(seen.share * 100).toFixed()}% of the lines of step ${shown} found`, ...view,
  `0 // !ONTO the booklet whose finished model this one goes on`, `0 !ONTO ${before}`, ...hinged(renamed(baseMain.lines.filter(isRow))), `1 16 ${row(at)} ${mine}.ldr`, '0 STEP', ...rest];
write(shown, joined(viewOf(region.page, region.rect, seen.camera)));
// Where the step before shows it hovering, what was built before tells the view.
{
  const r = regionsOf(join)[0], c = seen.camera, [small0, large0] = [await picture(r, 1, true), await picture(r, 4, true)];
  if (flags.includes('--pictures')) save(large0, path.join(flags[flags.indexOf('--pictures') + 1], `${booklet}-join.png`));
  const view = stands(standing, [], [0.6, 0.64, 0.68, 0.72, 0.76, 0.8, 0.85, 0.9, 0.95, 1, 1.05].map((by) => ({ around: c.around, up: c.up, scale: c.scale / 4 * by, flat: c.flat, aim: middle([...standing, ...best.model]).map((v, k) => (k === 1 ? v - 60 : v)) })), 'before the join', small0, large0);
  write(join, joined(viewOf(r.page, r.rect, view)));
}
// They are seen from about the same side as the step before, and a figure can stand beside the model.
const from = Number(fs.readFileSync(ownFile, 'utf8').match(/^0 !PRINTED \d+ (\S+)/m)?.[1] ?? 0);
const every = [-22.5, -11.25, 0, 11.25, 22.5].flatMap((by) => [35, 25, 15].flatMap((up) => Array.from({ length: 19 }, (_, k) => 0.4 + k * 0.05).map((scale) => ({ around: from + by, up, scale, flat: 0.0002 }))));
// Steps in between only show the finished model of this booklet.
for (const n of steps.filter((s) => s > last && s < join)) {
  if (!flags.includes('--replace') && fs.existsSync(path.join(folder(booklet), `step-${String(n).padStart(3, '0')}.ldr`))) continue;
  const r = regionsOf(n)[0], view = stands(own, [], every.map((v) => ({ ...v, aim: middle(own) })), `step ${n}`, await picture(r, 1), await picture(r, 4));
  write(n, ['0 // Shows the model of the step before; written by join-booklets.js', ...viewOf(r.page, r.rect, view), ...ownMain.lines.filter(isRow), ...ownRest.flatMap((x) => [`0 FILE ${x.name}`, ...kept(x.lines)])]);
}
process.exit(0);
