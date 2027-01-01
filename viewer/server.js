// Local server for the instruction + LDraw viewer. No dependencies beyond Node.
// Reads ../booklets/<set>/*.pdf, ../models/<set>/<booklet>/step-NNN.ldr, the parts library in
// ../ldraw and the results of scan.js and identify.js in ../data/<set>.
// Writes only what is corrected or checked in the viewer: ../data/<set>/step-rectangles.json, pieces.json, checks.json and part-checks.json.
// The "Add a set" button puts booklets in ../booklets (see add-set.js).
// The "Report a problem" button writes a folder in ../reports (see report.js).
// "Point out step 1" writes ../data/<set>/starts.json and finds the steps of that booklet again (see start-step.js).
// The steps list writes step-checks.json and step-fixes.json, and the corrected steps in scan.json (see step-list.js).
// "Place by hand" writes the model of one step, and changes the later steps that show its pieces (see by-hand.js).
// The "Build this set" button also lets build-set.js write the models that are missing.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { exportStep, exportSteps, listBuilds } from './export-ldraw.js';
import { modelNames } from './public/decal-shape.js';
import { reasonsOf } from './ask-step.js';
import { claudeKnown, claudeOn, setClaude } from './llm.js';
import { buildFrom, building, buildPainted, buildStatus, placedByHand, startBuild, stepsChanged, stopBuild, takeBack } from './build-set.js';
import { addStatus, cancelAdd, findBooklets, startAdd, takeBooklet } from './add-set.js';
import { bookletsOf, inOrder } from './booklets.js';
import { checkPaint, paintFile, readPaint, savePaint } from './paint.js';
import { saveReport } from './report.js';
import { saveStart } from './start-step.js';
import { changeSteps, readPages, savePageCheck, stepsList } from './step-list.js';
import { isFirst } from './public/step-name.js';
import { handCheck, handMirror, handSession, joinsHere, saveByHand } from './by-hand.js';
import { canTakeBack, optionsView, outlook, placementsNow, saveOption, unlockAhead } from './options.js';
import { canMove, moveView, saveMove } from './movement.js';
import { touches } from './overlaps.js';
import { HINTS, compare, judge, movedIn, normalize, readPlacement, readPlacements, splitSections, stepFiles } from './placements.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const BOOKLETS = path.join(ROOT, 'booklets');
const MODELS = path.join(ROOT, 'models');
const LIBRARY = path.join(ROOT, 'ldraw');
const UNOFFICIAL = path.join(ROOT, 'ldraw-unofficial'); // only for parts the official library does not have
const OWN = path.join(ROOT, 'ldraw-own'); // parts drawn in this project, because neither library has them
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT) || 5178;

const STATIC = [
  ['/booklets/', BOOKLETS],
  ['/data/', DATA],
  ['/three/', path.join(HERE, 'node_modules/three')],
  ['/pdfjs/', path.join(HERE, 'node_modules/pdfjs-dist')],
  ['/', path.join(HERE, 'public')],
];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png',
};

// Joins a relative path to a base folder, or returns null if it would leave that folder.
function inside(base, relative) {
  const full = path.resolve(base, relative);
  return full.startsWith(base + path.sep) ? full : null;
}

async function listFiles(base, extensions) {
  let entries;
  try { entries = await fsp.readdir(base, { recursive: true, withFileTypes: true }); } catch { return []; }
  const files = [];
  for (const e of entries) {
    if (!e.isFile() || !extensions.includes(path.extname(e.name).toLowerCase())) continue;
    const full = path.join(e.parentPath, e.name);
    const { mtimeMs } = await fsp.stat(full);
    files.push({ path: path.relative(base, full).replaceAll('\\', '/'), modified: mtimeMs });
  }
  return files.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
}

// The booklets of all sets, those of one set in building order.
async function listBooklets() {
  const files = await listFiles(BOOKLETS, ['.pdf']), sets = Map.groupBy(files, (f) => f.path.split('/')[0]);
  return [...sets].flatMap(([set, own]) => { const names = inOrder(ROOT, set, own.map((f) => f.path.slice(set.length + 1))); return names.map((name) => own.find((f) => f.path === `${set}/${name}`)); });
}

const libraryCache = new Map();
async function readLibraryFile(name) {
  if (libraryCache.has(name)) return libraryCache.get(name);
  for (const folder of [...['parts', 'p', 'models'].map((f) => path.join(LIBRARY, f)), ...[UNOFFICIAL, OWN].flatMap((l) => ['parts', 'p'].map((f) => path.join(l, f)))]) {
    const full = inside(folder, name);
    if (!full) return null;
    try {
      const text = await fsp.readFile(full, 'utf8');
      libraryCache.set(name, text);
      return text;
    } catch { /* try the next folder */ }
  }
  return null; // not cached, so a library added later is picked up
}

function references(lines) {
  const names = [];
  for (const line of lines) {
    const m = line.match(/^\s*1\s+(?:\S+\s+){13}(.+)$/);
    if (m) names.push(normalize(m[1]));
  }
  return names;
}

// Returns the model with every part it uses embedded, so the browser needs one request.
async function packModel(source, full) {
  const sections = splitSections(source, path.basename(full));
  const known = new Set(sections.map((s) => s.name));
  const missing = [];
  for (let i = 0; i < sections.length; i++) {
    for (const name of references(sections[i].lines)) {
      if (known.has(name)) continue;
      known.add(name);
      let text = null;
      const local = inside(MODELS, path.join(path.relative(MODELS, path.dirname(full)), name));
      if (local) text = await fsp.readFile(local, 'utf8').catch(() => null);
      text ??= await readLibraryFile(name);
      if (text === null) missing.push(name);
      // A referenced file can itself be an MPD: its first section is the file, the rest are its own submodels.
      const [first, ...rest] = text === null ? [] : splitSections(text, name);
      sections.push({ name, lines: first?.lines ?? ['0 Empty'] });
      for (const extra of rest) {
        if (known.has(extra.name)) continue;
        known.add(extra.name);
        sections.push(extra);
      }
    }
  }
  // The browser's loader looks for these two folders under their library paths.
  const libraryName = (name) => (name.startsWith('s/') ? 'parts/' : name.startsWith('48/') ? 'p/' : '') + name;
  return { text: sections.map((s) => `0 FILE ${libraryName(s.name)}\n${s.lines.join('\n')}`).join('\n'), missing };
}

// ---- Scan results and the corrections made in the viewer ----
const readJson = async (file, fallback) => {
  let text;
  try { text = await fsp.readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  return JSON.parse(text);
};
let writing = Promise.resolve();
// Changes one JSON file at a time, through a temporary file so a crash cannot leave half of one.
function changeJson(file, change) {
  const job = writing.then(async () => {
    const value = await readJson(file, {});
    change(value);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file + '.tmp', JSON.stringify(value, null, 1));
    // Windows refuses this while another program has the file open, which is over in a moment.
    for (let tries = 1; ; tries++) {
      try { await fsp.rename(file + '.tmp', file); break; }
      catch (e) { if (tries === 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; }
      await new Promise((done) => setTimeout(done, 50 * tries));
    }
  });
  writing = job.catch(() => {});
  return job;
}

const isPart = (part) => /^[\w-]+$/.test(part ?? '') && [LIBRARY, UNOFFICIAL, OWN].some((l) => fs.existsSync(path.join(l, 'parts', part + '.dat')));

async function readSet(set) {
  const folder = path.join(DATA, set);
  const scan = await readJson(path.join(folder, 'scan.json'), null);
  if (!scan) return null;
  readPages(set).catch(() => {}); // for the sub steps in the tree
  const saved = await readJson(path.join(folder, 'pieces.json'), {});
  const parts = await readJson(path.join(folder, 'parts.json'), {}); // made by identify.js
  Object.assign(parts, saved.parts);
  return { ...scan, read: (await fsp.stat(path.join(folder, 'scan.json'))).mtimeMs, starts: await readJson(path.join(folder, 'starts.json'), {}), rectangles: await readJson(path.join(folder, 'step-rectangles.json'), {}), parts, elements: saved.elements ?? {} };
}

const bad = (message) => Object.assign(new Error(message), { status: 400 });

async function saveRectangles(folder, { booklet, step, regions }) {
  const scan = await readJson(path.join(folder, 'scan.json'), null);
  const found = scan?.booklets.find((b) => b.booklet === booklet)?.steps.find((s) => s.step === step);
  if (!found) throw bad('Unknown step');
  const valid = regions === null || (Array.isArray(regions) && regions.length && regions.length < 20 && regions.every((r) =>
    Number.isInteger(r?.page) && Array.isArray(r.rect) && r.rect.length === 4 && r.rect.every(Number.isFinite) && r.rect[0] < r.rect[2] && r.rect[1] < r.rect[3]));
  if (!valid) throw bad('Bad rectangle');
  await changeJson(path.join(folder, 'step-rectangles.json'), (all) => {
    const key = `${booklet}/${step}`;
    if (regions === null) delete all[key];
    // The detected rectangle is kept next to the correction so the two can be compared later.
    else if (regions.length === found.regions.length && regions.every((r, i) => r.page === found.regions[i].page && r.rect.every((v, k) => Math.abs(v - found.regions[i].rect[k]) <= 1))) delete all[key]; // as it was found
    else all[key] = { regions: regions.map(({ page, rect }) => ({ page, rect })), detected: found.regions, changed: new Date().toISOString() };
  });
}
async function savePart(folder, { element, part, colour }) {
  if (!/^\d{4,8}$/.test(element ?? '')) throw bad('Unknown LEGO ID');
  if (!isPart(part)) throw bad(`There is no part ${part} in the LDraw library`);
  if (!Number.isInteger(colour)) throw bad('Pick a color');
  await changeJson(path.join(folder, 'pieces.json'), (all) => { (all.parts ??= {})[element] = { part, colour, checked: true }; });
}
async function saveElement(folder, { picture, element }) {
  const scan = await readJson(path.join(folder, 'scan.json'), null);
  if (!scan?.inventory.some((p) => p.element === element)) throw bad(`${element} is not in the parts list`);
  if (!scan.booklets.some((b) => b.pieces.some((p) => p.picture === picture))) throw bad('Unknown piece');
  await changeJson(path.join(folder, 'pieces.json'), (all) => { (all.elements ??= {})[picture] = element; });
}

// ---- Checking the step models ----
const once = new Map(); // answers that only depend on the parts library
const remember = (key, make) => { if (!once.has(key)) once.set(key, make()); return once.get(key); };
const titleOf = (name) => remember('title ' + name, async () => {
  const text = await readLibraryFile(name);
  if (text === null) { once.delete('title ' + name); return ''; }
  const title = text.split(/\r?\n/)[0].replace(/^0\s+/, '').replace(/\s+/g, ' ');
  const moved = title.match(/^~Moved to (\S+)/);
  return moved ? await titleOf(normalize(moved[1]) + '.dat') || title : title;
});
const colourNames = () => remember('colours', async () => new Map([...(await fsp.readFile(path.join(LIBRARY, 'LDConfig.ldr'), 'utf8'))
  .matchAll(/^0 !COLOUR (\S+)\s+CODE\s+(\d+)/gm)].map((m) => [m[2], m[1].replaceAll('_', ' ').toLowerCase()])));
async function pieceName(line) {
  const { colour, part } = readPlacement(line), name = (await colourNames().catch(() => new Map())).get(colour);
  return `${await titleOf(part) || part}${name ? `, ${name}` : ''}`;
}
// The box around a part, as [smallest x y z, largest x y z] in LDraw units.
const boxOf = (name) => remember('box ' + name, async () => {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const add = (x, y, z) => [x, y, z].forEach((v, i) => { box[i] = Math.min(box[i], v); box[i + 3] = Math.max(box[i + 3], v); });
  for (const line of (await readLibraryFile(name) ?? '').split(/\r?\n/)) {
    const t = line.trim().split(/\s+/), n = t.slice(2).map(Number);
    if (t[0] === '3' || t[0] === '4') for (let i = 0; i < Number(t[0]); i++) add(...n.slice(i * 3, i * 3 + 3));
    if (t[0] !== '1') continue;
    const inner = await boxOf(normalize(t.slice(14).join(' ')));
    if (inner[0] > inner[3]) continue;
    for (const x of [inner[0], inner[3]]) for (const y of [inner[1], inner[4]]) for (const z of [inner[2], inner[5]]) {
      add(n[0] + n[3] * x + n[4] * y + n[5] * z, n[1] + n[6] * x + n[7] * y + n[8] * z, n[2] + n[9] * x + n[10] * y + n[11] * z);
    }
  }
  return box;
});
async function isSmall(line) { // covers one stud at most
  const box = await boxOf(readPlacement(line).part);
  return box[3] - box[0] < 25 && box[5] - box[2] < 25;
}

const modelCache = new Map(); // file -> { modified, pieces, around }
async function readModel(file) {
  const { mtimeMs } = await fsp.stat(file);
  const known = modelCache.get(file);
  if (known?.modified === mtimeMs) return known;
  const text = await fsp.readFile(file, 'utf8'), around = text.match(/^0 !PRINTED \S+ (\S+)/m)?.[1];
  const model = { modified: mtimeMs, pieces: await readPlacements(file), around: around === undefined ? null : Number(around), moved: !!movedIn(text), claude: /^0 \/\/ Settled by Claude/m.test(text) };
  modelCache.set(file, model);
  return model;
}
async function readBooklet(set, booklet) {
  const models = new Map();
  for (const [step, file] of await stepFiles(path.join(MODELS, set, booklet.replace(/\.pdf$/i, '')))) {
    const model = await readModel(file).catch(() => null); // being rewritten just now
    if (model) models.set(step, model);
  }
  return models;
}
const addedIn = (models, step) => (models.get(step).moved ? [] : compare(models.get(step - 1)?.pieces ?? [], models.get(step).pieces).fresh); // what only moved is not new

// Everything the viewer shows about the checks of a booklet: { step: { state, wrong, worth, ... } }.
async function readChecks(set, booklet) {
  const checks = await readJson(path.join(DATA, set, 'checks.json'), {});
  const models = await readBooklet(set, booklet);
  const judged = judge(checks, booklet, new Map([...models].map(([step, m]) => [step, m.pieces])), touches);
  const answer = {};
  for (const [step, model] of models) {
    const { state, changed, gone, wrong, earlier, except } = judged.get(step), before = models.get(step - 1);
    const worth = []; // why this step is a good one to check
    if (before || isFirst(step)) {
      const added = addedIn(models, step), small = (await Promise.all(added.map(isSmall))).filter(Boolean).length;
      if (small) worth.push(small > 1 ? `${small} small pieces` : 'a small piece');
      if (added.length > 2) worth.push(`${added.length} pieces at once`);
      if (model.moved) worth.push('a part of the model that moved');
      if (before && before.around !== null && model.around !== null) {
        const turn = Math.abs(((model.around - before.around) % 360 + 540) % 360 - 180);
        if (turn > 5) worth.push('the model is turned');
      }
    }
    const named = (list) => Promise.all(list.map(async (m) => ({ step: m.step, at: m.at, piece: m.piece, now: m.now, kind: m.kind, hint: m.hint, note: m.note, name: await pieceName(m.piece) })));
    const claude = model.claude ? reasonsOf(set, booklet, step) : null; // settled by Claude, and what it said of each piece
    answer[step] = { state, worth, ...(claude && { claude }), changed, gone: gone.length, excepted: except.length, wrong: await named(wrong), earlier: await named(earlier) };
  }
  return answer;
}

// Saves a check, a wrong piece, a wrong orientation, or takes one back. "seen" are the placements that were on screen.
async function saveCheck(folder, { set, booklet, step, action, seen, piece, note, hint = '' }) {
  if (!/^[\w-]+\.pdf$/i.test(booklet ?? '') || !Number.isInteger(step)) throw bad('Unknown step');
  const models = await readBooklet(set, booklet), model = models.get(step);
  if (!model) throw bad('This step has no model');
  const pieces = model.pieces, lines = (v) => Array.isArray(v) && v.every((p) => typeof p === 'string');
  if (!lines(seen)) throw bad('Bad model');
  if (action === 'check') learnSoon();
  const d = compare(seen, pieces);
  if (d.gone.length || d.fresh.length) throw bad('the model has just changed. Look at it again first');
  const at = new Date().toISOString();
  await changeJson(path.join(folder, 'checks.json'), (all) => {
    const now = judge(all, booklet, new Map([...models].map(([n, m]) => [n, m.pieces])), touches).get(step);
    const saved = all[`${booklet}/${step}`] ??= {};
    if (action === 'check') {
      if (now.wrong.length) throw bad('a piece in this step is marked wrong');
      const except = now.earlier.map((e) => e.now), right = compare(except, pieces).fresh;
      saved.checked = { at, pieces: right, added: compare(except, addedIn(models, step)).fresh, ...(except.length && { except }) };
    } else if (action === 'uncheck') delete saved.checked;
    else if (action === 'wrong' || action === 'orientation') {
      if (!pieces.includes(piece)) throw bad('that piece is not in the model');
      if (typeof note !== 'string' || note.length > 500) throw bad('the note is too long');
      if (hint && !HINTS.includes(hint)) throw bad('Unknown hint');
      const old = now.wrong.filter((m) => m.now === piece).map((m) => m.piece); // a new mark takes the place of the old one
      delete saved.checked;
      saved.wrong = (saved.wrong ?? []).filter((m) => m.piece !== piece && !old.includes(m.piece));
      saved.wrong.push({ at, piece, ...(action === 'orientation' && { kind: action, ...(hint && { hint }) }), note: note.trim(), pieces });
    } else if (action === 'unmark') saved.wrong = (saved.wrong ?? []).filter((m) => m.piece !== piece);
    else throw bad('Unknown action');
    if (!saved.wrong?.length) delete saved.wrong;
    if (!saved.checked && !saved.wrong) delete all[`${booklet}/${step}`];
  });
}
// The parts list with the LDraw part of each entry and what Tim marked. A mark holds the part it was about,
// so it no longer counts once the part or color is changed. ../data/<set>/part-checks.json: { element: { state, note, part, colour, at } }
async function readParts(set) {
  const all = await readSet(set), marks = await readJson(path.join(DATA, set, 'part-checks.json'), {});
  return Promise.all((all?.inventory ?? []).map(async ({ element, quantity, picture }) => {
    const { number, part = null, colour = null, exact = false, why = '', checked = false, unofficial = false } = all.parts[element] ?? {};
    const name = part ? await pieceName(`${colour} 0 0 0 1 0 0 0 1 0 0 0 1 ${part}.dat`) : '';
    return { element, quantity, picture, number, part, colour, exact, why, unofficial, corrected: checked, name, mark: marks[element] ?? null };
  }));
}
async function savePartCheck(folder, { set, element, state, note, part, colour }) {
  const entry = (await readParts(set)).find((p) => p.element === element);
  if (!entry) throw bad('Unknown LEGO ID');
  if (part !== entry.part || colour !== entry.colour) throw bad('the part has just changed. Reload the page first');
  if (![null, 'ok', 'wrong'].includes(state) || typeof note !== 'string' || note.length > 500) throw bad('Bad mark');
  await changeJson(path.join(folder, 'part-checks.json'), (all) => {
    if (state) all[element] = { state, note, part, colour, at: new Date().toISOString() }; else delete all[element];
  });
}
// "Build this set": starts or stops the builder, which goes on by itself in this server.
async function changeBuild(folder, { set, action, booklet, step, on }) {
  if (action === 'claude') return setClaude(on === true);
  const at = typeof booklet === 'string' && Number.isInteger(step) ? { booklet, step } : null; // the stop that a guess is about
  const act = { start: () => { startBuild(set); }, stop: () => stopBuild(set), guess: () => { if (!at) throw bad('Which step? Reload the page first'); startBuild(set, { guess: at }); }, back: () => takeBack(set, at), from: () => { if (!at) throw bad('Which step?'); return buildFrom(set, at); } }[action];
  if (!act) throw bad('Unknown action');
  try { await act(); } catch (e) { throw bad(e.message); }
}
async function changePaint(folder, body) {
  const { set, booklet, step } = body;
  try { checkPaint(body); await buildPainted(set, { booklet, step }, () => savePaint(ROOT, body)); } catch (e) { throw bad(e.message); }
}
const changeAdd = (folder, body) => { if (body.stop) cancelAdd(); else startAdd(body, (set) => { startBuild(set); }); };
// What was placed by hand or marked Checked is practiced later on, so that the builder learns from it (see learn.js): one step at a time, only while no set is
// being built, and with a low priority. It starts again after the next such step, or the next time the viewer starts.
const REST = 90_000;
let lesson = null, waiting = null;
function learnSoon() {
  clearTimeout(waiting);
  waiting = setTimeout(() => {
    if (lesson || building() || addStatus()?.running) return learnSoon();
    lesson = spawn(process.execPath, [path.join(HERE, 'learn.js'), '--most', '1'], { cwd: HERE, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    try { os.setPriority(lesson.pid, os.constants.priority.PRIORITY_LOW); } catch { /* it has ended already */ }
    let told = '';
    lesson.stdout.on('data', (d) => { told += d; });
    lesson.on('error', () => { lesson = null; });
    lesson.on('close', () => { lesson = null; if (told.trim()) { console.log(`Practiced ${told.trim()}`); learnSoon(); } });
  }, REST);
  waiting.unref();
}
process.on('exit', () => lesson?.kill());
async function saveHand(folder, body) {
  if ((await buildStatus(body.set)).running) throw bad('This set is being built. Stop the build first');
  const done = await saveByHand(body);
  if (!body.small) placedByHand(body.set, body.booklet, body.step);
  learnSoon();
  return body.check && !body.small ? { ...done, ...await checkNow(folder, body) } : done;
}
// The angle of a part that moves, set with the slider.
async function saveAngle(folder, body) {
  if ((await buildStatus(body.set)).running) throw bad('This set is being built. Stop the build first');
  const done = await saveMove(body);
  placedByHand(body.set, body.booklet, body.step);
  return done;
}
// Locking in is how the user says that a step is right, so it is marked Checked as well.
async function checkNow(folder, { set, booklet, step }) {
  try { await saveCheck(folder, { set, booklet, step, action: 'check', seen: await placementsNow(set, booklet, step) }); return { checked: true }; }
  catch (e) { return { checked: false, unchecked: e.message }; }
}
// Locks in one of the options of a step, or with "undo" takes that back.
async function changeOption(folder, body) {
  if ((await buildStatus(body.set)).running) throw bad('This set is being built. Stop the build first');
  const { set, booklet, step } = body;
  if (body.undo === 'ahead') { await unlockAhead(body); return { step }; } // it is in no model yet
  if ('undo' in body) {
    const file = await canTakeBack(body);
    await saveCheck(folder, { set, booklet, step, action: 'uncheck', seen: await placementsNow(set, booklet, step) });
    await fsp.unlink(file);
    return { step };
  }
  const done = await saveOption(body);
  if (done.ahead) return done;
  placedByHand(set, booklet, step);
  learnSoon();
  return { ...done, ...await checkNow(folder, body) };
}
async function changeStart(folder, body) {
  if ((await buildStatus(body.set)).running) throw bad('This set is being built. Stop the build first');
  await saveStart(folder, body);
  stepsChanged(body.set, body.booklet);
}
async function changeStepsList(folder, body) {
  if ((await buildStatus(body.set)).running) throw bad('this set is being built. Stop the build first');
  for (const step of await changeSteps(folder, body, changeJson)) placedByHand(body.set, body.booklet, step); // a stop there may no longer hold
}
const SAVE = { '/api/steps': changeStepsList, '/api/step-check': (folder, body) => savePageCheck(folder, body, changeJson), '/api/start': changeStart, '/api/hand': saveHand, '/api/move': saveAngle, '/api/options': changeOption, '/api/paint': changePaint, '/api/hand-check': async (folder, body) => { const into = handCheck(body); return { into: into && { ...into, name: await pieceName(`${into.colour} 0 0 0 1 0 0 0 1 0 0 0 1 ${into.part}.dat`) } }; }, '/api/hand-mirror': async (folder, body) => handMirror(body), '/api/add-set': changeAdd, '/api/report': (folder, body) => saveReport(folder, body, pieceName), '/api/build': changeBuild, '/api/part-check': savePartCheck, '/api/checks': saveCheck, '/api/rectangles': saveRectangles, '/api/part': savePart, '/api/element': saveElement };

async function handleSave(req, res, pathname) {
  // Only this page may save: other websites cannot send JSON here without failing these checks.
  const origin = req.headers.origin, booklet = pathname === '/api/booklet';
  if (!(booklet || pathname === '/api/quit' || SAVE[pathname]) || !req.headers['content-type']?.startsWith(booklet ? 'application/pdf' : 'application/json')
    || ![`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`].includes(origin)) return send(res, 403, 'text/plain', 'Not allowed');
  if (pathname === '/api/quit') { // a new viewer was started, and takes the place of this one
    const busy = building() ?? (addStatus()?.running ? addStatus().set : null);
    if (busy) return send(res, 409, 'text/plain', busy);
    res.on('finish', () => process.exit());
    return send(res, 200, 'text/plain', 'ok');
  }
  if (booklet) {
    const q = new URL(req.url, 'http://localhost').searchParams;
    await takeBooklet(q.get('set'), q.get('file'), req);
    return sendJson(res, { ok: true });
  }
  let text = '';
  const most = pathname === '/api/report' ? 12e6 : 1e6; // a report has pictures
  for await (const chunk of req) if ((text += chunk).length > most) throw bad('Too much data');
  let body;
  try { body = JSON.parse(text); } catch { throw bad('Bad JSON'); }
  if (!body || !/^\w+$/.test(body.set ?? '')) throw bad('Unknown set');
  sendJson(res, { ok: true, ...await SAVE[pathname](path.join(DATA, body.set), body) });
}

async function sendFile(req, res, full) {
  const stat = await fsp.stat(full).catch(() => null);
  if (!stat?.isFile()) return send(res, 404, 'text/plain', 'Not found');
  const headers = {
    'Content-Type': TYPES[path.extname(full).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache',
  };
  let start = 0, end = stat.size - 1, status = 200;
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  if (range) {
    start = Number(range[1]);
    if (range[2]) end = Math.min(Number(range[2]), end);
    if (start > end) return send(res, 416, 'text/plain', 'Bad range');
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
  }
  headers['Content-Length'] = stat.size ? end - start + 1 : 0;
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || !stat.size) return res.end();
  const stream = fs.createReadStream(full, { start, end });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
// A drawn sticker (see draw-sticker.py) for the viewer: its triangles as [color, [x, y, z, ...]]. Null when its file is not on this PC.
async function readDrawn(folder, { file, at }) {
  const text = await fsp.readFile(path.join(folder, 'pieces', 'stickers', path.basename(file)), 'utf8').catch(() => null);
  if (text === null) return null;
  const values = new Map([...(await fsp.readFile(path.join(LIBRARY, 'LDConfig.ldr'), 'utf8')).matchAll(/CODE\s+(\d+)\s+VALUE\s+(#[0-9A-F]{6})/gi)].map((m) => [m[1], m[2]])), faces = new Map();
  for (const line of text.split(/\r?\n/)) {
    const [kind, color, ...v] = line.trim().split(/\s+/);
    if ((kind !== '3' && kind !== '4') || color === '16') continue; // 16 is the underside, which lies on the piece
    if (!faces.has(color)) faces.set(color, []);
    const n = v.map(Number);
    faces.get(color).push(...n.slice(0, 9), ...(kind === '4' ? [...n.slice(0, 3), ...n.slice(6, 12)] : []));
  }
  return { at: at.split(/\s+/).map(Number), faces: [...faces].map(([color, points]) => [values.get(color) ?? '#7F7F7F', points]) };
}
// The prints and stickers of a set that are on this PC, for a model file of that set: drawn where all their files are there,
// else as a picture (see cut-decals.js).
async function readDecals(full) {
  const [set, booklet] = path.relative(MODELS, full).split(path.sep), folder = path.join(DATA, set);
  const list = await readJson(path.join(folder, 'decals.json'), []);
  const found = await Promise.all(list.map(async (d) => {
    const drawn = d.drawn && await Promise.all(d.drawn.map((one) => readDrawn(folder, one))), on = { models: modelNames(d, booklet), piece: d.on.piece };
    if (drawn?.every(Boolean)) return { ...on, drawn };
    return fs.existsSync(path.join(folder, 'pieces', 'decals', d.image)) ? { ...on, url: `/data/${set}/pieces/decals/${d.image}`, face: d.face, curve: d.curve } : null;
  }));
  return found.filter(Boolean);
}

const sendJson = (res, value) => send(res, 200, 'application/json', JSON.stringify(value));

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);
  if (req.method === 'POST') return handleSave(req, res, pathname);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', 'Method not allowed');

  if (pathname === '/api/files') {
    return sendJson(res, {
      booklets: await listBooklets(),
      models: await listFiles(MODELS, ['.ldr', '.mpd', '.dat']),
    });
  }
  if (pathname === '/api/set') {
    const set = url.searchParams.get('set') ?? '';
    return sendJson(res, /^\w+$/.test(set) ? await readSet(set) : null);
  }
  if (pathname === '/api/steps-list') {
    const set = url.searchParams.get('set') ?? '';
    if (!/^\w+$/.test(set)) throw bad('Unknown set');
    await readPages(set);
    return sendJson(res, { ...stepsList(set), building: (await buildStatus(set)).running });
  }
  if (pathname === '/api/find-set') {
    const set = url.searchParams.get('set') ?? '';
    return sendJson(res, { ...await findBooklets(set), here: bookletsOf(ROOT, set).length > 0 });
  }
  if (pathname === '/api/add-set') return sendJson(res, addStatus());
  if (pathname === '/api/build') {
    const set = url.searchParams.get('set') ?? '';
    if (!/^\w+$/.test(set)) throw bad('Unknown set');
    const booklet = url.searchParams.get('booklet'), step = Number(url.searchParams.get('step'));
    return sendJson(res, { ...await buildStatus(set, booklet && Number.isInteger(step) ? { booklet, step } : null), claude: { on: claudeOn(), ...await claudeKnown() } });
  }
  if (pathname === '/api/model') {
    const full = inside(MODELS, url.searchParams.get('path') ?? '');
    if (!full || !fs.existsSync(full)) return send(res, 404, 'text/plain', 'Model not found');
    const packed = await packModel(await fsp.readFile(full, 'utf8'), full), pieces = await readPlacements(full);
    return sendJson(res, { ...packed, pieces: await Promise.all(pieces.map(async (piece) => ({ piece, name: await pieceName(piece) }))), decals: await readDecals(full) });
  }
  if (pathname === '/api/join') { const q = url.searchParams, at = [q.get('set'), q.get('booklet'), Number(q.get('step'))]; return sendJson(res, { join: await joinsHere(...at), move: await canMove(...at) }); }
  if (pathname === '/api/move') { // the model before a step in which a part of it moves
    const q = url.searchParams, { lines, printed, ...rest } = await moveView({ set: q.get('set'), booklet: q.get('booklet'), step: Number(q.get('step')) });
    return sendJson(res, { ...rest, ...await packModel([printed ?? '0 Model', ...lines.map((l) => `1 ${l}`)].join('\n'), path.join(MODELS, 'hand.ldr')), pieces: lines.map((piece) => ({ piece })) });
  }
  if (pathname === '/api/hand') { // everything needed to place the pieces of a step by hand
    const q = url.searchParams, alone = q.get('alone');
    return sendJson(res, await handSession({ set: q.get('set'), booklet: q.get('booklet'), step: Number(q.get('step')), alone: alone === null ? undefined : alone === 'yes', split: q.has('split'), small: Number(q.get('small')) || null, join: q.has('join') }, (text) => packModel(text, path.join(MODELS, 'hand.ldr')), pieceName));
  }
  if (pathname === '/api/outlook') { // which steps have options or small pictures
    const set = url.searchParams.get('set') ?? '';
    return sendJson(res, /^\w+$/.test(set) ? await outlook(set) : {});
  }
  if (pathname === '/api/options') { // the step before with the pieces of every option
    const q = url.searchParams;
    return sendJson(res, await optionsView({ set: q.get('set'), booklet: q.get('booklet'), step: Number(q.get('step')) }, (text) => packModel(text, path.join(MODELS, 'hand.ldr')), pieceName));
  }
  if (pathname === '/api/paint') { // what was painted over in a step before
    const set = url.searchParams.get('set') ?? '', booklet = url.searchParams.get('booklet') ?? '', step = Number(url.searchParams.get('step'));
    return sendJson(res, /^\w+$/.test(set) && /^[\w-]+\.pdf$/i.test(booklet) && Number.isInteger(step) ? readPaint(paintFile(ROOT, set, booklet, step)) : null);
  }
  if (pathname === '/api/checks') {
    const set = url.searchParams.get('set') ?? '', booklet = url.searchParams.get('booklet') ?? '';
    return sendJson(res, /^\w+$/.test(set) && /^[\w-]+\.pdf$/i.test(booklet) ? await readChecks(set, booklet) : {});
  }
  if (pathname === '/api/export') { // LDraw files: the model as it stands at "step", or with "all" every build in the steps up to it. With "zip", each in a zip with its parts; with "io", as a BrickLink Studio file. "list" gives the builds to choose from, "builds" has the numbers of the chosen ones, and "together" says whether they go in one file
    const set = url.searchParams.get('set') ?? '', booklet = url.searchParams.get('booklet') ?? '', step = url.searchParams.get('step') ?? '', all = url.searchParams.has('all'), format = ['io', 'zip'].find((f) => url.searchParams.has(f)) ?? null;
    if (!/^\w+$/.test(set) || !/^[\w-]+\.pdf$/i.test(booklet) || !/^[1-9]\d*$/.test(step)) throw bad('Unknown step');
    if (url.searchParams.has('list')) return sendJson(res, await listBuilds(set, booklet, Number(step)));
    const chosen = url.searchParams.get('builds')?.split(',').map(Number), together = url.searchParams.get('together');
    const made = all ? await exportSteps(set, booklet, Number(step), format, { ...(chosen && { builds: chosen }), ...(together && { oneFile: together === 'yes' }) }) : [await exportStep(set, booklet, Number(step), format)];
    return sendJson(res, made.map((file) => (file.zip ? { ...file, zip: file.zip.toString('base64') } : file)));
  }
  if (pathname === '/api/parts-list') {
    const set = url.searchParams.get('set') ?? '';
    return sendJson(res, /^\w+$/.test(set) ? await readParts(set) : []);
  }
  if (pathname === '/api/piece') {
    const part = url.searchParams.get('part'), colour = Number(url.searchParams.get('colour'));
    if (!isPart(part) || !Number.isInteger(colour)) return send(res, 404, 'text/plain', 'Part not found');
    const packed = await packModel(`0 Piece\n1 ${colour} 0 0 0 1 0 0 0 1 0 0 0 1 ${part}.dat`, path.join(MODELS, 'piece.ldr'));
    return sendJson(res, { ...packed, title: await titleOf(`${part}.dat`) });
  }
  if (pathname === '/api/colours') return sendFile(req, res, path.join(LIBRARY, 'LDConfig.ldr'));
  for (const [prefix, base] of STATIC) {
    if (!pathname.startsWith(prefix)) continue;
    const full = inside(base, pathname === '/' ? 'index.html' : pathname.slice(prefix.length));
    return full ? sendFile(req, res, full) : send(res, 404, 'text/plain', 'Not found');
  }
}

// With --open, show the viewer in the default browser (Windows).
function openBrowser() {
  if (!process.argv.includes('--open')) return;
  const explorer = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe');
  spawn(explorer, [`http://localhost:${PORT}`], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    if (error.status) return send(res, error.status, 'text/plain', error.message);
    console.error(req.url, error.message);
    if (!res.headersSent) send(res, 500, 'text/plain', 'Server error');
    else res.destroy();
  });
});
server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  replaceOld().catch((e) => { console.error(e.message); process.exitCode = 1; });
});
// An older viewer that still runs would go on showing the old version, so one that is started with --open takes its place.
let asked = 0;
async function replaceOld() {
  const page = `http://localhost:${PORT}`;
  if (!process.argv.includes('--open')) throw new Error(`Port ${PORT} is already in use. The viewer may already be running at ${page}`);
  if (++asked > 1) {
    if (asked > 20) throw new Error(`Port ${PORT} stays in use. Restart the computer, or close what uses it, and start the viewer again.`);
    await new Promise((done) => { setTimeout(done, 250); });
    return listen();
  }
  // Only this viewer is asked to make way, not another program that has the same port.
  const ours = (await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(5000) }).then((r) => r.text()).catch(() => '')).includes('<title>Brick Instruction Viewer</title>');
  const answer = ours && await fetch(`http://127.0.0.1:${PORT}/api/quit`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: page }, body: '{}', signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (answer?.ok) { console.log('An older viewer was still running. This one takes its place.'); return listen(); }
  if (answer?.status === 409) { console.log(`The viewer that is already running is still working on set ${await answer.text()}, so it stays open. To start a new one, press Stop in the viewer first, then start it again.`); return openBrowser(); }
  throw new Error(`Something else uses port ${PORT}, or a viewer too old to make way, so this one did NOT start.\nClose it in the Task Manager (node.exe) and start the viewer again.`);
}
const listen = () => server.listen(PORT, '127.0.0.1');
server.on('listening', () => {
  console.log(`Viewer running at http://localhost:${PORT}  (close this window to stop)`);
  openBrowser();
  learnSoon();
});
listen();
