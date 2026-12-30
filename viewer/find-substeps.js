// Reads the printed numbers of every page and the small pictures beside the smaller ones (12.1, 12.2, 12.3), without building anything, for the steps list.
// ../data/<set>/substeps-found.json: { read, booklets: { "<booklet>": [{ page, width, height, bag, numbers: [{ n, x, y }], small: [{ n, box, rect }] }] } }
// "numbers" are as large as step numbers, "small" are those of the small pictures: "rect" is the picture, "box" the frame around it, both null if not found.
// Usage: node find-substeps.js <set>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bookletsOf } from './booklets.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = 2; // goes up when this program finds them in another way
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

// Gives each number its picture, so that all of them together fit best. A picture starts right of its number or right under it.
function pair(numbers, images) {
  const largest = Math.max(...images.map(size), 1), slight = (r) => 20 * (1 - Math.sqrt(size(r) / largest)); // drops of water beside a bottle are no picture
  const cost = (t, r) => Math.hypot(Math.max(0, r[0] - t.x), Math.max(0, r[1] - t.y, t.y - r[3])) + Math.min(30, Math.max(0, t.x - r[0] - 15) / 3) + slight(r);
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
export function smallPictures(texts, { images, frames }, width, height) {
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
    const box = t.size < 19 ? boxes.filter((r) => over(r, t.x + 2, t.y - 4) && whole.filter((o) => well(r, o) && size(o) > 300).length).sort((a, b) => size(b) - size(a))[0] : null;
    const key = box ? round(box).join() : t.size < 19 ? 'loose' : 'page';
    if (!groups.has(key)) groups.set(key, { box: box ?? null, numbers: [] });
    if (!groups.get(key).numbers.some((o) => o.s === t.s && Math.abs(o.x - t.x) < 2 && Math.abs(o.y - t.y) < 2)) groups.get(key).numbers.push(t);
  }
  return [...groups.values()].flatMap(({ box, numbers: own }) => {
    let list = whole.filter((r) => (box ? well(box, r) : !boxes.some((b) => size(b) > size(r) && frames.includes(b) && holds(b, r))) && size(r) > (box ? 150 : 900) && size(r) < 0.5 * width * height);
    // A glow around a picture is a larger one that holds it. What is small in a picture, such as a sign, is part of it.
    // Something small that is as wide as the picture itself is only a slice of it (62.3 of build 2 of booklet 1 of 60494).
    list = list.filter((r) => !list.some((o) => o !== r && holds(r, o) && size(o) > (o[2] - o[0] < r[2] - r[0] - 4 ? 0.25 : 0.4) * size(r) && size(o) < size(r))).filter((r, _, all) => !all.some((o) => o !== r && holds(o, r) && size(o) > size(r)));
    own.sort((a, b) => a.s - b.s);
    const found = own.length < 9 ? pair(own, list) : own.map(() => null);
    return own.map((t, i) => ({ n: Number(t.s), x: Math.round(t.x), y: Math.round(t.y), box: round(box), rect: round(found[i]) }));
  });
}

async function read(set) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'), { pictures } = await import('./page-pictures.js'), stamp = stampOf(set), booklets = {};
  await Promise.all(bookletsOf(ROOT, set).map(async (booklet) => {
    const doc = await pdfjs.getDocument({ url: path.join(ROOT, 'booklets', set, booklet), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise, list = booklets[booklet] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), { width, height } = page.getViewport({ scale: 1 });
      const texts = (await page.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({ s: t.str.trim(), size: t.height, x: t.transform[4], y: height - t.transform[5] }));
      const digits = texts.filter((t) => /^\d+$/.test(t.s));
      list.push({
        page: n, width, height, bag: digits.some((t) => t.size > 35),
        numbers: digits.filter((t) => t.size >= 25 && t.size <= 26.6).map((t) => ({ n: Number(t.s), x: Math.round(t.x), y: Math.round(t.y) })), // on the cover, the numbers of the bags are a bit larger
        small: digits.some((t) => t.size > 15.5 && t.size < 25) ? smallPictures(texts, await pictures(page, height, pdfjs.OPS), width, height) : [],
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
  console.log(`${all.length} small pictures, ${all.filter((s) => !s.rect).length} not found beside their number`);
  process.exit(0);
}
