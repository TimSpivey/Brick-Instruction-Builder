// Reads the printed numbers of every page and the small pictures beside the smaller ones (12.1, 12.2, 12.3), without building anything, for the steps list.
// ../data/<set>/substeps-found.json: { read, booklets: { "<booklet>": [{ page, width, height, bag, numbers: [{ n, x, y }], small: [{ n, box, rect, sticker, turned }], boxes: [{ box, rect }], single: [box], signs: [{ rect, sticker }] }] } }
// "numbers" are as large as step numbers, "small" are those of the small pictures: "rect" is the picture, "box" the frame around it, both null if not found.
// "boxes" are frames without numbers where pieces are put together, as the red or green arrows in them show (step 25 of build 2 of booklet 1 of 60494).
// "single" are the other frames without numbers: they show one piece larger, or from its other side.
// "sticker" is the number in the sign of a sticker that goes on in that picture, which is then part of "rect". "turned": seen from another side than the one before.
// Usage: node find-substeps.js <set>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { bookletsOf } from './booklets.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = 4; // goes up when this program finds them in another way
const fileOf = (set) => path.join(ROOT, 'data', set, 'substeps-found.json');
const stampOf = (set) => `${VERSION} ${bookletsOf(ROOT, set).map((b) => `${b} ${fs.statSync(path.join(ROOT, 'booklets', set, b)).size}`).join(' ')}`;
const known = new Map(); // set -> { modified, value }
// What was found in the pages of a set: { booklet: pages }, or null as long as they were not read.
export function pagesOf(set) {
  try {
    const { mtimeMs } = fs.statSync(fileOf(set)), had = known.get(set);
    if (had?.modified === mtimeMs) return had.value;
    const all = JSON.parse(fs.readFileSync(fileOf(set), 'utf8')), value = all.read === stampOf(set) ? all.booklets : null;
    known.set(set, { modified: mtimeMs, value });
    return value;
  } catch { return null; }
}

const size = (r) => (r[2] - r[0]) * (r[3] - r[1]), round = (r) => r && r.map((v) => Math.round(v * 10) / 10);
const over = (r, x, y) => x > r[0] && x < r[2] && y > r[1] && y < r[3];
const holds = (a, b) => b[0] >= a[0] - 1 && b[1] >= a[1] - 1 && b[2] <= a[2] + 1 && b[3] <= a[3] + 1;
const well = (a, b) => b[0] > a[0] + 4 && b[1] > a[1] + 4 && b[2] < a[2] - 4 && b[3] < a[3] - 4;

const isSticker = (t) => /^\d{1,2}$/.test(t.s) && t.size > 8.5 && t.size < 15.6; // only asked for a number within a sign, and those come in several sizes (21319)
// Which sign goes with which small picture: the nearest one, in the same box or outside all of them. shown: [{ rect, box }].
export function signsBy(signs, texts, shown, frames) {
  const answer = shown.map(() => null);
  for (const rect of signs) {
    const [x, y] = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2], sticker = Number(texts.find((t) => isSticker(t) && over(rect, t.x + 2, t.y - 3))?.s) || null;
    const near = shown.map(({ rect: r, box }, i) => ({ i, far: !r || (box ? !over(box, x, y) : frames.some((f) => size(f) > 2 * size(rect) && over(f, x, y))) ? Infinity : Math.hypot(Math.max(0, r[0] - rect[2], rect[0] - r[2]), Math.max(0, r[1] - rect[3], rect[1] - r[3])) })).sort((a, b) => a.far - b.far)[0];
    if (!(near?.far < 60)) continue;
    const own = answer[near.i] ??= {};
    if (sticker) Object.assign(own, { sticker, rect }); else own.turned = true;
  }
  return answer;
}
export const together = (a, b) => a.map((v, k) => Math[k < 2 ? 'min' : 'max'](v, b[k]));

// Gives each number its picture, so that all of them together fit best. A picture starts right of its number or right under it.
// between: frames of smaller boxes. A picture is often behind such a box, whose arrow points at it (step 151 of 21319).
function pair(numbers, images, between = []) {
  const largest = Math.max(...images.map(size), 1), slight = (r) => 20 * (1 - Math.sqrt(size(r) / largest)); // drops of water beside a bottle are no picture
  const skipped = (t, r) => between.filter((b) => b[0] > t.x && b[2] < r[0] + 4 && b[1] < Math.max(r[3], t.y) && b[3] > Math.min(r[1], t.y)).reduce((sum, b) => sum + b[2] - b[0], 0);
  const cost = (t, r) => Math.hypot(Math.max(0, r[0] - t.x - skipped(t, r)), Math.max(0, r[1] - t.y, t.y - r[3])) + Math.min(30, Math.max(0, t.x - r[0] - 15) / 3) + slight(r);
  let best = null, least = Infinity;
  const near = numbers.map((t) => images.map((r, i) => ({ i, far: cost(t, r) })).filter((o) => o.far < 130).sort((a, b) => a.far - b.far).slice(0, 5));
  const go = (k, used, sum) => {
    if (sum >= least) return;
    if (k === numbers.length) { least = sum; best = [...used]; return; }
    for (const { i, far } of near[k]) if (!used.includes(i)) go(k + 1, [...used, i], sum + far);
    go(k + 1, [...used, -1], sum + 200); // no picture for this one
  };
  go(0, [], 0);
  return best.map((i) => images[i] ?? null);
}
// texts: the page's texts as { s, size, x, y }, with y at the foot of the text.
export function smallPictures(texts, { images, frames, signs }, width, height) {
  const numbers = texts.filter((t) => /^[1-9]$/.test(t.s) && t.size > 15.5 && t.size < 25); // 15 is the number of a sticker
  if (!numbers.length) return [];
  // A picture can come in slices, side by side or on top of each other.
  const whole = images.filter((r) => r[2] - r[0] > 3 && r[3] - r[1] > 3).map((r) => [...r]);
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < whole.length && !again; i++) for (let j = 0; j < whole.length && !again; j++) {
      const a = whole[i], b = whole[j];
      if (i === j) continue;
      const beside = Math.abs(a[1] - b[1]) < 0.3 && Math.abs(a[3] - b[3]) < 0.3 && Math.abs(b[0] - a[2]) < 1.5, below = Math.abs(b[1] - a[3]) < 1.5 && b[0] > a[0] - 1 && b[2] < a[2] + 1;
      if (beside || below) { whole[i] = [Math.min(a[0], b[0]), a[1], Math.max(a[2], b[2]), b[3]]; whole.splice(j, 1); again = true; }
    }
  }
  const boxes = [...frames, ...whole].filter((r) => size(r) < 0.6 * width * height && r[2] - r[0] > 60 && r[3] - r[1] > 30);
  const groups = new Map();
  for (const t of numbers) {
    const box = t.size < 19 ? boxes.filter((r) => over(r, t.x + 2, t.y - 4) && whole.filter((o) => well(r, o) && size(o) > 300).length).sort((a, b) => frames.includes(b) - frames.includes(a) || size(b) - size(a))[0] : null; // the picture of the model can reach behind a box (step 56 of 21319)
    const key = box ? round(box).join() : t.size < 19 ? 'loose' : 'page';
    if (!groups.has(key)) groups.set(key, { box: box ?? null, numbers: [] });
    if (!groups.get(key).numbers.some((o) => o.s === t.s && Math.abs(o.x - t.x) < 2 && Math.abs(o.y - t.y) < 2)) groups.get(key).numbers.push(t);
  }
  const all = [...groups.values()].flatMap(({ box, numbers: own }) => {
    const inner = frames.filter((f) => (box ? well(box, f) : size(f) < 0.4 * width * height)); // a box within this one, such as the parts of 34.2 of 21319
    let list = whole.filter((r) => (box ? well(box, r) && !inner.some((f) => holds(f, r)) : !boxes.some((b) => size(b) > size(r) && frames.includes(b) && holds(b, r))) && size(r) > (box ? 150 : 900) && size(r) < 0.5 * width * height);
    // A glow around a picture is a larger one that holds it. What is small in a picture, such as a sign, is part of it.
    // Something small that is as wide as the picture itself is only a slice of it (62.3 of build 2 of booklet 1 of 60494).
    list = list.filter((r) => !list.some((o) => o !== r && holds(r, o) && size(o) > (o[2] - o[0] < r[2] - r[0] - 4 ? 0.25 : 0.4) * size(r) && size(o) < size(r))).filter((r, _, all) => !all.some((o) => o !== r && holds(o, r) && size(o) > size(r)));
    own.sort((a, b) => a.s - b.s);
    const found = own.length < 9 ? pair(own, list, inner) : own.map(() => null);
    // Drops of water right above a bottle are nearer to the number than the bottle, and belong to its picture (67.2 of build 2 of booklet 1 of 60494).
    found.forEach((r, i) => {
      const under = r && box && list.find((o) => !found.includes(o) && size(o) > size(r) && Math.max(o[1] - r[3], r[1] - o[3]) < 2 && Math.min(o[2], r[2]) - Math.max(o[0], r[0]) > 0.5 * Math.min(r[2] - r[0], o[2] - o[0]));
      if (under) found[i] = together(r, under);
    });
    return own.map((t, i) => ({ n: Number(t.s), x: Math.round(t.x), y: Math.round(t.y), box: round(box), rect: round(found[i]) }));
  });
  const beside = signsBy(signs, texts, all, frames);
  return all.map((o, i) => { const { sticker, turned, rect } = beside[i] ?? {}; return { ...o, ...(sticker && { sticker, rect: round(together(o.rect, rect)) }), ...(turned && { turned }) }; });
}
// Frames with pictures in them and no number. A parts box says how many of each there are, and "1:1" is a piece at its real size, for measuring.
export function plainBoxes(texts, { images, frames }, width, height) {
  return frames.filter((r) => size(r) > 900 && size(r) < 0.4 * width * height && !texts.some((t) => over(r, t.x + 2, t.y - 3) && (/^\d+:\d+$/.test(t.s) || /^\d+x$/.test(t.s) && t.size < 12 || /^[1-9]$/.test(t.s) && t.size > 15.5))).flatMap((box) => {
    const own = images.filter((r) => size(r) > 100 && well(box, r)), outer = own.filter((r) => !own.some((o) => o !== r && holds(o, r) && size(o) > size(r)));
    return outer.reduce((sum, r) => sum + size(r), 0) < 0.12 * size(box) ? [] : [{ box: round(box), rect: round(outer.reduce(together)) }];
  });
}
// How much of an arrow is drawn in a box: dots of a thin red or green line with the box's own color on both sides. A red piece is wider than that.
// Without an arrow, a box shows one piece larger, or from its other side. In four sets, that had 0 dots, and boxes with arrows 40 or more.
const FINE = 2; // dots per point
function arrowDots({ data, width, height }) {
  const at = (x, y) => (y * width + x) * 4, back = at(Math.round(width / 2), 5 * FINE), paper = (x, y) => x >= 0 && y >= 0 && x < width && y < height && [0, 1, 2].every((k) => Math.abs(data[at(x, y) + k] - data[back + k]) < 24);
  const coloured = (x, y) => { const [r, g, b] = data.subarray(at(x, y), at(x, y) + 3); return r > 170 && g < 80 && b < 90 || g > 110 && r < 90 && b < 130 && g > b + 40; };
  let thin = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (coloured(x, y) && [[4, 0], [0, 4], [3, 3], [3, -3]].some(([dx, dy]) => paper(x + dx, y + dy) && paper(x - dx, y - dy))) thin++;
  return thin;
}

async function read(set) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'), { openPage, pictures } = await import('./page-pictures.js'), stamp = stampOf(set), booklets = {};
  await Promise.all(bookletsOf(ROOT, set).map(async (booklet) => {
    const doc = await pdfjs.getDocument({ url: path.join(ROOT, 'booklets', set, booklet), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise, list = booklets[booklet] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await openPage(doc, n), { width, height } = page.getViewport({ scale: 1 });
      const texts = (await page.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({ s: t.str.trim(), size: t.height, x: t.transform[4], y: height - t.transform[5] }));
      const digits = texts.filter((t) => /^\d+$/.test(t.s));
      const found = await pictures(page, height, pdfjs.OPS), boxes = [], single = [];
      for (const o of plainBoxes(texts, found, width, height)) {
        const [l, t, r, b] = o.box, canvas = createCanvas(Math.round((r - l) * FINE), Math.round((b - t) * FINE));
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: page.getViewport({ scale: FINE, offsetX: -l * FINE, offsetY: -t * FINE }) }).promise;
        if (arrowDots(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)) > 8) boxes.push(o); else single.push(o.box);
      }
      list.push({
        page: n, width, height, bag: digits.some((t) => t.size > 35),
        numbers: digits.filter((t) => t.size >= 25 && t.size <= 26.6).map((t) => ({ n: Number(t.s), x: Math.round(t.x), y: Math.round(t.y) })), // on the cover, the numbers of the bags are a bit larger
        small: digits.some((t) => t.size > 15.5 && t.size < 25) ? smallPictures(texts, found, width, height) : [], boxes, single,
        signs: found.signs.map((r) => ({ rect: round(r), sticker: Number(texts.find((t) => isSticker(t) && over(r, t.x + 2, t.y - 3))?.s) || null })),
      });
      page.cleanup();
    }
  }));
  fs.mkdirSync(path.dirname(fileOf(set)), { recursive: true });
  fs.writeFileSync(fileOf(set) + '.tmp', JSON.stringify({ read: stamp, booklets }));
  fs.renameSync(fileOf(set) + '.tmp', fileOf(set));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const set = process.argv[2];
  if (!/^\w+$/.test(set ?? '')) { console.error('Usage: node find-substeps.js <set>'); process.exit(1); }
  await read(set);
  const all = Object.values(pagesOf(set)).flat().flatMap((p) => p.small);
  console.log(`${all.length} small pictures, ${all.filter((s) => !s.rect).length} not found beside their number, ${all.filter((s) => s.sticker).length} with a sticker, ${Object.values(pagesOf(set)).flat().flatMap((p) => p.boxes).length} boxes without a number`);
  process.exit(0);
}
