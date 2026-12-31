// "Place by hand": what the viewer needs to let someone put a step's pieces on the model, and writing that step.
// It works for a step that has no model yet, and for one that is wrong. Then the steps after it get the piece in its new place as well.
// The files it changes are copied to ../data/<set>/by-hand/ first.
import { windowOf } from './windows.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { combine, inverse, middle, project } from './ldraw-shape.js';
import { connectors, corners } from './connectors.js';
import { mirroredPlaces } from './mirror.js';
import { overlap } from './overlaps.js';
import { compare, movedIn, readPlacement, readPlacements, stepFiles } from './placements.js';
import { turnAbout } from './hinge-pose.js';
import { stampOf } from './report.js';
import { buildOf, isFirst, numberOf, stepName } from './public/step-name.js';
import { submodelsOf } from './submodels.js';
import { finished, readSubsteps, writeSubsteps } from './substeps.js';
import { namesOf, shownOf } from './step-list.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const EYE = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
const after = (step, n) => n > step && buildOf(n) === buildOf(step); // a later step of the same build
// The later steps whose models hold this one. Where a part is built apart, this one is not in the picture.
const laterOf = (files, step) => [...files].filter(([n, file]) => after(step, n) && !apartOf(fs.readFileSync(file, 'utf8')).some((s) => s >= step)).map(([n]) => n);
const number = (step) => String(step).padStart(3, '0');
const folderOf = (set, booklet) => path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'));
const placesOf = (set, booklet, step) => path.join(ROOT, 'data', set, 'places', `${path.basename(booklet, '.pdf')}-step-${number(step)}.json`);
const apartOf = (text) => text.match(/^0 !APART (.*)$/m)?.[1].trim().split(' ').map(Number) ?? [];
// Connectors as the page gets them.
const tell = (list) => list.map((c) => [c.kind, ...c.at, ...c.way, ...c.show, ...(c.free ? [c.reach ?? null, 0, 1] : c.reach === undefined ? [] : [c.reach]), ...(c.axle ? [1] : [])]);
const pieceOf = (line) => { const { colour, place, part } = readPlacement(line); return { part: part.replace(/\.dat$/, ''), colour: Number(colour), at: place }; };
const lineOf = ({ part, colour, at }) => `1 ${colour} ${at.map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' ')} ${part}.dat`;

// The rows of a model's own part, each with the pieces it stands for, and its other parts (small assemblies) as text.
async function open(file, text) {
  const [first, ...rest] = text.split(/^(?=0 FILE )/m).filter((t) => t.trim()), rows = [];
  const inner = new Map(rest.map((t) => [t.match(/^0 FILE (.*?)\s*$/m)[1].toLowerCase(), t])), all = await readPlacements(file, text);
  const count = (t, above) => t.split(/\r?\n/).reduce((n, l) => { const name = l.match(/^\s*1\s+(?:\S+\s+){13}(.+?)\s*$/)?.[1].toLowerCase(); return !name ? n : n + (inner.has(name) && !above.includes(name) ? count(inner.get(name), [...above, name]) : 1); }, 0);
  let at = 0;
  for (const row of first.trimEnd().split(/\r?\n/)) { const n = count(row, []); rows.push({ row, pieces: all.slice(at, at + n) }); at += n; }
  if (at !== all.length) throw bad('The model of this step is written in a way I cannot change');
  return { rows, inner, all };
}
const shut = (rows, inner) => {
  const used = new Set(), walk = (lines) => { for (const l of lines) { const name = l.match(/^\s*1\s+(?:\S+\s+){13}(.+?)\s*$/)?.[1].toLowerCase(); if (name && inner.has(name) && !used.has(name)) { used.add(name); walk(inner.get(name).split(/\r?\n/)); } } };
  walk(rows);
  return [...rows, ...[...inner].filter(([name]) => used.has(name)).map(([, t]) => t.trimEnd()), ''].join('\n');
};
const HEAD = /^0 (FILE |Step \d+ of |Name: |\/\/ (Placed |Settled |Moved |!PRINTED |!APART |!MOVED |Left out: )|!PRINTED |!APART |!MOVED )/;

// What is there before this step's pieces, and which pieces those are. "alone": the step starts a model of its own, beside the one before.
// "join": the part that was built apart goes on the rest of the model in this step, besides the pieces that the step adds.
async function look(set, booklet, step, alone, split, join, small) {
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/i.test(booklet ?? '') || !Number.isInteger(step) || step < 1) throw bad('Unknown step');
  const data = path.join(ROOT, 'data', set), scan = json(path.join(data, 'scan.json')).booklets?.find((b) => b.booklet === booklet), own = scan?.steps.find((s) => s.step === step);
  if (!own) throw bad('Unknown step');
  const files = await stepFiles(folderOf(set, booklet)), fixed = json(path.join(data, 'pieces.json')), parts = { ...json(path.join(data, 'parts.json')), ...fixed.parts };
  const read = async (n) => (files.has(n) ? { file: files.get(n), text: await fsp.readFile(files.get(n), 'utf8') } : null);
  const now = await read(step), prior = !isFirst(step) ? await read(step - 1) : null;
  if (!isFirst(step) && !prior && submodelsOf(set, booklet).includes(step)) alone = true; // a part that is built apart needs nothing of what is before it
  else if (!isFirst(step) && !prior && small) alone = true; // so does a small part
  else if (!isFirst(step) && !prior) throw bad(`S${stepName(step - 1).slice(1)} has no model yet, and this step stands on it`);
  if ([now, prior].some((m) => m && /^0 !ONTO /m.test(m.text))) throw bad('In this step a whole booklet is joined to the others. That cannot be changed by hand yet');
  if (now && movedIn(now.text)) throw bad('This step adds no pieces: a part of the model moves in it. Press Set the angle to change how far');
  const regions = json(path.join(data, 'step-rectangles.json'))[`${booklet}/${step}`]?.regions ?? own.regions;
  const lies = (p, { page, rect: [l, t, r, b] }) => { const x = (p.rect[0] + p.rect[2]) / 2, y = (p.rect[1] + p.rect[3]) / 2; return p.page === page && x > l && x < r && y > t && y < b; };
  const elementOf = (p) => fixed.elements?.[p.picture] ?? p.element, listed = scan.pieces.filter((p) => lies(p, regions[0])), unknown = [];
  const wanted = listed.flatMap((p) => { const e = elementOf(p), known = parts[e]; if (!known?.part) { unknown.push(e ?? 'without a number'); return []; } return Array.from({ length: p.quantity }, () => ({ element: e, picture: `${p.picture}`, pieces: [{ part: known.part, colour: known.colour, at: EYE }], at: null })); });

  const priorApart = prior ? apartOf(prior.text) : [], nowApart = now && apartOf(now.text);
  const none = !listed.length && priorApart.length > 0; // without pieces of its own that is all it can be
  const joined = !none && !!now && !isFirst(step) && nowApart.length < priorApart.length, waiting = now && !joined ? nowApart : priorApart, joins = none || waiting.length > 0 && (joined || !!join);
  if (!listed.length && !joins && !now) throw bad('This step adds no pieces, so there is nothing to place');
  if (now) alone = !isFirst(step) && nowApart.length > priorApart.length;
  alone = !!alone && !joins && !isFirst(step);
  const waits = joins ? await read(waiting.at(-1)) : null;
  if (joins && !waits) throw bad(`The model of ${stepName(waiting.at(-1))}, which this one joins, is not there`);
  const apart = joins ? apartOf(waits.text) : alone ? [...priorApart, step - 1] : priorApart;
  const before = joins ? waits : alone ? null : prior;

  let base = { rows: [], inner: new Map(), all: [] }, items = wanted;
  // What the small pictures of this step lead to, once that is known, goes on the model as one.
  const kept0 = now ? null : readSubsteps(ROOT, set, booklet, step);
  if (!now) for (const list of finished(kept0)) {
    // A part that is needed twice ("2x") is offered twice.
    const parts = [];
    for (let left = [...items]; list.length > 1 || !parts.length;) {
      const rest = [...left], own = list.map((p) => { const k = rest.findIndex((w) => w.element === p.element && w.pieces.length === 1); return k < 0 ? null : rest.splice(k, 1)[0]; });
      if (!own.every(Boolean)) break;
      parts.push({ picture: null, pieces: list.map((p) => ({ part: p.part, colour: p.colour, at: combine(inverse(list[0].at), p.at) })), at: null });
      items = [...parts, ...left = rest];
    }
  }
  // A window comes with its glass in it, as the box beside the step shows it.
  if (!now) for (const frame of [...items]) {
    const alone = (i) => i.pieces.length === 1 && !i.at, glass = alone(frame) && items.find((i) => alone(i) && windowOf(frame.pieces[0].part, i.pieces[0].part));
    if (glass) items = items.filter((i) => i !== glass).map((i) => (i === frame ? { ...frame, window: true, pieces: [...frame.pieces, ...glass.pieces] } : i));
  }
  if (!now) items = omitted(items, kept0?.left);
  const elementFor = (p) => wanted.find((w) => w.pieces[0].part === p.part && w.pieces[0].colour === p.colour);
  const asOne = (list) => ({ picture: null, pieces: list.map((p) => ({ ...p, at: combine(inverse(list[0].at), p.at) })), at: null });
  if (joins && !none && !joined) {
    // Either the step is done already but for joining, or its own pieces come with the part.
    base = await open(waits.file, waits.text);
    items = now ? [asOne((await readPlacements(now.file, now.text)).map(pieceOf))] : [asOne((await readPlacements(prior.file, prior.text)).map(pieceOf)), ...items];
  } else if (now) {
    const model = await open(now.file, now.text), fresh = compare(before ? await readPlacements(before.file, before.text) : [], model.all).fresh, mine = [];
    base = { inner: model.inner, all: [], rows: [] };
    for (const r of model.rows) {
      const left = [...fresh], own = r.pieces.length > 0 && r.pieces.every((p) => { const k = left.indexOf(p); if (k >= 0) left.splice(k, 1); return k >= 0; });
      if (own) { fresh.splice(0, fresh.length, ...left); mine.push({ row: r.row, list: r.pieces.map(pieceOf) }); } else { base.rows.push(r); base.all.push(...r.pieces); }
    }
    // What the small pictures lead to is picked up as one, also when it was saved piece by piece: they stay as they are, only its place is this step's own.
    for (const list of finished(readSubsteps(ROOT, set, booklet, step))) for (let more = true; more;) {
      more = false;
      // A tile looks the same turned half round, so it is where each piece is that counts, seen from any one of them.
      const single = mine.filter((m) => m.list.length === 1), alike = (a, b) => a.part === b.part && a.colour === b.colour;
      for (const [w0, { list: [p] }] of list.flatMap((w) => single.filter((m) => alike(m.list[0], w)).map((m) => [w, m]))) {
        const at = combine(p.at, inverse(w0.at)), left = [...single], own = list.map((w) => { const to = combine(at, w.at), k = left.findIndex(({ list: [o] }) => alike(o, w) && Math.hypot(...[0, 1, 2].map((n) => o.at[n] - to[n])) < 0.3); return k < 0 ? null : left.splice(k, 1)[0]; });
        if (!own.every(Boolean)) continue;
        mine.splice(mine.indexOf(own.reduce((a, b) => (mine.indexOf(b) < mine.indexOf(a) ? b : a))), 1, { rows: own.map((m) => m.row), list: own.map((m) => m.list[0]) });
        for (const m of own) if (mine.includes(m)) mine.splice(mine.indexOf(m), 1);
        more = true;
        break;
      }
    }
    // Each row is a piece or an assembly, held as it was when it was placed: its first piece at the origin.
    const unit = ({ list, row, rows }) => ({ row, rows, picture: list.length === 1 ? elementFor(list[0])?.picture : null, pieces: list.map((p) => ({ ...p, at: combine(inverse(list[0].at), p.at) })), at: list[0].at });
    items = (joins && mine.length ? [{ list: mine.flatMap((m) => m.list) }] : mine).map(unit);
    for (const [, e] of now.text.matchAll(/^0 \/\/ Left out: (\w+)/gm)) { const w = wanted.find((o) => o.element === e); if (w) items.push({ ...w, left: true }); }
  } else {
    if (before) base = await open(before.file, before.text);
    if (joins) { const all = (await readPlacements(prior.file, prior.text)).map(pieceOf); items = [{ picture: null, pieces: all.map((p) => ({ ...p, at: combine(inverse(all[0].at), p.at) })), at: null }]; }
  }
  // "split": the pieces of an assembly are placed one by one.
  if (split && !joins) items = items.flatMap((i) => (i.pieces.length < 2 ? [i] : i.pieces.map((p) => ({ picture: elementFor(p)?.picture ?? null, pieces: [{ ...p, at: EYE }], at: i.at && combine(i.at, p.at) }))));
  // "0 STEP" keeps the order the pieces were placed in: one after each of them.
  const kept = base.rows.filter((r, i, all) => !HEAD.test(r.row) && !(/^0 STEP/.test(r.row) && !all.slice(0, i).findLast((o) => o.pieces.length || /^0 STEP/.test(o.row))?.pieces.length));
  return { files, wanted, waits: joins ? waiting.at(-1) : null, joinsApart: waiting.length > 0 && !none, base: { ...base, rows: kept }, items, joins, alone, apart, unknown, now, prior, before, regions, stamp: stampOf(`${now?.text ?? ''}|${before?.text ?? ''}|${prior?.text ?? ''}`), stuck: before?.text.match(/^0 !STICKERS .*$/m)?.[0] };
}

// The pieces that were left out on purpose, one for each time they are in the list.
const omitted = (items, left = []) => { const list = [...left]; return items.map((i) => { const k = i.element && i.pieces.length === 1 && !i.at ? list.indexOf(i.element) : -1; if (k < 0) return i; list.splice(k, 1); return { ...i, left: true }; }); };

// One small picture of a step: on what the picture before it leads to go the pieces that this one adds.
async function lookSmall(set, booklet, step, small) {
  const all = readSubsteps(ROOT, set, booklet, step), own = all?.pictures[small - 1];
  if (!own) throw bad('This step has no such small picture');
  const mine = await look(set, booklet, step, undefined, undefined, undefined, true), before = all.pictures.slice(0, small - 1).filter((p) => p.box === own.box).at(-1);
  if (before && !before.pieces) throw bad(`Picture ${small - 1} comes first, as this one goes on from there`);
  const wanted = mine.wanted.map((w) => ({ ...w })), take = (list, p) => { const k = list.findIndex((w) => w.element === p.element); return k < 0 ? null : list.splice(k, 1)[0]; };
  // What another box uses is not for this one.
  for (const [box, list] of Map.groupBy(all.pictures, (p) => p.box)) if (box !== own.box) for (const p of list.findLast((o) => o.pieces)?.pieces ?? []) take(wanted, p);
  const base = (before?.pieces ?? []).map((p) => ({ part: p.part, colour: p.colour, element: p.element, at: p.at }));
  for (const p of base) take(wanted, p);
  const items = [], had = [...(own.pieces ?? [])].filter((p) => !base.some((b) => b.element === p.element && b.at.every((v, k) => Math.abs(v - p.at[k]) < 0.01)));
  for (const p of had) { const w = take(wanted, p); if (w) items.push({ ...w, at: p.at }); }
  items.push(...omitted(wanted.map((w) => ({ ...w, at: null })), all.left));
  return { ...mine, all, own, base, items, stamp: stampOf(JSON.stringify(all)) };
}
const smallNames = (set, booklet, step, all) => { const list = all?.pictures ?? [], names = namesOf(step, null, list), shown = shownOf(set, path.basename(booklet), step, list); return list.map((p, k) => { const own = shown.find((o) => o.at === k); return { name: (own ?? names[k]).name, ...(!own && { hidden: true }), image: p.image, state: p.by === 'hand' ? 'hand' : p.pieces && !p.nothing ? 'built' : p.nothing ? 'missed' : 'none' }; }); }; // hidden: it is no small picture in the steps list

// A step on two pages builds its part on the first and shows it on the model on the second, so that part does not start a model of its own.
function overPages(set, booklet, step) {
  const data = path.join(ROOT, 'data', set), regions = json(path.join(data, 'step-rectangles.json'))[`${booklet}/${step}`]?.regions ?? json(path.join(data, 'scan.json')).booklets?.find((b) => b.booklet === booklet)?.steps.find((s) => s.step === step)?.regions ?? [];
  return new Set(regions.map((r) => r.page)).size > 1;
}
// The places the builder found likely (place-step.js keeps them), if they still go with the step before.
function likely(set, booklet, step, { prior }) {
  const saved = json(placesOf(set, booklet, step)), over = overPages(set, booklet, step);
  return saved.places && saved.before === (prior ? stampOf(prior.text) : null) ? saved.places.filter((p) => !p.alone || !over) : [];
}

// pack(text) gives a model with its parts in one text, nameOf(line) a piece's name.
export async function handSession({ set, booklet, step, alone, split, small, join: joining }, pack, nameOf) {
  if (small) {
    const mine = await lookSmall(set, booklet, step, small), all = [...mine.base, ...mine.items.flatMap((i) => i.pieces)], join = {}, edges = {};
    const line = (p) => `1 ${p.colour} ${p.at.join(' ')} ${p.part}.dat`;
    for (const { part } of all) if (!join[part]) { try { join[part] = tell(connectors(part)); } catch { join[part] = []; } try { edges[part] = tell(corners(part)); } catch { edges[part] = []; } }
    return {
      base: { ...await pack(mine.base.map(line).join('\n') || '0 Empty'), pieces: mine.base.map((p) => ({ ...p, piece: line(p).slice(2) })) },
      items: await Promise.all(mine.items.map(async (i, n) => ({ ...i, id: n, name: await nameOf(`${i.pieces[0].colour} 0 0 0 1 0 0 0 1 0 0 0 1 ${i.pieces[0].part}.dat`), ...await pack(i.pieces.map(line).join('\n')) }))),
      connectors: join, corners: edges, places: [], alone: false, canStart: false, unknown: mine.unknown, stamp: mine.stamp, exists: false, joins: false, later: 0, canLeave: true,
      small, pictures: smallNames(set, booklet, step, mine.all), stepExists: !!mine.now,
    };
  }
  const found = likely(set, booklet, step, { prior: await stepFiles(folderOf(set, booklet)).then(async (f) => (f.has(step - 1) ? { text: await fsp.readFile(f.get(step - 1), 'utf8') } : null)) });
  const mine = await look(set, booklet, step, alone ?? (found.length > 0 && !!found[0].alone), split, joining), { base, items, files } = mine;
  const printed = (mine.now ?? mine.before ?? mine.prior)?.text.match(/^0 !PRINTED \S+ .*$/m)?.[0] ?? '';
  const line = (p) => `1 ${p.colour} ${p.at.join(' ')} ${p.part}.dat`, all = [...base.all.map(pieceOf), ...items.flatMap((i) => i.pieces)];
  const join = {}, edges = {};
  for (const { part } of all) if (!join[part]) { try { join[part] = tell(connectors(part)); } catch { join[part] = []; } try { edges[part] = tell(corners(part)); } catch { edges[part] = []; } }
  return {
    base: { ...await pack([printed, ...base.all.map((l) => `1 ${l}`)].join('\n') || '0 Empty'), pieces: base.all.map((piece) => ({ piece, ...pieceOf(piece) })) },
    items: await Promise.all(items.map(async ({ row, rows, ...i }, n) => ({ ...i, id: n, name: i.pieces.length > 1 ? mine.joins && !n ? `The part that was built apart, ${i.pieces.length} pieces` : i.window ? 'Window with its glass' : `Assembly of ${i.pieces.length} pieces` : await nameOf(`${i.pieces[0].colour} 0 0 0 1 0 0 0 1 0 0 0 1 ${i.pieces[0].part}.dat`), ...await pack(i.pieces.map(line).join('\n')) }))),
    connectors: join, corners: edges, places: mine.joinsApart && mine.joins ? [] : found.filter((p) => !!p.alone === mine.alone), alone: mine.alone, canStart: !isFirst(step) && !mine.now && !mine.joins, canJoin: mine.joinsApart, joining: mine.joinsApart && mine.joins, unknown: mine.unknown, stamp: mine.stamp,
    pictures: smallNames(set, booklet, step, readSubsteps(ROOT, set, booklet, step)), exists: !!mine.now, joins: mine.joins, later: laterOf(files, step).length,
  };
}

// The likely places as options to choose from: what stands there without this step's pieces, and for each option its pieces and where each item goes,
// which saveByHand takes. One that leaves out a piece is not among them, as that step would not be done.
export async function handOptions({ set, booklet, step }) {
  const files = await stepFiles(folderOf(set, booklet)), found = likely(set, booklet, step, { prior: files.has(step - 1) && !isFirst(step) ? { text: await fsp.readFile(files.get(step - 1), 'utf8') } : null });
  if (!found.length) throw bad('There are no options for this step');
  const mine = await look(set, booklet, step, !!found[0].alone), all = mine.joinsApart && mine.joins ? [] : found.filter((p) => !!p.alone === mine.alone);
  const options = all.flatMap(({ pieces, alone }) => {
    const left = [...pieces], take = (p) => { const k = left.findIndex((o) => o.part === p.part && o.colour === p.colour); return k < 0 ? null : left.splice(k, 1)[0]; };
    const places = mine.items.map((i) => { const [first, ...rest] = i.pieces.map(take); return first && rest.every(Boolean) ? combine(first.at, inverse(i.pieces[0].at)) : null; });
    return left.length || places.some((p) => !p) ? [] : [{ pieces, places, alone: !!alone }];
  });
  return { base: mine.base.all, options, stamp: mine.stamp, now: mine.now && await readPlacements(mine.now.file, mine.now.text), printed: (mine.now ?? mine.before ?? mine.prior)?.text.match(/^0 !PRINTED \S+ .*$/m)?.[0] ?? '' };
}

const ok = (l) => Array.isArray(l) && l.length < 3000 && l.every((p) => /^[\w-]+$/.test(p?.part) && Number.isInteger(p.colour) && isAt(p.at));
// Where the piece in hand would mirror one that stands on the other side of the model, as placements. "others" are in the order they were placed.
export function handMirror({ mine, others }) {
  if (!ok(mine) || !ok(others)) throw bad('Bad pieces');
  return { places: mirroredPlaces(mine, others).map((p) => p.at) };
}
// Whether a piece goes into others: { depth, part } of the deepest one, or null.
export function handCheck({ mine, others }) {
  if (!ok(mine) || !ok(others)) throw bad('Bad pieces');
  let worst = null;
  for (const a of mine) for (const b of others) { const glass = [[a, b], [b, a]].some(([f, g]) => windowOf(f.part, g.part) && Math.hypot(...f.at.slice(0, 3).map((v, k) => v - g.at[k])) < 1), o = overlap(a, b, 1); if (!glass && o.count && o.depth > (worst?.depth ?? 1.5)) worst = { depth: o.depth, part: b.part, colour: b.colour }; }
  return worst;
}
const isAt = (at) => {
  if (!Array.isArray(at) || at.length !== 12 || !at.every((v) => Number.isFinite(v) && Math.abs(v) < 1e5)) return false;
  const [, , , a, b, c, d, e, f, g, h, i] = at; // a turn keeps every size, and does not mirror
  return [[a, b, c], [d, e, f], [g, h, i]].every((r) => Math.abs(Math.hypot(...r) - 1) < 0.01) && Math.abs(a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) - 1) < 0.02;
};

const writeWhole = async (file, text) => { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file + '.tmp', text); await fsp.rename(file + '.tmp', file); };

// body: { set, booklet, step, alone, split, stamp, places }: where each item goes, or null for one that is left out.
// "by" is for a program that places them instead: how the step came to be, for its file.
export async function saveByHand({ set, booklet, step, alone, split, stamp, places, leave, small, join }, by = 'Placed by hand in the viewer') {
  if (small) return saveSmall({ set, booklet, step, small, stamp, places, leave });
  const mine = await look(set, booklet, step, alone, split, join), { base, items, files, now } = mine;
  if (stamp !== mine.stamp) throw bad('The model has just changed. Close this and start again');
  if (!Array.isArray(places) || places.length !== items.length || !places.every((p) => p === null || isAt(p))) throw bad('Bad places');
  if (places.every((p) => p === null)) throw bad('No piece is placed yet');
  const put = (i, at) => i.pieces.map((p) => ({ ...p, at: combine(at, p.at) }));
  const stays = (i, k) => !!i.at && !!places[k] && i.at.every((v, n) => Math.abs(v - places[k][n]) < 0.001);
  const fresh = items.flatMap((i, k) => (places[k] ? put(i, places[k]) : [])), moved = items.map((i, k) => ({ i, k })).filter(({ i, k }) => !stays(i, k)), swaps = moved.map(({ i, k }) => ({ old: now && i.at ? put(i, i.at) : [], fresh: (inner) => rowsOf(i, k, inner) })), old = swaps.flatMap((s) => s.old);
  const file = now?.file ?? path.join(folderOf(set, booklet), `step-${number(step)}.ldr`), name = path.basename(file), left = items.filter((_, k) => !places[k]);
  // An assembly stays one row when it is moved, as long as the file has it. Rows that did not move are left as they are.
  const rowsOf = (i, k, inner) => {
    if (!places[k]) return [];
    const m = i.row?.match(/^\s*1\s+(\S+)\s+((?:\S+\s+){12})(.+?)\s*$/);
    if ((i.row || i.rows) && stays(i, k)) return (i.rows ?? [i.row]).flatMap((r) => [r, '0 STEP']);
    if (m && inner.has(m[3].toLowerCase())) return [`1 ${m[1]} ${combine(combine(places[k], inverse(i.at)), m[2].trim().split(/\s+/).map(Number)).map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' ')} ${m[3]}`, '0 STEP'];
    return put(i, places[k]).flatMap((p) => [lineOf(p), '0 STEP']);
  };
  const text = (printed, note) => shut([...(base.inner.size ? [`0 FILE ${name}`] : []), `0 Step ${step} of ${booklet}`, `0 Name: ${name}`, `0 // ${by}${note}`,
    '0 // !PRINTED page, degrees around and up, points per LDraw unit, x and y of the origin on the page, 1 over the distance of the camera', printed,
    ...(mine.apart.length ? ['0 // !APART steps whose models are not shown here, and are joined later', `0 !APART ${mine.apart.join(' ')}`] : []),
    ...(!base.rows.some((r) => /^0 !STICKERS/.test(r.row)) && mine.stuck ? [mine.stuck] : []),
    ...left.filter((i) => i.element).map((i) => `0 // Left out: ${i.element}`), ...base.rows.map((r) => r.row), ...items.flatMap((i, k) => rowsOf(i, k, base.inner))], base.inner);
  const pieces = [...base.all.map(pieceOf), ...fresh], keep = path.join(ROOT, 'data', set, 'by-hand', `${path.basename(booklet, '.pdf')}-step-${number(step)}-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}`);
  const change = async (f, t) => { if (fs.existsSync(f)) { await fsp.mkdir(keep, { recursive: true }); await fsp.copyFile(f, path.join(keep, path.basename(f))); } await writeWhole(f, t); };

  // A later step can have joined this part already, elsewhere. There it goes along to where it is now.
  const part = mine.joins && !swaps[0]?.old.length && places[0] && items[0].pieces.length > 1 ? await standsLater(files, step, mine.waits, items[0].pieces, base.all) : null;
  if (part && part.some((v, k) => Math.abs(v - places[0][k]) > 0.01)) { swaps.splice(0, swaps.length, { old: put(items[0], part), fresh: (inner) => rowsOf(items[0], 0, inner) }); old.push(...swaps[0].old); }

  const together = mine.joins && mine.joinsApart, guess = guessView(together ? { ...mine, now: null } : mine, pieces); // joined, it stands as the rest of the model does, not as the part did
  await change(file, text(guess, ''));
  const later = old.length ? await carryOn(files, step, swaps, change) : { changed: [], stale: [] };
  if (!old.length && moved.some(({ k }) => places[k])) later.stale = laterOf(files, step);
  // A step that had a model already knows how it stands on the page.
  const known = now && !together && /^0 !PRINTED /m.test(now.text) && !/ is a guess$/m.test(now.text), seen = known ? guess : await viewOf(set, booklet, step);
  await writeWhole(file, text(seen ?? guess, seen ? '' : '; how it stands on the page is a guess'));
  const joinedLater = await onto(set, booklet);
  return { step, viewed: !!seen, changed: later.changed, stale: later.stale, joinedLater };
}

// What one small picture leads to. The pictures after it in the same box have to be done again, as they go on from here.
async function saveSmall({ set, booklet, step, small, stamp, places, leave }) {
  const { all, own, base, items, now, prior, files, stamp: is } = await lookSmall(set, booklet, step, small);
  if (stamp !== is) throw bad('This picture has just changed. Close this and start again');
  if (now) throw bad('This step has its model already. Change that one with Whole step');
  if (!Array.isArray(places) || places.length !== items.length || !places.every((p) => p === null || isAt(p))) throw bad('Bad places');
  if (!base.length && places.every((p) => p === null)) throw bad('No piece is placed yet');
  own.pieces = [...base, ...items.flatMap((i, k) => (places[k] ? [{ part: i.pieces[0].part, colour: i.pieces[0].colour, element: i.element, at: places[k] }] : []))];
  own.by = 'hand';
  if (Array.isArray(leave)) all.left = items.flatMap((i, k) => (leave[k] === true && !places[k] ? [i.element] : []));
  delete own.nothing;
  const after = all.pictures.slice(small).filter((p) => p.box === own.box);
  for (const p of after) { p.pieces = null; delete p.by; delete p.nothing; }
  writeSubsteps(ROOT, set, booklet, step, all);
  return { step, small, next: after.length ? small + 1 : null, waits: !prior && !submodelsOf(set, booklet).includes(step) }; // waits: there is no model yet for it to go on
}

// Where the pieces of a part stand together in the first later step that has it on the model of step "waits", or null.
async function standsLater(files, step, waits, pieces, before) {
  for (const [n, file] of [...files].sort(([a], [b]) => a - b)) {
    if (!after(step, n)) continue;
    const text = await fsp.readFile(file, 'utf8');
    if (apartOf(text).some((s) => s >= waits)) continue;
    const { all } = await open(file, text), fresh = compare(before, all).fresh, [first] = pieces;
    for (const own of fresh.map(pieceOf).filter((p) => p.part === first.part && p.colour === first.colour)) {
      const at = combine(own.at, inverse(first.at));
      if (!compare(pieces.map((p) => lineOf({ ...p, at: combine(at, p.at) }).slice(2)), fresh).gone.length) return at;
    }
    return null;
  }
  return null;
}

// The steps after this one show its pieces too: there they go to their new place. "stale" are the steps where that did not work.
// Where a part of the model moved in between (see movement.js), what is on that part goes along.
async function carryOn(files, step, swaps, change) {
  const changed = [], stale = [], turns = [], turnRow = (row, t) => row.replace(/^(\s*1\s+\S+\s+)((?:\S+\s+){12})/, (_, head, at) => `${head}${combine(t, at.trim().split(/\s+/).map(Number)).map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' ')} `);
  for (const [n, file] of files) {
    if (!after(step, n)) continue;
    const text = await fsp.readFile(file, 'utf8'), move = movedIn(text);
    if (move) turns.push(turnAbout(move.axis, move.degrees));
    if (apartOf(text).some((s) => s >= step)) continue; // this model waits there, and is not in it
    const { rows, inner, all } = await open(file, text).catch(() => ({ rows: [], inner: new Map(), all: [] }));
    // Each piece is there as it was, or turned along in one or more of the moves.
    const ways = turns.reduce((list, t) => [...list, ...list.map((w) => combine(t, w))], [EYE]);
    const here = swaps.map(({ old, fresh }) => { const way = !old.length ? turns.length ? null : EYE : ways.find((w) => !compare(old.map((p) => lineOf({ ...p, at: combine(w, p.at) }).slice(2)), all).gone.length); return way && { was: old.map((p) => lineOf({ ...p, at: combine(way, p.at) }).slice(2)), fresh: () => fresh(inner).map((r) => (way === EYE ? r : turnRow(r, way))) }; });
    if (here.some((h) => !h)) { stale.push(n); continue; }
    const left = here.flatMap((h) => h.was), out = [];
    let first = -1, broken = false;
    rows.forEach((r) => {
      const after = compare(left, r.pieces), hits = r.pieces.length - after.fresh.length;
      if (r.pieces.length && hits === r.pieces.length) { if (first < 0) first = out.length; for (const p of r.pieces) { const k = left.findIndex((l) => !compare([l], [p]).gone.length); left.splice(k, 1); } out.push(null); }
      else { if (hits && r.pieces.length > 1) broken = true; out.push(/^0 STEP/.test(r.row) && out.at(-1) === null ? null : r.row); }
    });
    if (left.length || broken || first < 0) { stale.push(n); continue; }
    out[first] = here.flatMap((h) => h.fresh());
    await change(file, shut(out.filter((r) => r !== null).flat(), inner));
    changed.push(n);
  }
  return { changed, stale };
}
// Whether later booklets were joined to this one: their models hold a copy of it, which stays as it was.
async function onto(set, booklet) {
  const folder = path.join(ROOT, 'models', set), own = path.basename(booklet, '.pdf');
  for (const b of await fsp.readdir(folder).catch(() => [])) if (b !== own) for (const f of (await stepFiles(path.join(folder, b))).values()) if (new RegExp(`^0 (!ONTO |FILE )${own}\\b`, 'm').test(await fsp.readFile(f, 'utf8'))) return true;
  return false;
}

// The next step needs to know from where this one is drawn. place-step.js can find that, now that the model is known.
function viewOf(set, booklet, step) {
  const out = path.join(os.tmpdir(), `by-hand-${process.pid}-${step}.json`);
  return new Promise((done) => execFile(process.execPath, ['place-step.js', set, booklet, String(step), '--dry', '--base', String(step), '--view', out], { cwd: HERE, windowsHide: true, timeout: 180_000, maxBuffer: 1e8 }, () => {
    const v = json(out);
    fs.rmSync(out, { force: true });
    if (!v.camera || !(v.score > 0.35) || !v.page) return done(null);
    const c = v.camera;
    done(`0 !PRINTED ${v.page} ${c.around.toFixed(2)} ${c.up.toFixed(2)} ${(c.scale / v.size).toFixed(5)} ${((c.x + v.left) / v.size).toFixed(2)} ${((c.y + v.top) / v.size).toFixed(2)} ${(c.flat ?? 0).toFixed(6)}${c.over ? ' over' : ''}${c.roll !== undefined ? ` roll ${c.roll.toFixed(2)}` : ''}`);
  }));
}
// Until then: as the step before, with the model in the middle of this step's part of the page.
function guessView({ now, before, prior, alone, regions }, pieces) {
  const { page, rect } = alone ? regions[0] : regions.at(-1); // on two pages, the model stands on the second
  const text = (now ?? before ?? prior)?.text ?? '', t = text.match(/^0 !PRINTED (.*)$/m)?.[1].trim().split(' ');
  if (now && t) return `0 !PRINTED ${t.join(' ')}`;
  const [around, up, scale] = t ? t.slice(1, 4).map(Number) : [33, 35, 0.8], flat = Number(t?.[6] ?? 0) || 0, over = / over\b/.test(t?.join(' ') ?? ''), aim = middle(pieces);
  const [x, y] = project(aim, { around, up, flat, aim, over });
  return `0 !PRINTED ${page} ${around.toFixed(2)} ${up.toFixed(2)} ${scale.toFixed(5)} ${((rect[0] + rect[2]) / 2 - x * scale).toFixed(2)} ${((rect[1] + rect[3]) / 2 - y * scale).toFixed(2)} ${flat.toFixed(6)}${over ? ' over' : ''}`;
}
// Whether a part that is built apart may go on the rest of the model in this step: it is the last step so far that shows the part,
// and the next step brings pieces of its own. A step without pieces after such a part is there only to join it.
export async function joinsHere(set, booklet, step) {
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/i.test(booklet ?? '') || !Number.isInteger(step) || step < 1) throw bad('Unknown step');
  const files = await stepFiles(folderOf(set, booklet)), apart = async (n) => (files.has(n) ? apartOf(await fsp.readFile(files.get(n), 'utf8')) : null), now = await apart(step);
  const scan = json(path.join(ROOT, 'data', set, 'scan.json')).booklets?.find((b) => b.booklet === booklet), regions = json(path.join(ROOT, 'data', set, 'step-rectangles.json'));
  const adds = (n) => { const own = scan?.steps.find((s) => s.step === n), [first] = regions[`${booklet}/${n}`]?.regions ?? own?.regions ?? []; return !first ? null : scan.pieces.some((p) => { const x = (p.rect[0] + p.rect[2]) / 2, y = (p.rect[1] + p.rect[3]) / 2, [l, t, r, b] = first.rect; return p.page === first.page && x > l && x < r && y > t && y < b; }); };
  if (!now) return !isFirst(step) && adds(step) === false && !!(await apart(step - 1))?.length;
  const next = await apart(step + 1);
  return now.length > 0 && !next?.some((n) => n === now.at(-1)) && adds(step + 1) !== false;
}
export { placesOf };
