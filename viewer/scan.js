// Scans every booklet of a set and writes data/<set>/scan.json, parts.json and one picture per piece.
// Usage: node scan.js 76467 [--steps [booklet.pdf]]       --steps only finds the steps again, and leaves the pieces as they are.
// Corrections made in the viewer live in other files. Only a corrected rectangle whose step turns out to be on another page is put aside.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { LAYOUT, layoutSteps } from './step-layout.js';
import { stepFiles } from './placements.js';
import { applyFixes, putSteps } from './step-list.js';
import { stepName } from './public/step-name.js';
import { matchModels } from './match-pieces.js';
import { identify } from './identify.js';
import { bookletsOf } from './booklets.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const set = process.argv[2];
if (!/^\w+$/.test(set ?? '')) { console.error('Usage: node scan.js <set number>'); process.exit(1); }
const booklets = path.join(ROOT, 'booklets', set), out = path.join(ROOT, 'data', set), pictures = path.join(out, 'pieces');
const UNSURE = 0.18; // picture difference above which a match was wrong more often than right

const json = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback);
const starts = json(path.join(out, 'starts.json'), {}); // where the user said that step 1 is
const fixes = json(path.join(out, 'step-fixes.json'), {}); // steps that the user put right in the steps list
const only = process.argv.includes('--steps'), one = only ? process.argv[process.argv.indexOf('--steps') + 1] : null;
const run = promisify(execFile);
const files = bookletsOf(ROOT, set).filter((f) => !one || f === one);
if (!files.length) { console.error(`There is no booklet in ${booklets}`); process.exit(1); }
const scans = await Promise.all(files.map(async (f) => {
  const { stdout } = await run(process.execPath, ['scan-booklet.js', path.join(booklets, f), only ? '--steps' : pictures], { cwd: HERE, maxBuffer: 1 << 28 });
  return JSON.parse(stdout);
}));

if (only) {
  const old = json(path.join(out, 'scan.json')), found = new Map(scans.map(({ booklet, pages }) => [booklet, layoutSteps(pages, starts[booklet])]));
  for (const b of old.booklets) if (found.has(b.booklet)) {
    // A model belongs to the step it was made for.
    for (const n of (await stepFiles(path.join(ROOT, 'models', set, path.basename(b.booklet, '.pdf')))).keys()) {
      const [was, now] = [b.steps, applyFixes(found.get(b.booklet), fixes[b.booklet])].map((l) => l.find((s) => s.step === n)?.regions[0].page);
      if (was !== now) { console.error(`REFUSED: S${stepName(n).slice(1)} has a model already, and would ${now ? `move from page ${was} to page ${now}` : 'be gone'}`); process.exit(3); }
    }
    putSteps(b, found.get(b.booklet), fixes[b.booklet]);
  }
  finish(one ? old : { ...old, layout: LAYOUT });
  process.exit(0);
}
function finish(result) {
  fs.writeFileSync(path.join(out, 'scan.json'), JSON.stringify(result, null, 1));
  const file = path.join(out, 'step-rectangles.json'), all = json(file, {}), aside = {};
  for (const [key, c] of Object.entries(all)) {
    const [booklet, step] = key.split('/'), now = result.booklets.find((b) => b.booklet === booklet)?.steps.find((s) => String(s.step) === step);
    if (c.detected && now?.regions[0].page !== c.detected[0].page) { aside[key] = c; delete all[key]; }
  }
  if (!Object.keys(aside).length) return;
  const old = path.join(out, 'step-rectangles-old.json');
  fs.writeFileSync(old, JSON.stringify({ ...json(old, {}), ...aside }, null, 1));
  fs.writeFileSync(file, JSON.stringify(all, null, 1));
}

const round = (r) => r.map((v) => Math.round(v * 10) / 10);
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const inventory = [], callouts = [];
for (const { booklet, pages } of scans) for (const page of pages) for (const p of page.pieces) {
  if (!p.rect) continue;
  (p.element ? inventory : callouts).push({ ...p, booklet, page: page.page });
}
// The build that each piece is for: that of the last step that begins on its page or before it. Step numbers of a booklet's second build are over 10000.
const found = new Map(scans.map(({ booklet, pages }) => [booklet, layoutSteps(pages, starts[booklet])]));
const inside = (c, r) => { const x = (c.rect[0] + c.rect[2]) / 2, y = (c.rect[1] + c.rect[3]) / 2; return r.page === c.page && x >= r.rect[0] && x <= r.rect[2] && y >= r.rect[1] && y <= r.rect[3]; };
const builds = callouts.map((c) => { const all = found.get(c.booklet), s = all.find((o) => o.regions.some((r) => inside(c, r))) ?? all.findLast((o) => o.regions[0].page <= c.page); return `${c.booklet}/${Math.floor((s?.step ?? 0) / 10000)}`; });
const { matches } = inventory.length ? await matchModels(callouts, inventory, pictures, builds) : { matches: [] };
const result = {
  set, layout: LAYOUT,
  booklets: scans.map(({ booklet, pages }) => ({
    booklet,
    steps: found.get(booklet),
    pieces: callouts.flatMap((c, i) => (c.booklet !== booklet ? [] : [{
      page: c.page, quantity: c.quantity, rect: round(union(c.rect, c.label)), picture: c.crop,
      element: matches[i]?.element ?? null, sure: !!matches[i] && matches[i].score < UNSURE && !matches[i].over && !matches[i].color, // over: used more often than the parts list has; color: another piece has the color of the picture
    }])),
  })),
  inventory: inventory.map((p) => ({ element: p.element, quantity: p.quantity, picture: p.crop })),
};
for (const b of result.booklets) putSteps(b, b.steps, fixes[b.booklet]);
finish(result);
fs.writeFileSync(path.join(out, 'parts.json'), JSON.stringify(identify(result.inventory), null, 1));
const steps = result.booklets.reduce((n, b) => n + b.steps.length, 0);
console.log(`${steps} steps, ${callouts.length} pieces in steps (${matches.filter((m) => m.score >= UNSURE).length} uncertain), ${inventory.length} in the parts list`);
