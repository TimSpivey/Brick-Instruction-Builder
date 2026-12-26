// Builds a set step by step without anyone looking on: runs place-step.js for every step that has no model yet, booklet by booklet.
// It stops at the first step that is refused, fails or takes too long, because every later step stands on it.
// A step that has a model is never touched, so building carries on where it stopped, also after a model was put in by hand.
// The viewer's "Build this set" button uses this, and it works by itself as well: node build-set.js <set> [--minutes <limit per step>]
// ../data/<set>/build-logs/ keeps what was printed for each step. ../data/<set>/build.json keeps how the last run went: the time per step, and why it stopped, with the last lines of its output.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { logOf, stampOf, version } from './report.js';
import { judge, readPlacements, stepFiles } from './placements.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const LIMIT = 15;     // minutes a step may take
const ALIVE = 30_000; // a run touches its file every few seconds, so one that is older than this was cut off
const json = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; } };
const dataOf = (set) => path.join(ROOT, 'data', set);
const noteOf = (set) => path.join(dataOf(set), 'build.json');
const modelsOf = (set, booklet) => path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'));
const seconds = (since) => Math.round((Date.now() - since) / 1000);
const pdfs = (set) => { try { return fs.readdirSync(path.join(ROOT, 'booklets', set)).filter((f) => /\.pdf$/i.test(f)).sort(); } catch { return []; } };

let job = null; // the run of this process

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
  if (own.booklet !== booklet || step !== own.steps.at(-1).step || !before) return false;
  const regions = regionsOf(set, own, step);
  return !own.pieces.some((p) => regions.some((r) => lies(p, r))) && !/^0 !APART /m.test(fs.readFileSync(before, 'utf8')); // !APART: another model still waits to be joined
}
const regionsOf = (set, own, step) => json(path.join(dataOf(set), 'step-rectangles.json'), {})[`${own.booklet}/${step}`]?.regions ?? own.steps.find((s) => s.step === step).regions;
function lies(piece, { page, rect: [l, t, r, b] }) {
  const x = (piece.rect[0] + piece.rect[2]) / 2, y = (piece.rect[1] + piece.rect[3]) / 2;
  return piece.page === page && x > l && x < r && y > t && y < b;
}

// How the building of a set stands, for the viewer.
export async function buildStatus(set) {
  const mine = job?.set === set ? job : null, file = noteOf(set), note = mine ? mine.note : json(file, {});
  const steps = await plan(set), next = steps.find((s) => !s.built) ?? null;
  const elsewhere = !mine && !!note.now && Date.now() - fs.statSync(file).mtimeMs < ALIVE;
  let stopped = note.stopped ?? null;
  if (!mine && note.now && !elsewhere) stopped = { ...note.now, kind: 'cut off', reason: 'The build was cut off, because the viewer was closed or restarted.' };
  // The reason no longer holds once that step has a model.
  if (stopped?.step && steps.find((s) => s.booklet === stopped.booklet && s.step === stopped.step)?.built) stopped = null;
  return {
    running: !!mine || elsewhere, stopping: !!mine?.stopping, busy: job && !mine ? job.set : null,
    now: mine || elsewhere ? { ...note.now, seconds: seconds(note.now?.since ?? Date.now()) } : null,
    last: note.steps?.at(-1) ?? null, stopped: stopped && { ...stopped, output: undefined }, next,
    built: steps.filter((s) => s.built).length, total: steps.length, booklets: new Set(steps.map((s) => s.booklet)).size, scanned: steps.length > 0,
    finished: steps.find((s) => s.finished) ?? null,
  };
}

export function startBuild(set, { minutes = LIMIT, tell = () => {} } = {}) {
  if (job) throw new Error(job.set === set ? 'This set is being built already' : `Set ${job.set} is being built. Stop that first`);
  const old = json(noteOf(set), {});
  if (old.now && Date.now() - fs.statSync(noteOf(set)).mtimeMs < ALIVE) throw new Error('This set was being built a moment ago by another program. Try again in half a minute');
  const mine = job = { set, minutes, tell, child: null, stopping: false, note: { started: new Date().toISOString(), now: { since: Date.now() }, steps: [] } };
  const beat = setInterval(() => fs.utimes(noteOf(set), new Date(), new Date(), () => {}), 5000);
  mine.done = run(mine).catch((e) => { console.error(e); return { kind: 'error', reason: `The builder itself went wrong: ${e.message}` }; }).then((end) => {
    clearInterval(beat);
    job = null;
    mine.note = { ...mine.note, now: undefined, stopped: end && { ...mine.note.now, since: undefined, ...end } };
    save(mine);
    return mine.note;
  });
  return mine.done;
}
export function stopBuild(set) {
  if (job?.set !== set) throw new Error('This set is not being built by this viewer');
  job.stopping = true;
  end(job.child);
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
    const child = mine.child = spawn(process.execPath, args, { cwd: HERE, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = '', late = false;
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it is over already */ }
    const timer = setTimeout(() => { late = true; end(child); }, minutes * 60_000);
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { errors += d; });
    child.on('error', (e) => { errors += `Error: ${e.message}`; });
    child.on('close', (code) => { clearTimeout(timer); mine.child = null; done({ code, output, errors, late }); });
    if (mine.stopping) end(child);
  });
}

async function run(mine) {
  const { set } = mine, data = dataOf(set);
  const at = (now) => { mine.note.now = { ...now, since: Date.now() }; save(mine); };
  const halt = (kind, reason, result) => ({ kind, reason, ...(result && { output: `${result.output}\n${result.errors}`.trim().split(/\r?\n/).slice(-40) }) });
  const user = () => halt('stopped', 'You stopped the build.');

  // ---- What has to be there first ----
  if (!fs.existsSync(path.join(ROOT, 'ldraw', 'parts'))) return halt('missing', 'The LDraw parts library is not on this PC. Run get-downloads.cmd first.');
  if (!pdfs(set).length) return halt('missing', `There is no booklet in booklets\\${set}.`);
  const scan = path.join(data, 'scan.json'), parts = path.join(data, 'parts.json');
  if (!fs.existsSync(scan) || !fs.existsSync(parts)) {
    if (!['elements', 'colors'].every((f) => fs.existsSync(path.join(ROOT, 'data', 'rebrickable', `${f}.csv.gz`)))) return halt('missing', 'The Rebrickable tables that link LEGO IDs to parts are not on this PC. Run get-downloads.cmd first.');
    const reading = !fs.existsSync(scan);
    at({ doing: reading ? 'Reading the booklets' : 'Looking up the parts' });
    mine.tell(mine.note.now.doing);
    const result = await program(mine, reading ? ['scan.js', set] : ['identify.js', set], 30);
    if (mine.stopping) return user();
    if (result.late || result.code) return halt('error', reading ? 'The booklets could not be read.' : 'The parts could not be looked up.', result);
  }
  const found = json(scan, null);
  if (!found.booklets.some((b) => b.steps.some((s) => Number.isInteger(s.step)))) return halt('missing', 'No numbered steps were found in this set\'s booklets.');
  if (!found.inventory.length) return halt('missing', 'No parts list was found at the back of the booklets, so the pieces have no LEGO IDs. A booklet may be missing.');

  // These pictures are not in the repository, as they are cut from the booklets.
  const pictures = path.join(data, 'pieces');
  if (!found.inventory.some((p) => fs.existsSync(path.join(pictures, p.picture)))) return halt('missing', `The pictures of the pieces are not on this PC. Run "node scan.js ${set}" in the viewer folder first.`);

  // ---- The steps ----
  for (const { booklet, step } of await plan(set)) {
    if (mine.stopping) return user();
    const files = await stepFiles(modelsOf(set, booklet)); // looked at again, as it can be put in while this runs
    if (files.has(step) || onlyShows(set, found, booklet, step, files)) continue;
    at({ booklet, step });
    const marked = await markedWrong(set, booklet, step, files);
    if (marked) return halt('marked', `You marked a piece in step ${marked} as wrong, and this step would be built on top of it.`);
    const unknown = unknownPiece(set, found, booklet, step);
    if (unknown) return halt('part', unknown);
    const result = await program(mine, ['place-step.js', set, booklet, String(step)], mine.minutes);
    const file = path.join(modelsOf(set, booklet), `step-${String(step).padStart(3, '0')}.ldr`), took = seconds(mine.note.now.since);
    await keepLog(set, booklet, step, result, took, file);
    // Ended in the middle of writing: half a model is worse than none. Only a file this run began can be cut short.
    if ((result.late || mine.stopping) && !/^Wrote /m.test(result.output) && fs.existsSync(file) && fs.statSync(file).birthtimeMs >= mine.note.now.since && !fs.readFileSync(file, 'utf8').endsWith('\n')) fs.unlinkSync(file);
    if (fs.existsSync(file)) {
      mine.note.steps.push({ booklet, step, seconds: took, ...(/^Wrote /m.test(result.output) ? {} : { elsewhere: true }) });
      mine.tell(`Step ${step} of ${booklet}: ${took} s`);
      continue;
    }
    if (mine.stopping) return user();
    if (result.late) return halt('late', `It was not done after ${mine.minutes} minutes, so I ended it.`, result);
    return halt(result.code === 2 ? 'unsure' : 'failed', plainly(result, step, found.booklets.findIndex((b) => b.booklet === booklet)), result);
  }
  return null;
}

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
  const judged = judge(checks, booklet, models), last = judged.get(step - 1);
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
  if (refused.length) return refused.map((r) => (r.includes('does not match') ? 'I found a place for the new pieces, but it does not look enough like the picture.'
    : r.includes('arrows do not end') ? 'A piece is drawn lifted off the model, and I cannot find the place its arrows point to.'
    : r.includes('rival') ? 'Two places for the new pieces fit the picture about equally well, and I cannot tell which is right.'
      : /this picture does not show/.test(r) ? `Step ${step - 1} looks wrong: this picture does not show ${r.match(/show (\S+)/)[1]} where that step has it. Look at step ${step - 1} first.` : r)).join(' ');
  const [, type, text] = errors.match(/^(?:Uncaught )?(\w*Error)(?: \[\w+\])?: (.*)$/m) ?? [];
  if (type !== 'Error') return `The program broke down on this step${text ? ` (${text})` : ` (it ended with code ${code})`}. That is a fault in the program, not in the booklet.`;
  if (/no new pieces, and no model waits/.test(text)) return index > 0 ? 'It adds no pieces. It probably joins this booklet\'s model to that of the booklets before it, which this button cannot do yet.' : 'It adds no pieces, and I do not know what it changes.';
  const many = text.match(/^Step 1 has (\d+) new pieces/);
  if (many) return many[1] === '0' ? 'I found no new pieces for it on the page. This booklet may be laid out in a way I cannot read yet.' : `It starts with ${many[1]} pieces at once, and I can only start from one or two.`;
  if (/No red line/.test(text)) return 'I cannot see which pieces are new in this picture: there is no red line around them.';
  return `I could not work it out: ${text.replace(/\.$/, '')}.`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [set, ...flags] = process.argv.slice(2), minutes = flags.includes('--minutes') ? Number(flags[flags.indexOf('--minutes') + 1]) : LIMIT;
  if (!/^\w+$/.test(set ?? '') || !(minutes > 0)) { console.error('Usage: node build-set.js <set> [--minutes <limit per step>]'); process.exit(1); }
  process.on('SIGINT', () => { try { stopBuild(set); } catch { process.exit(1); } });
  const { stopped } = await startBuild(set, { minutes, tell: console.log }), { built, total } = await buildStatus(set);
  console.log(stopped ? `Stopped${stopped.step ? ` at step ${stopped.step} of ${stopped.booklet}` : ''}: ${stopped.reason}` : 'Done.', `${built} of ${total} steps have a model.`);
  process.exitCode = stopped ? 2 : 0;
}
