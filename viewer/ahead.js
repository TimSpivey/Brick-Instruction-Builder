// The forward pass past a step that stays pending: the steps after it are looked at with its pieces left out, so nothing stands on a guess.
// A later step is clear when it has a sure answer without them, and that answer explains its page where the next best differs. Its pieces are then there
// for the steps after it. Any other step is pending as well, and is left out too. Two of those in a row, and too much is missing to go on.
// Nothing goes into the models: ../data/<set>/ahead/<booklet>-step-<n>.json lists what was found, and the build places those steps again as usual once the
// pending step is there. node ahead.js <set> <booklet.pdf> <pending step> [--most <n>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPlacements, stepFiles } from './placements.js';
import { buildOf, isFirst } from './public/step-name.js';
import { stampOf } from './report.js';
import { place, rowOf, seenFrom } from './settle.js';
import { submodelsOf } from './submodels.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const MOST = 8, MISSING = 2; // steps to look at, and pending ones in a row to end at
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
export const aheadOf = (set, booklet, step) => path.join(ROOT, 'data', set, 'ahead', `${path.basename(booklet, '.pdf')}-step-${String(step).padStart(3, '0')}.json`);
// What was found after this pending step, as long as the model before it is still the same.
export function knownAhead(set, booklet, step, prior) {
  const saved = json(aheadOf(set, booklet, step));
  return saved && saved.before === stampOf(fs.readFileSync(prior, 'utf8')) ? saved.steps : null;
}

export async function goAhead(set, booklet, step, { most = MOST, minutes = 5, tell = () => {} } = {}) {
  const scan = json(path.join(ROOT, 'data', set, 'scan.json'))?.booklets.find((b) => b.booklet === booklet), files = await stepFiles(path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'))), prior = files.get(step - 1);
  const follows = (n) => scan?.steps.some((s) => s.step === n) && buildOf(n) === buildOf(step) && !submodelsOf(set, booklet).includes(n), name = (n) => `step-${String(n).padStart(3, '0')}.ldr`;
  if (isFirst(step) || !prior || files.has(step) || !follows(step)) return [];
  const text = fs.readFileSync(prior, 'utf8'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ahead-')), found = [];
  try {
    let head = text.split(/\r?\n/).filter((l) => /^0 !(PRINTED|APART|STICKERS) /.test(l)), missing = 1;
    const rows = await readPlacements(prior, text), write = (n) => fs.writeFileSync(path.join(temp, name(n)), [`0 Step ${n} of ${booklet}`, `0 Name: ${name(n)}`, ...head, ...rows.flatMap((r) => [`1 ${r}`, '0 STEP']), ''].join('\n'));
    write(step);
    for (let n = step + 1; follows(n) && !files.has(n) && found.length < most && missing < MISSING + 1; n++) {
      const out = path.join(temp, `answer-${n}.json`);
      await place([set, booklet, String(n), '--on', temp, '--answer', out], minutes);
      const a = json(out), clear = !!a?.done && !a.refused && !a.alone && a.places[0]?.length > 0 && (!a.duel || a.duel.mine > 0.5 && a.duel.mine > a.duel.theirs);
      if (a?.alone) break; // a part of its own begins here, and the build does that by itself
      found.push({ step: n, clear, ...(clear ? { pieces: a.places[0] } : { options: a?.places?.length ?? 0 }) });
      tell(`Step ${n}: ${clear ? 'clear' : 'pending'}`);
      missing = clear ? 0 : missing + 1;
      if (clear) { rows.push(...a.places[0].map(rowOf)); head = seenFrom(head, a.seen); }
      write(n);
    }
    while (found.at(-1)?.clear === false) found.pop(); // nothing clear comes after those, so they say nothing
    const file = aheadOf(set, booklet, step);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ before: stampOf(text), steps: found }));
    return found;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [set, booklet, step, ...flags] = process.argv.slice(2);
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/.test(booklet ?? '') || !(Number(step) > 0)) { console.error('Usage: node ahead.js <set> <booklet.pdf> <step> [--most <n>]'); process.exit(1); }
  const found = await goAhead(set, booklet, Number(step), { most: Number(flags[flags.indexOf('--most') + 1]) || MOST, tell: console.log });
  console.log(`${found.filter((s) => s.clear).length} of the ${found.length} steps looked at after step ${step} are clear without it`);
}
