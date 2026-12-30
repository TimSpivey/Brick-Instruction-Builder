// The forward pass past a step that stays pending: the steps after it are looked at with its pieces left out, so nothing stands on a guess.
// A later step is clear when it has a sure answer without them, and that answer explains its page where the next best differs. Its pieces are then there
// for the steps after it. Any other step is pending as well, and is left out too. Two of those in a row, and too much is missing to go on.
// Nothing goes into the models: ../data/<set>/ahead/<booklet>-step-<n>.json lists what was found, and the build places those steps again as usual once the
// pending step is there. The later steps can be opened in the viewer, and an option of one can be locked in there: that is kept in the same file, counts here
// from then on, and is what the build writes when it gets to that step. node ahead.js <set> <booklet.pdf> <pending step> [--most <n>] [--settle]
// --settle: uses what was locked in after the pending step to settle that step itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handCheck, placesOf } from './by-hand.js';
import { readPlacements, stepFiles } from './placements.js';
import { buildOf, isFirst } from './public/step-name.js';
import { stampOf } from './report.js';
import { place, rowOf, saveAs, seenFrom } from './settle.js';
import { submodelsOf } from './submodels.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const MOST = 8, MISSING = 2; // steps to look at, and pending ones in a row to end at
const LEAD = 2500; // pixels: wrong ones led by up to 2000 when the right place was not the best one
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

// Whether a later step was locked in that was not used yet to settle the pending one before it.
export function canSettle(set, booklet, step, prior) {
  const saved = valid(json(aheadOf(set, booklet, step)), prior);
  return !!saved && Object.keys(saved.locked ?? {}).length > 0 && saved.judged !== saved.at;
}
// The backward pass from a step that the user locked in: its pieces are certain. So an option of the pending step that goes into them is out, and the others
// are laid over the pages together with them. The best one has to lead by far, as the right place can be missing from the list. The steps in between that are clear help as well.
export async function settleFromLocked(set, booklet, step, { minutes = 15, tell = () => {} } = {}) {
  const files = await stepFiles(folderOf(set, booklet)), prior = files.get(step - 1), file = aheadOf(set, booklet, step);
  if (files.has(step) || !prior || !canSettle(set, booklet, step, prior)) return { settled: false, why: 'nothing was locked in after it' };
  const saved = json(file), last = Math.max(...Object.keys(saved.locked).map(Number)), known = saved.steps.map((s) => ({ step: s.step, pieces: saved.locked[s.step] ?? (s.clear ? s.pieces : null) })).filter((s) => s.pieces && s.step <= last);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'anchor-')), text = fs.readFileSync(prior, 'utf8');
  try {
    const first = path.join(temp, 'first.json');
    await place([set, booklet, String(step), '--many', '--answer', first], minutes);
    const a = json(first), told = new Set(), options = (a?.places ?? []).filter((p) => { const k = p.map(rowOf).sort().join('|'); return p.length && !told.has(k) && told.add(k); });
    if (!a?.done || a.alone || !options.length) return { settled: false, why: 'no likely places' };
    const base = await readPlacements(prior, text), head = seenFrom(text.split(/\r?\n/).filter((l) => /^0 !(PRINTED|APART|STICKERS) /.test(l)), a.seen), name = `step-${String(step).padStart(3, '0')}.ldr`;
    fs.writeFileSync(path.join(temp, name), [`0 Step ${step} of ${booklet}`, `0 Name: ${name}`, ...head, ...base.flatMap((r) => [`1 ${r}`, '0 STEP']), ''].join('\n'));
    const free = options.map((o, i) => i).filter((i) => !known.some((s) => handCheck({ mine: options[i], others: s.pieces })));
    tell(`${options.length} likely places, ${options.length - free.length} of them in the way of a later step`);
    const pages = await Promise.all([{ step }, ...known.slice(-3)].map(async (s) => {
      const out = path.join(temp, `rank-${s.step}.json`), more = known.filter((k) => k.step <= s.step).flatMap((k) => k.pieces);
      fs.writeFileSync(out, JSON.stringify({ count: base.length, options: [...options.map((o) => [...o, ...more]), more] })); // the last one: without the step's own pieces
      await place([set, booklet, String(s.step), '--dry', '--on', temp, '--base', String(step), '--rank', out], minutes);
      return json(`${out}.out`)?.ranks;
    }));
    const useful = pages.filter(Boolean), gain = (i) => useful.reduce((sum, p) => sum + p[i] - p[options.length], 0), order = free.sort((x, y) => gain(y) - gain(x)), [best, next] = order;
    const lead = best === undefined ? 0 : gain(best) - Math.max(0, next === undefined ? 0 : gain(next));
    const why = best === undefined ? 'every likely place is in the way of a later step' : !pages.slice(1).some(Boolean) ? 'the later pages could not be read' : lead < LEAD ? 'no option leads by far' : null;
    write(file, { ...saved, judged: saved.at });
    if (!order.length) return { settled: false, why };
    if (!why) { if (await saveAs(set, booklet, step, order.slice(0, 8).map((i) => options[i]), 'Settled by a later step that was locked in')) return { settled: true, lead }; return { settled: false, why: 'the answer does not use all pieces' }; }
    const list = placesOf(set, booklet, step);
    fs.writeFileSync(list, JSON.stringify({ ...json(list), before: stampOf(text), places: order.slice(0, 8).map((i) => ({ pieces: options[i] })) })); // only what is still possible, the best first
    return { settled: false, why, lead };
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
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
  if (flags.includes('--settle')) {
    const r = await settleFromLocked(set, booklet, Number(step), { tell: console.log });
    console.log(r.settled ? `Step ${step} is settled by what was locked in after it` : `Step ${step} stays pending: ${r.why}`);
    process.exit(0);
  }
  const found = await goAhead(set, booklet, Number(step), { most: Number(flags[flags.indexOf('--most') + 1]) || MOST, tell: console.log });
  console.log(`${found.filter((s) => s.clear).length} of the ${found.length} steps looked at after step ${step} are clear without it`);
}
