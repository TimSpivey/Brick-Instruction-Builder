// The steps list: what was found on every page of the booklets, for the user to go through and put right.
// ../data/<set>/step-checks.json: { "<booklet>/<page>": { state, note, seen, at } }. "seen" is what was shown, so a mark lapses once that changes.
// ../data/<set>/step-fixes.json: { "<booklet>": { removed: [{ step, page }], added: [{ step, regions, from }], small: { "<step>": [{ n, page, rect, box, whole }] } } }.
// "n" is the printed number of a small picture, or a letter for a box without one, which is one small picture as a whole.
// The corrected steps are written to scan.json, where every other program reads them; "found" there keeps what the program found itself.
// Frames that were moved stay in step-rectangles.json. "small" are the corrected small pictures of a step, all of them, which place-step.js uses.
// A step that something was saved for (a model, a check, pieces placed by hand) is never taken out or given another number.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pagesOf } from './find-substeps.js';
import { buildOf, numberOf, smallName, stepName } from './public/step-name.js';
import { readSubsteps } from './substeps.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const files = new Map(); // file -> { stamp, value }
function json(file, fallback) {
  try {
    const { mtimeMs, size } = fs.statSync(file), stamp = `${mtimeMs} ${size}`, had = files.get(file);
    if (had?.stamp === stamp) return had.value;
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    files.set(file, { stamp, value });
    return value;
  } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
const dataOf = (set) => path.join(ROOT, 'data', set);
const fixesOf = (set) => json(path.join(dataOf(set), 'step-fixes.json'), {});

// The steps as found, with the corrections put in. Used by scan.js as well, when the booklets are read again.
export function applyFixes(found, fix) {
  const steps = found.filter((s) => !fix?.removed?.some((r) => r.step === s.step && r.page === s.regions[0].page));
  for (const { step, regions } of fix?.added ?? []) {
    if (steps.some((s) => s.step === step)) continue; // it is found by itself now
    const at = steps.findIndex((s) => Number.isInteger(s.step) && s.step > step);
    steps.splice(at < 0 ? steps.length : at, 0, { step, regions });
  }
  return steps;
}
export function putSteps(booklet, found, fix) {
  delete booklet.found;
  booklet.steps = applyFixes(found, fix);
  if (fix?.removed?.length || fix?.added?.length) booklet.found = found;
}

// ---- What is on the pages ----
const within = ([l, t, r, b], x, y) => x > l && x < r && y > t && y < b, centre = (r) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
// The small pictures of a step, in order: corrected, or found beside their numbers.
// pieces: those of the booklet, as a box that holds some of them is a parts box.
function smallOf(fix, pages, step, regions, pieces) {
  const boxes = regions.flatMap(({ page, rect }) => (pages?.[page - 1]?.boxes ?? []).filter((o) => within(rect, ...centre(o.box)) && !pieces.some((p) => p.page === page && within(o.box, ...centre(p.rect))))
    .sort((a, b) => (Math.abs(a.box[1] - b.box[1]) > 40 ? a.box[1] - b.box[1] : a.box[0] - b.box[0])).map((o) => ({ page, ...o }))).slice(0, 26).map((o, i) => ({ n: String.fromCharCode(97 + i), page: o.page, rect: o.rect, box: o.box }));
  const mine = fix?.small?.[step];
  if (mine) return [...mine, ...(mine.length && !mine.some((o) => o.whole || typeof o.n === 'string') ? boxes : [])].map(({ whole, ...o }) => { // corrected before boxes without a number were found
    const own = (pages?.[o.page - 1]?.signs ?? []).filter((s) => within(o.rect, ...centre(s.rect))), sticker = own.find((s) => s.sticker)?.sticker, same = pages?.[o.page - 1]?.small.find((s) => s.n === o.n && s.rect && within(o.rect, ...centre(s.rect)));
    return { ...o, ...((sticker ?? same?.sticker) && { sticker: sticker ?? same.sticker }), ...((same?.turned || own.some((s) => !s.sticker)) && { turned: true }) };
  });
  return [...regions.flatMap(({ page, rect }) => (pages?.[page - 1]?.small ?? []).filter((s) => within(rect, s.x + 2, s.y - 3)).map(({ n, rect: r, box, sticker, turned }) => ({ n, page, rect: r, box, ...(sticker && { sticker }), ...(turned && { turned }) }))), ...boxes];
}
// The small pictures that each step has on the page: { "<booklet>": { "<step>": [{ n, page, rect, box }] } }. Null as long as the pages were not read.
const counted = new Map();
export function smallLists(set) {
  const pages = pagesOf(set), scan = json(path.join(dataOf(set), 'scan.json'), null), rectangles = json(path.join(dataOf(set), 'step-rectangles.json'), {}), fixes = fixesOf(set), had = counted.get(set);
  if (!pages || !scan) return null;
  if (had && [pages, scan, rectangles, fixes].every((v, i) => v === had.from[i])) return had.value;
  const value = Object.fromEntries(scan.booklets.map((b) => [b.booklet, Object.fromEntries(b.steps.map((s) => [s.step, smallOf(fixes[b.booklet], pages[b.booklet], s.step, rectangles[`${b.booklet}/${s.step}`]?.regions ?? s.regions, b.pieces)]).filter(([, l]) => l.length > 1 || l.some((o) => typeof o.n === 'string')))]));
  counted.set(set, { from: [pages, scan, rectangles, fixes], value });
  return value;
}
// Which pictures that place-step.js made go with which box or row of small pictures on the page: [[made, printed or null]]. Each of its boxes is looked up on the page.
function matched(list, pictures) {
  const groups = [...Map.groupBy(list ?? [], (o) => (o.box ? `${o.page}/${o.box}` : 'page')).values()], made = [...Map.groupBy(pictures, (p) => p.box).values()];
  const area = ([o]) => (o.box ? (o.box[2] - o.box[0]) * (o.box[3] - o.box[1]) : Infinity), bySize = [...groups].sort((a, b) => a[0].page - b[0].page || area(b) - area(a)), alike = bySize.length === made.length && made.every((g, i) => g.length === bySize[i].length);
  return { groups, made: made.map((g, i) => {
    const { where } = g[0];
    return [g, (!where ? (alike ? bySize[i] : null) : groups.find(([o]) => (where.length === 1 ? !o.box : o.box && o.page === where[0] && within(where.slice(1), ...centre(o.box))))) ?? null];
  }) };
}
// What they are called: [{ name, sticker }].
export function namesOf(step, list, pictures) {
  const used = new Set(), names = new Map();
  for (const [g, own] of matched(list, pictures).made) {
    g.forEach((p, k) => {
      let name = !own ? smallName(step, pictures.indexOf(p) + 1) : typeof own[0].n === 'string' ? `${smallName(step, own[0].n)}${k ? ` (${k + 1})` : ''}` : smallName(step, own.length === g.length ? own[k].n : k + 1);
      for (let n = 2, plain = name; used.has(name); n++) name = `${plain}, box ${n}`; // two boxes can both start at 1
      used.add(name);
      names.set(p, { name, sticker: p.sticker ?? (own?.length === g.length && own[k].sticker || null) });
    });
  }
  return pictures.map((p) => names.get(p));
}
// The small pictures of a step for showing: those of the steps list, each with what was made of it. [{ name, sticker, at }], where "at" is its place
// among the pictures that were made, or null. What was made before and is no small picture there is left out, unless pieces were placed in it by hand.
export function shownOf(set, booklet, step, pictures) {
  const lists = smallLists(set), names = namesOf(step, lists?.[booklet]?.[step], pictures), row = (p) => ({ ...names[pictures.indexOf(p)], at: pictures.indexOf(p) });
  if (!lists) return pictures.map(row);
  const list = lists[booklet]?.[step] ?? [], { groups, made } = matched(list, pictures), mine = fixesOf(set)[booklet]?.small?.[step], byHand = (g) => g.some((p) => p.by === 'hand');
  const rows = groups.flatMap((own) => {
    const g = made.find(([, o]) => o === own)?.[0];
    if (g && (g.length === own.length || byHand(g))) return g.map(row);
    // A row that goes on on the next page, of which only this page was made (step 36 of booklet 3 of 60494).
    const here = g?.[0].where?.length === 1 && own.filter((o) => o.page === g[0].where[0]);
    if (here && here.length === g.length) return own.map((o) => ({ name: smallName(step, o.n), sticker: o.sticker ?? null, at: here.includes(o) ? pictures.indexOf(g[here.indexOf(o)]) : null }));
    if (g && typeof own[0].n === 'string') return [{ ...row(g.at(-1)), name: smallName(step, own[0].n) }]; // a box with a letter is one small picture
    return own.map((o) => ({ name: smallName(step, o.n), sticker: o.sticker ?? null, at: null }));
  });
  const single = (where) => where?.length === 5 && (pagesOf(set)[booklet]?.[where[0] - 1]?.single ?? []).some((r) => within(where.slice(1), ...centre(r)));
  return [...rows, ...made.filter(([g, own]) => !own && (byHand(g) || !mine && !single(g[0].where))).flatMap(([g]) => g.map(row))];
}
const reading = new Map();
// Reads the pages of a set once, which takes a few seconds.
export function readPages(set) {
  if (pagesOf(set)) return Promise.resolve();
  if (!reading.has(set)) reading.set(set, new Promise((done, fail) => execFile(process.execPath, ['find-substeps.js', set], { cwd: HERE, windowsHide: true, timeout: 120_000 }, (e, out, errors) => { if (e) { console.error(errors || e); fail(new Error('The pages could not be read')); } else done(); })).finally(() => reading.delete(set)));
  return reading.get(set);
}

// What was saved for a step, in words. Empty when it can still be changed freely.
function savedFor(set, booklet, step, checks) {
  const name = path.basename(booklet, '.pdf'), number = String(step).padStart(3, '0'), own = (folder) => { try { return fs.readdirSync(path.join(dataOf(set), folder)).some((f) => f.startsWith(`${name}-step-${number}`) && !/^\d/.test(f.slice(`${name}-step-${number}`.length))); } catch { return false; } };
  return [
    ['.ldr', '.mpd'].some((e) => fs.existsSync(path.join(ROOT, 'models', set, name, `step-${number}${e}`))) && 'a model',
    checks[`${booklet}/${step}`] && 'a check or a wrong piece',
    (own('by-hand') || readSubsteps(ROOT, set, booklet, step)?.pictures.some((p) => p.by === 'hand')) && 'pieces placed by hand',
    own('paint') && 'paint', own('ahead') && 'an option that was locked in',
  ].filter(Boolean);
}

function doubtsOf({ page, steps, info, pieces, all, first, last, set, booklet, before }) {
  const list = [], bag = info?.bag;
  if (!steps.length && !bag && page > first && page < last) list.push('No step was found on this page.');
  if (page >= first) for (const { n, x, y } of info?.numbers ?? []) {
    const own = steps.find((s) => (Number.isInteger(s.step) ? numberOf(s.step) : Number(/\d+$/.exec(s.step)?.[0])) === n), inside = steps.filter((s) => within(s.rect, x + 3, y - 5));
    if (!own) list.push(`The number ${n} is printed here, and it is no step yet.`);
    else if (inside.length && !inside.includes(own)) list.push(`The number ${n} stands in the frame of ${stepName(inside[0].step)}.`);
    else if (!inside.length) list.push(`The frame of ${stepName(own.step)} leaves out its number.`);
  }
  const lost = bag && !steps.length || page < first ? [] : pieces.filter((p) => p.page === page && !steps.some((s) => within(s.rect, ...centre(p.rect))));
  if (lost.length) list.push(`${lost.length} piece${lost.length > 1 ? 's' : ''} in the parts boxes of this page lie${lost.length > 1 ? '' : 's'} in no step.`);
  for (const s of steps) {
    if (Number.isInteger(s.step) && s.firstPage === page && numberOf(s.step) > 1 && !all.some((o) => o.step === s.step - 1)) list.push(`Step ${numberOf(s.step) - 1} was not found, and ${stepName(s.step)} was.`);
    if (!s.small.length) continue;
    const here = s.small.filter((o) => o.page === page);
    if (s.firstPage === page) {
      for (const own of Map.groupBy(s.small.filter((o) => Number.isInteger(o.n)), (o) => o.box?.join() ?? '').values()) if (own.some((o, i) => o.n !== i + 1)) list.push(`The sub steps of ${stepName(s.step)} are numbered ${own.map((o) => o.n).join(', ')}.`);
    }
    const sizes = s.small.filter((o) => o.rect && Number.isInteger(o.n)).map((o) => (o.rect[2] - o.rect[0]) * (o.rect[3] - o.rect[1])).sort((a, b) => a - b), middle = sizes[Math.floor(sizes.length / 2)];
    if (!s.smallCorrected) for (const o of here) {
      if (!o.rect) list.push(`No picture was found for sub step ${smallName(s.step, o.n)}.`);
      else if (Number.isInteger(o.n) && (o.rect[2] - o.rect[0]) * (o.rect[3] - o.rect[1]) < 0.2 * middle) list.push(`The frame of sub step ${smallName(s.step, o.n)} looks too small.`);
    }
  }
  return list;
}

// Whether two lists of frames are the same, to a point.
const alike = (a, b) => a.length === b.length && a.every((o, i) => o.n === b[i].n && (o.rect === b[i].rect || !!o.rect && !!b[i].rect && o.rect.every((v, k) => Math.abs(v - b[i].rect[k]) <= 1)));
const onPage = (list, page) => list.filter((o) => o.page === page);
// Everything the steps list shows: { booklets: [{ booklet, builds, pages: [{ page, width, height, steps, removed, doubts, seen, mark }] }] }
export function stepsList(set) {
  const data = dataOf(set), scan = json(path.join(data, 'scan.json'), null), found = pagesOf(set);
  if (!scan || !found) return { booklets: [] };
  const rectangles = json(path.join(data, 'step-rectangles.json'), {}), checks = json(path.join(data, 'checks.json'), {}), marks = json(path.join(data, 'step-checks.json'), {}), fixes = fixesOf(set);
  return { booklets: scan.booklets.map((b) => {
    const fix = fixes[b.booklet], info = found[b.booklet] ?? [], all = b.steps.map(({ step, regions }) => {
      const mine = rectangles[`${b.booklet}/${step}`], now = mine?.regions ?? regions;
      const auto = fix?.small?.[step] && smallOf(null, info, step, now, b.pieces);
      return { step, regions: now, found: regions, auto, added: !!fix?.added?.some((a) => a.step === step), small: smallOf(fix, info, step, now, b.pieces), saved: Number.isInteger(step) ? savedFor(set, b.booklet, step, checks) : [] };
    });
    const pagesWith = all.flatMap((s) => s.regions.map((r) => r.page)), first = Math.min(...pagesWith), last = Math.max(...pagesWith);
    return { booklet: b.booklet, builds: Math.max(1, ...all.map((s) => buildOf(s.step))), pages: info.map(({ page, width, height, bag, ...rest }) => {
      const steps = all.flatMap(({ regions, small, found: was, auto, ...s }) => regions.filter((r) => r.page === page).map(({ rect }) => ({ ...s, corrected: !alike([{ rect }], onPage(was, page)), smallCorrected: !!auto && !alike(onPage(small, page), onPage(auto, page)), rect, small, pages: regions.map((r) => r.page), firstPage: regions[0].page })));
      const removed = (fix?.removed ?? []).filter((r) => r.page === page && !fix.added?.some((a) => a.from === r.step)).map((r) => r.step);
      const seen = JSON.stringify([steps.map((s) => [s.step, s.rect, s.small.filter((o) => o.page === page).map((o) => [o.n, o.rect])]), removed]);
      const doubts = doubtsOf({ page, steps, info: { bag, ...rest }, pieces: b.pieces, all, first, last, set, booklet: b.booklet });
      return { page, width, height, bag, steps: steps.map((s) => ({ ...s, small: s.small.filter((o) => o.page === page), smallAll: s.small.length })), removed, doubts, seen, mark: marks[`${b.booklet}/${page}`] ?? null };
    }) };
  }) };
}

// ---- Changing it ----
const isRect = (r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite) && r[2] - r[0] > 5 && r[3] - r[1] > 5;
const round = (r) => r.map((v) => Math.round(v * 10) / 10);
export async function savePageCheck(folder, { set, booklet, page, state, note, seen }, changeJson) {
  const own = stepsList(set).booklets.find((b) => b.booklet === booklet)?.pages.find((p) => p.page === page);
  if (!own) throw bad('Unknown page');
  if (![null, 'ok', 'wrong'].includes(state) || typeof note !== 'string' || note.length > 500) throw bad('Bad mark');
  if (seen !== own.seen) throw bad('the steps on this page have just changed. Look at them again first');
  await changeJson(path.join(folder, 'step-checks.json'), (all) => { if (state) all[`${booklet}/${page}`] = { state, note, seen, at: new Date().toISOString() }; else delete all[`${booklet}/${page}`]; });
}
// action: add { step, page, rect }, number { step, to }, remove { step, page }, back { step }, small { step, list }, or small with list null for what the program finds.
// Gives the steps that a stop of the build may have been about.
export async function changeSteps(folder, { set, booklet, action, step, page, rect, to, list }, changeJson) {
  const scan = json(path.join(folder, 'scan.json'), null)?.booklets.find((b) => b.booklet === booklet), pages = pagesOf(set)?.[booklet];
  if (!scan || !pages) throw bad('Unknown booklet');
  const rectangles = json(path.join(folder, 'step-rectangles.json'), {}), checks = json(path.join(folder, 'checks.json'), {}), fix = structuredClone(fixesOf(set)[booklet] ?? {});
  const isStep = (n) => Number.isInteger(n) && n > 0 && numberOf(n) < 1000 && buildOf(n) <= 20, key = (n) => `${booklet}/${n}`;
  const own = scan.steps.find((s) => s.step === step), regionsOf = (s) => rectangles[key(s.step)]?.regions ?? s.regions, moved = {}; // moved: changes to step-rectangles.json
  const free = (n, what) => { const saved = Number.isInteger(n) ? savedFor(set, booklet, n, checks) : []; if (saved.length) throw bad(`${stepName(n)} has ${saved.join(' and ')} saved, and ${what} would lose that. So I left it as it is`); };
  fix.removed ??= []; fix.added ??= []; fix.small ??= {};
  if (['number', 'remove', 'small'].includes(action) && !own) throw bad('Unknown step');
  if (action === 'add') {
    if (!isStep(step)) throw bad('Type the number of the step first');
    if (!pages[page - 1] || !isRect(rect)) throw bad('Draw a box around the step first');
    if (own) { // it goes on on this page
      const regions = regionsOf(own);
      if (regions.some((r) => r.page === page)) throw bad(`${stepName(step)} is on this page already`);
      moved[step] = { regions: [...regions, { page, rect: round(rect) }].sort((a, b) => a.page - b.page), detected: own.regions, changed: new Date().toISOString() };
    } else {
      fix.added.push({ step, regions: [{ page, rect: round(rect) }] });
    }
  } else if (action === 'number') {
    if (!isStep(to)) throw bad('Type the number of the step first');
    if (scan.steps.some((s) => s.step === to)) throw bad(`there is a ${stepName(to)} already`);
    free(step, 'another number'); free(to, 'that');
    const old = fix.added.findIndex((a) => a.step === step), regions = regionsOf(own).map(({ page: p, rect: r }) => ({ page: p, rect: r }));
    if (old >= 0) fix.added.splice(old, 1, { ...fix.added[old], step: to, regions });
    else { fix.removed.push({ step, page: own.regions[0].page }); fix.added.push({ step: to, regions, from: step }); }
    if (fix.small[step]) { fix.small[to] = fix.small[step]; delete fix.small[step]; }
    moved[step] = null;
  } else if (action === 'remove') {
    const regions = regionsOf(own);
    if (regions.length > 1 && regions.some((r) => r.page === page)) { // only this page is no part of it
      if (fix.small[step]) fix.small[step] = fix.small[step].filter((o) => o.page !== page);
      moved[step] = { regions: regions.filter((r) => r.page !== page), detected: own.regions, changed: new Date().toISOString() };
    } else {
      free(step, 'taking it out');
      const old = fix.added.findIndex((a) => a.step === step), { from } = fix.added[old] ?? {};
      if (old >= 0) fix.added.splice(old, 1);
      else fix.removed.push({ step, page: own.regions[0].page });
      if (from !== undefined && !fix.removed.some((r) => r.step === from)) throw bad('Unknown step');
      delete fix.small[step];
      moved[step] = null;
    }
  } else if (action === 'back') {
    const old = fix.added.findIndex((a) => a.step === step), gone = old >= 0 ? fix.added[old].from : step;
    if (old >= 0) { free(step, 'that'); fix.added.splice(old, 1); if (gone !== undefined && fix.small[step]) fix.small[gone] = fix.small[step]; delete fix.small[step]; moved[step] = null; }
    if (gone !== undefined) fix.removed = fix.removed.filter((r) => r.step !== gone);
    if (old >= 0 && gone !== undefined && scan.steps.some((s) => s.step === gone)) throw bad(`there is another ${stepName(gone)} now`);
  } else if (action === 'small') {
    if (list !== null && !(Array.isArray(list) && list.length < 40 && list.every((o) => (Number.isInteger(o?.n) && o.n > 0 && o.n < 30 || /^[a-z]$/.test(o?.n)) && regionsOf(own).some((r) => r.page === o.page) && isRect(o.rect) && (o.box === null || isRect(o.box))))) throw bad('Bad sub steps');
    const kept = readSubsteps(ROOT, set, booklet, step)?.pictures ?? [];
    const next = list && list.map(({ n, page: p, rect: r, box }) => ({ n, page: p, rect: round(r), box: box && round(box), whole: true })).sort((a, b) => (typeof a.n === 'string') - (typeof b.n === 'string') || a.page - b.page || (a.box?.[1] ?? 0) - (b.box?.[1] ?? 0) || (a.box?.[0] ?? 0) - (b.box?.[0] ?? 0) || (a.n < b.n ? -1 : 1));
    const had = smallOf(fix, pages, step, regionsOf(own), scan.pieces).length;
    if (next && new Set(next.filter((o) => typeof o.n === 'string').map((o) => o.n)).size < next.filter((o) => typeof o.n === 'string').length) throw bad('there is a sub step with that letter already');
    if (next && !alike(next, smallOf(null, pages, step, regionsOf(own), scan.pieces))) fix.small[step] = next; else delete fix.small[step];
    const count = smallOf(fix, pages, step, regionsOf(own), scan.pieces).length;
    if (kept.some((p) => p.by === 'hand') && count !== had && kept.length !== count) throw bad(`a sub step of ${stepName(step)} was placed by hand, and that belongs to ${kept.length} pictures. You can move the frames, but not change how many there are`);
  } else throw bad('Unknown action');

  if (Object.keys(moved).length) await changeJson(path.join(folder, 'step-rectangles.json'), (all) => { for (const [n, value] of Object.entries(moved)) if (value) all[key(n)] = value; else delete all[key(n)]; });
  await changeJson(path.join(folder, 'step-fixes.json'), (all) => {
    for (const k of ['removed', 'added']) if (!fix[k].length) delete fix[k];
    if (!Object.keys(fix.small).length) delete fix.small;
    if (Object.keys(fix).length) all[booklet] = fix; else delete all[booklet];
  });
  if (['add', 'number', 'remove', 'back'].includes(action)) await changeJson(path.join(folder, 'scan.json'), (all) => { const b = all.booklets.find((o) => o.booklet === booklet); putSteps(b, b.found ?? b.steps, fix); });
  // The small parts of these steps are tried again.
  const touched = [step, to].filter(Number.isInteger), tried = path.join(folder, 'small-parts.json');
  if (fs.existsSync(tried)) await changeJson(tried, (all) => { all.tried = (all.tried ?? []).filter((t) => !touched.some((n) => t === key(n))); });
  return touched;
}

