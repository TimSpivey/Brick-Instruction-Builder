// node animate/tour-pictures.mjs <folder>
// Pictures for the tour of 76467 (tour.py): the cover of The Quibbler, straightened from page 11 of booklet 2, and the four
// projector slides side by side. LEGO's artwork, so they stay on this PC.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(path.join(root, 'viewer', 'x.js'));
const { createCanvas, loadImage } = need('@napi-rs/canvas'), pdfjs = await import(pathToFileURL(need.resolve('pdfjs-dist/legacy/build/pdf.mjs')));
const out = path.resolve(process.argv[2]), save = (c, f) => fs.writeFileSync(path.join(out, f), c.toBuffer('image/png'));
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(path.join(root, 'booklets/76467/6619358.pdf'))), verbosity: 0 }).promise, page = await doc.getPage(11);
const s = 16, zoom = createCanvas(75 * s, 65 * s), g = zoom.getContext('2d'); g.translate(-400 * s, -180 * s);
await page.render({ canvasContext: g, viewport: page.getViewport({ scale: s }) }).promise;
// Corners of the cover in that picture: top left, top right, bottom left
const [a, b, c] = [[186, 456], [444, 216], [822, 682]], w = 640, h = 960, cover = createCanvas(w, h), x = cover.getContext('2d');
const m = [(b[0] - a[0]) / w, (b[1] - a[1]) / w, (c[0] - a[0]) / h, (c[1] - a[1]) / h, a[0], a[1]], d = m[0] * m[3] - m[1] * m[2];
x.imageSmoothingQuality = 'high'; x.setTransform(m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d); x.filter = 'blur(6px)'; x.drawImage(zoom, 0, 0); save(cover, 'quibbler.png');
const strip = createCanvas(4 * 640, 768), y = strip.getContext('2d'); y.fillStyle = '#fff'; y.fillRect(0, 0, strip.width, strip.height); y.filter = 'blur(3px)';
for (const [i, name] of ['cloak', 'stone', 'wand', 'hallows'].entries()) y.drawImage(await loadImage(path.join(root, 'data/76467/pieces/decals', name + '.png')), i * 640, 0);
save(strip, 'strip.png');
