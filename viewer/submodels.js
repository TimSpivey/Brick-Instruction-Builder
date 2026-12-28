// Finds the steps where a model of its own starts, by the box with a faded picture above the parts (see ghost.js), and keeps them in
// ../data/<set>/submodels.json. Such a step needs nothing of what was built before it, so the builder can go on there when an earlier step stopped it.
// Usage: node submodels.js <set>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghostAbove } from './ghost.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const json = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const fileOf = (set) => path.join(ROOT, 'data', set, 'submodels.json');
const stampOf = (set) => ['scan.json', 'step-rectangles.json'].map((f) => { try { return Math.round(fs.statSync(path.join(ROOT, 'data', set, f)).mtimeMs); } catch { return 0; } }).join(' ');

// The steps of a booklet that start a model of their own. None as long as they were not looked for.
export const submodelsOf = (set, booklet) => json(fileOf(set), {}).starts?.[booklet] ?? [];
export const lookedFor = (set) => json(fileOf(set), {}).stamp === stampOf(set);

async function look(set) {
  const { createCanvas } = await import('@napi-rs/canvas'), pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'), { pictures } = await import('./page-pictures.js');
  const SCALE = 3, data = path.join(ROOT, 'data', set), stamp = stampOf(set), scan = json(path.join(data, 'scan.json')), fixed = json(path.join(data, 'step-rectangles.json'), {}), starts = {};
  for (const { booklet, steps, pieces } of scan.booklets) {
    const doc = await pdfjs.getDocument({ url: path.join(ROOT, 'booklets', set, booklet), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise, list = starts[booklet] = [];
    let open = null;
    for (const { step, regions: found } of steps) {
      const regions = fixed[`${booklet}/${step}`]?.regions ?? found, [{ page: n, rect: [l, t, r, b] }] = regions;
      if (!Number.isInteger(step) || regions.length > 1) continue; // with a page of numbered pictures, it is built whole within this step
      const within = ([a, c, d, e]) => (a + d) / 2 > l && (a + d) / 2 < r && (c + e) / 2 > t && (c + e) / 2 < b, own = pieces.filter((p) => p.page === n && p.rect && within(p.rect)).map((p) => p.rect);
      if (!own.length) continue;
      if (open?.n !== n) { const page = await doc.getPage(n), viewport = page.getViewport({ scale: SCALE }); open = { n, page, viewport, look: null, ...await pictures(page, viewport.height / SCALE, pdfjs.OPS) }; }
      const top = Math.min(...own.map((p) => p[1]));
      if (!open.images.some((p) => within(p) && p[3] < top + 1 && p[2] - p[0] > 15)) continue; // drawing a page takes time
      if (!open.look) { const canvas = createCanvas(Math.ceil(open.viewport.width), Math.ceil(open.viewport.height)); open.look = canvas.getContext('2d'); await open.page.render({ canvas, canvasContext: open.look, viewport: open.viewport }).promise; }
      if (ghostAbove(open.images, open.look, SCALE, own, within)) list.push(step);
    }
  }
  fs.writeFileSync(fileOf(set), JSON.stringify({ stamp, starts }, null, 1));
  return starts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const set = process.argv[2];
  if (!/^\w+$/.test(set ?? '')) { console.error('Usage: node submodels.js <set>'); process.exit(1); }
  for (const [booklet, list] of Object.entries(await look(set))) console.log(`${booklet}: ${list.length ? `models of their own start at ${list.join(', ')}` : 'no models of their own'}`);
  process.exit(0);
}
