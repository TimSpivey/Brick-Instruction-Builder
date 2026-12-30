// node export-ldraw.js <set> <booklet.pdf> [step] [--all] [--zip | --io]
// Joins the step models of a booklet into LDraw files in exports\<set>, with one "0 STEP" between printed steps, which
// LDraw programs read as building steps. Without --all, a step number gives the model as it stands at that step instead,
// without the "0 STEP" lines of the steps before it. A small assembly that is new in that step keeps its own.
//
// A booklet can start a separate build and join it later ("!APART" in a step's file lists the last steps of the builds
// that wait). Each build gets its own file until it is joined. From then on it is a submodel, with its own steps.
// With { "oneFile": true } in data\<set>\export.json, the builds that are not joined stand beside the biggest one in its file,
// each as a submodel. The booklet does not say where they stand, so they are only kept clear of each other.
//
// The last model of a build decides what is in the file and where. A piece belongs to the first step from which on it
// stays where it is. A part that moves in a later step (see movement.js) stands where it ends up from the start, as LDraw cannot show it moving. Each file is read back and must hold the same pieces as that model, or nothing is exported.
// Submodels are in the same file. It is still named .ldr, because that is the only LDraw extension Studio's manual lists.
// With --zip each file goes into a zip with every part file it uses, for programs without a parts library. With --io it is a
// file for BrickLink Studio that carries the drawn stickers.
// The viewer's export buttons use the same code.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { strips, modelNames } from './public/decal-shape.js';
import { RUN, buildOf, numberOf, stepName } from './public/step-name.js';
import { compare, movedIn, normalize, readPlacement, readPlacements, splitSections, stepFiles } from './placements.js';
import { zip, zipWithParts } from './zip-parts.js';
import { combine, place, shape } from './ldraw-shape.js';
import { turnAbout } from './hinge-pose.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isPiece = (line) => /^\s*1\s/.test(line);
const partOf = (line) => normalize(line.trim().split(/\s+/).slice(14).join(' '));
const cannot = (message) => Object.assign(new Error(message), { status: 400 }); // the viewer shows these

const isStep = (line) => /^\s*0\s+STEP\b/i.test(line);

async function readSteps(set, name, until) {
  let files = [...await stepFiles(path.join(ROOT, 'models', set, name))];
  const build = buildOf(until ?? files.at(-1)?.[0]), start = (build - 1) * RUN; // a build with its own numbers is exported by itself
  files = files.filter(([step]) => buildOf(step) === build && (until === null || step <= until));
  if (!files.length) throw cannot('No step has a model yet');
  if (until !== null && files.at(-1)[0] !== until) throw cannot(`S${stepName(until).slice(1)} has no model`);
  const steps = new Map();
  for (const [step, file] of files) {
    if (step !== start + steps.size + 1) throw cannot(`S${stepName(start + steps.size + 1).slice(1)} has no model`);
    const [main, ...submodels] = splitSections(await fsp.readFile(file, 'utf8'), path.basename(file));
    const apart = main.lines.flatMap((l) => l.match(/^\s*0 !APART\s+(\d[\d\s,]*)$/)?.[1].trim().split(/[\s,]+/).map(Number) ?? []);
    steps.set(step, { step, apart, moved: main.lines.map(movedIn).find(Boolean) ?? null, onto: main.lines.some((l) => /^\s*0 !ONTO\s/.test(l)), lines: main.lines.filter(isPiece).map((l) => l.trim()), all: await readPlacements(file),
      submodels: new Map(submodels.map((s) => [s.name, s.lines.filter((l) => l.trim())])) });
  }
  return steps;
}

// Follows which build each step belongs to. A build: { number, steps, joined: [{ step, build }] }.
// Returns the builds that are not joined to another one at the last step; the last of them is the one it shows.
function findBuilds(steps) {
  let current = { number: 1, steps: [], joined: [] }, count = 1, before = null;
  const waiting = [];
  for (const s of steps.values()) {
    // The booklet's own model, finished, goes on what the booklets before it built.
    if (s.onto && before && !before.onto) { current = { number: ++count, steps: [], joined: [{ step: s.step, build: current }] }; before = null; }
    if (s.apart.includes(s.step - 1)) {
      waiting.push(current);
      current = { number: ++count, steps: [], joined: [] };
    } else {
      while (waiting.length > s.apart.length) {
        const build = current;
        current = waiting.pop();
        current.joined.push({ step: s.step, build });
      }
      if (before && s.all.length < before.all.length) throw cannot(`Step ${s.step} has fewer pieces than step ${s.step - 1}, but starts no separate build`);
    }
    if (waiting.map((b) => b.steps.at(-1)).join() !== s.apart.join()) throw cannot(`Step ${s.step} does not say correctly which builds wait`);
    current.steps.push(s.step);
    before = s;
  }
  return [...waiting, current];
}

// A line of a step as the step before has it, also when a part of the model moved in between.
function inStep(before, line, moved) {
  if (before.lines.includes(line)) return line;
  if (!moved) return null;
  const w = line.split(/\s+/), was = combine(turnAbout(moved.axis, -moved.degrees), w.slice(2, 14).map(Number)), end = w.slice(14).join(' ');
  return before.lines.find((l) => { const o = l.split(/\s+/); return o[1] === w[1] && o.slice(14).join(' ') === end && o.slice(2, 14).every((v, k) => Math.abs(v - was[k]) < (k < 3 ? 0.1 : 0.01)); }) ?? null;
}

// Writes a build under a name, followed by the submodels it uses. "beside" are separate builds that stand next to it:
// { build, line, name }. Those the booklet starts earlier come before its own steps, the others after them.
async function writeBuild(build, steps, name, about, beside = []) {
  const own = build.steps.map((n) => steps.get(n)), final = own.at(-1);
  if (new Set(final.lines).size !== final.lines.length) throw cannot(`Step ${final.step} holds the same piece twice`);
  const starts = new Map(own.map((s) => [s.step, []]));
  for (const line of final.lines) { // walk back from the last step for as long as the piece is there
    let i = own.length - 1;
    for (let at = line, was; i > 0 && (was = inStep(own[i - 1], at, own[i].moved)); i--) at = was;
    starts.get(own[i].step).push(line);
  }
  const out = [`0 FILE ${name}`, `0 ${about}`, `0 Name: ${name}`, '0 Author: Brick Instruction Builder'];
  const others = (list) => list.flatMap((b) => [`0 // ${stepRange(b.build)}, a separate build`, b.line, '0 STEP']);
  out.push(...others(beside.filter((b) => b.build.number < build.number)));
  const turned = own.filter((s) => s.moved).map((s) => numberOf(s.step));
  if (turned.length) out.push(`0 // In step ${turned.join(' and ')} a part of the model moves. Here it stands where it ends up from the start`);
  for (const [step, lines] of starts) if (lines.length) out.push(`0 // Step ${numberOf(step)}`, ...lines, '0 STEP');
  out.push(...others(beside.filter((b) => b.build.number > build.number)));
  const joined = new Map(); // submodel -> the build it is
  for (const { step, build: other } of build.joined) {
    const pieces = steps.get(other.steps.at(-1)).all;
    for (const sub of steps.get(step).submodels.keys()) {
      const d = compare(await flatten(sub, final.submodels), pieces);
      if (!d.gone.length && !d.fresh.length) joined.set(sub, other);
    }
  }
  out.push(...await writeSubmodels(final, (sub) => joined.has(sub) && writeBuild(joined.get(sub), steps, sub, `Separate build, joined in the booklet after step ${joined.get(sub).steps.at(-1)}`)));
  for (const b of beside) out.push('', ...await writeBuild(b.build, steps, b.name, `${stepRange(b.build)}, a separate build`));
  return out;
}
const ofBuild = (step) => (buildOf(step) > 1 ? ` of build ${buildOf(step)}` : '');
const stepRange = ({ steps }) => (steps.length > 1 ? `Steps ${numberOf(steps[0])} to ${numberOf(steps.at(-1))}` : `Step ${numberOf(steps[0])}`);

// The box around placed pieces: [lowest x y z, highest x y z]. In LDraw y points down.
function boxAround(pieces) {
  const box = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const { place: at, part } of pieces.map(readPlacement)) for (const t of shape(part.replace(/\.dat$/, '')).triangles) for (const v of t.v) {
    place(at, v).forEach((c, k) => { box[0][k] = Math.min(box[0][k], c); box[1][k] = Math.max(box[1][k], c); });
  }
  return box;
}

// Stands separate builds beside the main one, on the same ground, on its long sides in turn.
const GAP = 60; // LDraw units, three studs
function standBeside(main, others, steps) {
  const box = boxAround(steps.get(main.steps.at(-1)).all), long = box[1][0] - box[0][0] >= box[1][2] - box[0][2] ? 0 : 2, side = 2 - long, taken = [box[0][side], box[1][side]];
  return others.map((build, i) => {
    const own = boxAround(steps.get(build.steps.at(-1)).all), at = [0, box[1][1] - own[1][1], 0];
    at[long] = Math.round((box[0][long] + box[1][long] - own[0][long] - own[1][long]) / 20) * 10;
    at[side] = i % 2 ? Math.ceil((taken[1] + GAP - own[0][side]) / 10) * 10 : Math.floor((taken[0] - GAP - own[1][side]) / 10) * 10;
    taken[i % 2] = own[i % 2][side] + at[side];
    const name = `${stepRange(build).toLowerCase().replaceAll(' ', '-')}.ldr`;
    return { build, name, line: `1 16 ${at.map((v) => Math.round(v * 100) / 100 + 0).join(' ')} 1 0 0 0 1 0 0 0 1 ${name}` };
  });
}

// The submodels a model uses. "instead" may give other lines for one, with everything that one uses.
async function writeSubmodels(model, instead = () => null) {
  const out = [], used = new Set(), queue = model.lines.map(partOf);
  while (queue.length) {
    const sub = queue.shift();
    if (used.has(sub) || !model.submodels.has(sub)) continue;
    used.add(sub);
    const other = await instead(sub);
    if (other) { out.push('', ...other); continue; }
    const lines = model.submodels.get(sub);
    out.push('', `0 FILE ${sub}`, ...lines);
    queue.push(...lines.filter(isPiece).map(partOf));
  }
  return out;
}
const flatten = (sub, submodels) => readPlacements(sub, [[sub, submodels.get(sub)], ...submodels].map(([name, lines]) => `0 FILE ${name}\n${lines.join('\n')}`).join('\n'));

// Finishes a file and reads it back: it must hold the same pieces as the model.
async function finish(name, out, model, set, booklet, format) {
  // The end of a model ends its last step. With a marker there too, Studio may show an empty step after it.
  for (let i = out.length - 1, open = true; i >= 0; i--) {
    if (/^0 FILE /.test(out[i])) open = true;
    else if (open && isStep(out[i])) { out.splice(i, 1); open = false; }
    else if (isPiece(out[i])) open = false;
  }
  const text = out.join('\r\n') + '\r\n', sections = splitSections(text, name);
  if (new Set(sections.map((s) => s.name)).size !== sections.length) throw cannot(`The export of step ${model.step} uses a submodel name twice`);
  const pieces = await readPlacements(name, text), { gone, fresh } = compare(model.all, pieces);
  if (gone.length || fresh.length) throw cannot(`The export does not match step ${model.step}: ${gone.length} missing, ${fresh.length} extra`);
  if (!format) return { name, text: studioParts(await addDecals(sections, text, set, booklet), false), pieces: pieces.length };
  const done = await addDrawn(sections, text, set, booklet, format === 'io');
  if (format === 'io') return { name: name.replace(/\.ldr$/, '.io'), zip: forStudio(studioParts(await addDecals(sections, done.text, set, booklet, done.waiting), true), done.drawn, pieces.length), pieces: pieces.length, files: done.drawn.length };
  const { data, files, missing } = await zipWithParts(name, done.text, done.drawn, await aboutZip(set, done.text, done.waiting.map((d) => d.image.replace(/\.png$/i, '')), done.enhanced));
  if (missing.length) throw cannot(`The LDraw library does not have ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ' and more' : ''}`);
  return { name: name.replace(/\.ldr$/, '-with-parts.zip'), zip: data, pieces: pieces.length, files };
}

// Parts that BrickLink Studio (2.26) does not know by LDraw's number. It shows a black box with a red mark for them. Here is
// the same part under a number it knows, and how that lies within the part, if its file has another middle. The ones without "studio"
// are LDraw numbers too, so any program can read them. The others are only in Studio's own library.
const STUDIO_PARTS = {
  '61332.dat': { part: '2780.dat' }, '42924.dat': { part: '6558.dat' }, '42195.dat': { part: '26287.dat' }, '3484.dat': { part: '48729b.dat' }, '13770.dat': { part: '28920.dat' }, '7102.dat': { part: '5466.dat' },
  '7665.dat': { part: 'bl_7665.dat', at: '-50 8 -10 1 0 0 0 1 0 0 0 1', studio: true }, '78333.dat': { part: 'bl_78333.dat', at: '-50 20 0 0 0 -1 0 1 0 1 0 0', studio: true },
};
const studioParts = (text, onlyStudio) => text.replace(/^1 (\S+) ((?:\S+ ){12})(\S+\.dat)$/gm, (line, colour, place, part) => {
  const known = STUDIO_PARTS[part.toLowerCase()];
  if (!known || known.studio && !onlyStudio) return line;
  return `1 ${colour} ${known.at ? within(place.trim().split(' ').map(Number), known.at).join(' ') : place.trim()} ${known.part}`;
});

// One flat strip of a picture, as BrickLink Studio's own printed parts have it: PE_TEX_INFO holds the strip's picture, and
// PE_TEX_PATH says which of the lines after it, counted from 0, names the part it goes on. That is recttex.dat from
// Studio's library, a square that is stretched into place. Studio skips triangles written in the file itself.
export async function decalLines(decal, picture) {
  const image = await loadImage(picture), edges = strips(decal), number = (v) => String(Math.round(v * 1e4) / 1e4 + 0);
  return edges.slice(1).map((b, i) => {
    const a = edges[i], minus = (p, q) => p.map((v, k) => v - q[k]);
    const across = minus(b.top, a.top).map((v) => v / 2), up = minus(a.top, a.bottom).map((v) => v / 2), middle = b.top.map((v, k) => (v + a.bottom[k]) / 2);
    const into = [0, 1, 2].map((k) => up[(k + 1) % 3] * across[(k + 2) % 3] - up[(k + 2) % 3] * across[(k + 1) % 3]), size = Math.hypot(...into);
    const left = a.u * image.width, width = (b.u - a.u) * image.width;
    let png = picture;
    if (edges.length > 2) {
      const canvas = createCanvas(Math.ceil(width) * 2, image.height * 2);
      canvas.getContext('2d').drawImage(image, left, 0, width, image.height, 0, 0, canvas.width, canvas.height);
      png = canvas.toBuffer('image/png');
    }
    return { png, line: `1 16 ${[...middle, ...[0, 1, 2].flatMap((k) => [across[k], into[k] / size, up[k]])].map(number).join(' ')} recttex.dat` };
  });
}

// For the zip and for Studio: stickers drawn as LDraw parts of their own. For Studio each is on a
// line after its piece. In the zip the piece becomes a part with a name of its own that holds the plain piece and its stickers,
// so that any program shows them together and anyone can tell it from the plain one. "drawn" in decals.json lists them:
// { file, at }, with "at" the twelve numbers of an LDraw line, seen from the piece. "waiting" are the prints and
// stickers without one. In the zip those are left out, because a picture takes a part from Studio's own library.
async function addDrawn(sections, text, set, booklet, asLines) {
  const { list, folder } = await readDecals(set), files = new Map(), waiting = new Set(), enhanced = new Map();
  for (const decal of list) {
    const models = modelNames(decal, booklet), stickers = [];
    for (const { file, at } of decal.drawn ?? []) stickers.push({ file, at, data: await fsp.readFile(path.join(folder, 'stickers', file)).catch(() => null) });
    const ready = stickers.length && stickers.every((s) => s.data);
    for (const section of sections) {
      if (models && !models.includes(section.name)) continue;
      section.lines = section.lines.flatMap((line) => {
        if (line.trim().split(/\s+/).join(' ') !== decal.on.piece) return [line];
        if (!ready) { waiting.add(decal); return [line]; }
        for (const { file, data } of stickers) files.set(file, data);
        const words = decal.on.piece.split(' '), piece = words.slice(2, 14).map(Number), part = words[14];
        if (asLines) return [line, ...stickers.map(({ file, at }) => `1 ${words[1]} ${within(piece, at).join(' ')} ${file}`)];
        // LDraw numbers these <part>dNN. Those numbers are given out by the LDraw library, and many are taken, so the set's number is in it.
        const name = `${part.replace(/\.dat$/i, '')}-${set}d${decal.image.match(/\d[\d-]*/)?.[0] ?? decal.image.replace(/\.png$/i, '')}.dat`.toLowerCase();
        enhanced.set(name, { part, stickers });
        return [`${words.slice(0, 14).join(' ')} ${name}`];
      });
    }
  }
  for (const [name, { part, stickers }] of enhanced) {
    const title = (text) => text.match(/^\s*0\s+(.*)/)[1].trim(), plain = title(await fsp.readFile(path.join(ROOT, 'ldraw', 'parts', part), 'utf8'));
    const shows = stickers.map((s) => title(s.data.toString('utf8')).replace(/^Sticker\s+[\d.]+ x\s+[\d.]+\s+(?:Formed\s+)?with\s+/, ''));
    enhanced.get(name).title = `${plain} with ${shows.join(' and ')} Sticker${stickers.length > 1 ? 's' : ''}`;
    files.set(name, Buffer.from([`0 ${enhanced.get(name).title}`, `0 Name: ${name}`, '0 Author: Brick Instruction Builder', '0 !LDRAW_ORG Unofficial_Shortcut', '', '0 BFC CERTIFY CCW', '',
      '0 !CATEGORY Sticker Shortcut', `0 !KEYWORDS Set ${set}`, '', `1 16 0 0 0 1 0 0 0 1 0 0 0 1 ${part}`, ...stickers.map(({ file, at }) => `1 16 ${at} ${file}`), ''].join('\r\n')));
  }
  const all = files.size ? sections.flatMap((s) => [`0 FILE ${s.name}`, ...s.lines]).join('\r\n') + '\r\n' : text;
  return { text: all, drawn: [...files].map(([name, data]) => ({ name, data })), waiting: [...waiting], enhanced };
}
// The pieces drawn in this project (ldraw-own). Studio does not have them, so they go along in its file.
const ownParts = (text) => [...new Set([...text.matchAll(/^\s*1\s+(?:\S+\s+){13}([\w-]+\.dat)\s*$/gim)].map((m) => m[1].toLowerCase()))].map((name) => ({ name, file: path.join(ROOT, 'ldraw-own', 'parts', name) })).filter((p) => fs.existsSync(p.file)).map(({ name, file }) => ({ name, data: fs.readFileSync(file) }));
// A file as BrickLink Studio saves it: a zip with the model, and the drawn stickers as parts of its own. In a plain LDraw
// file Studio skips the triangles they are made of.
function forStudio(text, drawn, pieces) {
  const model = '\uFEFF' + text.trimEnd().replace(/^0 Author: .*$/m, '$&\r\n0 CustomBrick').split(/\r\n(?:\r\n)*(?=0 FILE )/).map((s) => `${s}\r\n0 NOFILE\r\n`).join('');
  return zip(new Map([['model.ldr', model], ['model2.ldr', model], ...[...drawn, ...ownParts(text)].flatMap(({ name, data }) => [[`CustomParts/parts/${name}`, data], [`CustomParts/${name}`, data]]),
    ['errorPartList.err', '[]'], ['.info', JSON.stringify({ version: '2.25.11_3', total_parts: pieces + drawn.length, parts_db_version: 200 })]].map(([name, data]) => [name, Buffer.from(data)])));
}
// Where something lies that is placed "at" within a piece. Both are x y z and the nine numbers of the turn, row by row.
function within(piece, place) {
  const at = place.trim().split(/\s+/).map(Number);
  const row = (r, v) => [0, 1, 2].reduce((sum, k) => sum + piece[3 + r * 3 + k] * v[k], 0), column = (c) => [at[3 + c], at[6 + c], at[9 + c]];
  const turned = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => row(r, column(c))));
  return [...[0, 1, 2].map((r) => piece[r] + row(r, at)), ...turned].map((v) => Math.round(v * 1e6) / 1e6 + 0);
}
async function readDecals(set) {
  const folder = path.join(ROOT, 'data', set, 'pieces');
  return { folder, list: await readJson(path.join(ROOT, 'data', set, 'decals.json'), []) };
}
const readJson = (file, none) => fsp.readFile(file, 'utf8').then(JSON.parse, (e) => { if (e.code === 'ENOENT') return none; throw e; });

// The note in the zip: what is not quite the real piece, and what is missing.
async function aboutZip(set, text, left, enhanced) {
  const folder = path.join(ROOT, 'data', set), found = { ...await readJson(path.join(folder, 'parts.json'), {}), ...(await readJson(path.join(folder, 'pieces.json'), {})).parts };
  const used = new Set([...text.matchAll(/^\s*1\s+(\d+)\s+(?:\S+\s+){12}(\S+?)\.dat\s*$/gim)].map((m) => `${m[1]} ${(enhanced.get(`${m[2].toLowerCase()}.dat`)?.part ?? m[2]).replace(/\.dat$/i, '').toLowerCase()}`));
  const standIns = Object.entries(found).filter(([, p]) => !p.exact && p.why && used.has(`${p.colour} ${p.part}`)).map(([element, p]) => `- ${p.number} (LEGO ID ${element}): ${p.part}.dat is used. ${p.why}.`);
  if ([...used].some((u) => /\b30104k0\d$/.test(u))) standIns.push('- 92338 (chain): built from the single links 30104k01.dat and 30104k02.dat, so that it can hang.');
  return ['The .ldr file is the model. The folders beside it are laid out like an LDraw library and hold every file it uses,',
    'with their original names and contents. To use them without the zip, unpack everything into one folder.', '',
    ...(standIns.length ? ['Parts that stand in for a slightly different piece:', ...standIns] : ['No part stands in for a different piece.']), '',
    ...(enhanced.size ? ['Enhanced parts: the plain part with its drawn stickers on it. Use the plain part instead to leave the stickers off.',
      ...[...enhanced].map(([name, { part, title }]) => `- ${name} is ${part} enhanced: ${title}.`), ''] : []),
    ...(left.length ? [`Left out, because they are not drawn as LDraw shapes yet: ${left.join(', ')}. Their pieces are plain.`, ''] : []),
    'The parts come from the LDraw Parts Library (https://library.ldraw.org). See CAreadme.txt for their license.', ''].join('\r\n');
}

// Gives each piece with a print or sticker (see cut-decals.js) a part of its own in the file, holding the plain part and
// the picture. Other LDraw programs show the piece without the picture. This runs after the check in finish(), so the
// pieces are known to be right.
async function addDecals(sections, text, set, booklet, only = null) {
  const folder = path.join(ROOT, 'data', set), list = JSON.parse(await fsp.readFile(path.join(folder, 'decals.json'), 'utf8').catch((e) => { if (e.code === 'ENOENT') return '[]'; throw e; }));
  const added = new Map();
  for (const decal of only ?? list) {
    const picture = await fsp.readFile(path.join(folder, 'pieces', 'decals', decal.image)).catch(() => null), models = modelNames(decal, booklet);
    if (!picture) continue;
    const words = decal.on.piece.split(' '), part = words.pop(), label = decal.image.replace(/\.png$/i, ''), name = `${part.replace(/\.dat$/i, '')}${label.replace(/[^a-z0-9]/gi, '')}.dat`;
    for (const section of sections) {
      if (models && !models.includes(section.name)) continue;
      section.lines = section.lines.map((line) => {
        if (line.trim().split(/\s+/).join(' ') !== decal.on.piece) return line;
        added.set(name, { decal, part, label, picture });
        return [...words, name].join(' ');
      });
    }
  }
  if (!added.size) return text;
  const out = sections.flatMap((s) => [`0 FILE ${s.name}`, ...s.lines]);
  for (const [name, { decal, part, label, picture }] of added) {
    const parts = await decalLines(decal, picture);
    out.push('', `0 FILE ${name}`, `0 ${part.replace(/\.dat$/i, '')} with ${label} picture`, `0 Name: ${name}`, '0 Author: Brick Instruction Builder', '0 !LDRAW_ORG Unofficial_Part', '0 BFC CERTIFY CCW',
      ...parts.flatMap(({ png }, i) => [`0 PE_TEX_PATH ${i}`, `0 PE_TEX_INFO ${png.toString('base64')}`]), ...parts.map((p) => p.line), `1 16 0 0 0 1 0 0 0 1 0 0 0 1 ${part}`);
  }
  return out.join('\r\n') + '\r\n';
}

// Every step up to "until", or up to the last one with a model: one file for each build that is not joined yet, or one for all.
// "choice" is what was picked in the viewer: { builds: the numbers of the builds to export, oneFile }.
export async function exportSteps(set, booklet, until = null, format = null, choice = {}) {
  const name = booklet.replace(/\.pdf$/i, ''), steps = await readSteps(set, name, until), every = findBuilds(steps), builds = every.filter((b) => choice.builds?.includes(b.number) ?? true);
  if (!builds.length) throw cannot('Pick at least one build');
  if (builds.length > 1 && (choice.oneFile ?? await inOneFile(set))) {
    const size = (b) => steps.get(b.steps.at(-1)).all.length, main = builds.reduce((a, b) => (size(b) > size(a) ? b : a));
    const beside = standBeside(main, builds.filter((b) => b !== main), steps), last = Math.max(...builds.flatMap((b) => b.steps)), which = builds.length === every.length ? `steps 1 to ${numberOf(last)}${ofBuild(last)}` : `builds ${builds.map((b) => b.number).join(' and ')} up to ${stepName(last)}`, title = `${set}-${name}-${which.replaceAll(' ', '-')}.ldr`, all = [...steps.get(main.steps.at(-1)).all];
    for (const b of beside) all.push(...await readPlacements('beside.ldr', ['0 FILE beside.ldr', b.line, `0 FILE ${b.name}`, ...steps.get(b.build.steps.at(-1)).all.map((p) => `1 ${p}`)].join('\n')));
    return [await finish(title, await writeBuild(main, steps, title, `Set ${set}, booklet ${name}, ${which}`, beside), { step: last, all }, set, name, format)];
  }
  return Promise.all(builds.map(async (build) => {
    const first = build.steps[0], end = build.steps.at(-1), range = `${first === end ? `step ${numberOf(end)}` : `steps ${numberOf(first)} to ${numberOf(end)}`}${ofBuild(end)}`, part = every.length > 1 ? `-build-${build.number}` : '';
    const title = `${set}-${name}${part}-${range.replaceAll(' ', '-')}.ldr`;
    return finish(title, await writeBuild(build, steps, title, `Set ${set}, booklet ${name}, ${range}`), steps.get(build.steps.at(-1)), set, name, format);
  }));
}

const inOneFile = async (set) => !!(await readJson(path.join(ROOT, 'data', set, 'export.json'), {})).oneFile;

// The builds that "Export All Steps" can choose from at a step, for the viewer. "model" is the step that shows a build as it is.
// "plain" says that some of the set's prints and stickers have no picture, and so are only in the other two formats.
export async function listBuilds(set, booklet, until) {
  const name = booklet.replace(/\.pdf$/i, ''), steps = await readSteps(set, name, until), { folder, list } = await readDecals(set);
  return { oneFile: await inOneFile(set), plain: list.some((d) => d.drawn && !fs.existsSync(path.join(folder, 'decals', d.image))),
    builds: findBuilds(steps).map((b) => ({ number: b.number, title: stepRange(b), model: b.steps.at(-1), pieces: steps.get(b.steps.at(-1)).all.length })) };
}

// The model as it stands at one step.
export async function exportStep(set, booklet, step, format = null) {
  const name = booklet.replace(/\.pdf$/i, ''), steps = await readSteps(set, name, step), model = steps.get(step), title = `${set}-${name}-${stepName(step).replaceAll(' ', '-')}.ldr`;
  const older = new Set([...steps.values()].slice(0, -1).flatMap((s) => [...s.submodels.keys()]));
  for (const [sub, lines] of model.submodels) if (older.has(sub)) model.submodels.set(sub, lines.filter((l) => !isStep(l)));
  return finish(title, [`0 FILE ${title}`, `0 Set ${set}, booklet ${name}, the model at ${stepName(step)}`, `0 Name: ${title}`, '0 Author: Brick Instruction Builder',
    ...model.lines, '0 STEP', ...await writeSubmodels(model)], model, set, name, format);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [set, booklet, step] = process.argv.slice(2).filter((a) => !a.startsWith('--')), format = process.argv.includes('--io') ? 'io' : process.argv.includes('--zip') ? 'zip' : null, all = !step || process.argv.includes('--all');
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+(\.pdf)?$/i.test(booklet ?? '') || !/^\d*$/.test(step ?? '')) {
    console.error('Usage: node export-ldraw.js <set> <booklet.pdf> [step] [--all] [--zip | --io]');
    process.exit(2);
  }
  const made = all ? await exportSteps(set, booklet, step ? Number(step) : null, format) : [await exportStep(set, booklet, Number(step), format)];
  const folder = path.join(ROOT, 'exports', set);
  await fsp.mkdir(folder, { recursive: true });
  for (const file of made) {
    await fsp.writeFile(path.join(folder, file.name), file.zip ?? file.text);
    console.log(`${path.relative(ROOT, path.join(folder, file.name))}: ${file.pieces} pieces${file.zip ? `, ${file.files} ${format === 'io' ? 'drawn stickers' : 'files'}` : ''}`);
  }
}
