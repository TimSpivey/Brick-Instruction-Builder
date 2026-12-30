// Reads one booklet and prints what it finds as JSON: step numbers, parts boxes,
// the pieces in them and (in the last booklet) the parts list at the back.
// A copy of ..\viewer\scan-booklet.js that also reads booklets whose pages have a hidden print margin (seen in sets of 2012).
// There the page starts at 35 points instead of 0, and the app's own scanner cuts the piece pictures out beside the pieces.
// Usage: node scan-booklet.js <pdf> <folder for piece pictures, or --steps to cut none out>
import fs from 'node:fs';
import path from 'node:path';
import { pictures } from '../viewer/page-pictures.js';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const from = createRequire(new URL('../viewer/package.json', import.meta.url)); // the viewer's own packages
const { createCanvas } = from('@napi-rs/canvas'), pdfjs = await import(pathToFileURL(from.resolve('pdfjs-dist/legacy/build/pdf.mjs')));

const [, , pdf, crops] = process.argv;
const SCALE = 4;          // pixels per PDF point for the piece pictures
const { OPS } = pdfjs;

const doc = await pdfjs.getDocument({ url: pdf, verbosity: 0, standardFontDataUrl: '../viewer/node_modules/pdfjs-dist/standard_fonts/' }).promise;
const bare = crops === '--steps';
if (!bare) fs.mkdirSync(crops, { recursive: true });
const pages = [];

for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const { width, height } = page.getViewport({ scale: 1 }), [left, low] = page.view;
  const texts = (await page.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({
    s: t.str.trim(), size: t.height, x: t.transform[4] - left, y: height + low - t.transform[5], w: t.width,
  }));
  const { images, lines, frames } = await pictures(page, height + low, OPS);
  for (const r of [...images, ...lines, ...frames]) { r[0] -= left; r[2] -= left; }
  const unique = new Map(texts.map((t) => [`${t.s}|${t.size.toFixed(0)}|${t.x.toFixed(0)}|${t.y.toFixed(0)}`, t]));
  const all = [...unique.values()];
  const out = { page: n, width, height, lines, big: all.filter((t) => t.size > 20), digits: all.filter((t) => t.size > 11 && /^\d+$/.test(t.s)), pieces: [], boxes: [], substeps: 0 };

  // A picture can be cut into slices side by side, where the page lays another one over it.
  for (let i = 0; i < images.length; i++) for (const o of images) {
    const r = images[i];
    if (o !== r && Math.abs(o[1] - r[1]) < 0.3 && Math.abs(o[3] - r[3]) < 0.3 && Math.abs(o[0] - r[2]) < 0.9 && r[2] - r[0] > 3) images[i] = Object.assign([r[0], r[1], o[2], r[3]], { sliced: true });
  }
  // Or into slices on top of each other (step 14 of booklet 4). Only for pictures as small as a piece, as the parts box itself comes in pieces too.
  for (let i = 0; i < images.length; i++) for (const o of images) {
    const r = images[i];
    if (o !== r && r[2] - r[0] < 80 && Math.abs(o[0] - r[0]) < 0.3 && Math.abs(o[2] - r[2]) < 0.3 && Math.abs(o[1] - r[3]) < 0.9 && r[3] - r[1] > 3 && o[3] - o[1] > 3) images[i] = Object.assign([r[0], r[1], r[2], o[3]], { sliced: true });
  }
  // The picture that sits right above a "2x" label, starting at the same left edge.
  const above = (t) => images
    .filter((r) => r[2] - r[0] > 3 && r[3] - r[1] > 3 && Math.abs(r[0] - t.x) < 6 && r[3] <= t.y - t.size * 0.55 && r[3] > t.y - t.size - 12)
    .sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))[0];
  const quantities = all.filter((t) => /^\d+x$/.test(t.s) && t.size < 9);
  for (const t of quantities) {
    const small = t.size < 7;
    const id = small && all.find((u) => /^\d{4,8}$/.test(u.s) && Math.abs(u.x - t.x) < 4 && u.y - t.y > 2 && u.y - t.y < 11);
    if (small && !id) continue;
    out.pieces.push({ quantity: parseInt(t.s), element: id ? id.s : null, label: [t.x, t.y - t.size, t.x + t.w, t.y], rect: above(t) ?? null });
    if (out.pieces.at(-1).rect?.sliced) out.pieces.at(-1).sliced = true;
  }
  for (const p of out.pieces) {
    if (p.element) continue;
    const [x, y] = [(p.label[0] + p.label[2]) / 2, (p.label[1] + p.label[3]) / 2];
    const around = (list) => list.filter((r) => r[2] - r[0] > 40 && r[2] - r[0] < width * 0.97 && r[3] - r[1] > 25 && r[3] - r[1] < height * 0.6 && r[0] < x && r[2] > x && r[1] < y && r[3] > y + 1)
      .sort((a, b) => (a[2] - a[0]) * (a[3] - a[1]) - (b[2] - b[0]) * (b[3] - b[1]))[0];
    const box = around(images) ?? around(frames); // some booklets draw the parts box as a shape (60494)
    if (box && !out.boxes.some((b) => b.every((v, i) => Math.abs(v - box[i]) < 3))) out.boxes.push(box);
  }

  if (!bare && out.pieces.some((p) => p.rect)) {
    const viewport = page.getViewport({ scale: SCALE });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
    out.pieces.forEach((p, i) => {
      if (!p.rect) return;
      const [l, t, r, b] = p.rect.map((v, k) => (k < 2 ? Math.floor(v - 1) : Math.ceil(v + 1)) * SCALE);
      const crop = createCanvas(r - l, b - t);
      crop.getContext('2d').drawImage(canvas, -l, -t);
      p.crop = p.element ? `${p.element}.png` : `${path.basename(pdf, '.pdf')}-p${n}-${i}.png`;
      fs.writeFileSync(path.join(crops, p.crop), crop.toBuffer('image/png'));
    });
  }
  page.cleanup();
  pages.push(out);
}
process.stdout.write(JSON.stringify({ booklet: path.basename(pdf), pages }), () => process.exit(0));
