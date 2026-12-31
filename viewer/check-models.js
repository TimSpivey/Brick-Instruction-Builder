// node check-models.js <set>
// Compares the step models with the steps Tim checked in the viewer. Run it after changing the placement code.
// Exits with 1 if a checked step changed or a piece marked wrong is still where it was.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { touches } from './overlaps.js';
import { describeMark, judge, readPlacements, stepFiles } from './placements.js';

const set = process.argv[2];
if (!/^\w+$/.test(set ?? '')) { console.error('Usage: node check-models.js <set>'); process.exit(2); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checks = JSON.parse(await fsp.readFile(path.join(ROOT, 'data', set, 'checks.json'), 'utf8').catch((e) => { if (e.code === 'ENOENT') return '{}'; throw e; }));
let right = 0, off = 0;
for (const booklet of new Set(Object.keys(checks).map((key) => key.split('/')[0]))) {
  const models = new Map();
  for (const [step, file] of await stepFiles(path.join(ROOT, 'models', set, booklet.replace(/\.pdf$/i, '')))) models.set(step, await readPlacements(file));
  const now = judge(checks, booklet, models, touches);
  for (const key of Object.keys(checks).filter((k) => k.startsWith(booklet + '/'))) {
    const step = Number(key.split('/')[1]), found = now.get(step);
    if (!found) { off++; console.log(`${booklet} step ${step}: no model any more`); continue; }
    if (found.state === 'checked') { right++; continue; }
    off++;
    if (found.state === 'wrong') for (const m of found.wrong) console.log(`${booklet} step ${step}: still wrong: ${m.now}${describeMark(m) ? ` (${describeMark(m)})` : ''}`);
    else {
      console.log(`${booklet} step ${step}: changed since Tim looked at it`);
      for (const p of found.gone) console.log(`  was ${p}`);
      for (const p of found.changed) console.log(`  now ${p}`);
    }
  }
}
console.log(`${right} checked step${right === 1 ? '' : 's'} unchanged, ${off} to look at`);
process.exitCode = off ? 1 : 0;
