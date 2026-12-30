// The forward pass past a step that stays pending: the steps after it are looked at with its pieces left out, so nothing stands on a guess.
// A later step is clear when it has a sure answer without them, and that answer explains its page where the next best differs. Its pieces are then there
// for the steps after it. Any other step is pending as well, and is left out too. Two of those in a row, and too much is missing to go on.
// Nothing goes into the models: ../data/<set>/ahead/<booklet>-step-<n>.json lists what was found, and the build places those steps again as usual once the
// pending step is there. The later steps can be opened in the viewer, and an option of one can be locked in there: that is kept in the same file, counts here
// from then on, and is what the build writes when it gets to that step. node ahead.js <set> <booklet.pdf> <pending step> [--most <n>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handCheck } from './by-hand.js';
import { readPlacements, stepFiles } from './placements.js';
import { buildOf, isFirst } from './public/step-name.js';
import { stampOf } from './report.js';
import { place, rowOf, saveAs, seenFrom } from './settle.js';
import { submodelsOf } from './submodels.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const MOST = 8, MISSING = 2; // steps to look at, and pending ones in a row to end at
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
export const aheadOf = (set, booklet, step) => path.join(ROOT, 'data', set, 'ahead', `${path.basename(booklet, '.pdf')}-step-${String(step).padStart(3, '0')}.json`);
const folderOf = (set, booklet) => path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'));
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(value)); fs.renameSync(file + '.tmp', file); };
const valid = (saved, prior) => (saved && prior && saved.before === stampOf(fs.readFileSync(prior, 'utf8')) ? saved : null); // as long as the model before the pending step is the same
// What was found after this pending step. Nothing when a step was locked in since, as those after it can then be found anew.
export function knownAhead(set, booklet, step, prior) {
  const saved = valid(json(aheadOf(set, booklet, step)), prior);
  return saved && !saved.again ? saved.steps : null;
}
// All that was found past the pending steps of a booklet that still have no model: { step: { first, key, state, options, printed, rows } }.
export async function pastPending(set, booklet, files = null) {
  files ??= await stepFiles(folderOf(set, booklet));
  const answer = {}, folder = path.join(ROOT, 'data', set, 'ahead'), start = `${path.basename(booklet, '.pdf')}-step-`;
  for (const f of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
    const first = f.startsWith(start) && f.endsWith('.json') ? Number(f.slice(start.length, -5)) : NaN;
    if (!Number.isInteger(first) || files.has(first)) continue;
    const saved = valid(json(path.join(folder, f)), files.get(first - 1)), under = [];
    for (const s of saved?.steps ?? []) {
      const own = saved.locked?.[s.step], options = own && !s.options?.length ? [own] : s.clear ? [s.pieces] : s.options ?? [];
      if (!files.has(s.step) && options.length) answer[s.step] = { first, file: path.join(folder, f), key: `ahead/${first}/${saved.at}/${s.step}`, state: own ? 'locked' : s.clear ? 'clear' : 'pending', options, locked: own ?? null, printed: s.printed, before: files.get(first - 1), rows: [...under] };
      if (own || s.clear) under.push(...(own ?? s.pieces).map(rowOf));
    }
  }
  return answer;
}
// Keeps the option that was chosen for a step past a pending one, or with null takes that back.
export function lockAhead(file, step, pieces) {
  const saved = json(file), locked = { ...saved.locked };
  if (pieces) locked[step] = pieces; else delete locked[step];
  write(file, { ...saved, locked, again: true, at: Date.now() });
}
// Writes the step as it was locked in before the build got to it. Gives false if there is no such step, or if it does not go on the model that is there now.
export async function writeLocked(set, booklet, step) {
  const files = await stepFiles(folderOf(set, booklet)), folder = path.join(ROOT, 'data', set, 'ahead'), start = `${path.basename(booklet, '.pdf')}-step-`;
  if (files.has(step) || !files.has(step - 1)) return false;
  for (const f of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
    const first = f.startsWith(start) && f.endsWith('.json') ? Number(f.slice(start.length, -5)) : NaN, saved = first < step ? valid(json(path.join(folder, f)), files.get(first - 1)) : null, pieces = saved?.locked?.[step];
    if (!pieces) continue;
    const there = (await readPlacements(files.get(step - 1))).map((r) => { const w = r.split(' '); return { part: w[13].replace(/\.dat$/, ''), colour: Number(w[0]), at: w.slice(1, 13).map(Number) }; });
    if (handCheck({ mine: pieces, others: there })) return false;
    return saveAs(set, booklet, step, [pieces], 'Placed by hand in the viewer');
  }
  return false;
}

export async function goAhead(set, booklet, step, { most = MOST, minutes = 5, tell = () => {} } = {}) {
  const scan = json(path.join(ROOT, 'data', set, 'scan.json'))?.booklets.find((b) => b.booklet === booklet), files = await stepFiles(path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'))), prior = files.get(step - 1);
  const follows = (n) => scan?.steps.some((s) => s.step === n) && buildOf(n) === buildOf(step) && !submodelsOf(set, booklet).includes(n), name = (n) => `step-${String(n).padStart(3, '0')}.ldr`;
  if (isFirst(step) || !prior || files.has(step) || !follows(step)) return [];
  const file = aheadOf(set, booklet, step), locked = valid(json(file), prior)?.locked ?? {}, text = fs.readFileSync(prior, 'utf8'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ahead-')), found = [];
  try {
    let head = text.split(/\r?\n/).filter((l) => /^0 !(PRINTED|APART|STICKERS) /.test(l)), missing = 1;
    const rows = await readPlacements(prior, text), draft = (n) => fs.writeFileSync(path.join(temp, name(n)), [`0 Step ${n} of ${booklet}`, `0 Name: ${name(n)}`, ...head, ...rows.flatMap((r) => [`1 ${r}`, '0 STEP']), ''].join('\n'));
    draft(step);
    for (let n = step + 1; follows(n) && !files.has(n) && found.length < most && missing < MISSING + 1; n++) {
      const out = path.join(temp, `answer-${n}.json`);
      await place([set, booklet, String(n), '--on', temp, '--answer', out], minutes);
      const a = json(out), clear = !!a?.done && !a.refused && !a.alone && a.places[0]?.length > 0 && (!a.duel || a.duel.mine > 0.5 && a.duel.mine > a.duel.theirs);
      if (a?.alone) break; // a part of its own begins here, and the build does that by itself
      const own = locked[n], most = Math.max(0, ...(a?.places ?? []).map((p) => p.length)), told = new Set(), options = (a?.places ?? []).filter((p) => { const k = p.map(rowOf).sort().join('|'); return p.length === most && !told.has(k) && told.add(k); }); // one that leaves out a piece is no answer
      found.push({ step: n, clear, printed: seenFrom(head, a?.seen).find((l) => l.startsWith('0 !PRINTED ')) ?? '', ...(clear ? { pieces: a.places[0] } : { options: options.slice(0, 8) }) });
      tell(`Step ${n}: ${own ? 'locked in' : clear ? 'clear' : 'pending'}`);
      missing = clear || own ? 0 : missing + 1;
      if (clear || own) { rows.push(...(own ?? a.places[0]).map(rowOf)); head = seenFrom(head, a?.seen); }
      draft(n);
    }
    write(file, { before: stampOf(text), at: Date.now(), locked, steps: found });
    return found;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [set, booklet, step, ...flags] = process.argv.slice(2);
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/.test(booklet ?? '') || !(Number(step) > 0)) { console.error('Usage: node ahead.js <set> <booklet.pdf> <step> [--most <n>]'); process.exit(1); }
  const found = await goAhead(set, booklet, Number(step), { most: Number(flags[flags.indexOf('--most') + 1]) || MOST, tell: console.log });
  console.log(`${found.filter((s) => s.clear).length} of the ${found.length} steps looked at after step ${step} are clear without it`);
}
