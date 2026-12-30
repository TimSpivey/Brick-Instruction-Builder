// Stage 7: are the pieces of a fan's file where the booklet shows them, and in its colors? Writes positions\<set>.json.
// Usage: node 7-positions.js <set number> [--only <booklet.pdf>/<step>] [--draw <file.png>] [--spoil]
// The model as the file has it after a step is drawn over the booklet's picture of that step. Then every new piece is tried a stud, half a stud or
// a plate away and turned, and the page tells which of them it shows: "right" if the file's own place beats all others, "wrong" if another place
// beats it, "unclear" if too little of the piece shows. --spoil first moves one new piece in each step one stud, to see whether that is noticed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { HERE, ROOT, read, write } from './fetch.js';
import { cleaned, parse } from './3-fanfiles.js';
import { align, bookletSteps, molds } from './5-compare.js';
import { openPage, pictures } from '../viewer/page-pictures.js';
import { combine, shape } from '../viewer/ldraw-shape.js';
import { drawScene, fitTo, middleOf, scene } from './draw.js';

const from = createRequire(new URL('../viewer/package.json', import.meta.url)); // the viewer's own packages
const { createCanvas, loadImage } = from('@napi-rs/canvas'), pdfjs = await import(pathToFileURL(from.resolve('pdfjs-dist/legacy/build/pdf.mjs')));
const LDCONFIG = new Map([...fs.readFileSync(path.join(ROOT, 'ldraw', 'LDConfig.ldr'), 'utf8').matchAll(/!COLOUR\s+\S+\s+CODE\s+(\d+)\s+VALUE\s+#(\w{6})/g)].map((m) => [Number(m[1]), [0, 2, 4].map((i) => parseInt(m[2].slice(i, i + 2), 16))]));
const CLEAR = new Set([...fs.readFileSync(path.join(ROOT, 'ldraw', 'LDConfig.ldr'), 'utf8').matchAll(/CODE\s+(\d+).*ALPHA/g)].map((m) => Number(m[1])));
const Q = 3, STUDSIDE = 65535; // pixels per point

// ---- The fan's file: for each step, the model that is being worked on, in its own coordinates ----
const REF = /^1\s+(\S+)\s+((?:\S+\s+){12})(.+)$/;
export function builds(text) {
  const { files, main, isPart } = parse(text), whole = new Map(), out = [];
  const sub = (child) => files.has(child) && !isPart(files.get(child));
  const flat = (name, color, trail = []) => {
    const key = `${name}|${color}`;
    if (!whole.has(key)) whole.set(key, files.get(name).lines.flatMap((l) => items(l, color, [...trail, name])));
    return whole.get(key);
  };
  function items(line, color, trail) {
    const m = REF.exec(line);
    if (!m) return [];
    const child = cleaned(m[3]), at = m[2].trim().split(/\s+/).map(Number), own = m[1] === '16' ? color : Number(m[1]);
    if (sub(child)) return trail.includes(child) ? [] : flat(child, own, trail).map((p) => ({ ...p, at: combine(at, p.at) }));
    return [{ part: child.replace(/\.dat$/, ''), at, color: own }];
  }
  const walk = (name, color, trail) => {
    let model = [], added = [];
    for (const l of [...files.get(name).lines, '0 STEP']) {
      const m = REF.exec(l), child = m && cleaned(m[3]);
      if (m && sub(child)) { if (!trail.includes(child)) {
        const was = out.length;
        walk(child, m[1] === '16' ? color : Number(m[1]), [...trail, child]);
        model.push(...items(l, color, trail));
        if (out.length > was) out.at(-1).states.push({ name, model: [...model] }); // the booklet may show it already put on
      } }
      else if (m) { const [p] = items(l, color, trail); model.push(p); added.push(p); }
      else if (/^0\s+(STEP|ROTSTEP)\b/i.test(l) && added.length) { out.push({ added, states: [{ name, model: [...model] }] }); added = []; }
    }
  };
  walk(main, 7, [main]);
  return out;
}
const drawable = new Map();
const canDraw = (part) => { if (!drawable.has(part)) { let ok = true; try { shape(part); } catch { ok = false; } drawable.set(part, ok); } return drawable.get(part); };

// ---- The page ----
const doc = new Map(), sheets = new Map();
async function sheet(number, file, n) {
  const key = `${file}/${n}`;
  if (sheets.has(key)) return sheets.get(key);
  if (sheets.size > 6) sheets.delete(sheets.keys().next().value);
  if (!doc.has(file)) doc.set(file, await pdfjs.getDocument({ url: path.join(HERE, 'booklets', number, file), verbosity: 0, standardFontDataUrl: '../viewer/node_modules/pdfjs-dist/standard_fonts/' }).promise);
  const page = await openPage(doc.get(file), n), viewport = page.getViewport({ scale: Q }), canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)), pen = canvas.getContext('2d');
  await page.render({ canvas, canvasContext: pen, viewport }).promise;
  const { frames, signs } = await pictures(page, viewport.height / Q, pdfjs.OPS), texts = (await page.getTextContent()).items.filter((t) => t.str.trim()).map((t) => [t.transform[4] - 1, viewport.height / Q - t.transform[5] - t.height, t.transform[4] + t.width + 1, viewport.height / Q - t.transform[5] + 2]);
  const out = { w: canvas.width, h: canvas.height, data: pen.getImageData(0, 0, canvas.width, canvas.height).data, hide: [...frames, ...signs, ...texts] };
  page.cleanup();
  sheets.set(key, out);
  return out;
}
// The picture of the model in a step's rectangle, with the strip at the bottom that the step finder leaves out: what is not background, boxes or numbers, and of that the largest piece.
async function picture(number, file, { page, rect }, boxes) {
  const s = await sheet(number, file, page), whole = [...rect.slice(0, 3), rect[3] > s.h / Q - 26 ? s.h / Q : rect[3]], [l, t, r, b] = whole.map((v, k) => Math.max(0, Math.min(k % 2 ? s.h : s.w, Math.round(v * Q)))), w = r - l, h = b - t, rgb = new Uint8Array(w * h * 3), ink = new Uint8Array(w * h), tally = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) rgb[(y * w + x) * 3 + k] = s.data[((y + t) * s.w + x + l) * 4 + k];
  for (let i = 0; i < w * h; i += 7) { const c = (rgb[i * 3] >> 2) << 12 | (rgb[i * 3 + 1] >> 2) << 6 | rgb[i * 3 + 2] >> 2; tally.set(c, (tally.get(c) ?? 0) + 1); }
  const top = [...tally].sort((a, c) => c[1] - a[1])[0][0], back = [(top >> 12) * 4 + 2, (top >> 6 & 63) * 4 + 2, (top & 63) * 4 + 2];
  for (let i = 0; i < w * h; i++) ink[i] = Math.abs(rgb[i * 3] - back[0]) + Math.abs(rgb[i * 3 + 1] - back[1]) + Math.abs(rgb[i * 3 + 2] - back[2]) > 24 ? 1 : 0;
  for (const o of [...s.hide, ...boxes]) { const [a, c, d, e] = o.map((v, k) => Math.round(v * Q) - (k % 2 ? t : l) + (k < 2 ? -3 : 3)); for (let y = Math.max(0, c); y < Math.min(h, e); y++) for (let x = Math.max(0, a); x < Math.min(w, d); x++) ink[y * w + x] = 2; }
  // Black lines, straight up or across, lead from a box to the model. They have a white edge, and background on both sides.
  const dark = (i) => ink[i] === 1 && Math.max(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) < 90, leads = [];
  for (const [along, across, long, wide] of [[w, 1, h, w], [1, w, w, h]]) for (let c = 9; c < wide - 9; c++) for (let k = 0, run = 0; k <= long; k++) {
    const i = k * along + c * across;
    if (k < long && dark(i) && !ink[i - 9 * across] && !ink[i + 9 * across]) { run++; continue; }
    if (run >= 40) for (let j = k - run; j < k; j++) leads.push([j * along + c * across, across]);
    run = 0;
  }
  for (const [i, across] of leads) for (let k = -8; k <= 8; k++) ink[i + k * across] = 0;
  // Lines around boxes, and from there to the model, are thin. Without the outer 3 pixels of everything they are gone, and only then is it one model.
  const thick = new Uint8Array(w * h), rows = new Uint8Array(w * h), R = 3;
  for (let y = 0; y < h; y++) for (let x = R; x < w - R; x++) { let on = 1; for (let k = -R; k <= R; k++) if (ink[y * w + x + k] !== 1) { on = 0; break; } rows[y * w + x] = on; }
  for (let y = R; y < h - R; y++) for (let x = 0; x < w; x++) { let on = 1; for (let k = -R; k <= R; k++) if (!rows[(y + k) * w + x]) { on = 0; break; } thick[y * w + x] = on; }
  const seen = new Uint8Array(w * h), stack = [];
  const boxed = [], found = [];
  for (let i = 0; i < w * h; i++) {
    if (!thick[i] || seen[i]) continue;
    const box = [w, h, 0, 0];
    let n = 0;
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const j = stack.pop(), x = j % w, y = (j / w) | 0;
      n++; if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = x + dx, c = y + dy, k = c * w + a; if (a >= 0 && c >= 0 && a < w && c < h && thick[k] && !seen[k]) { seen[k] = 1; stack.push(k); } }
    }
    // A model never fills its rectangle. What does is a box, and what is in it is no part of the model.
    if (n > 2500) {
      let hidden = 0;
      for (let y = box[1]; y <= box[3]; y++) for (let x = box[0]; x <= box[2]; x++) if (ink[y * w + x] === 2) hidden++;
      if (n + hidden * 1.1 > 0.88 * (box[2] - box[0] + 1) * (box[3] - box[1] + 1)) { boxed.push(box); continue; }
    }
    found.push({ n, box });
  }
  for (const [a, c, d, e] of boxed) for (let y = Math.max(0, c - R); y <= Math.min(h - 1, e + R); y++) for (let x = Math.max(0, a - R); x <= Math.min(w - 1, d + R); x++) ink[y * w + x] = 2;
  // Mostly the largest thing left is the model, but it can be something else, so up to three are tried.
  found.sort((a, b) => b.n - a.n);
  return found.filter((o, k) => k < 3 && o.n > 0.15 * found[0].n && o.n > 900).map(({ n, box }) => ({ w, h, rgb, ink, back, box: [box[0] - R, box[1] - R, box[2] + R, box[3] + R], area: n, left: l, top: t }));
}

// ---- Colors ----
// What a color looks like in print, learned from the pictures in the parts list.
async function palettes({ inventory, parts, folder }) {
  const shades = new Map();
  for (const p of inventory) {
    const code = parts[p.element]?.colour;
    if (code == null) continue;
    let image; try { image = await loadImage(path.join(folder, p.crop)); } catch { continue; }
    const c = createCanvas(image.width, image.height).getContext('2d'); c.drawImage(image, 0, 0);
    const { data } = c.getImageData(0, 0, image.width, image.height), back = [0, 1, 2].map((k) => data[k + 4 * (2 * image.width + 2)]);
    if (!shades.has(code)) shades.set(code, new Map());
    const own = shades.get(code);
    for (let i = 0; i < data.length; i += 4) { if ([0, 1, 2].every((k) => Math.abs(data[i + k] - back[k]) < 14)) continue; const key = [0, 1, 2].map((k) => data[i + k] >> 3).join(); own.set(key, (own.get(key) ?? 0) + 1); }
  }
  const known = new Map(), cache = new Map();
  for (const [code, own] of shades) { const all = [...own.values()].reduce((a, b) => a + b, 0); known.set(code, [...own].filter(([, n]) => n > all * 0.006).map(([k]) => k.split(',').map((v) => v * 8 + 4))); }
  // 1 if a printed color can be this piece, 0.5 for a dark line, which every piece has, and 0 if not.
  return (code, r, g, b) => {
    const key = code * 32768 + ((r >> 3) << 10 | (g >> 3) << 5 | b >> 3);
    let v = cache.get(key);
    if (v !== undefined) return v;
    const base = LDCONFIG.get(code) ?? [128, 128, 128], list = known.get(code) ?? [];
    v = [...list, base, base.map((x) => x * 0.8), base.map((x) => x * 0.65), base.map((x) => x + (255 - x) * 0.25)].some((c) => Math.abs(c[0] - r) + Math.abs(c[1] - g) + Math.abs(c[2] - b) < 42) ? 1 : Math.max(r, g, b) < 75 || CLEAR.has(code) ? 0.5 : 0; // through a clear piece the page shows what is behind it
    cache.set(key, v);
    return v;
  };
}

// ---- Laying the model over the page ----
const UPS = [[1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, -1, 0, 0, 0, -1], [1, 0, 0, 0, 0, -1, 0, 1, 0], [1, 0, 0, 0, 0, 1, 0, -1, 0], [0, -1, 0, 1, 0, 0, 0, 0, 1], [0, 1, 0, -1, 0, 0, 0, 0, 1]].map((m) => [0, 0, 0, ...m]);
const stand = (pieces, up) => (up ? pieces.map((p) => ({ ...p, at: combine(UPS[up], p.at) })) : pieces);
// How well a drawing explains the picture, from 0 to 1. Every nth pixel is looked at.
function explained(pic, { pieces, model }, camera, matches, step = 1) {
  const w = Math.ceil(pic.w / step), h = Math.ceil(pic.h / step), { labels } = drawScene(model, { ...camera, scale: camera.scale / step, x: camera.x / step, y: camera.y / step }, w, h);
  let good = 0, all = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = labels[y * w + x], i = Math.min(pic.h - 1, y * step) * pic.w + Math.min(pic.w - 1, x * step);
    if (pic.ink[i] === 2) continue;
    const ink = pic.ink[i] === 1 && x * step >= pic.box[0] && x * step <= pic.box[2] && y * step >= pic.box[1] && y * step <= pic.box[3];
    if (!v && !ink) continue;
    all++;
    if (v && pic.ink[i]) good += v === STUDSIDE ? 0.7 : matches(pieces[v - 1].color, pic.rgb[i * 3], pic.rgb[i * 3 + 1], pic.rgb[i * 3 + 2]);
  }
  return all ? good / all : 0;
}
const FLAT = 0.00025;
function lay(pic, whole, matches, before) {
  const tries = [], aims = new Map(), start = (up, around, tilt = 35.2) => {
    if (!aims.has(up)) { const pieces = stand(whole, up), model = scene(pieces); aims.set(up, { pieces, model, aim: middleOf(model) }); }
    const { model, aim } = aims.get(up), camera = fitTo(model, { around, up: tilt, flat: FLAT, aim }, pic.box);
    return { up, camera, score: explained(pic, aims.get(up), camera, matches, 6) };
  };
  if (before) for (const turn of [0, 180, 90, -90]) { tries.push(start(before.up, before.camera.around + turn, before.camera.up)); if (tries.at(-1).score > 0.68) break; }
  const top = () => Math.max(0, ...tries.map((t) => t.score));
  if (top() < 0.68) for (const up of [0, 1, 2, 3, 4, 5]) { for (let a = 0; a < 360; a += 11.25) tries.push(start(up, a - 57.6)); if (top() > 0.55) break; }
  if (process.argv.includes('--only')) console.log('box', pic.box.join(), 'of', pic.w, pic.h, 'best starts', tries.sort((a, b) => b.score - a.score).slice(0, 4).map((t) => `${t.up}/${t.camera.around.toFixed(0)}/${t.score.toFixed(2)}`).join(' '));
  let best = null;
  for (const t of tries.sort((a, b) => b.score - a.score).slice(0, 4)) {
    const own = aims.get(t.up);
    let { camera } = t, score = explained(pic, own, camera, matches, 4);
    for (const size of [4, 1.5, 0.5]) for (let round = 0; round < 3; round++) {
      const was = score;
      for (const change of [{ x: size * 1.5 }, { y: size * 1.5 }, { zoom: size * 0.006 }, { around: size }, { up: size }]) for (const sign of [1, -1]) for (let more = 0; more < 4; more++) {
        const next = { ...camera };
        for (const [k, v] of Object.entries(change)) {
          if (k !== 'zoom') { next[k] += v * sign; continue; }
          const by = 1 + v * sign, cx = (pic.box[0] + pic.box[2]) / 2, cy = (pic.box[1] + pic.box[3]) / 2;
          next.scale *= by; next.x = cx + (next.x - cx) * by; next.y = cy + (next.y - cy) * by;
        }
        if (change.around || change.up) { // turn about the middle of the model, which stays where it is on the page
          const same = fitTo(own.model, next, pic.box), was = fitTo(own.model, camera, pic.box);
          next.x += same.x - was.x; next.y += same.y - was.y;
        }
        const s = explained(pic, own, next, matches, size > 1 ? 4 : 2);
        if (s <= score + 1e-4) break;
        score = s; camera = next;
      }
      if (score - was < 0.002) break;
    }
    if (!best || score > best.score) best = { up: t.up, camera, score };
    if (best.score > 0.85) break;
  }
  return best;
}

// ---- One piece, here or somewhere else ----
const OTHERS = [[20, 0, 0], [-20, 0, 0], [0, 0, 20], [0, 0, -20], [10, 0, 0], [-10, 0, 0], [0, 0, 10], [0, 0, -10], [0, 8, 0], [0, -8, 0]].map((v) => (at) => [at[0] + v[0], at[1] + v[1], at[2] + v[2], ...at.slice(3)]);
const TURNS = [[0, 0, 0, 0, 0, 1, 0, 1, 0, -1, 0, 0], [0, 0, 0, -1, 0, 0, 0, 1, 0, 0, 0, -1], [0, 0, 0, 0, 0, -1, 0, 1, 0, 1, 0, 0]].map((m) => (at) => combine(at, m));
function judge(pic, laid, model, added, matches) {
  const [l, t, r, b] = [pic.box[0] - 30, pic.box[1] - 30, pic.box[2] + 30, pic.box[3] + 30].map((v, k) => Math.max(0, Math.min(k % 2 ? pic.h : pic.w, v))), w = r - l, h = b - t;
  const camera = { ...laid.camera, x: laid.camera.x - l, y: laid.camera.y - t }, draw = (pieces) => drawScene(scene(stand(pieces, laid.up)), camera, w, h);
  const fresh = new Set(added), old = model.filter((p) => !fresh.has(p)), base = draw(old), code = (d, list) => Int32Array.from(d.labels, (v) => (v === 0 ? -1 : v === STUDSIDE ? -2 : list[v - 1].color));
  const baseColor = code(base, old), layers = added.map((p) => { const d = draw([p]); return { ...d, color: code(d, [p]) }; });
  const point = (color, i) => {
    const j = (((i / w) | 0) + t) * pic.w + (i % w) + l;
    if (pic.ink[j] === 2) return null;
    if (color === -1) return pic.ink[j] ? 0 : 1;
    if (!pic.ink[j]) return 0;
    const v = pic.rgb.subarray(j * 3, j * 3 + 3);
    return color === -2 ? (Math.max(...v) < 90 ? 1 : 0.5) : matches(color, v[0], v[1], v[2]);
  };
  return added.map((p, n) => {
    const color = Int32Array.from(baseColor), depth = Float32Array.from(base.depth);
    for (const [k, o] of layers.entries()) if (k !== n) for (let i = 0; i < w * h; i++) if (o.depth[i] > depth[i] + 0.01) { depth[i] = o.depth[i]; color[i] = o.color[i]; }
    const own = layers[n];
    let shows = 0, fits = 0;
    for (let i = 0; i < w * h; i++) if (own.depth[i] > depth[i] + 0.01) { const v = point(own.color[i], i); if (v !== null && own.color[i] !== -2) { shows++; fits += v; } }
    let tried = 0, won = 0, lost = null, least = Infinity;
    for (const [k, move] of [...OTHERS, ...TURNS].entries()) {
      const q = { ...p, at: move(p.at) }, other = draw([q]);
      let differ = 0, mine = 0, its = 0;
      for (let i = 0; i < w * h; i++) {
        const a = own.depth[i] > depth[i] + 0.01 ? own.color[i] : color[i], c = other.depth[i] > depth[i] + 0.01 ? (other.labels[i] === STUDSIDE ? -2 : q.color) : color[i];
        if (a === c) continue;
        const x = point(a, i), y = point(c, i);
        if (x === null) continue;
        differ++; mine += x; its += y;
      }
      if (differ < 60) continue; // about 7 square points: too little to tell
      tried++;
      const lead = (mine - its) / differ;
      if (lead > 0.12) won++;
      if (lead < least) { least = lead; if (lead < -0.2) lost = { move: k, lead: Math.round(lead * 100) / 100, pixels: differ }; }
    }
    return { part: p.part, color: p.color, shows, fits: shows ? Math.round((fits / shows) * 100) / 100 : null, tried, won, lost, spoiled: p.spoiled === undefined ? undefined : true, verdict: lost ? 'wrong' : tried >= 3 && won >= tried - (tried > 8 ? 1 : 0) ? 'right' : 'unclear' };
  });
}

// ---- A whole set ----
if (process.argv[1]?.endsWith('7-positions.js')) {
  const option = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : null), number = process.argv[2], only = option('--only'), spoil = process.argv.includes('--spoil');
  const units = read('compare.json', {})[number]?.units ?? null, began = Date.now(), list = await bookletSteps(number, read('readable.json')[number], units), matches = await palettes(list);
  // A model of a 3-in-1 set is laid beside its own file only.
  const besideOwn = (file, steps) => { const at = [...list.shown.keys()].filter((i) => !units || list.shown[i].model === file), best = list.book.map(() => null); align(at.map((i) => list.book[i]), steps).forEach((b, k) => { best[at[k]] = b; }); return best; };
  const fans = fs.readdirSync(path.join(HERE, 'files', number)).filter((f) => f.endsWith('.mpd')).map((f) => {
    const all = builds(fs.readFileSync(path.join(HERE, 'files', number, f), 'utf8')), kept = all.map((s, i) => [i, molds(s.added.map((p) => p.part))]).filter(([, m]) => m.size);
    return { file: f, all, kept, best: besideOwn(f, kept.map(([, m]) => m)) };
  });
  const out = [], last = new Map(), moved = new Map();
  let earlier = null; // the pieces of the step before, looked at again on this page: there they may still hang above their place
  for (const [i, s] of list.shown.entries()) {
    const fan = fans.filter((f) => f.best[i]).sort((a, b) => b.best[i].like - a.best[i].like)[0], name = list.names[i];
    if (!fan) { out.push({ step: name, none: true }); continue; }
    const [a, b] = fan.best[i].fan.map((k) => fan.kept[k][0]), steps = fan.all.slice(a, b + 1), end = steps.at(-1);
    // Colors, by the parts list: how many pieces of each mold and color.
    const count = (l) => { const m = new Map(); for (const [k, n] of l) m.set(k, (m.get(k) ?? 0) + n); return m; };
    const want = count(s.own.flatMap(({ element, quantity }) => { const k = list.key(element), p = list.parts[element]; return k && p.colour != null ? [[`${k}|${p.colour}`, quantity]] : []; }));
    const have = count(steps.flatMap((x) => x.added).flatMap((p) => { const [k] = molds([p.part]).keys(); return k ? [[`${k}|${p.color}`, 1]] : []; }));
    let same = 0, total = 0;
    for (const [k, n] of have) { total += n; same += Math.min(n, want.get(k) ?? 0); }
    const entry = { step: name, like: Math.round(fan.best[i].like * 100) / 100, pieces: total, sameColor: same, otherColor: [...have].filter(([k, n]) => (want.get(k) ?? 0) < n).map(([k]) => k), fan: [fan.file, a, b] };
    out.push(entry);
    if (only && only !== name || option('--upto') && i >= Number(option('--upto'))) continue;
    // The booklet shows the small assembly by itself, or already put on what it belongs to. What the step adds is counted from the steps before it.
    const shown = end.states.map(({ name: file, model }) => {
      const before = fan.all.slice(0, a).flatMap((x) => x.states).findLast((x) => x.name === file)?.model.length ?? 0, okay = (l) => l.filter((p) => canDraw(p.part));
      const added = okay(model.slice(before));
      if (spoil && added.length) { const p = added[Math.floor(added.length / 2)]; if (!moved.has(p)) moved.set(p, { ...p, at: OTHERS[i % 4](p.at), spoiled: i }); }
      const now = (p) => (moved.get(p)?.spoiled >= i - 1 ? moved.get(p) : p); // put right again two steps later
      return { file, model: okay(model).map(now), added: added.map(now) };
    }).filter((x) => x.added.length && x.added.length <= 60).reverse();
    if (!shown.length) { entry.skipped = 'nothing to draw, or too many pieces'; continue; }
    const boxes = s.own.length ? list.callouts.filter((c) => c.file === s.file).map((c) => ({ page: c.page, rect: [Math.min(c.rect[0], c.label[0]) - 2, Math.min(c.rect[1], c.label[1]) - 2, Math.max(c.rect[2], c.label[2]) + 2, Math.max(c.rect[3], c.label[3]) + 2] })) : [];
    let laid = null, pic = null, view = null;
    for (const region of [...s.regions].reverse()) {
      for (const p of await picture(number, s.file, region, boxes.filter((x) => x.page === region.page).map((x) => x.rect))) {
        for (const x of shown) {
          const v = lay(p, x.model, matches, last.get(x.file));
          if (v && (!laid || v.score > laid.score)) { laid = v; pic = p; view = x; }
          if (laid?.score > 0.7) break;
        }
        if (laid?.score > 0.7) break;
      }
      if (laid?.score > 0.7) break;
    }
    if (!laid) { entry.skipped = 'no picture found'; continue; }
    entry.fit = Math.round(laid.score * 1000) / 1000;
    entry.around = Math.round(laid.camera.around); entry.up = laid.up; entry.shows = view.file; const use = view.model;
    if (option('--draw')) {
      const c = createCanvas(pic.w * 2, pic.h), pen = c.getContext('2d'), im = pen.createImageData(pic.w, pic.h), two = pen.createImageData(pic.w, pic.h), { labels } = drawScene(scene(stand(use, laid.up)), laid.camera, pic.w, pic.h);
      for (let k = 0; k < pic.w * pic.h; k++) { const v = labels[k], col = v === STUDSIDE ? [60, 60, 60] : v ? LDCONFIG.get(use[v - 1].color) ?? [128, 128, 128] : [255, 255, 255], edge = labels[k + 1] !== v || labels[k + pic.w] !== v; for (let j = 0; j < 3; j++) { im.data[k * 4 + j] = pic.ink[k] === 2 ? 200 : pic.rgb[k * 3 + j]; two.data[k * 4 + j] = edge ? 0 : col[j]; } im.data[k * 4 + 3] = two.data[k * 4 + 3] = 255; }
      pen.putImageData(im, 0, 0); pen.putImageData(two, pic.w, 0);
      fs.writeFileSync(option('--draw'), c.toBuffer('image/png'));
    }
    if (laid.score < 0.6) { entry.skipped = 'the model could not be laid over the picture'; continue; }
    last.set(view.file, laid);
    entry.new = judge(pic, laid, use, view.added, matches);
    if (earlier) {
      const again = earlier.pieces.map((p, k) => [p, earlier.entry.new[k]]).filter(([p, v]) => v.verdict !== 'right' && use.includes(p));
      const looked = again.length ? judge(pic, laid, use, again.map(([p]) => p), matches) : [];
      for (const [k, [, v]] of again.entries()) { const first = v.verdict, now = looked[k].verdict; Object.assign(v, { first, second: now, lost: looked[k].lost ?? v.lost, verdict: now === 'unclear' ? 'unclear' : now }); }
    }
    earlier = { entry, pieces: view.added };
  }
  const all = out.flatMap((e) => e.new ?? []).filter((p) => !spoil || p.spoiled), n = (v) => all.filter((p) => p.verdict === v).length;
  console.log(`${number}${spoil ? ' SPOILED' : ''}: ${out.length} steps, ${out.filter((e) => e.new).length} laid over the page, pieces right ${n('right')}, wrong ${n('wrong')}, unclear ${n('unclear')}; colors ${out.reduce((t, e) => t + (e.sameColor ?? 0), 0)} of ${out.reduce((t, e) => t + (e.pieces ?? 0), 0)}; ${Math.round((Date.now() - began) / 1000)} s`);
  if (only) console.log(JSON.stringify(out.find((e) => e.step === only), null, 1));
  else { fs.mkdirSync(path.join(HERE, 'positions'), { recursive: true }); write(`positions/${number}${spoil ? '-spoiled' : ''}.json`, out); }
  process.exit(0);
}
