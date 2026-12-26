// node cut-decals.js <set>
// Cuts the prints and stickers listed in data\<set>\decals.json out of the booklet pages, straightens them and saves
// them as data\<set>\pieces\decals\<image>. Those pictures are LEGO's artwork, so git ignores them: they stay on this PC.
// A picture without "cut" (a scan, say) is put in that folder by hand and left alone here.
//
// An entry of decals.json: { image, cut, on, face }
//   cut:  { booklet, page, corners, keep }. corners: the piece's face on the page, [top left, top right, bottom left]
//         in points; keep: [left, top, right, bottom], the part of the face that is kept, from 0 to 1.
//   on:   { booklet, model, piece }: the line of a submodel of that booklet that places the piece.
//   face: the same three corners on the LDraw part.
// This handles dark prints on clear pieces only: what is lighter than the ink becomes transparent.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), DATA = path.join(HERE, '..', 'data');
const SCALE = 12, FINE = 16;   // pixels per page point, and per LDraw unit of the saved picture
const INK = 30, CLEAR = 178, SOLID = 108; // the color saved, and the brightness from which a spot is clear or solid ink

const set = process.argv[2];
if (!/^\w+$/.test(set ?? '')) { console.error('Usage: node cut-decals.js <set>'); process.exit(2); }
const list = JSON.parse(await fsp.readFile(path.join(DATA, set, 'decals.json'), 'utf8'));
const out = path.join(DATA, set, 'pieces', 'decals');
await fsp.mkdir(out, { recursive: true });
const length = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

for (const { image, cut, face } of list) {
  if (!cut) continue;
  const [tl, tr, bl] = cut.corners, [l, t, r, b] = cut.keep ?? [0, 0, 1, 1];
  const xs = [tl[0], tr[0], bl[0], tr[0] + bl[0] - tl[0]], ys = [tl[1], tr[1], bl[1], tr[1] + bl[1] - tl[1]];
  const x0 = Math.min(...xs) - 2, y0 = Math.min(...ys) - 2, w = Math.ceil((Math.max(...xs) + 2 - x0) * SCALE), h = Math.ceil((Math.max(...ys) + 2 - y0) * SCALE);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await fsp.readFile(path.join(HERE, '..', 'booklets', set, cut.booklet))),
    wasmUrl: pathToFileURL(path.join(HERE, 'node_modules/pdfjs-dist/wasm')).href + '/', verbosity: 0 }).promise;
  const page = await doc.getPage(cut.page), canvas = createCanvas(w, h);
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: page.getViewport({ scale: SCALE, offsetX: -x0 * SCALE, offsetY: -y0 * SCALE }) }).promise;
  const { data } = canvas.getContext('2d').getImageData(0, 0, w, h);
  const light = (x, y) => { const i = (Math.min(h - 1, Math.max(0, y | 0)) * w + Math.min(w - 1, Math.max(0, x | 0))) * 4; return 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]; };
  // The booklet's pictures are coarse: averaging over one of their pixels takes the steps out of the lines.
  const smooth = (x, y) => { let sum = 0, n = 0; for (let i = -4; i <= 4; i += 2) for (let j = -4; j <= 4; j += 2) { const k = Math.exp(-(i * i + j * j) / 12); sum += k * light(x + i, y + j); n += k; } return sum / n; };
  const W = Math.round(length(face[0], face[1]) * FINE), H = Math.round(length(face[0], face[2]) * FINE);
  const made = createCanvas(W, H), pen = made.getContext('2d'), pixels = pen.createImageData(W, H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = (i + 0.5) / W, v = (j + 0.5) / H, k = (j * W + i) * 4;
    pixels.data.fill(INK, k, k + 3);
    if (u < l || u > r || v < t || v > b) continue;
    const at = (n) => tl[n] + u * (tr[n] - tl[n]) + v * (bl[n] - tl[n]);
    pixels.data[k + 3] = 255 * Math.min(1, Math.max(0, (CLEAR - smooth((at(0) - x0) * SCALE, (at(1) - y0) * SCALE)) / (CLEAR - SOLID)));
  }
  pen.putImageData(pixels, 0, 0);
  await fsp.writeFile(path.join(out, image), made.toBuffer('image/png'));
  await doc.loadingTask?.destroy();
  console.log(`${image}: ${W} x ${H}`);
}
