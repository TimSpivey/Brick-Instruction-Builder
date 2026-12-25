// Reads one booklet and prints what it finds as JSON: step numbers, parts boxes,
// the pieces in them and (in the last booklet) the parts list at the back.
// Usage: node scan-booklet.js <pdf> <folder for piece pictures>
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const [, , pdf, crops] = process.argv;
const SCALE = 4;          // pixels per PDF point for the piece pictures
const { OPS } = pdfjs;
const multiply = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

const doc = await pdfjs.getDocument({ url: pdf, verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise;
fs.mkdirSync(crops, { recursive: true });
const pages = [];

// Rectangles are [left, top, right, bottom] in PDF points with the origin at the page's top left.
async function pictures(page, height) {
  const list = await page.getOperatorList();
  const images = [], lines = [];
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  list.fnArray.forEach((fn, i) => {
    const a = list.argsArray[i];
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() ?? m;
    else if (fn === OPS.transform) m = multiply(m, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (a[0]) m = multiply(m, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() ?? m;
    else if (fn === OPS.paintImageXObject) {
      const xs = [m[4], m[4] + m[0] + m[2]], ys = [m[5], m[5] + m[1] + m[3]];
      images.push([Math.min(...xs), height - Math.max(...ys), Math.max(...xs), height - Math.min(...ys)]);
    } else if (fn === OPS.constructPath && a[2] && a[0] !== OPS.endPath) {
      const [x0, y0, x1, y1] = a[2];
      const r = [x0, height - y1, x1, height - y0];
      const w = x1 - x0, h = y1 - y0;
      if ((w < 2 && h > 60) || (h < 2 && w > 60)) lines.push(r);
    }
  });
  return { images, lines };
}

for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const { width, height } = page.getViewport({ scale: 1 });
  const texts = (await page.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({
    s: t.str.trim(), size: t.height, x: t.transform[4], y: height - t.transform[5], w: t.width,
  }));
  const { images, lines } = await pictures(page, height);
  const unique = new Map(texts.map((t) => [`${t.s}|${t.size.toFixed(0)}|${t.x.toFixed(0)}|${t.y.toFixed(0)}`, t]));
  const all = [...unique.values()];
  const out = { page: n, width, height, lines, big: all.filter((t) => t.size > 20), pieces: [], boxes: [], substeps: 0 };

  // The picture that sits right above a "2x" label, starting at the same left edge.
  const above = (t) => images
    .filter((r) => r[2] - r[0] > 3 && r[3] - r[1] > 3 && Math.abs(r[0] - t.x) < 6 && r[3] <= t.y - t.size * 0.55 && r[3] > t.y - t.size - 12)
    .sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))[0];
  const quantities = all.filter((t) => /^\d+x$/.test(t.s) && t.size < 9);
  for (const t of quantities) {
    const small = t.size < 7;
    const id = small && all.find((u) => /^\d{5,8}$/.test(u.s) && Math.abs(u.x - t.x) < 4 && u.y - t.y > 2 && u.y - t.y < 11);
    if (small && !id) continue;
    out.pieces.push({ quantity: parseInt(t.s), element: id ? id.s : null, label: [t.x, t.y - t.size, t.x + t.w, t.y], rect: above(t) ?? null });
  }
  for (const p of out.pieces) {
    if (p.element) continue;
    const [x, y] = [(p.label[0] + p.label[2]) / 2, (p.label[1] + p.label[3]) / 2];
    const box = images.filter((r) => r[2] - r[0] > 40 && r[2] - r[0] < width * 0.97 && r[3] - r[1] > 25 && r[3] - r[1] < height * 0.6 && r[0] < x && r[2] > x && r[1] < y && r[3] > y + 1)
      .sort((a, b) => (a[2] - a[0]) * (a[3] - a[1]) - (b[2] - b[0]) * (b[3] - b[1]))[0];
    if (box && !out.boxes.some((b) => b.every((v, i) => Math.abs(v - box[i]) < 3))) out.boxes.push(box);
  }

  if (out.pieces.some((p) => p.rect)) {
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
