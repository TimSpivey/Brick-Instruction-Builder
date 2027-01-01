// Builds a set step by step without anyone looking on: runs place-step.js for every step that has no model yet, booklet by booklet.
// A step that is refused, fails or takes too long ends its own build, because every later step of that stands on it. The other builds and
// booklets start with models of their own, so they go on. So do the parts within a build that are made apart (see submodels.js), until they join. Only joining a booklet to the ones before it waits until those are finished.
// A step that has a model is never touched, so building carries on where it stopped, also after a model was put in by hand.
// The viewer's "Build this set" button uses this, and it works by itself as well: node build-set.js <set> [--minutes <limit per step>]
// ../data/<set>/build-logs/ keeps what was printed for each step. ../data/<set>/build.json keeps how the last run went: the time per step, and why it stopped, with the last lines of its output.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { logOf, stampOf, version } from './report.js';
import { bookletsOf } from './booklets.js';
import { paintFile } from './paint.js';
import { readSubsteps } from './substeps.js';
import { shownOf } from './step-list.js';
import { touches } from './overlaps.js';
import { judge, readPlacements, stepFiles } from './placements.js';
import { canMove } from './movement.js';
import { LAYOUT } from './step-layout.js';
import { buildOf, isFirst, numberOf, stepName } from './public/step-name.js';
import { canSettle, knownAhead, writeLocked } from './ahead.js';
import { askedBefore, saidBy } from './ask-step.js';
import { claudeOn, claudeReady } from './llm.js';
import { lookedAt } from './settle.js';
import { lookedFor, submodelsOf } from './submodels.js';
import { readPages } from './step-list.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const LIMIT = 15;     // minutes a step may take
const JOINING = 60;   // and joining a booklet's model to the others
const DAYS = 7;       // Rebrickable's tables are fetched again for an unknown LEGO ID when they are older than this
const ALIVE = 30_000; // a run touches its file every few seconds, so one that is older than this was cut off
const json = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; } };
const dataOf = (set) => path.join(ROOT, 'data', set);
const noteOf = (set) => path.join(dataOf(set), 'build.json');
const modelsOf = (set, booklet) => path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'));
const seconds = (since) => Math.round((Date.now() - since) / 1000);
const pdfs = (set) => bookletsOf(ROOT, set);

const POINT = 'If you can see where building starts, press Point out step 1 and draw a box around it.';
const YOUNG = `${POINT} Booklets for young children (4+) have no numbered steps with a parts box, and I cannot read those yet.`;

let job = null; // the run of this process

// A build is what is built from a step 1 on: a booklet, or a part of one that counts from 1 again. Where a model of its own starts in it, that counts
// as a build as well. Each has at most one place where it stopped.
const same = (a, b) => a.booklet === b.booklet && a.step === b.step;
const together = (set, a, b) => { if (a.booklet !== b.booklet || buildOf(a.step) !== buildOf(b.step)) return false; const first = (s) => submodelsOf(set, s.booklet).findLast((n) => n <= s.step); return first(a) === first(b); };
const stopsOf = (note) => note.stops ?? (note.stopped ? [note.stopped] : []); // build.json had only one before
function buildsOf(set, steps) {
  const builds = [];
  for (const s of steps) if (builds.length && together(set, builds.at(-1)[0], s)) builds.at(-1).push(s); else builds.push([s]);
  return builds;
}

// Every numbered step of the set, in order. A minifigure's steps have names, and are not built.
async function plan(set) {
  const list = [], scan = json(path.join(dataOf(set), 'scan.json'), { booklets: [] });
  for (const { booklet, steps } of scan.booklets) {
    const files = await stepFiles(modelsOf(set, booklet));
    for (const { step } of steps) if (Number.isInteger(step)) {
      const finished = !files.has(step) && onlyShows(set, scan, booklet, step, files);
      list.push({ booklet, step, built: files.has(step) || finished, finished });
    }
  }
  return list;
}

// The first booklet can end with a picture of the finished model, often with shooting stars around it, that adds no pieces.
// Its model is that of the step before, so it needs none of its own. In a later booklet such a last step joins its model to the others.
function onlyShows(set, scan, booklet, step, files) {
  const own = scan.booklets[0], before = files.get(step - 1);
  if (own.booklet !== booklet || own.steps.some((s) => s.step === step + 1) || !before) return false;
  const regions = regionsOf(set, own, step);
  return !own.pieces.some((p) => regions.some((r) => lies(p, r))) && !/^0 !APART /m.test(fs.readFileSync(before, 'utf8')); // !APART: another model still waits to be joined
}
// A later booklet ends with steps that add no pieces and set its model on the others: join-booklets.js writes all of those at once.
function joinsHere(set, scan, booklet, step) {
  const own = scan.booklets.find((b) => b.booklet === booklet), rest = own.steps.map((s) => s.step).filter((s) => Number.isInteger(s) && s >= step);
  return own !== scan.booklets[0] && rest.length > 1 && rest.every((s) => { const regions = regionsOf(set, own, s); return !own.pieces.some((p) => regions.some((r) => lies(p, r))); });
}
const regionsOf = (set, own, step) => json(path.join(dataOf(set), 'step-rectangles.json'), {})[`${own.booklet}/${step}`]?.regions ?? own.steps.find((s) => s.step === step).regions;
function lies(piece, { page, rect: [l, t, r, b] }) {
  const x = (piece.rect[0] + piece.rect[2]) / 2, y = (piece.rect[1] + piece.rect[3]) / 2;
  return piece.page === page && x > l && x < r && y > t && y < b;
}

// How the building of a set stands, for the viewer.
// "open" is the step that the viewer shows: "from" is then where its build can go on.
export async function buildStatus(set, open = null) {
  const mine = job?.set === set ? job : null, file = noteOf(set), note = mine ? mine.note : json(file, {});
  const steps = await plan(set);
  const elsewhere = !mine && !!note.now && Date.now() - fs.statSync(file).mtimeMs < ALIVE;
  let stops = stopsOf(note);
  if (!mine && note.now && !elsewhere) stops = [{ ...note.now, kind: 'cut off', reason: 'The build was cut off, because the viewer was closed or restarted.' }, ...stops.filter((s) => !same(s, note.now))];
  // The reason no longer holds once that step has a model, or once there is something to join.
  stops = stops.filter((s) => ['guess', 'ghost'].includes(s.kind) || !s.step || !(steps.find((o) => same(o, s))?.built || (s.kind === 'waits' && !waitsStill(steps, s))));
  const order = (s) => (s.asked || ['stopped', 'cut off', 'error'].includes(s.kind) ? -1 : (s.kind === 'waits' ? steps.length : 0) + steps.findIndex((o) => same(o, s))); // what holds up everything first, then as in the booklets
  stops.sort((a, b) => order(a) - order(b));
  const heads = buildsOf(set, steps).map((b) => b.find((s) => !s.built)).filter(Boolean), next = heads.find((h) => !stops.some((s) => same(s, h))) ?? heads[0] ?? null;
  const scan = path.join(dataOf(set), 'scan.json');
  return {
    read: fs.existsSync(scan) ? fs.statSync(scan).mtimeMs : null, // when the booklets were read, for a viewer that has the steps open
    running: !!mine || elsewhere, stopping: !!mine?.stopping, busy: job && !mine ? job.set : null,
    now: mine || elsewhere ? { ...note.now, seconds: seconds(note.now?.since ?? Date.now()) } : null,
    last: note.steps?.at(-1) ?? null, stops: stops.map((s) => ({ ...s, output: undefined, advice: adviceFor(s) })), next,
    built: steps.filter((s) => s.built).length, total: steps.length, booklets: new Set(steps.map((s) => s.booklet)).size, scanned: steps.length > 0,
    finished: steps.find((s) => s.finished) ?? null, small: smallParts(set, steps), from: open && startOf(set, steps, open),
  };
}

// The small parts of the steps that have no model yet: how many are ready, and the picture of each other one that needs the user first.
function smallParts(set, steps) {
  const list = steps.filter((s) => !s.built).flatMap(({ booklet, step }) => {
    const pictures = readSubsteps(ROOT, set, booklet, step)?.pictures ?? [], shown = pictures.length ? shownOf(set, booklet, step, pictures).filter((o) => o.at !== null).map((o) => o.at) : [], missing = pictures.findIndex((p, k) => shown.includes(k) && (!p.pieces || p.nothing || p.pieces.length < 2 && !p.sticker && pictures[k + 1]?.box !== p.box));
    return shown.length ? [{ booklet, step, small: missing < 0 ? null : missing + 1 }] : [];
  });
  return { ready: list.filter((s) => !s.small).length, total: list.length, open: list.filter((s) => s.small) };
}

// The first step without a model in the build that a step belongs to. Every step stands on the one before, so that is where it can go on.
function startOf(set, steps, open) {
  const step = steps.some((s) => same(s, open)) && buildsOf(set, steps).find((b) => b.some((s) => same(s, open))).find((s) => !s.built);
  return step ? { booklet: step.booklet, step: step.step } : null;
}

// What the user can do about a stop, in plain words. The buttons it names are those of the viewer.
function adviceFor({ kind, step, advice }) {
  return advice ?? {
    unsure: 'Open the step and lock in the option that matches the page. If none does, press Place by hand, or Paint the new pieces to show me where they are.',
    moves: 'Open the step and press Set the angle. The pages after it show how far it goes.',
    ghost: 'Compare it with the faded picture. If it is right, press Carry on building. If a piece is wrong, open the step that adds it and press Place by hand there.',
    guess: `Compare it with the page. If it is right, press Carry on building. If not, press Place by hand to put it right, Paint the new pieces to show me where they are, or Take the guess back.`,
    failed: 'Press Paint the new pieces to show me where they are, or Place by hand to put its pieces on yourself. The steps before it are kept.',
    late: 'Press Carry on building to try it once more. If it stops here again, press Place by hand.',
    before: 'Open the step before. If a piece is wrong there, press Place by hand in that step. If that step is right, press Place by hand in this one.',
    marked: 'Open that step and press Place by hand to put it right. If the mark is a mistake, press Remove mark there and then Carry on building.',
    waits: 'There is nothing to do in this step yet.',
    part: 'Then press Carry on building.',
    'cut off': 'Press Carry on building.',
    stopped: 'Press Carry on building to go on.',
    error: 'Try it once more. If it stops here again, press Report a problem.',
  }[kind] ?? '';
}

// guess: { booklet, step }, a step that may be written although it is not sure of it, and then it stops for the user to look.
// from: { booklet, step }, a step whose build goes first. When that stops, this ends, so that the user can put it right.
export function startBuild(set, { minutes = LIMIT, tell = () => {}, guess = null, from = null } = {}) {
  if (job) throw new Error(job.set === set ? 'This set is being built already' : `Set ${job.set} is being built. Stop that first`);
  const old = json(noteOf(set), {});
  if (old.now && Date.now() - fs.statSync(noteOf(set)).mtimeMs < ALIVE) throw new Error('This set was being built a moment ago by another program. Try again in half a minute');
  const mine = job = { set, minutes, tell, guess, from, children: new Set(), stopping: false, note: { started: new Date().toISOString(), now: { since: Date.now() }, steps: [], stops: stopsOf(old).filter((s) => s.step && !['stopped', 'cut off'].includes(s.kind) && (guess || s.kind !== 'guess') && s.kind !== 'ghost').map(({ asked, ...s }) => s) } }; // carrying on says that the guesses are right
  const beat = setInterval(() => fs.utimes(noteOf(set), new Date(), new Date(), () => {}), 5000);
  mine.done = run(mine).catch((e) => { console.error(e); return { kind: 'error', reason: `The builder itself went wrong: ${e.message}` }; }).then((end) => {
    clearInterval(beat);
    job = null;
    if (end) stopAt(set, mine.note, { ...mine.note.now, since: undefined, doing: undefined, ...end }, true);
    mine.note.now = undefined;
    save(mine);
    return mine.note;
  });
  return mine.done;
}
// Notes where a build stopped, instead of where it stopped before.
function stopAt(set, note, stop, first = false) {
  const at = note.stops.findIndex((s) => (stop.step ? s.step && together(set, s, stop) : !s.step));
  if (at >= 0) note.stops.splice(at, 1);
  note.stops.splice(first ? 0 : at >= 0 ? at : note.stops.length, 0, stop);
}
// Removes the step that was written as a guess, if it is still as it was written.
export const building = () => job?.set ?? null; // the set that this process is building
export function takeBack(set, which) {
  if (job?.set === set) throw new Error('This set is being built');
  const note = json(noteOf(set), {}), stops = stopsOf(note), { kind, booklet, step } = stops.find((s) => s.kind === 'guess' && (!which?.step || same(s, which))) ?? {}, log = kind === 'guess' && textOf(logOf(set, booklet, step));
  const file = kind === 'guess' && path.join(modelsOf(set, booklet), `step-${String(step).padStart(3, '0')}.ldr`);
  if (!log || !fs.existsSync(file) || log.match(/^Model (\w+)/m)?.[1] !== stampOf(fs.readFileSync(file, 'utf8'))) throw new Error('That step is not my guess any more, so I left it alone');
  fs.unlinkSync(file);
  Object.assign(note, { stopped: undefined, stops });
  stopAt(set, note, { booklet, step, kind: 'refused', reason: 'My best guess for this step was wrong, and you took it back.', advice: 'Press Paint the new pieces to show me where they are, or Place by hand to put its pieces on yourself. The steps before it are kept.' });
  save({ set, note });
}
// A step that was placed by hand is no longer a guess, or what the build stopped at.
export function placedByHand(set, booklet, step) {
  forget(set, (s) => s.booklet === booklet && step >= s.step - 1 && step <= s.step);
}
// The steps of a booklet were found again, so a reason for stopping there no longer holds.
export function stepsChanged(set, booklet) {
  forget(set, (s) => !s.step || s.booklet === booklet);
}
function forget(set, which) {
  const note = json(noteOf(set), {}), stops = stopsOf(note), left = stops.filter((s) => !which(s));
  if (job?.set === set || left.length === stops.length) return;
  save({ set, note: { ...note, stopped: undefined, stops: left } });
}
const textOf = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
// Builds from the step that is open. If something else of this set is being built, that is stopped first.
export async function buildFrom(set, open) {
  const from = startOf(set, await plan(set), open);
  if (!from) throw new Error('Every step of that build has a model already');
  if (job?.set === set) { const { done } = job; stopBuild(set); await done; }
  startBuild(set, { from });
}
// The new pieces of a step were painted over: tries that step again, and then goes on. `save` keeps the paint once it is clear that this can be done.
export async function buildPainted(set, at, save) {
  if (job) throw new Error(job.set === set ? 'This set is being built. Stop the build first' : `Set ${job.set} is being built. Stop that first`);
  const ready = async () => { const from = startOf(set, await plan(set), at); return !!from && same(from, at); };
  if (isFirst(at.step)) throw new Error('Paint cannot help with the first step');
  if (!await ready()) {
    const files = await stepFiles(modelsOf(set, at.booklet));
    if (!files.has(at.step)) throw new Error('A step before this one has no model yet');
    takeBack(set, at); // only a guess is taken away
  }
  save();
  startBuild(set, { from: at });
}
export function stopBuild(set) {
  if (job?.set !== set) throw new Error('This set is not being built by this viewer');
  job.stopping = true;
  job.children.forEach(end);
}

function save({ set, note }) {
  fs.mkdirSync(dataOf(set), { recursive: true });
  try { fs.writeFileSync(noteOf(set), JSON.stringify(note, null, 1)); } catch (e) { console.error(`build.json was not saved: ${e.message}`); }
}
// Ends a program with everything it started: place-step.js can have a second one running to look ahead.
function end(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
  else child.kill('SIGKILL');
}
// Runs one of the programs of this folder, behind whatever else the PC is doing.
function program(mine, args, minutes) {
  return new Promise((done) => {
    const child = spawn(process.execPath, args, { cwd: HERE, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = '', late = false;
    mine.children.add(child);
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it is over already */ }
    const timer = setTimeout(() => { late = true; end(child); }, minutes * 60_000);
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { errors += d; });
    child.on('error', (e) => { errors += `Error: ${e.message}`; });
    child.on('close', (code) => { clearTimeout(timer); mine.children.delete(child); done({ code, output, errors, late }); });
    if (mine.stopping) end(child);
  });
}

async function run(mine) {
  const { set } = mine, data = dataOf(set);
  const at = (now) => { mine.note.now = { ...now, since: Date.now() }; save(mine); };
  const halt = (kind, reason, result, advice) => ({ kind, reason, ...(advice && { advice }), ...(result && { output: `${result.output}\n${result.errors}`.trim().split(/\r?\n/).slice(-40) }) });
  const user = () => halt('stopped', 'You stopped the build.');

  // ---- What has to be there first ----
  if (!fs.existsSync(path.join(ROOT, 'ldraw', 'parts'))) {
    at({ doing: 'Downloading the LDraw parts library, which is needed once and takes a few minutes' });
    mine.tell(mine.note.now.doing);
    const result = await program(mine, ['get-downloads.js', '--libraries'], 120);
    if (mine.stopping) return user();
    if (result.late || result.code) return halt('error', 'The LDraw parts library could not be downloaded. Check the internet connection.', result);
  }
  if (!pdfs(set).length) return halt('missing', 'The booklets of this set are not on this PC.', null, 'Press Add a set and fill in its number.');
  const scan = path.join(data, 'scan.json'), parts = path.join(data, 'parts.json');
  // The pictures of the pieces are not in the repository, as they are cut from the booklets.
  const inventory = json(scan, null)?.inventory ?? [], pictures = inventory.length > 0 && !inventory.some((p) => fs.existsSync(path.join(data, 'pieces', p.picture)));
  const tables = ['elements', 'colors'].map((f) => path.join(ROOT, 'data', 'rebrickable', `${f}.csv.gz`)), fetchTables = async (again) => {
    at({ doing: 'Downloading the tables that link LEGO IDs to parts' });
    return program(mine, ['get-downloads.js', again ? '--tables' : '--libraries'], 30);
  };
  if (!fs.existsSync(scan) || !fs.existsSync(parts) || pictures) {
    if (!tables.every((f) => fs.existsSync(f))) {
      const result = await fetchTables(false);
      if (mine.stopping) return user();
      if (result.late || result.code) return halt('error', 'The tables that link LEGO IDs to parts could not be downloaded. Check the internet connection.', result);
    }
    const reading = !fs.existsSync(scan) || pictures;
    at({ doing: reading ? 'Reading the booklets' : 'Looking up the parts' });
    mine.tell(mine.note.now.doing);
    const result = await program(mine, reading ? ['scan.js', set] : ['identify.js', set], 30);
    if (mine.stopping) return user();
    if (result.late || result.code) return halt('error', reading ? 'The booklets could not be read.' : 'The parts could not be looked up.', result);
  }
  // This program has learned to find steps better since the set was read. Only for a set without models, as those belong to the steps they were made for.
  if (json(scan, null).layout !== LAYOUT && !(await plan(set)).some((s) => s.built)) {
    at({ doing: 'Finding the steps in the booklets' });
    const result = await program(mine, ['scan.js', set, '--steps'], 30);
    if (!result.code && !mine.stopping) await program(mine, ['identify.js', set], 30); // it may know more parts by now
    if (mine.stopping) return user();
    if (result.late || result.code) return halt('error', 'The booklets could not be read.', result);
  }
  const found = json(scan, null);
  // A new set can have pieces that were not in the tables yet when those were downloaded.
  const lacks = () => { const all = json(parts, {}); return found.inventory.filter((p) => !all[p.element]).length; };
  if (lacks() && tables.every((f) => Date.now() - fs.statSync(f).mtimeMs > DAYS * 86_400_000)) {
    if (!(await fetchTables(true)).code && !mine.stopping) await program(mine, ['identify.js', set], 30); // without them it goes on as far as it can
    if (mine.stopping) return user();
  }
  if (!found.booklets.some((b) => b.steps.some((s) => Number.isInteger(s.step)))) return halt('missing', 'I found no step numbers in these booklets.', null, YOUNG);
  if (!found.inventory.length) return halt('missing', 'No parts list was found at the back of the booklets, so the pieces have no LEGO IDs.', null, 'A booklet may be missing. The list is usually at the back of the last one.');

  if (!lookedFor(set)) {
    at({ doing: 'Looking for steps that start a model of their own' });
    await program(mine, ['submodels.js', set], 15); // without them it stops earlier, and that is all
    if (mine.stopping) return user();
  }

  await readPages(set).catch(() => {}); // where the small pictures are; without that they are looked for step by step

  // ---- The small parts ----
  // What the boxes beside the steps show is put together first, as it needs nothing of the model. Where that does not work out, it can be placed by hand
  // before the building gets there. It is not done again for the same step, unless the program that does it has changed. What was placed by hand stays.
  if (!mine.guess && !mine.from) {
    const file = path.join(data, 'small-parts.json'), stamp = createHash('sha1').update(['place-step.js', 'assembly.js', 'page-match.js', 'joints.js'].map((f) => fs.readFileSync(path.join(HERE, f), 'utf8')).join('')).digest('hex').slice(0, 12), old = json(file, {}), tried = new Set(old.stamp === stamp ? old.tried : []);
    const list = (await plan(set)).filter((s) => !s.built && !isFirst(s.step) && !tried.has(`${s.booklet}/${s.step}`) && !unknownPiece(set, found, s.booklet, s.step)), count = list.length;
    let done = 0;
    if (count) mine.tell(`Building the small parts of ${count} steps first`);
    const next = async () => {
      for (let s; !mine.stopping && (s = list.shift());) {
        mine.note.now = { ...mine.note.now, doing: `Building the small parts first, step ${done + 1} of ${count}` };
        const result = await program(mine, ['place-step.js', set, s.booklet, String(s.step), '--parts'], 12);
        if (mine.stopping) return;
        done++;
        tried.add(`${s.booklet}/${s.step}`);
        fs.writeFileSync(file, JSON.stringify({ stamp, tried: [...tried] }));
        if (result.late) mine.tell(`The small parts of ${stepName(s.step)} of ${s.booklet} took too long`);
      }
    };
    at({ doing: 'Building the small parts first' });
    await Promise.all(Array.from({ length: Math.max(1, Math.min(4, os.cpus().length - 2)) }, next));
    if (mine.stopping) return user();
  }

  // ---- The steps ----
  // The forward pass: the steps after one that stays pending are looked at without its pieces. Only what was found is told, as the build places them again once it is there.
  const goOn = async (booklet, step, prior) => {
    if (!prior) return '';
    if (!knownAhead(set, booklet, step, prior)) {
      mine.note.now = { ...mine.note.now, doing: `Looking at the steps after ${stepName(step)}, without its pieces` };
      save(mine);
      await program(mine, ['ahead.js', set, booklet, String(step)], 4 * mine.minutes);
    }
    const found = knownAhead(set, booklet, step, prior) ?? [], names = (clear) => found.filter((s) => s.clear === clear).map((s) => stepName(s.step).replace(/^step /, '')), list = (l) => `${l.length > 1 ? 'steps' : 'step'} ${l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]}`, clear = names(true), pending = names(false);
    return clear.length ? ` I looked at the steps after it as well, without its pieces: ${list(clear)} ${clear.length > 1 ? 'are' : 'is'} clear${pending.length ? `, ${list(pending)} ${pending.length > 1 ? 'are' : 'is'} pending too` : ''}.` : '';
  };
  // Claude looks at the page beside the places that fit, when the user has that switched on. The answer is '' once the step has a model, and else tells how it went.
  const askClaude = async (booklet, step, prior, knows = null) => {
    if (!claudeOn() || !prior) return '';
    if (!askedBefore(set, booklet, step, prior)) {
      const { ready, why } = await claudeReady();
      if (!ready) return ` I could not ask Claude: ${why}`;
      mine.note.now = { ...mine.note.now, doing: `Asking Claude about ${stepName(step)}` };
      save(mine);
      const { errors, late } = await program(mine, ['ask-step.js', set, booklet, String(step), ...(knows && fs.existsSync(knows) ? ['--knows', knows] : [])], 2 * mine.minutes), wrong = errors.match(/Error: (.+)/)?.[1];
      if (wrong || late) return ` I tried to ask Claude about it, but that did not work: ${wrong ?? 'it took too long'}.`;
    }
    return saidBy(askedBefore(set, booklet, step, prior, true));
  };
  const byClaude = async (booklet, step) => {
    if (!(await stepFiles(modelsOf(set, booklet))).has(step)) return false;
    mine.note.steps.push({ booklet, step, seconds: seconds(mine.note.now.since) });
    mine.tell(`S${stepName(step).slice(1)} of ${booklet}: settled by Claude, ${seconds(mine.note.now.since)} s`);
    return true;
  };
  const buildOn = async (steps) => {
    for (const { booklet, step } of steps) {
      if (mine.stopping) return user();
      const files = await stepFiles(modelsOf(set, booklet)); // looked at again, as it can be put in while this runs
      if (files.has(step) || onlyShows(set, found, booklet, step, files)) continue;
      at({ booklet, step });
      const marked = await markedWrong(set, booklet, step, files);
      if (marked) return halt('marked', `You marked a piece in ${stepName(marked)} as wrong, and this step would be built on top of it.`);
      const unknown = unknownPiece(set, found, booklet, step);
      if (unknown) return halt('part', unknown);
      if (joinsHere(set, found, booklet, step)) {
        if (unfinishedBefore(await plan(set), booklet)) return halt('waits', 'This booklet\'s model goes on that of the booklets before it here, and those are not finished yet.');
        const folder = modelsOf(set, booklet), before = new Set(files.keys()), result = await program(mine, ['join-booklets.js', set, booklet], Math.max(JOINING, mine.minutes));
        const now = await stepFiles(folder);
        if (!result.code && !result.late && !mine.stopping && now.has(step)) {
          for (const n of now.keys()) if (!before.has(n)) mine.note.steps.push({ booklet, step: n, seconds: seconds(mine.note.now.since) });
          mine.tell(`${booklet} joined to the booklets before it: ${seconds(mine.note.now.since)} s`);
          continue;
        }
        for (const [n, file] of now) if (!before.has(n)) fs.unlinkSync(file); // half of them would look like a finished join
        if (mine.stopping) return user();
        return halt(result.late ? 'late' : 'failed', `This booklet's model goes on that of the booklets before it here. ${/Two places fit/.test(result.errors) ? 'Two places fit about equally well, and I cannot tell which is right.' : 'I could not find where.'}`, result, 'Press Report a problem, so that it can be looked into later. Joining whole booklets cannot be done by hand yet.');
      }
      const unlike = await unlikeGhost(mine, found, booklet, step, files);
      if (mine.stopping) return user();
      if (unlike) { at({ booklet, step: step - 1 }); return halt('ghost', `The part that is built apart is finished here, but it does not look like the faded picture in ${stepName(unlike)}, where it starts.`); }
      // Locked in by the user before the build got here.
      if (await writeLocked(set, booklet, step).catch(() => false)) {
        mine.note.steps.push({ booklet, step, seconds: seconds(mine.note.now.since) });
        mine.tell(`S${stepName(step).slice(1)} of ${booklet}: as it was locked in, ${seconds(mine.note.now.since)} s`);
        continue;
      }
      // It adds no pieces, and a part of the model moves instead. From here on the models have it where the pages after it show it.
      if (await canMove(set, booklet, step)) {
        const result = await program(mine, ['movement.js', set, booklet, String(step)], mine.minutes), file = path.join(modelsOf(set, booklet), `step-${String(step).padStart(3, '0')}.ldr`);
        await keepLog(set, booklet, step, result, seconds(mine.note.now.since), file);
        if (fs.existsSync(file)) {
          mine.note.steps.push({ booklet, step, seconds: seconds(mine.note.now.since) });
          mine.tell(`S${stepName(step).slice(1)} of ${booklet}: a part of the model moved, ${seconds(mine.note.now.since)} s`);
          continue;
        }
        if (mine.stopping) return user();
        return halt('moves', `It adds no pieces. A part of the model seems to move here, and ${/as it was$/m.test(result.output) ? 'the pages after it look as if it stays where it is' : 'I cannot tell from the pages after it how far'}.`, result);
      }
      const painted = fs.existsSync(paintFile(ROOT, set, booklet, step)), guess = painted || !!mine.guess && same(mine.guess, { booklet, step });
      // A later step was locked in: that can settle this one.
      if (!guess && !painted && files.has(step - 1) && canSettle(set, booklet, step, files.get(step - 1))) {
        mine.note.now = { ...mine.note.now, doing: `Using what you locked in to settle ${stepName(step)}` };
        save(mine);
        await program(mine, ['ahead.js', set, booklet, String(step), '--settle'], 4 * mine.minutes);
        if (mine.stopping) return user();
        if ((await stepFiles(modelsOf(set, booklet))).has(step)) {
          mine.note.steps.push({ booklet, step, seconds: seconds(mine.note.now.since) });
          mine.tell(`S${stepName(step).slice(1)} of ${booklet}: settled by what was locked in after it, ${seconds(mine.note.now.since)} s`);
          continue;
        }
      }
      // The steps after it did not settle this one before, and nothing it depends on has changed. Trying again would take minutes and end the same.
      if (!guess && !painted && files.has(step - 1) && lookedAt(set, booklet, step, files.get(step - 1))) { const said = await askClaude(booklet, step, files.get(step - 1)); if (mine.stopping) return user(); if (await byClaude(booklet, step)) continue; const more = said + await goOn(booklet, step, files.get(step - 1)); return mine.stopping ? user() : halt('unsure', `Several places fit, and the steps after it do not tell which is right.${more}`); }
      // What it read of the page is kept for Claude, so that it is not read a second time.
      const knows = claudeOn() && !painted && !guess && files.has(step - 1) ? path.join(os.tmpdir(), `knows-${process.pid}-${set}-${step}.json`) : null;
      if (knows) fs.rmSync(knows, { force: true });
      const result = await program(mine, painted ? ['paint-step.js', set, booklet, String(step)] : ['place-step.js', set, booklet, String(step), ...(guess ? ['--accept'] : []), ...(knows ? ['--keeps', knows] : [])], mine.minutes);
      const file = path.join(modelsOf(set, booklet), `step-${String(step).padStart(3, '0')}.ldr`), took = seconds(mine.note.now.since);
      await keepLog(set, booklet, step, result, took, file);
      if (knows && fs.existsSync(file)) fs.rmSync(knows, { force: true });
      // Ended in the middle of writing: half a model is worse than none. Only a file this run began can be cut short.
      if ((result.late || mine.stopping) && !/^Wrote /m.test(result.output) && fs.existsSync(file) && fs.statSync(file).birthtimeMs >= mine.note.now.since && !fs.readFileSync(file, 'utf8').endsWith('\n')) fs.unlinkSync(file);
      if (fs.existsSync(file)) {
        mine.note.steps.push({ booklet, step, seconds: took, ...(/^Wrote /m.test(result.output) ? {} : { elsewhere: true }) });
        mine.tell(`S${stepName(step).slice(1)} of ${booklet}: ${took} s`);
        if (guess && /^NOT WRITTEN: /m.test(result.output)) return halt('guess', painted ? 'This is my best guess with your paint, as I am not sure of it.' : 'This is my best guess for this step, as I am not sure of it.', result);
        continue;
      }
      if (mine.stopping) return user();
      // The backward pass: the steps after it can tell which of its likely places is right.
      let more = '';
      const told = (result.late ? knows && fs.existsSync(knows) : result.code) && !guess && !/this picture does not show/.test(result.output) && !/^Error: (step-\d+\.ldr does not exist|Step \d+ has 0 new)/m.test(result.errors) ? await askClaude(booklet, step, files.get(step - 1), knows) : '';
      if (knows) fs.rmSync(knows, { force: true });
      if (mine.stopping) return user();
      if (await byClaude(booklet, step)) continue;
      if (result.code === 2 && !guess && !/this picture does not show/.test(result.output)) {
        mine.note.now = { ...mine.note.now, doing: `Looking at the steps after ${stepName(step)} to settle it` };
        save(mine);
        await program(mine, ['settle.js', set, booklet, String(step)], 4 * mine.minutes);
        if (mine.stopping) return user();
        if (fs.existsSync(file)) {
          mine.note.steps.push({ booklet, step, seconds: seconds(mine.note.now.since) });
          mine.tell(`S${stepName(step).slice(1)} of ${booklet}: settled by the step after it, ${seconds(mine.note.now.since)} s`);
          continue;
        }
        more = told + await goOn(booklet, step, files.get(step - 1));
        if (mine.stopping) return user();
      }
      more ||= told;
      if (result.late) return halt('late', `It was not done after ${mine.minutes} minutes, so I ended it.${more || (claudeOn() ? ' I had not read enough of the page yet to ask Claude about it.' : '')}`, result);
      const lacks = Number(result.errors.match(/^Error: step-(\d+)\.ldr does not exist yet/m)?.[1]);
      if (lacks && lacks < step - 1) return { ...halt('waits', `The part that was built apart is finished, and goes back on the model of ${stepName(lacks)} here. That one is not there yet.`), on: lacks };
      return halt(result.code === 2 ? /this picture does not show/.test(result.output) ? 'before' : 'unsure' : 'failed', `${plainly(result, step, found.booklets.findIndex((b) => b.booklet === booklet))}${more}`, result, /^Error: Step \d+ has 0 new pieces/m.test(result.errors) && YOUNG);
    }
    return null;
  };
  // What stopped before is tried again after the rest, as it will most likely stop once more. A guess is what the user waits for.
  const stoppedBefore = [...mine.note.stops], first = mine.guess ?? mine.from, late = (b) => (first && together(set, b[0], first) ? 0 : stoppedBefore.some((s) => s.step && together(set, s, b[0]) && b.some((o) => same(o, s) && !o.built)) ? 2 : 1);
  let builds = buildsOf(set, await plan(set)).sort((a, b) => late(a) - late(b));
  while (builds.length) {
    const waiting = [];
    for (const build of builds) {
      mine.note.stops = mine.note.stops.filter((s) => !s.step || !together(set, s, build[0]));
      const halted = await buildOn(build);
      if (halted?.kind === 'stopped' || halted?.kind === 'guess') return halted;
      if (!halted) continue;
      if (mine.from && together(set, build[0], mine.from)) return { ...halted, asked: true };
      stopAt(set, mine.note, { ...mine.note.now, since: undefined, doing: undefined, ...halted });
      if (halted.kind === 'waits') waiting.push({ build, on: halted.on });
      mine.tell(`Stopped at ${stepName(mine.note.now.step)} of ${mine.note.now.booklet}: ${halted.reason}`);
    }
    const steps = await plan(set);
    builds = waiting.filter(({ build: [{ booklet }], on }) => !waitsStill(steps, { booklet, on })).map((w) => w.build); // finished in the meantime
  }
  return null;
}
// Before a part that was built apart is put back: gives the step where it starts, if it does not look like the picture there. It says so once for each
// model, so carrying on means that the user has looked at it.
async function unlikeGhost(mine, scan, booklet, step, files) {
  const { set } = mine, own = scan.booklets.find((b) => b.booklet === booklet), regions = regionsOf(set, own, step), model = files.get(step - 1);
  if (!model || own.pieces.some((p) => regions.some((r) => lies(p, r)))) return null;
  const text = fs.readFileSync(model, 'utf8'), start = Number(text.match(/^0 !APART (.*)$/m)?.[1].trim().split(' ').at(-1)) + 1;
  if (!submodelsOf(set, booklet).includes(start)) return null;
  const file = path.join(dataOf(set), 'ghosts.json'), told = json(file, {}), key = `${booklet}/${start}`, stamp = stampOf(text);
  if (told[key] === stamp) return null;
  const { output } = await program(mine, ['ghost-match.js', set, booklet, String(start), String(step - 1)], 5);
  if (!/^LOOKS DIFFERENT/m.test(output)) return null;
  fs.writeFileSync(file, JSON.stringify({ ...told, [key]: stamp }, null, 1));
  return start;
}
// Whether a booklet before this one still has steps without a model.
const waitsStill = (steps, { booklet, on }) => (on ? !steps.find((s) => same(s, { booklet, step: on }))?.built : unfinishedBefore(steps, booklet));
const unfinishedBefore = (steps, booklet) => steps.slice(0, steps.findIndex((s) => s.booklet === booklet)).some((s) => !s.built);

// For the "Report a problem" button: how this step came to be as it is, and with which version.
async function keepLog(set, booklet, step, { output, errors, code }, took, model) {
  const file = logOf(set, booklet, step), { commit, changed } = await version();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${new Date().toISOString()}, ${took} s, ended with code ${code}\nVersion ${commit}${changed.length ? `, changed since: ${changed.join(', ')}` : ''}\n${/^Wrote /m.test(output) ? `Model ${stampOf(fs.readFileSync(model, 'utf8'))}` : 'No model written'}\n\n${`${output}\n${errors}`.trim().split(/\r?\n/).slice(-2000).join('\n')}\n`);
  } catch (e) { console.error(`The log of step ${step} was not saved: ${e.message}`); }
}

// The last step before this one with a piece that is marked wrong and still stands there.
async function markedWrong(set, booklet, step, files) {
  const checks = json(path.join(dataOf(set), 'checks.json'), {}), models = new Map();
  for (const [n, file] of files) if (n < step && checks[`${booklet}/${n}`]?.wrong) models.set(n, await readPlacements(file));
  const before = files.has(step - 1) && models.size ? await readPlacements(files.get(step - 1)) : null;
  if (before) models.set(step - 1, before);
  const judged = judge(checks, booklet, models, touches), last = judged.get(step - 1);
  return last?.wrong.length ? step - 1 : last?.earlier.at(-1)?.step ?? null;
}

// A piece in the step's parts box that has no LEGO ID or no LDraw part, so that placing it cannot work.
function unknownPiece(set, scan, booklet, step) {
  const data = dataOf(set), fixed = json(path.join(data, 'pieces.json'), {}), parts = { ...json(path.join(data, 'parts.json'), {}), ...fixed.parts };
  const own = scan.booklets.find((b) => b.booklet === booklet);
  const [region] = regionsOf(set, own, step);
  for (const p of own.pieces) {
    if (!lies(p, region)) continue;
    const element = fixed.elements?.[p.picture] ?? p.element;
    if (!element) return 'A piece in its parts box was not recognized. Click that piece on the page and fill in its LEGO ID.';
    if (!parts[element]?.part) return `There is no LDraw part for LEGO ID ${element}. Click that piece on the page and fill in a part, if there is one.`;
  }
  return null;
}

// Why place-step.js did not write a step, in words for someone who does not know the program.
function plainly({ output, errors, code }, step, index) {
  const refused = [...output.matchAll(/^NOT WRITTEN: (.*)$/gm)].map((m) => m[1]);
  const missed = output.match(/^Picture (\d+) adds a piece, and none was found$/m);
  if (refused.length) return (missed ? `I could not find what small picture ${numberOf(step)}.${missed[1]} adds. Place by hand can do just that picture. ` : '') + refused.map((r) => (r.includes('does not match') ? 'I found a place for the new pieces, but it does not look enough like the picture.'
    : r.includes('arrows do not end') ? 'A piece is drawn lifted off the model, and I cannot find the place its arrows point to.'
    : r.includes('rival') ? 'Two places for the new pieces fit the picture about equally well, and I cannot tell which is right.'
      : /this picture does not show/.test(r) ? `S${stepName(step - 1).slice(1)} looks wrong: this picture does not show ${r.match(/show (\S+)/)[1]} where that step has it. Look at that step first.` : r)).join(' ');
  const [, type, text] = errors.match(/^(?:Uncaught )?(\w*Error)(?: \[\w+\])?: (.*)$/m) ?? [];
  if (type !== 'Error') return `The program broke down on this step${text ? ` (${text})` : ` (it ended with code ${code})`}. That is a fault in the program, not in the booklet.`;
  if (/no new pieces, and no model waits/.test(text)) return index > 0 ? 'It adds no pieces. It probably joins this booklet\'s model to that of the booklets before it, and I could not tell how.' : 'It adds no pieces, and I do not know what it changes. If its red arrows show a part that moves: so far I can only turn parts that are on hinge bricks.';
  const many = text.match(/^Step \d+ has (\d+) new pieces/);
  if (many) return many[1] === '0' ? 'I found no new pieces for it on the page.' : `It starts with ${many[1]} pieces at once, and I can only start from one or two.`;
  if (/No red line/.test(text)) return 'I cannot see which pieces are new in this picture: there is no red line around them.';
  const small = [...output.matchAll(/^Picture (\d+) adds a piece, and none was found$/gm)].at(-1);
  if (small) return `I could not find what small picture ${numberOf(step)}.${small[1]} adds. Place by hand can do just that picture.`;
  return `I could not work it out: ${text.replace(/\.$/, '').replace(/^Step \d+/, `S${stepName(step).slice(1)}`)}.`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [set, ...flags] = process.argv.slice(2), minutes = flags.includes('--minutes') ? Number(flags[flags.indexOf('--minutes') + 1]) : LIMIT;
  if (!/^\w+$/.test(set ?? '') || !(minutes > 0)) { console.error('Usage: node build-set.js <set> [--minutes <limit per step>]'); process.exit(1); }
  process.on('SIGINT', () => { try { stopBuild(set); } catch { process.exit(1); } });
  const { stops } = await startBuild(set, { minutes, tell: console.log }), { built, total } = await buildStatus(set);
  for (const s of stops) console.log(`Stopped${s.step ? ` at ${stepName(s.step)} of ${s.booklet}` : ''}: ${s.reason}`);
  console.log(`${stops.length ? '' : 'Done. '}${built} of ${total} steps have a model.`);
  process.exitCode = stops.length ? 2 : 0;
}
