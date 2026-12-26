// node cut-decals.js <set>
// Cuts the prints and stickers listed in data\<set>\decals.json out of the booklet pages or a scan of the sticker sheet
// and saves them as data\<set>\pieces\decals\<image>. Those pictures are LEGO's artwork, so git ignores them: they stay
// on this PC.
//
// An entry of decals.json: { image, cut or sheet, on, face or curve }
//   cut:  { booklet, page, corners, keep }. corners: the piece's face on the page, [top left, top right, bottom left]
//         in points; keep: [left, top, right, bottom], the part of the face that is kept, from 0 to 1.
//         Handles dark prints on clear pieces only: what is lighter than the ink becomes transparent.
//   sheet: { file, size, stickers }. file: a flat, upright scan in stickers\; size: the picture's width and height in
//         scan pixels; stickers: [{ box, at }], the box around each sticker without its number tab, and where its middle
//         goes from the picture's middle. The white of the sheet around a sticker becomes transparent.
//   on:   { booklet, model, piece }: the line that places the piece, in a submodel of that booklet or, without "model",
//         in the booklet's own model.
//   face, curve: where the picture lies on the LDraw part, see public\decal-shape.js.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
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

// Cuts stickers out of a scan. The sheet is white, so all white that is joined to the edge of a sticker's box is not sticker.
async function cutSheet({ file, size, stickers }) {
  const scan = await loadImage(path.join(HERE, '..', 'stickers', path.basename(file))), made = createCanvas(...size), pen = made.getContext('2d');
  for (const { box: [l, t, r, b], at } of stickers) {
    const w = r - l, h = b - t, one = createCanvas(w, h), g = one.getContext('2d');
    g.drawImage(scan, l, t, w, h, 0, 0, w, h);
    const pixels = g.getImageData(0, 0, w, h), { data } = pixels, outside = new Uint8Array(w * h), queue = [];
    const visit = (x, y) => {
      const i = y * w + x;
      if (x < 0 || y < 0 || x >= w || y >= h || outside[i] || Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) < 215) return;
      outside[i] = 1; queue.push([x, y]);
    };
    for (let x = 0; x < w; x++) { visit(x, 0); visit(x, h - 1); }
    for (let y = 0; y < h; y++) { visit(0, y); visit(w - 1, y); }
    while (queue.length) { const [x, y] = queue.pop(); visit(x + 1, y); visit(x - 1, y); visit(x, y + 1); visit(x, y - 1); }
    // The pixels next to the white are mixed with it, so they go too.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let near = false;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) near ||= outside[Math.min(h - 1, Math.max(0, y + j)) * w + Math.min(w - 1, Math.max(0, x + i))] === 1;
      if (near) data[(y * w + x) * 4 + 3] = 0;
    }
    g.putImageData(pixels, 0, 0);
    pen.drawImage(one, Math.round(size[0] / 2 + at[0] - w / 2), Math.round(size[1] / 2 + at[1] - h / 2));
  }
  return made;
}

for (const { image, cut, sheet, face } of list) {
  if (sheet) {
    await fsp.writeFile(path.join(out, image), (await cutSheet(sheet)).toBuffer('image/png'));
    console.log(`${image}: ${sheet.size.join(' x ')}`);
  }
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
