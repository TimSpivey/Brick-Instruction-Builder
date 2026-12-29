// Learns from what was placed by hand, painted over or marked Checked: practices those steps one at a time (practice.js) and keeps, for each of them,
// how the first choice looked and whether it was right. judge.js goes by that. The viewer starts this a while after such a step was saved.
// It writes only ../data/<set>/learned.json, and does each step once, until its model or the one before it changes.
// node learn.js [<set>] [--most <steps>] [--workers <n>] [--minutes <limit per step>]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paintFile } from './paint.js';
import { HAND, practice } from './practice.js';
import { samplesOf } from './judge.js';
import { stepFiles } from './placements.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), START = path.join(ROOT, 'viewer', 'learned-start.json');
const json = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
// Only the pieces count: a header can change while the model stays the same.
const linesOf = (file) => (file ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.startsWith('1 ')).join('\n') : '');
export const stampOf = (files, step) => crypto.createHash('sha1').update(`${linesOf(files.get(step - 1))}|${linesOf(files.get(step))}`).digest('hex').slice(0, 12);

// The steps of a set that can teach something: { key, stamp, hand }, those placed by hand first.
export async function lessons(set) {
  const folder = path.join(ROOT, 'models', set), checks = json(path.join(ROOT, 'data', set, 'checks.json'), {}), list = [];
  for (const name of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
    const files = await stepFiles(path.join(folder, name)).catch(() => new Map());
    for (const [step, file] of files) {
      const hand = HAND.test(fs.readFileSync(file, 'utf8')), key = `${name}/${step}`;
      // A step that was painted is an example too, once the user has built on from it.
      const mark = checks[`${name}.pdf/${step}`], painted = files.has(step + 1) && !mark?.wrong && fs.existsSync(paintFile(ROOT, set, name, step));
      if (hand || mark?.checked || painted) list.push({ key, stamp: stampOf(files, step), hand });
    }
  }
  return list.sort((a, b) => b.hand - a.hand);
}

export async function learn(set, { most = Infinity, workers = 1, minutes = 5, tell = () => {} } = {}) {
  const file = path.join(ROOT, 'data', set, 'learned.json'), known = { ...json(START, {})[set], ...json(file, {}) };
  const todo = (await lessons(set)).filter((l) => known[l.key]?.stamp !== l.stamp).slice(0, most), of = new Map(todo.map((l) => [l.key, l]));
  // Booklets without a red line around the new pieces are judged in another way, which this does not learn yet.
  const tried = Object.values(known).filter((o) => o.result !== 'missed');
  if (!todo.length || tried.length > 2 && !tried.some((o) => o.samples.length)) return 0;
  await practice(set, { steps: todo.map((l) => l.key), workers, minutes, each: (r) => {
    const key = `${path.basename(r.booklet, '.pdf')}/${r.step}`, now = json(file, {});
    now[key] = { stamp: of.get(key).stamp, ...(of.get(key).hand && { hand: true }), result: r.result, samples: samplesOf(r) };
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(now, null, 1)); fs.renameSync(`${file}.tmp`, file);
    tell(key, r);
  } });
  return todo.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [first, ...rest] = process.argv.slice(2), flags = process.argv.slice(2), number = (name, or) => (flags.includes(name) ? Number(flags[flags.indexOf(name) + 1]) : or);
  const sets = /^\w+$/.test(first ?? '') ? [first] : fs.readdirSync(path.join(ROOT, 'models'));
  let left = number('--most', Infinity);
  for (const set of sets) if (left > 0) left -= await learn(set, { most: left, workers: number('--workers', 1), minutes: number('--minutes', 5), tell: (key, r) => console.log(`${set} ${key}: ${r.result}, ${r.right} of ${r.pieces}${r.why ? ` (${r.why})` : ''}`) });
}
