// The backward pass for one step that place-step.js is not sure of: the steps after it tell which of its likely places is right.
// 1. A long list of likely places (place-step.js --many).
// 2. Each is laid over the step's own page and those of the next two steps. What explains them clearly worse than the best one is out.
// 3. The next step is placed on each one that is left. It is out when that step does not show it where it is, when that step has a clear answer on
//    another one but not on this, or when its page fits clearly worse. The work adds up: options of different steps are never combined.
// Only when one is left, and the next step has a clear answer on it, the step is settled. Otherwise it stays pending, with the best option first.
// node settle.js <set> <booklet.pdf> <step> [--dry] [--out <file>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { handOptions, placesOf, saveByHand } from './by-hand.js';
import { compare, readPlacements, stepFiles } from './placements.js';
import { buildOf, isFirst } from './public/step-name.js';
import { stampOf } from './report.js';
import { submodelsOf } from './submodels.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const CLOSE = 800;   // pixels: the limit that place-step.js has for a rival, too
const WORSE = 0.03;  // the next step's page counts as explained worse from here on
const ATONCE = 4, TRIES = 8; // options to try the next step on: at once, and in all
export const rowOf = (p) => `${p.colour} ${p.at.map((v) => Math.round(v * 1e4) / 1e4 || 0).join(' ')} ${p.part}.dat`;
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// What the answer for a step depends on, besides the model of the step before. While it stays the same, looking again would give the same.
const inputs = (set, booklet, step) => stampOf([...['place-step.js', 'page-match.js', 'assembly.js', 'settle.js'].map((f) => path.join(HERE, f)), ...['scan.json', 'parts.json', 'pieces.json', 'step-rectangles.json', path.join('substeps', path.basename(placesOf(set, booklet, step)))].map((f) => path.join(ROOT, 'data', set, f))]
  .map((f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } }).join('|'));
// The lines above a model that tell how it is seen: a step can be seen from another side than the one before, and the pages after it go on from there.
export const seenFrom = (head, v) => head.map((l) => { const w = l.split(' '); return v && l.startsWith('0 !PRINTED ') ? `${w.slice(0, 3).join(' ')} ${v.around.toFixed(2)} ${v.up.toFixed(2)} ${v.scale.toFixed(5)} ${w.slice(6, 8).join(' ')} ${v.flat.toFixed(6)}${v.over ? ' over' : ''}${v.roll !== undefined ? ` roll ${v.roll.toFixed(2)}` : ''}` : l; });
// Whether a step was looked at already with the same things known, and stayed pending.
export function lookedAt(set, booklet, step, prior) {
  const saved = json(placesOf(set, booklet, step));
  return !!saved?.looked && saved.before === stampOf(fs.readFileSync(prior, 'utf8')) && saved.looked === inputs(set, booklet, step);
}

export async function settle(set, booklet, step, { dry = false, minutes = 15, tell = () => {}, run = place } = {}) {
  const scan = json(path.join(ROOT, 'data', set, 'scan.json'))?.booklets.find((b) => b.booklet === booklet), files = await stepFiles(path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'))), prior = files.get(step - 1);
  // A step that starts a model has nothing before it, and a step after it that starts one does not show it.
  const follows = (n) => scan?.steps.some((s) => s.step === n) && buildOf(n) === buildOf(step) && !submodelsOf(set, booklet).includes(n);
  if (isFirst(step) || !prior || files.has(step) || !follows(step) || !follows(step + 1)) return { settled: false, why: 'the steps around it cannot tell' };
  const text = fs.readFileSync(prior, 'utf8'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'settle-')), name = (n) => `step-${String(n).padStart(3, '0')}.ldr`;
  try {
    const go = async (n, args) => { const r = await run([set, booklet, String(n), ...args], minutes); return r; };
    const first = path.join(temp, 'first.json');
    await go(step, ['--many', '--answer', first]);
    const answer = json(first), seen = new Set(), options = (answer?.places ?? []).filter((p) => { const k = p.map(rowOf).sort().join('|'); return p.length && !seen.has(k) && seen.add(k); });
    if (!answer?.done || answer.alone || !options.length) return { settled: false, why: 'no likely places' };
    tell(`${options.length} likely places`);

    const base = await readPlacements(prior, text), head = text.split(/\r?\n/).filter((l) => /^0 !(PRINTED|APART|STICKERS) /.test(l)), turned = seenFrom(head, answer.seen);
    const folder = (i) => { const f = path.join(temp, String(i)); if (!fs.existsSync(f)) { fs.mkdirSync(f); fs.writeFileSync(path.join(f, name(step)), [`0 Step ${step} of ${booklet}`, `0 Name: ${name(step)}`, ...turned, ...[...base, ...options[i].map(rowOf)].flatMap((r) => [`1 ${r}`, '0 STEP']), ''].join('\n')); } return f; };
    const pages = await Promise.all([step, step + 1, ...(follows(step + 2) ? [step + 2] : [])].map(async (n) => {
      const file = path.join(temp, `rank-${n}.json`);
      fs.writeFileSync(file, JSON.stringify({ count: base.length, options: [...options, []] }));
      await go(n, ['--dry', '--on', folder(0), '--base', String(step), '--rank', file]);
      return json(`${file}.out`)?.ranks;
    }));
    const useful = pages[1] || pages[2] ? pages.filter(Boolean) : [], // its own page counts too, but not alone
      sum = options.map((_, i) => useful.reduce((s, p) => s + p[i], 0)), tried = new Map(), out = new Set();
    const none = useful.reduce((s, p) => s + p[options.length], 0);
    let left = [], why = 'the next pages could not be read';
    while (useful.length) {
      const open = options.map((_, i) => i).filter((i) => !out.has(i)).sort((a, b) => sum[b] - sum[a]);
      left = open.filter((i) => sum[open[0]] - sum[i] < CLOSE);
      if (!left.length) { why = 'every option was ruled out'; break; }
      // The right place has to explain those pages better than leaving the pieces out. If not even the best one does, the right one is not among them.
      if (sum[left[0]] <= none) { why = 'no option goes with the next pages'; break; }
      const fresh = left.filter((i) => !tried.has(i));
      if (left.length > ATONCE || tried.size + fresh.length > TRIES) { why = 'too many options look alike'; break; }
      await Promise.all(fresh.map(async (i) => { const file = path.join(temp, `next-${i}.json`); await go(step + 1, ['--on', folder(i), '--answer', file]); const a = json(file); tried.set(i, a?.done ? { refused: a.refused, score: a.score ?? 0 } : { refused: 'failed', score: 0 }); }));
      const wrong = left.filter((i) => tried.get(i).refused === 'before');
      if (wrong.length) { wrong.forEach((i) => out.add(i)); tell(`${wrong.length} ruled out: the next step does not show them there`); continue; }
      const sure = left.filter((i) => !tried.get(i).refused), best = Math.max(...sure.map((i) => tried.get(i).score));
      if (!sure.length) { why = 'the next step has no clear answer either'; break; }
      left = left.filter((i) => sure.includes(i) && tried.get(i).score > best - WORSE);
      why = left.length === 1 ? null : `${left.length} options go with the next step`;
      // When nothing matched the step's own page well, the right place may not be in the list, and ruling out the others proves nothing. Then the one left has to stand out by itself.
      if (!why && answer.refused && !/rival/.test(answer.refused) && sum[left[0]] - Math.max(none, ...sum.filter((_, i) => i !== left[0])) < CLOSE) why = 'no option stands out, and the right one may be missing';
      break;
    }
    const order = options.map((_, i) => i).sort((a, b) => out.has(a) - out.has(b) || left.includes(b) - left.includes(a) || sum[b] - sum[a] || a - b), settled = !why;
    const result = { settled, why, refused: answer.refused, options: order.map((i) => options[i]), left: left.length, pages: pages.map((p) => p && order.slice(0, 8).map((i) => p[i] - p[options.length])), gain: order.map((i) => sum[i] - none).slice(0, 8), tried: [...tried].map(([i, t]) => ({ place: order.indexOf(i), ...t })) };
    if (dry) return result;
    const file = placesOf(set, booklet, step);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (useful.length) fs.writeFileSync(file, JSON.stringify({ before: stampOf(text), places: result.options.slice(0, 8).map((pieces) => ({ pieces })), ...(!settled && { looked: inputs(set, booklet, step) }) }));
    if (!settled) return result;
    if (!await saveAs(set, booklet, step, null, 'Settled by the step after it', result.options[0])) return { ...result, settled: false, why: 'the answer does not use all pieces' };
    return result;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

// Writes a step's model from the first of its likely places. "list" are those places when they are not in their file yet.
export async function saveAs(set, booklet, step, list, by, first = list[0]) {
  if (list) {
    const file = placesOf(set, booklet, step), prior = (await stepFiles(path.join(ROOT, 'models', set, path.basename(booklet, '.pdf')))).get(step - 1);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ before: stampOf(fs.readFileSync(prior, 'utf8')), places: list.map((pieces) => ({ pieces })) }));
  }
  const mine = await handOptions({ set, booklet, step }), [best] = mine.options, d = best && compare(best.pieces.map(rowOf), first.map(rowOf));
  if (!best || d.gone.length || d.fresh.length) return false;
  await saveByHand({ set, booklet, step, stamp: mine.stamp, places: best.places }, by);
  return true;
}
export function place(args, minutes) {
  return new Promise((done) => {
    const child = spawn(process.execPath, ['place-step.js', ...args], { cwd: HERE, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] }), timer = setTimeout(() => child.kill(), minutes * 60_000);
    child.on('close', (code) => { clearTimeout(timer); done({ code }); });
    child.on('error', () => { clearTimeout(timer); done({ code: 1 }); });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [set, booklet, step, ...flags] = process.argv.slice(2);
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/.test(booklet ?? '') || !(Number(step) > 0)) { console.error('Usage: node settle.js <set> <booklet.pdf> <step> [--dry] [--out <file>]'); process.exit(1); }
  const r = await settle(set, booklet, Number(step), { dry: flags.includes('--dry'), tell: console.log });
  if (flags.includes('--out')) fs.writeFileSync(flags[flags.indexOf('--out') + 1], JSON.stringify(r));
  console.log(r.settled ? `Step ${step} is settled by the step after it` : `Step ${step} stays pending: ${r.why}`);
}
