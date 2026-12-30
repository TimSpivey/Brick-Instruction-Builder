// Practice on what was placed by hand: tries each of those steps again, from the model of the step before it, and compares the answer with the
// one made by hand. Nothing is written but ../data/<set>/practice.json, so it can run beside the viewer.
// node practice.js <set> [--steps <booklet>/<step>,...] [--all] [--workers <n>] [--minutes <limit per step>] [--out <file>]
// --paint: with what was painted over in the viewer, or else as if someone had, worked out from the saved model. --minutes and --workers as above.
// --all: also the steps that the builder placed itself and that were marked Checked, to see that a change breaks nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { combine, inverse, place, shape } from './ldraw-shape.js';
import { solid } from './page-match.js';
import { brushed, paintFile, readPaint } from './paint.js';
import { middle } from './ldraw-shape.js';
import { compare, readPlacement, readPlacements, stepFiles } from './placements.js';
import { buildOf, isFirst } from './public/step-name.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
export const HAND = /^0 \/\/ Placed by hand/m;
const apartOf = (text) => text.match(/^0 !APART (.*)$/m)?.[1].trim().split(' ').map(Number) ?? [];
const json = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const pieceOf = (line) => { const { colour, place, part } = readPlacement(line); return { part: part.replace(/\.dat$/, ''), colour: Number(colour), at: place }; };

// What a step added: { hand, alone, before, fresh, file }, or null when that cannot be told, as the step before has no model.
export async function addedBy(files, step) {
  const file = files.get(step), text = fs.readFileSync(file, 'utf8'), prior = files.get(step - 1), old = prior ? fs.readFileSync(prior, 'utf8') : null;
  if (/^0 !(ONTO|MOVED) /m.test(text)) return null; // it adds no pieces
  const now = await readPlacements(file, text), waits = apartOf(text), waited = old ? apartOf(old) : [], hand = HAND.test(text);
  const alone = isFirst(step) || waits.length > waited.length || !old && waits.length > 0, joins = !alone && waits.length < waited.length;
  if (!alone && !old) return null;
  const from = alone ? null : joins ? files.get(waited.at(-1)) : prior;
  if (!alone && !from) return null;
  const before = from ? await readPlacements(from, fs.readFileSync(from, 'utf8')) : [], { fresh } = compare(before, now);
  const seen = text.match(/^0 !PRINTED (.*)$/m)?.[1], numbers = seen?.split(' ').slice(0, 7).map(Number);
  return { file, hand, alone, joins, left: hand ? [...text.matchAll(/^0 \/\/ Left out: (\w+)/gm)].map((m) => m[1]) : [], printed: numbers && Object.assign(numbers, { over: / over\b/.test(seen), roll: Number(seen.match(/ roll (\S+)/)?.[1] ?? 0) }), before: before.map(pieceOf), fresh: fresh.map(pieceOf) };
}

// How many pieces of the answer are where they were put by hand. A piece that looks the same turned is right either way.
// On a part that stands at an angle, places by hand and by the builder can be a hair apart.
const key = (p) => `${p.colour} ${p.part} ${solid(p)}`, NEAR = 1.5;
const points = (p) => [...new Map(shape(p.part).triangles.filter((t) => !t.stud).flatMap((t) => t.v).map((v) => [v.join(), place(p.at, v)])).values()];
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), mean = (l) => [0, 1, 2].map((k) => l.reduce((n, v) => n + v[k], 0) / l.length);
export function same(a, b) {
  if (a.part !== b.part || a.colour !== b.colour) return false;
  if (key(a) === key(b)) return true;
  const own = points(a), other = points(b);
  return far(mean(own), mean(other)) < NEAR && own.every((v) => other.some((o) => far(v, o) < NEAR));
}
const hits = (mine, theirs) => { const left = [...theirs]; return mine.filter((p) => { const k = left.findIndex((o) => same(p, o)); if (k >= 0) left.splice(k, 1); return k >= 0; }).length; };
export function agreement(mine, theirs, alone) {
  let most = hits(mine, theirs);
  // A model of its own can be built facing any way.
  if (alone) for (const a of mine.slice(0, 4)) for (const b of theirs) if (a.part === b.part && a.colour === b.colour) for (let q = 0; q < 4; q++) {
    const c = [1, 0, -1, 0][q], s = [0, 1, 0, -1][q], shift = combine(combine(b.at, [0, 0, 0, c, 0, s, 0, 1, 0, -s, 0, c]), inverse(a.at));
    most = Math.max(most, hits(mine.map((p) => ({ ...p, at: combine(shift, p.at) })), theirs));
  }
  return most;
}

function run(set, booklet, step, minutes, paint = null, left = []) {
  const out = path.join(os.tmpdir(), `practice-${process.pid}-${path.basename(booklet, '.pdf')}-${step}.json`), begun = Date.now();
  if (paint) fs.writeFileSync(`${out}.paint`, JSON.stringify(paint));
  return new Promise((done) => {
    const child = spawn(process.execPath, ['place-step.js', set, booklet, String(step), '--answer', out, ...(left.length ? ['--left', left.join()] : []), ...(paint ? ['--paint', `${out}.paint`, ...(process.argv.includes('--keep-line') ? ['--keep-line'] : [])] : [])], { cwd: HERE, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it has ended already */ }
    let text = '', late = false;
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { text += d; });
    const timer = setTimeout(() => { late = true; child.kill(); }, minutes * 60_000);
    child.on('close', () => { clearTimeout(timer); const answer = json(out, null); fs.rmSync(out, { force: true }); fs.rmSync(`${out}.paint`, { force: true }); done({ answer, text, late, seconds: Math.round((Date.now() - begun) / 1000) }); });
  });
}

// result: "right" (sure of the right answer), "unsure" (its first choice is right, but it stops), "listed" (right one among its other choices),
// "wrong" (sure of a wrong answer), "missed".
export async function practice(set, { steps = null, all = false, workers = 3, minutes = 4, paint = false, each = () => {} } = {}) {
  const list = [], checks = json(path.join(ROOT, 'data', set, 'checks.json'), {}), folder = path.join(ROOT, 'models', set);
  for (const name of fs.readdirSync(folder)) {
    const booklet = `${name}.pdf`, files = await stepFiles(path.join(folder, name));
    for (const [step] of files) {
      if (steps && !steps.includes(`${name}/${step}`)) continue;
      const own = await addedBy(files, step);
      if (own?.fresh.length && (own.hand || steps || all && checks[`${booklet}/${step}`]?.checked)) list.push({ booklet, step, ...own });
    }
  }
  const results = [], todo = [...list];
  await Promise.all(Array.from({ length: workers }, async () => {
    for (let s; (s = todo.shift());) {
      const { answer, text, late, seconds } = await run(set, s.booklet, s.step, minutes, paint && s.printed ? readPaint(paintFile(ROOT, set, s.booklet, s.step)) ?? brushed(s.before, s.fresh, Object.assign(s.printed, { aim: middle([...s.before, ...s.fresh]) })) : null, s.left), n = s.fresh.length, right = (answer?.places ?? []).map((p) => (p.length === n ? agreement(p, s.fresh, s.alone) : Math.min(n - 1, agreement(p, s.fresh, s.alone))));
      const at = right.indexOf(n), sure = answer?.done && !answer.refused;
      const why = late ? 'took too long' : (text.match(/^NOT WRITTEN: (.*)$/m) ?? text.match(/^(?:\w*Error): (.*)$/m) ?? [])[1] ?? null;
      const r = { booklet: s.booklet, step: s.step, hand: s.hand, result: at === 0 ? (sure ? 'right' : 'unsure') : sure ? 'wrong' : at > 0 ? 'listed' : 'missed', pieces: n, right: Math.max(0, right[0] ?? 0), why: at === 0 && sure ? null : why, seconds, ...(answer?.clues && { clues: answer.clues.map(({ pieces, ...c }) => ({ ...c, count: pieces.length, of: n, right: agreement(pieces, s.fresh, s.alone) })) }) };
      results.push(r); each(r, text, answer, s);
    }
  }));
  return results.sort((a, b) => a.booklet.localeCompare(b.booklet) || a.step - b.step);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [set, ...flags] = process.argv.slice(2), option = (name) => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : null);
  if (!/^\w+$/.test(set ?? '')) { console.error('Usage: node practice.js <set>'); process.exit(1); }
  const logs = option('--logs');
  const results = await practice(set, { steps: option('--steps')?.split(','), all: flags.includes('--all'), paint: flags.includes('--paint'), workers: Number(option('--workers') ?? 3), minutes: Number(option('--minutes') ?? 4), each: (r, text, answer, s) => { console.log(`${r.booklet} ${r.step}: ${r.result}, ${r.right} of ${r.pieces}${r.why ? ` (${r.why})` : ''} ${r.seconds} s`); if (logs) fs.writeFileSync(path.join(logs, `${path.basename(r.booklet, '.pdf')}-${r.step}.log`), `${text}\n${JSON.stringify({ hand: s.fresh, places: answer?.places })}`); } });
  const count = Object.fromEntries(['right', 'unsure', 'listed', 'wrong', 'missed'].map((k) => [k, results.filter((r) => r.result === k).length]));
  console.log(JSON.stringify(count));
  fs.writeFileSync(option('--out') ?? path.join(ROOT, 'data', set, 'practice.json'), JSON.stringify({ at: new Date().toISOString(), count, results }, null, 1));
}
