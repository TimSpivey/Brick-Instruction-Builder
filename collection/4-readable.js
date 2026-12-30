// Stage 4: downloads booklets and lets the app's step finder read them (nothing is built). Writes readable.json.
// Usage: node 4-readable.js <set number> ...       PDFs stay in booklets\, which never goes to GitHub.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HERE, ROOT, each, fetchOnce, read, write } from './fetch.js';
import { layoutSteps } from '../viewer/step-layout.js';

const run = promisify(execFile), found = read('readable.json', {}), list = read('booklets.json');
// LEGO lists some booklets twice, printed for different parts of the world (V29, V39...). The first of each title is kept.
export function oneEdition(booklets) {
  const kept = new Map();
  for (const b of booklets) {
    const edition = b.title.match(/\bV\.?\s?(\d+(?:\/\d+)*)/i)?.[1] ?? '';
    const key = b.title.replace(/\bV\.?\s?\d+(\/\d+)*.*/i, '').replace(/^BI\s*\d+\/\d+\w*/i, '').trim();
    if (!kept.has(key)) kept.set(key, { ...b, edition });
  }
  return [...kept.values()];
}
const builds = (steps) => {
  const runs = new Map();
  for (const s of steps.map((x) => x.step).filter(Number.isInteger)) { const r = Math.floor(s / 10000); if (!runs.has(r)) runs.set(r, new Set()); runs.get(r).add(s % 10000); }
  return [...runs.values()].map((r) => ({ last: Math.max(...r), found: r.size }));
};
// Older booklets print their step numbers in another size than the app looks for by itself. It can read them once step 1 is pointed out.
// This points it out: in the size of which most numbers stand right under a parts box.
export function startOf(pages) {
  const sizes = new Map();
  for (const page of pages) for (const t of page.digits) {
    const top = t.y - t.size * 0.8;
    if (Number(t.s) > 400 || !page.pieces.some((p) => !p.element && p.label[0] > t.x - 6 && p.label[3] <= top + 4 && top - p.label[3] < 40)) continue;
    const size = Math.round(t.size * 2) / 2;
    if (!sizes.has(size)) sizes.set(size, []);
    sizes.get(size).push({ n: Number(t.s), page: page.page, t });
  }
  const best = [...sizes].map(([size, l]) => ({ size, l, many: new Set(l.map((o) => o.n)).size, one: l.find((o) => o.n === 1) })).filter((o) => o.one).sort((a, b) => b.many - a.many)[0];
  if (!best) return null;
  const { page, t } = best.one;
  return { page, rect: [t.x - 5, Math.max(0, t.y - t.size - 60), t.x + 250, t.y + 150], only: true, size: best.size };
}
let failed = 0;
if (process.argv[1]?.endsWith('4-readable.js')) await each(process.argv.slice(2).filter((n) => !found[n]), 3, async (number) => {
  try {
    const booklets = [];
    for (const { file, title } of oneEdition(list[number].booklets)) {
      const pdf = `booklets/${number}/${file}`, body = await fetchOnce(`https://www.lego.com/cdn/product-assets/product.bi.core.pdf/${encodeURIComponent(file)}`, pdf);
      if (!body?.subarray(0, 1024).includes('%PDF-')) { booklets.push({ file, title, gone: true }); continue; }
      const began = Date.now();
      const kept = path.join(HERE, 'scans', number, `${file}.json.gz`);
      let scan;
      try {
        if (fs.existsSync(kept)) scan = JSON.parse(zlib.gunzipSync(fs.readFileSync(kept)));
        else {
          scan = JSON.parse((await run(process.execPath, ['scan-booklet.js', path.join(HERE, pdf), '--steps'], { cwd: path.join(ROOT, 'viewer'), maxBuffer: 1 << 29, timeout: 300_000 })).stdout);
          fs.mkdirSync(path.dirname(kept), { recursive: true });
          fs.writeFileSync(kept, zlib.gzipSync(JSON.stringify(scan)));
        }
      } catch (e) { booklets.push({ file, title, unreadable: String(e.message).split('\n').at(-2)?.slice(0, 200) ?? 'failed' }); continue; }
      const { pages } = scan, pieces = pages.flatMap((p) => p.pieces), inventory = pieces.filter((p) => p.element), start = startOf(pages);
      booklets.push({
        file, title, megabytes: Math.round(body.length / 1e5) / 10, seconds: Math.round((Date.now() - began) / 1000), pages: pages.length,
        texts: pages.reduce((n, p) => n + p.digits.length, 0), asIs: builds(layoutSteps(pages)), pointed: start && { size: start.size, builds: builds(layoutSteps(pages, [start])) },
        called: pieces.filter((p) => !p.element).reduce((n, p) => n + p.quantity, 0), inventory: Object.fromEntries(inventory.map((p) => [p.element, p.quantity])),
      });
    }
    found[number] = booklets;
    write('readable.json', found);
  } catch (e) { failed++; console.error(number, e.message); }
});
if (process.argv[1]?.endsWith('4-readable.js')) console.log(`${Object.keys(found).length} sets read in all, ${failed} failed now`);
