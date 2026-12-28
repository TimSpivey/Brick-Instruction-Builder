// Whether a finished submodel looks like the faded picture at its start (see ghost.js). That picture is small and pale, so this looks for
// patches of a wrong color or outside the picture's outline: a piece that is missing, too many, or in the wrong place leaves one.
// Small pieces and hidden ones leave none, so a match does not say that everything is right.
// Usage: node ghost-match.js <set> <booklet> <step where it starts> <its last step>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fit, layer, outlines } from './ldraw-shape.js';
import { ghostAbove } from './ghost.js';
import { readPlacement, readPlacements, stepFiles } from './placements.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The 11 finished submodels of 76467, 60447 and 60500 leave patches of at most 29, and most of them none. With a piece one stud over it is more
// than this in about 6 of 10 cases, and with a piece left out in 4 of 10; the others hardly show in the picture.
const PATCH = 34, WRONG = 0.15;
let colours = null;
function colourOf(code) {
  colours ??= new Map([...fs.readFileSync(path.join(ROOT, 'ldraw', 'LDConfig.ldr'), 'utf8').matchAll(/^0 !COLOUR .*?CODE\s+(\d+)\s+VALUE\s+#(\w{6}).*$/gm)].map((m) => [Number(m[1]), { rgb: [0, 2, 4].map((k) => parseInt(m[2].slice(k, k + 2), 16)), clear: /ALPHA/.test(m[0]) }]));
  return colours.get(code) ?? { rgb: [128, 128, 128], clear: false };
}

// The picture as colors, with what is around the model as 0 in `inside`. When it shows the same model twice, only the first one stays.
export function readGhost({ width: w, height: h, data }) {
  const pale = new Uint8Array(w * h), inside = new Uint8Array(w * h).fill(1), queue = [];
  for (let i = 0; i < w * h; i++) pale[i] = Math.min(data[4 * i], data[4 * i + 1], data[4 * i + 2]) > 246 ? 1 : 0;
  for (let i = 0; i < w * h; i++) { const x = i % w; if ((x === 0 || x === w - 1 || i < w || i >= w * (h - 1)) && pale[i]) { inside[i] = 0; queue.push(i); } }
  for (let n = 0; n < queue.length; n++) for (const j of [queue[n] - 1, queue[n] + 1, queue[n] - w, queue[n] + w]) if (j >= 0 && j < w * h && inside[j] && pale[j] && Math.abs(j % w - queue[n] % w) < 2) { inside[j] = 0; queue.push(j); }
  const groups = blobs(inside, w).sort((a, b) => b.length - a.length);
  if (!groups.length) return null;
  // Specks around it, from how the picture was squeezed, would make it seem larger (step 23 of build 2 of 60494).
  for (const g of groups) if (g.length < 0.01 * groups[0].length) for (const i of g) inside[i] = 0;
  const kept = groups.filter((g) => g.length > 0.8 * groups[0].length).sort((a, b) => a[0] % w - b[0] % w)[0], copies = groups.filter((g) => g.length > 0.8 * groups[0].length).length;
  if (copies > 1) { inside.fill(0); for (const i of kept) inside[i] = 1; }
  const box = [w, h, 0, 0];
  inside.forEach((v, i) => { if (!v) return; const x = i % w, y = Math.floor(i / w); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); });
  return { w, h, data, inside, box, copies };
}
function blobs(mask, w) {
  const seen = new Uint8Array(mask.length), list = [];
  mask.forEach((v, s) => {
    if (!v || seen[s]) return;
    const dots = [s]; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) for (const j of [dots[n] - 1, dots[n] + 1, dots[n] - w, dots[n] + w]) if (mask[j] && !seen[j] && Math.abs(j % w - dots[n] % w) < 2) { seen[j] = 1; dots.push(j); }
    list.push(dots);
  });
  return list;
}

// pieces: { part, colour, at, blank }, blank for one with a print or a sticker, whose colors say nothing. views: { around, up } to look from.
// Gives the best view with `patch`, the largest wrong patch in square LDraw units, and `wrong`, the share of the picture that is wrong.
export function matchGhost(ghost, pieces, views, slack = 1) {
  const { w, h, data, inside, box } = ghost, solid = pieces.map((p) => ({ ...p, ...colourOf(p.colour) }));
  // How pale the picture is: the darkest it gets is a black line.
  const values = []; inside.forEach((v, i) => { if (v) values.push(Math.min(data[4 * i], data[4 * i + 1], data[4 * i + 2])); });
  const least = values.sort((a, b) => a - b)[Math.floor(values.length * 0.01)], strength = (255 - least) / 255, faded = (c) => c.map((v) => 255 - (255 - v) * strength);
  const tones = solid.map((p) => (p.blank || p.clear ? null : [1, 0.8, 0.62].map((s) => faded(p.rgb.map((v) => v * s))))), near = 26 + 40 * strength;
  const look = (view, nudge = [0, 0, 1]) => {
    const start = fit(pieces, view, box), camera = { ...start, scale: start.scale * nudge[2], x: start.x + nudge[0], y: start.y + nudge[1] };
    if (nudge[2] !== 1) { const c = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]; camera.x = c[0] + (start.x - c[0]) * nudge[2] + nudge[0]; camera.y = c[1] + (start.y - c[1]) * nudge[2] + nudge[1]; }
    const { labels, depth } = layer(pieces, camera, w, h), lines = outlines(pieces, camera, w, h, depth), bad = new Uint8Array(w * h);
    let all = 0, wrong = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, v = labels[i], g = inside[i];
      if (!v && !g) continue;
      all++;
      let ok = false;
      for (let dy = -slack; dy <= slack && !ok; dy++) for (let dx = -slack; dx <= slack && !ok; dx++) {
        const X = x + dx, Y = y + dy, j = Y * w + X;
        if (X < 0 || Y < 0 || X >= w || Y >= h) { ok = !v || !g; continue; }
        if (!v || !g) { ok = (!v && !labels[i] && !inside[j]) || (!g && !labels[j]); continue; } // near the edge of either
        const u = labels[j];
        if (!u) continue;
        const t = u === 65535 ? null : tones[u - 1];
        ok = !t || t.some((c) => Math.hypot(c[0] - data[4 * i], c[1] - data[4 * i + 1], c[2] - data[4 * i + 2]) < near)
          // Beside a line of the model it can be anything between the piece and that line, which is pale on a black piece (the ribs of step 64 of 76467).
          || lines[j] === 1 && t.some((c) => { const d = c.map((v) => (Math.max(...solid[u - 1].rgb) < 60 ? 240 : least) - v), size = d.reduce((s, v) => s + v * v, 0) || 1, k = Math.max(0, Math.min(1, d.reduce((s, v, n) => s + v * (data[4 * i + n] - c[n]), 0) / size)); return Math.hypot(...c.map((v, n) => v + k * d[n] - data[4 * i + n])) < near; });
      }
      if (!ok && v && g && Math.max(data[4 * i], data[4 * i + 1], data[4 * i + 2]) < least + 25) ok = true; // on a line
      if (!ok) { bad[i] = 1; wrong++; }
    }
    // Specks and thin rims are only the picture's own roughness.
    const core = bad.map((v, i) => (v && bad[i - 1] && bad[i + 1] && bad[i - w] && bad[i + w] ? 1 : 0)), [most] = blobs(core, w).sort((a, b) => b.length - a.length);
    return { view, nudge, camera, wrong: wrong / Math.max(1, all), patch: (most?.length ?? 0) / camera.scale ** 2, spot: most && [most.reduce((s, i) => s + i % w, 0) / most.length, most.reduce((s, i) => s + Math.floor(i / w), 0) / most.length], bad, core };
  };
  let list = views.map((v) => look(v)).sort((a, b) => a.wrong - b.wrong);
  for (const [turn, move, size] of [[3, 1, 0.02], [1, 0.5, 0.01]]) {
    let [best] = list;
    for (let round = 0; round < 12; round++) { // the faded picture can be seen from 20 degrees further (step 23 of build 2 of 60494)
      const from = best;
      for (const [a, u] of [[turn, 0], [-turn, 0], [0, turn], [0, -turn]]) { const o = look({ ...from.view, around: from.view.around + a, up: from.view.up + u }, from.nudge); if (o.wrong < best.wrong) best = o; }
      for (const n of [[move, 0, 0], [-move, 0, 0], [0, move, 0], [0, -move, 0], [0, 0, size], [0, 0, -size]]) { const o = look(best.view, best.nudge.map((v, k) => v + n[k])); if (o.wrong < best.wrong) best = o; }
      if (best === from) break;
    }
    list = [best];
  }
  return list[0];
}

export async function checkGhost(set, booklet, start, step) {
  const { createCanvas } = await import('@napi-rs/canvas'), pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'), { pictures } = await import('./page-pictures.js'), SCALE = 6; // twice as fine as it is compared, which takes out the noise
  const json = (file) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', set, file), 'utf8')); } catch { return {}; } };
  const own = json('scan.json').booklets.find((b) => b.booklet === booklet), regions = json('step-rectangles.json')[`${booklet}/${start}`]?.regions ?? own.steps.find((s) => s.step === start).regions, [{ page: n, rect: [l, top, r, b] }] = regions;
  const page = await (await pdfjs.getDocument({ url: path.join(ROOT, 'booklets', set, booklet), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise).getPage(n), viewport = page.getViewport({ scale: SCALE });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)), look = canvas.getContext('2d');
  await page.render({ canvas, canvasContext: look, viewport }).promise;
  const within = ([a, c, d, e]) => (a + d) / 2 > l && (a + d) / 2 < r && (c + e) / 2 > top && (c + e) / 2 < b, boxes = own.pieces.filter((p) => p.page === n && p.rect && within(p.rect)).map((p) => p.rect);
  const box = ghostAbove((await pictures(page, viewport.height / SCALE, pdfjs.OPS)).images, look, SCALE, boxes, within);
  if (!box) return null;
  const [x, y, x2, y2] = box.map((v) => Math.round(v * SCALE)), small = createCanvas(Math.round((x2 - x) / 2), Math.round((y2 - y) / 2)), pen = small.getContext('2d');
  pen.drawImage(canvas, x, y, x2 - x, y2 - y, 0, 0, small.width, small.height);
  const ghost = readGhost(pen.getImageData(0, 0, small.width, small.height)), file = (await stepFiles(path.join(ROOT, 'models', set, path.basename(booklet, '.pdf')))).get(step);
  if (!ghost || !file) return null;
  const text = fs.readFileSync(file, 'utf8'), from = text.match(/^0 !PRINTED (.*)$/m)?.[1].split(' ') ?? [0, 35, 35], around = Number(from[1]), up = Math.abs(Number(from[2])) || 35;
  // A sticker is written down with the LEGO ID of its piece, and of some printed pieces only the plain shape is known.
  const parts = { ...json('parts.json'), ...json('pieces.json').parts }, stuck = [...text.matchAll(/^0 !STICKERS (.*)$/gm)].flatMap((m) => m[1].trim().split(' ')).map((e) => parts[e]).concat(Object.values(parts).filter((p) => /without its printing/.test(p.why))).filter((p) => p?.part);
  const pieces = (await readPlacements(file, text)).map((row) => { const { colour, place: at, part } = readPlacement(row); return { part: part.replace(/\.dat$/i, ''), colour: Number(colour), at, blank: /p[a-z0-9]{2,}\.dat$/i.test(part) || stuck.some((s) => `${s.part}.dat`.toLowerCase() === part.toLowerCase() && s.colour === Number(colour)) }; });
  const views = (turns, more = {}) => turns.map((by) => ({ around: around + by, up, ...more })), better = (a, b) => (b.wrong < a.wrong ? b : a);
  let best = matchGhost(ghost, pieces, views([0, 90, 180, 270]));
  if (best.wrong > 0.1) best = better(best, matchGhost(ghost, pieces, [...views([45, 135, 225, 315]), ...views([0, 90, 180, 270], { over: true })])); // it may be shown from another side
  return { wrong: best.wrong, patch: best.patch, looksRight: best.patch < PATCH && best.wrong < WRONG, around: best.view.around, up: best.view.up, over: !!best.view.over };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [set, booklet, start, step] = process.argv.slice(2);
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/i.test(booklet ?? '') || !(Number(start) > 0) || !(Number(step) > 0)) { console.error('Usage: node ghost-match.js <set> <booklet> <step where it starts> <its last step>'); process.exit(1); }
  const o = await checkGhost(set, booklet, Number(start), Number(step));
  console.log(!o ? 'No faded picture there, or no model yet' : `${o.looksRight ? 'LOOKS RIGHT' : 'LOOKS DIFFERENT'}: ${(o.wrong * 100).toFixed(1)}% of it differs, the largest patch is ${o.patch.toFixed(0)} square LDraw units`);
  process.exit(0);
}
