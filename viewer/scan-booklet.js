// Reads one booklet and prints what it finds as JSON: step numbers, parts boxes,
// the pieces in them and (in the last booklet) the parts list at the back.
// Usage: node scan-booklet.js <pdf> <folder for piece pictures, or --steps to cut none out>
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { openPage, pictures } from './page-pictures.js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const [, , pdf, crops] = process.argv;
const SCALE = 4;          // pixels per PDF point for the piece pictures
const { OPS } = pdfjs;

const doc = await pdfjs.getDocument({ url: pdf, verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise;
const bare = crops === '--steps';
if (!bare) fs.mkdirSync(crops, { recursive: true });
const pages = [];

// Some booklets cut the picture of a piece into tiles of different heights where it lies near another one, and then its rectangle holds only a part of it,
// maybe with a part of its neighbor. On the drawn page the piece is still whole: it is the shape that begins above the left end of its label.
// A piece in the parts list can also be without a rectangle, when it is drawn and not a picture. It is found the same way.
// Returns null when the rectangle has all of it. Otherwise the rectangle of the whole piece, and the background and shape to cut it out with.
function wholePiece({ data, width: W, height: H }, known, label, labels, low) {
  const rect = known ?? [label[0], label[1] - 30, label[0] + 30, label[1]]; // without a rectangle, look above the label
  const px = (v) => Math.round(v * SCALE), grow = Math.max(40, rect[2] - rect[0], rect[3] - rect[1]), l = Math.max(0, px(rect[0] - grow)), t = Math.max(0, px(rect[1] - grow)), w = Math.min(W, px(rect[2] + grow)) - l, size = label[3] - label[1], h = Math.min(H, px(label[3] + (low ? size * 2.5 : 2))) - t;
  // The background is the color all around the label, where no piece can be.
  const near = [];
  for (let x = px(label[0]) - 6; x < px(label[2]) + 6; x++) for (const y of [px(label[3]) + 5, px(label[1]) - 1]) if (x >= 0 && y >= 0 && x < W && y < H) near.push((y * W + x) * 4);
  const flat = [0, 1, 2].map((c) => near.map((i) => data[i + c]).sort((a, b) => a - b)[near.length >> 1]);
  const ink = (x, y) => { const i = ((y + t) * W + x + l) * 4; return Math.abs(data[i] - flat[0]) + Math.abs(data[i + 1] - flat[1]) + Math.abs(data[i + 2] - flat[2]) > 24; };
  const id = new Int32Array(w * h), shapes = [null];
  for (let y0 = 0; y0 < h; y0++) for (let x0 = 0; x0 < w; x0++) {
    if (id[y0 * w + x0] || !ink(x0, y0)) continue;
    const n = shapes.length, o = { n, size: 0, box: [w, h, 0, 0] }, stack = [y0 * w + x0];
    id[y0 * w + x0] = n; shapes.push(o);
    while (stack.length) {
      const j = stack.pop(), x = j % w, y = (j / w) | 0;
      o.size++; if (x < o.box[0]) o.box[0] = x; if (y < o.box[1]) o.box[1] = y; if (x >= o.box[2]) o.box[2] = x + 1; if (y >= o.box[3]) o.box[3] = y + 1;
      for (const [a, b] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) if (a >= 0 && b >= 0 && a < w && b < h && !id[b * w + a] && ink(a, b)) { id[b * w + a] = n; stack.push(b * w + a); }
    }
  }
  const page = (o) => [(o.box[0] + l) / SCALE, (o.box[1] + t) / SCALE, (o.box[2] + l) / SCALE, (o.box[3] + t) / SCALE];
  const own = shapes.slice(1).filter((o) => o.size > 60 && o.box[0] > 0 && o.box[1] > 0 && o.box[2] < w && o.box[3] < h).map((o) => ({ ...o, at: page(o) }))
    .filter(({ at }) => Math.abs(at[0] - label[0]) < 6 && at[3] <= label[3] + size * (low ? 2 : -0.5) && at[3] > label[1] - 13 && at[1] < label[1] - 3)
    .filter(({ at }) => !labels.some((b) => !(low && b === label) && (b[0] + b[2]) / 2 > at[0] && (b[0] + b[2]) / 2 < at[2] && (b[1] + b[3]) / 2 > at[1] && (b[1] + b[3]) / 2 < at[3])).sort((a, b) => b.size - a.size)[0];
  if (!own) return null;
  let missing = 0; // the sparkle on a metal piece may stick out a little
  for (let y = own.box[1]; y < own.box[3]; y++) for (let x = own.box[0]; x < own.box[2]; x++) if (id[y * w + x] === own.n && (x + l < px(rect[0] - 1) || x + l >= px(rect[2] + 1) || y + t < px(rect[1] - 1) || y + t >= px(rect[3] + 1))) missing++;
  if (known && !low && missing < own.size * 0.08) return null;
  return { rect: own.at, flat, mine: (x, y) => { const a = x - l, b = y - t; return a >= 0 && b >= 0 && a < w && b < h && (id[b * w + a] === own.n || !id[b * w + a]); } };
}

for (let n = 1; n <= doc.numPages; n++) {
  const page = await openPage(doc, n);
  const { width, height } = page.getViewport({ scale: 1 });
  const texts = (await page.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({
    s: t.str.trim(), size: t.height, x: t.transform[4], y: height - t.transform[5], w: t.width,
  }));
  const { images, lines, frames } = await pictures(page, height, OPS);
  const unique = new Map(texts.map((t) => [`${t.s}|${t.size.toFixed(0)}|${t.x.toFixed(0)}|${t.y.toFixed(0)}`, t]));
  const all = [...unique.values()];
  const out = { page: n, width, height, lines, big: all.filter((t) => t.size > 20), digits: all.filter((t) => t.size > 11 && /^\d+$/.test(t.s)), pieces: [], boxes: [], substeps: 0,
    arrives: images.filter((r) => r[0] < 2 && r[2] - r[0] > 8 && r[3] - r[1] < 4).map((r) => r[2]) }; // arrows that come in from the page before, as far as they go to the right

  // A picture can be cut into slices side by side, where the page lays another one over it.
  for (let i = 0; i < images.length; i++) for (const o of images) {
    const r = images[i];
    // They can also lie over each other a little (step 143 of 21319). Two pieces side by side never do.
    const near = (d) => Math.abs(o[1] - r[1]) < d && Math.abs(o[3] - r[3]) < d;
    if (o !== r && (near(0.3) && Math.abs(o[0] - r[2]) < 0.9 || near(0.5) && o[0] < r[2] && o[0] > r[2] - 1.2) && r[2] - r[0] > 3) images[i] = Object.assign([r[0], r[1], o[2], r[3]], { sliced: true });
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
  // In the parts list a large piece hangs down beside its label, so its picture ends lower than the label begins.
  const beside = (t) => images
    .filter((r) => r[2] - r[0] > 12 && r[2] - r[0] < 200 && Math.abs(r[0] - t.x) < 6 && r[1] < t.y - t.size - 8 && r[1] > t.y - 150 && r[3] > t.y - t.size - 12 && r[3] <= t.y + t.size * 2)
    .sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))[0];
  const quantities = all.filter((t) => /^\d+x$/.test(t.s) && t.size < 9);
  for (const t of quantities) {
    const small = t.size < 7;
    const id = small && all.find((u) => /^\d{4,8}$/.test(u.s) && Math.abs(u.x - t.x) < 4 && u.y - t.y > 2 && u.y - t.y < 11);
    if (small && !id) continue;
    out.pieces.push({ quantity: parseInt(t.s), element: id ? id.s : null, label: [t.x, t.y - t.size, t.x + t.w, t.y], rect: above(t) ?? null });
    if (id && !out.pieces.at(-1).rect) Object.assign(out.pieces.at(-1), { low: true, rect: beside(t) ?? null });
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

  if (!bare && out.pieces.some((p) => p.rect || p.element)) {
    const viewport = page.getViewport({ scale: SCALE });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
    const drawn = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), labels = out.pieces.map((p) => p.label);
    out.pieces.forEach((p, i) => {
      if (!p.rect && !p.element) return; // a number without a picture in a step says how often to build something
      const whole = wholePiece(drawn, p.rect, p.label, labels, p.low);
      if (whole) p.rect = whole.rect;
      if (!p.rect) return;
      const [l, t, r, b] = p.rect.map((v, k) => (k < 2 ? Math.floor(v - 1) : Math.ceil(v + 1)) * SCALE);
      const crop = createCanvas(r - l, b - t);
      const pen = crop.getContext('2d');
      pen.drawImage(canvas, -l, -t);
      if (whole) { // without what belongs to its neighbors
        const cut = pen.getImageData(0, 0, r - l, b - t);
        for (let y = 0; y < b - t; y++) for (let x = 0; x < r - l; x++) if (!whole.mine(x + l, y + t)) for (let c = 0; c < 3; c++) cut.data[(y * (r - l) + x) * 4 + c] = whole.flat[c];
        pen.putImageData(cut, 0, 0);
        p.whole = true;
      }
      p.crop = p.element ? `${p.element}.png` : `${path.basename(pdf, '.pdf')}-p${n}-${i}.png`;
      fs.writeFileSync(path.join(crops, p.crop), crop.toBuffer('image/png'));
    });
  }
  page.cleanup();
  pages.push(out);
}
process.stdout.write(JSON.stringify({ booklet: path.basename(pdf), pages }), () => process.exit(0));
