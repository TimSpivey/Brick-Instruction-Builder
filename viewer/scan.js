// Scans every booklet of a set and writes data/<set>/scan.json, parts.json and one picture per piece.
// Usage: node scan.js 76467       Corrections made in the viewer live in other files and are never touched.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { layoutSteps } from './step-layout.js';
import { matchPieces } from './match-pieces.js';
import { identify } from './identify.js';
import { bookletsOf } from './booklets.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const set = process.argv[2];
if (!/^\w+$/.test(set ?? '')) { console.error('Usage: node scan.js <set number>'); process.exit(1); }
const booklets = path.join(ROOT, 'booklets', set), out = path.join(ROOT, 'data', set), pictures = path.join(out, 'pieces');
const UNSURE = 0.18; // picture difference above which a match was wrong more often than right

const run = promisify(execFile);
const files = bookletsOf(ROOT, set);
if (!files.length) { console.error(`There is no booklet in ${booklets}`); process.exit(1); }
const scans = await Promise.all(files.map(async (f) => {
  const { stdout } = await run(process.execPath, ['scan-booklet.js', path.join(booklets, f), pictures], { cwd: HERE, maxBuffer: 1 << 28 });
  return JSON.parse(stdout);
}));

const round = (r) => r.map((v) => Math.round(v * 10) / 10);
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const inventory = [], callouts = [];
for (const { booklet, pages } of scans) for (const page of pages) for (const p of page.pieces) {
  if (!p.rect) continue;
  (p.element ? inventory : callouts).push({ ...p, booklet, page: page.page });
}
const { matches } = inventory.length ? await matchPieces(callouts, inventory, pictures) : { matches: [] };
const result = {
  set,
  booklets: scans.map(({ booklet, pages }) => ({
    booklet,
    steps: layoutSteps(pages),
    pieces: callouts.flatMap((c, i) => (c.booklet !== booklet ? [] : [{
      page: c.page, quantity: c.quantity, rect: round(union(c.rect, c.label)), picture: c.crop,
      element: matches[i]?.element ?? null, sure: !!matches[i] && matches[i].score < UNSURE && !matches[i].over, // over: used more often than the parts list has
    }])),
  })),
  inventory: inventory.map((p) => ({ element: p.element, quantity: p.quantity, picture: p.crop })),
};
fs.writeFileSync(path.join(out, 'scan.json'), JSON.stringify(result, null, 1));
fs.writeFileSync(path.join(out, 'parts.json'), JSON.stringify(identify(result.inventory), null, 1));
const steps = result.booklets.reduce((n, b) => n + b.steps.length, 0);
console.log(`${steps} steps, ${callouts.length} pieces in steps (${matches.filter((m) => m.score >= UNSURE).length} uncertain), ${inventory.length} in the parts list`);
