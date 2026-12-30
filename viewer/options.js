// The options of a step: the likely places that place-step.js found for its new pieces, best first, for choosing one in the viewer.
// They are in ../data/<set>/places/, and only count while the step before is still the model they were found on.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockAhead, pastPending } from './ahead.js';
import { handOptions, saveByHand } from './by-hand.js';
import { bookletsOf } from './booklets.js';
import { compare, readPlacements, stepFiles } from './placements.js';
import { buildOf, isFirst, smallName } from './public/step-name.js';
import { stampOf } from './report.js';
import { shownOf, smallLists } from './step-list.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const known = new Map(); // file -> { modified, value }, as this is asked every two seconds
function cached(file, read) {
  const { mtimeMs } = fs.statSync(file), had = known.get(file);
  if (had?.modified === mtimeMs) return had.value;
  const value = read(fs.readFileSync(file, 'utf8'));
  known.set(file, { modified: mtimeMs, value });
  return value;
}
const namesIn = (folder) => { try { return fs.readdirSync(folder); } catch { return []; } };

// What the step tree needs besides the checks: { booklet: { step: { options, key, pictures: [state], names: [{ name, sticker, small }] } } }, only for steps that have any of it.
// "small" is the number that "Place by hand" knows a small picture by, or null when it was not made yet.
// "options" is how many there are, "key" changes when they do, and "pictures" are the small pictures of the step (12.1, 12.2).
export async function outlook(set) {
  const data = path.join(ROOT, 'data', set), places = namesIn(path.join(data, 'places')), small = namesIn(path.join(data, 'substeps')), printed = smallLists(set) ?? {}, answer = {};
  for (const booklet of bookletsOf(ROOT, set).map((b) => path.basename(b))) {
    const name = path.basename(booklet, '.pdf'), files = await stepFiles(path.join(ROOT, 'models', set, name)), own = answer[booklet] = {};
    const stepOf = (file) => (file.startsWith(`${name}-step-`) && file.endsWith('.json') ? Number(file.slice(name.length + 6, -5)) : NaN);
    for (const file of places) {
      const step = stepOf(file);
      if (!Number.isInteger(step)) continue;
      try {
        const full = path.join(data, 'places', file), found = cached(full, (text) => { const { before, places: list } = JSON.parse(text); return { before, count: list?.length ?? 0 }; });
        const prior = !isFirst(step) && files.get(step - 1);
        if (found.count && found.before === (prior ? cached(prior, stampOf) : null)) (own[step] ??= {}).options = found.count, own[step].key = `${found.before}/${fs.statSync(full).mtimeMs}`;
      } catch { /* it is being written just now */ }
    }
    for (const file of small) {
      const step = stepOf(file);
      if (!Number.isInteger(step)) continue;
      try {
        const pictures = cached(path.join(data, 'substeps', file), (text) => JSON.parse(text).pictures ?? []);
        const rows = pictures.length ? shownOf(set, booklet, step, pictures) : [];
        if (rows.length) Object.assign(own[step] ??= {}, { pictures: rows.map(({ at }) => { const p = pictures[at]; return !p ? 'printed' : p.by === 'hand' ? 'hand' : p.pieces && !p.nothing ? 'built' : 'missed'; }), names: rows.map(({ at, ...o }) => ({ ...o, small: at === null ? null : at + 1 })) });
      } catch { /* the same */ }
    }
    // Those that were not built yet are known from the page.
    for (const [step, list] of Object.entries(printed[booklet] ?? {})) if (!own[step]?.pictures) Object.assign(own[step] ??= {}, { pictures: list.map(() => 'printed'), names: list.map((o) => ({ name: smallName(Number(step), o.n), sticker: o.sticker ?? null, small: null })) });
    for (const [step, s] of Object.entries(await pastPending(set, booklet, files))) if (!own[step]?.options) own[step] = { ...own[step], options: s.options.length, key: s.key, ahead: s.state, first: s.first };
  }
  return answer;
}
// A step past a pending one, that has no model to stand on yet.
const aheadAt = async ({ set, booklet, step }) => { const files = await stepFiles(folder(set, booklet)); return files.has(step - 1) ? null : (await pastPending(set, booklet, files))[step] ?? null; };

// One model that holds the step before and the pieces of every option after it, so that the page can show one or another at once.
// pack(text) gives a model with its parts in one text, nameOf(line) a piece's name.
export async function optionsView({ set, booklet, step }, pack, nameOf) {
  const line = (p) => `${p.colour} ${p.at.join(' ')} ${p.part}.dat`, far = await aheadAt({ set, booklet, step });
  const { base, options, printed, now } = far ? { base: [...await readPlacements(far.before), ...far.rows], options: far.options.map((pieces) => ({ pieces })), printed: far.printed, now: null } : await handOptions({ set, booklet, step }), rows = [...base], starts = [];
  for (const o of options) { starts.push([rows.length, o.pieces.length]); rows.push(...o.pieces.map(line)); }
  const current = now ? options.findIndex((o) => { const d = compare(now, [...base, ...o.pieces.map(line)]); return !d.gone.length && !d.fresh.length; }) : far?.locked ? options.findIndex((o) => { const d = compare(far.locked.map(line), o.pieces.map(line)); return !d.gone.length && !d.fresh.length; }) : -1;
  return { ...await pack([printed, ...rows.map((r) => `1 ${r}`)].join('\n')), pieces: await Promise.all(rows.map(async (piece) => ({ piece, name: await nameOf(piece) }))), base: base.length, options: starts, current, ahead: far?.state ?? null };
}

// Writes the option that was chosen. "undo" is then what takeOption needs to take it back: only for a step that had no model.
export async function saveOption({ set, booklet, step, n, key }) {
  const far = await aheadAt({ set, booklet, step });
  if (far) {
    if (key !== far.key || !far.options[n]) throw bad('The options have just changed. Look at them again first');
    lockAhead(far.file, step, far.options[n]);
    return { step, ahead: far.first, changed: [], stale: [], undo: 'ahead' };
  }
  const mine = await handOptions({ set, booklet, step }), chosen = mine.options[n];
  if (!chosen || key !== (await outlook(set))[booklet]?.[step]?.key) throw bad('The options have just changed. Look at them again first');
  const all = [...mine.base, ...chosen.pieces.map((p) => `${p.colour} ${p.at.join(' ')} ${p.part}.dat`)];
  if (mine.now) { const d = compare(mine.now, all); if (!d.gone.length && !d.fresh.length) return { step, changed: [], stale: [], viewed: true, undo: null }; } // it is what stands there
  const done = await saveByHand({ set, booklet, step, stamp: mine.stamp, places: chosen.places, ...(chosen.alone && { alone: true }) });
  return { ...done, undo: mine.now ? null : stampOf(await fsp.readFile(await fileOf(set, booklet, step), 'utf8')) };
}
const folder = (set, booklet) => path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'));
async function fileOf(set, booklet, step) { return (await stepFiles(folder(set, booklet))).get(step) ?? null; }
export async function unlockAhead(body) {
  const far = await aheadAt(body);
  if (!far?.locked) throw bad('it is not locked in any more');
  lockAhead(far.file, body.step, null);
}
// The model of a step as it was just locked in, if nothing has changed since and no later step stands on it.
export async function canTakeBack({ set, booklet, step, undo }) {
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/i.test(booklet ?? '') || !Number.isInteger(step)) throw bad('Unknown step');
  const files = await stepFiles(folder(set, booklet)), file = files.get(step);
  if (!file || typeof undo !== 'string' || stampOf(await fsp.readFile(file, 'utf8')) !== undo) throw bad('that step has changed since');
  if ([...files.keys()].some((s) => s > step && buildOf(s) === buildOf(step))) throw bad('a later step stands on it already');
  return file;
}
export const placementsNow = async (set, booklet, step) => readPlacements(await fileOf(set, booklet, step));
