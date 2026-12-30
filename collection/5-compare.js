// Stage 5: does the fan's file add the same pieces in the same steps as the booklet? Writes compare.json.
// Usage: node 5-compare.js <set number> ...
// The pictures in each step's parts box are matched to the parts list at the back, and that to LDraw parts. The order in which
// the fan's file adds parts is then laid beside it. A booklet step may cover several steps of the file, as small assemblies are submodels there.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HERE, ROOT, each, read, write } from './fetch.js';
import { fanSteps } from './3-fanfiles.js';
import { startOf } from './4-readable.js';
import { layoutSteps } from '../viewer/step-layout.js';
import { matchPieces } from '../viewer/match-pieces.js';
import { identify } from '../viewer/identify.js';

const run = promisify(execFile);
// Mold variants and prints count as the same part. Minifigures are left out: LDraw splits them into more parts than the booklet shows.
const SAME = { 15573: '3794', 3794: '3794', 60592: '60592', 85984: '85984', 2412: '2412', 30374: '30374', 4085: '4085', 60897: '4085', 6019: '61252', 61252: '61252', 3068: '3068', 44728: '44728', 92411: '44728', 6141: '4073', 4073: '4073', 85861: '4073', 98138: '98138', 50950: '50950', 54200: '54200', 50746: '54200', 2555: '15712', 15712: '15712', 44301: '44301', 44302: '44302', 53923: '4215', 60581: '4215', 4215: '4215', 87552: '4215', 59349: '4215', 23950: '4865', 4865: '4865', 60593: '60593', 3665: '3665', 3660: '3660', 3245: '3245', 22885: '22885', 30236: '30236', 49668: '15070', 15070: '15070', 4081: '4081', 11090: '4735', 43093: '3749', 3749: '3749', 2780: '2780', 4459: '2780', 61332: '2780', 3673: '3673', 32062: '3704', 3704: '3704', 4274: '4274', 3713: '3713', 6590: '3713', 4265: '4265', 32123: '4265', 3070: '3070', 3069: '3069', 2431: '2431', 3023: '3023', 28653: '3023', 3024: '3024', 30008: '3024', 48336: '2540', 2540: '2540', 60478: '60478', 63868: '63868', 60470: '60470', 60475: '30241', 30241: '30241', 60476: '30237', 95820: '30237', 30237: '30237', 60481: '3678', 3039: '3039', 6231: '2436', 28802: '2436', 2436: '2436', 10201: '2436', 99207: '99207', 99206: '99206', 11211: '11211', 11477: '11477', 93273: '93273', 47905: '47905', 87087: '87087', 4070: '4070', 60474: '4032', 4032: '4032', 60616: '60616', 57895: '57895', 60602: '60602' };
export const mold = (part) => { const n = part.match(/^\D?(\d+)/)?.[1] ?? part; return SAME[n] ?? n; };
const FIGURE = /^(97[0-3]|98[1-3]|381[4-9]|3820|3626|76382|73200|24312|92198|92240|92241)/;

// The best run of booklet steps beside a run of the file's steps, over and over, so that parts built in another order count too.
// The molds that a step of a fan's file adds.
export const molds = (step) => { const m = new Map(); for (const p of step) if (!FIGURE.test(p)) m.set(mold(p), (m.get(mold(p)) ?? 0) + 1); return m; };
const overlap = (a, b) => { let both = 0, all = 0; for (const k of new Set([...a.keys(), ...b.keys()])) { const [p, q] = [a.get(k) ?? 0, b.get(k) ?? 0]; both += Math.min(p, q); all += Math.max(p, q); } return all ? both / all : 0; };
const hash = (m) => [...m].join().split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 9973, 7); // to mix up the steps, the same way each time
const total = (m) => [...m.values()].reduce((a, b) => a + b, 0);
export function align(book, fan) {
  const used = new Set(), best = book.map(() => null), WIDE = 14;
  const like = book.map((b) => fan.map((_, j) => {
    const sum = new Map(), out = [];
    for (let k = 0; k < WIDE && j - k >= 0; k++) {
      for (const [p, n] of fan[j - k]) sum.set(p, (sum.get(p) ?? 0) + n);
      if (total(sum) > total(b) * 2 + 2) break;
      out.push(overlap(b, sum));
    }
    return out;
  }));
  for (let round = 0; round < 25; round++) {
    const score = Array.from({ length: book.length + 1 }, () => new Float32Array(fan.length + 1)), from = new Map();
    let top = [0, 0, 0];
    for (let i = 1; i <= book.length; i++) for (let j = 1; j <= fan.length; j++) {
      let s = 0, f = null;
      const offer = (v, w) => { if (v > s + 1e-6) { s = v; f = w; } };
      if (!best[i - 1]) for (const [k, l] of like[i - 1][j - 1].entries()) { if (used.has(j - 1 - k)) break; offer(score[i - 1][j - 1 - k] + 2 * l - 1, [i - 1, j - 1 - k, l]); }
      offer(score[i - 1][j] - 0.4, [i - 1, j]);
      if (!used.has(j - 1)) offer(score[i][j - 1] - 0.25, [i, j - 1]);
      score[i][j] = s;
      if (f) from.set(i * 1e5 + j, f);
      if (s > top[0]) top = [s, i, j];
    }
    if (top[0] < 3) break; // at least three steps in a row that are the same: single steps match by chance
    for (let [, i, j] = top; from.has(i * 1e5 + j);) { const [a, b, l] = from.get(i * 1e5 + j); if (l !== undefined) { best[a] = { like: l, fan: [b, j - 1] }; for (let x = b; x < j; x++) used.add(x); } i = a; j = b; }
  }
  return best;
}

// Sets whose booklets call for clearly more pieces than the set has (3-in-1 sets, and Technic sets with a second model) use the same pieces
// again for each model. There every model has the full parts list to itself.
export const several = (number, list) => list.reduce((t, b) => t + (b.called ?? 0), 0) > 1.15 * (read('booklets.json')[number]?.pieces ?? Infinity);
// What each step of a set's booklets adds: book has the molds, shown the LEGO IDs and where the step is.
// units: which builds belong together, as { 'booklet.pdf/build': model }, where build is 0, 1, ... for each time the step numbers start again.
// The pieces of a model may not be more than the parts list has; those of different models are not added up.
export async function bookletSteps(number, list, units = null) {
  const folder = path.join(HERE, 'pieces', number), callouts = [], inventory = [], where = [];
  for (const { file, gone, unreadable } of list) {
    if (gone || unreadable) continue;
    const kept = path.join(HERE, 'scans', number, `${file}.pieces.json.gz`);
    if (!fs.existsSync(kept)) fs.writeFileSync(kept, zlib.gzipSync((await run(process.execPath, ['scan-booklet.js', path.join(HERE, 'booklets', number, file), folder], { cwd: path.join(ROOT, 'viewer'), maxBuffer: 1 << 29, timeout: 600_000 })).stdout));
    const { pages } = JSON.parse(zlib.gunzipSync(fs.readFileSync(kept))), start = startOf(pages);
    where.push({ file, steps: layoutSteps(pages, start ? [start] : []) });
    for (const page of pages) for (const p of page.pieces) if (p.rect) (p.element ? inventory : callouts).push({ ...p, file, page: page.page });
  }
  if (!inventory.length || !callouts.length) return null;
  const inside = (c, file, r) => { const x = (c.rect[0] + c.rect[2]) / 2, y = (c.rect[1] + c.rect[3]) / 2; return c.file === file && c.page === r.page && x >= r.rect[0] && x <= r.rect[2] && y >= r.rect[1] && y <= r.rect[3]; };
  const unitOf = callouts.map((c) => { const w = where.find((o) => o.file === c.file), s = w.steps.find((o) => o.regions.some((r) => inside(c, c.file, r))); return `${c.file}/${Math.floor((s?.step ?? 0) / 10000)}`; });
  const groups = Map.groupBy(callouts.keys(), (i) => (units ? units[unitOf[i]] ?? unitOf[i] : 'all')), matches = [], parts = identify(inventory);
  for (const own of groups.values()) (await matchPieces(own.map((i) => callouts[i]), inventory, folder)).matches.forEach((m, k) => { matches[own[k]] = m; });
  const key = (element) => { const p = parts[element]; return p ? mold(p.part ?? p.number) : null; };
  const book = [], names = [], shown = [];
  let unknown = 0;
  for (const { file, steps } of where) for (const s of steps) {
    const add = new Map(), own = [];
    for (const r of s.regions) for (const [i, c] of callouts.entries()) {
      if (!inside(c, file, r)) continue;
      const k = key(matches[i].element);
      own.push({ element: matches[i].element, quantity: c.quantity, callout: i });
      if (!k) { unknown += c.quantity; continue; }
      const p = parts[matches[i].element];
      if (!FIGURE.test(p.part ?? p.number)) add.set(k, (add.get(k) ?? 0) + c.quantity);
    }
    if (add.size && Number.isInteger(s.step)) { book.push(add); names.push(`${file}/${s.step}`); const unit = `${file}/${Math.floor(s.step / 10000)}`; shown.push({ file, step: s.step, regions: s.regions, own, unit, model: units ? units[unit] ?? unit : 'all' }); }
  }
  return { book, names, shown, matches, callouts, inventory, parts, key, unknown, folder };
}

// Which model each build belongs to: the fan's file that adds the same pieces, and for a small build without one, the build before or after it, if the parts list has enough for both.
function sortBuilds(list, fans) {
  const units = [...Map.groupBy(list.shown.keys(), (i) => list.shown[i].unit)].map(([unit, at]) => ({ unit, at, pieces: at.reduce((t, i) => t + list.shown[i].own.reduce((n, o) => n + o.quantity, 0), 0), file: null }));
  const best = fans.map((f) => align(list.book, f.steps)), most = list.inventory.reduce((t, p) => t + p.quantity, 0);
  for (const u of units) {
    const [top] = fans.map((f, k) => ({ file: f.file, n: u.at.filter((i) => best[k][i]?.like >= 0.6).length })).sort((a, b) => b.n - a.n);
    if (top && top.n >= Math.max(3, u.at.length * 0.2)) u.file = top.file;
  }
  const size = (file) => units.filter((u) => u.file === file).reduce((t, u) => t + u.pieces, 0);
  for (const [k, u] of units.entries()) if (!u.file && u.pieces < most / 3) for (const near of [units[k + 1], units[k - 1]]) if (!u.file && near?.file && size(near.file) + u.pieces <= most * 1.03) u.file = near.file;
  return Object.fromEntries(units.map((u) => [u.unit, u.file ?? `${u.unit} (no fan file)`]));
}

const numbers = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const main = process.argv[1]?.endsWith('5-compare.js');
if (main) {
  const found = read('compare.json', {}), list = read('readable.json');
  await each(numbers.filter((n) => !found[n] || process.argv.includes('--show') || process.argv.includes('--again')), 6, async (number) => {
    try {
      const fans = fs.readdirSync(path.join(HERE, 'files', number)).filter((f) => f.endsWith('.mpd')).map((file) => ({ file, steps: fanSteps(fs.readFileSync(path.join(HERE, 'files', number, file), 'utf8')).map(molds).filter((m) => m.size) }));
      const many = several(number, list[number]);
      let read = await bookletSteps(number, list[number], many ? {} : null), units = null; // {}: every build by itself at first
      if (read && many) { units = sortBuilds(read, fans); read = await bookletSteps(number, list[number], units); }
      if (!read) { found[number] = { none: 'no parts list or no parts boxes' }; write('compare.json', found); return; }
      const { book, names, matches, callouts, inventory, parts, key, unknown } = read;
      const results = fans.map(({ file: f, steps }) => {
        const best = align(book, steps), mixed = align(book, [...steps].sort((a, b) => hash(a) - hash(b))), at = (v) => best.filter((b) => b && b.like >= v).length;
        const have = new Map(), want = new Map();
        for (const s of steps) for (const [k, n] of s) have.set(k, (have.get(k) ?? 0) + n);
        for (const p of inventory) { const q = parts[p.element]; if (!q || FIGURE.test(q.part ?? q.number)) continue; const k = key(p.element); want.set(k, (want.get(k) ?? 0) + p.quantity); }
        const lacks = [...want].filter(([k, n]) => (have.get(k) ?? 0) < n).map(([k, n]) => [k, n - (have.get(k) ?? 0)]), extra = [...have].filter(([k, n]) => (want.get(k) ?? 0) < n).map(([k, n]) => [k, n - (want.get(k) ?? 0)]);
        return { file: f, fanSteps: steps.length, same: at(0.999), close: at(0.6), chance: mixed.filter((b) => b && b.like >= 0.999).length, listOverlap: Math.round(overlap(want, have) * 1000) / 1000, lacks, extra, best };
      }).sort((a, b) => b.same - a.same);
      // A set with several models has a file for each, and a step counts if any of them has it.
      const any = (v) => book.filter((_, i) => results.some((r) => r.best[i]?.like >= v)).length;
      if (process.argv.includes('--show')) book.forEach((b, i) => { const m = results[0].best[i]; console.log(names[i], [...b].map((x) => x.join('x')).join(' '), '|', m ? `${m.like.toFixed(2)} fan steps ${m.fan.map((x) => x + 1).join('-')}` : '-'); });
      const same = any(0.999), close = any(0.6);
      // Each model of a set with several, beside its own file only.
      const models = many && [...Map.groupBy(read.shown.keys(), (i) => read.shown[i].model)].map(([model, at]) => {
        const f = fans.find((o) => o.file === model), beside = f ? align(at.map((i) => book[i]), f.steps) : [], used = new Map(), listed = new Map(inventory.map((p) => [p.element, p.quantity]));
        for (const i of at) for (const o of read.shown[i].own) used.set(o.element, (used.get(o.element) ?? 0) + o.quantity);
        return { file: f?.file ?? null, builds: Object.keys(units).filter((u) => units[u] === model), steps: at.length, same: beside.filter((b) => b?.like >= 0.999).length, close: beside.filter((b) => b?.like >= 0.6).length,
          pieces: [...used.values()].reduce((a, b) => a + b, 0), fanPieces: f ? f.steps.reduce((t, m) => t + total(m), 0) : null, moreThanListed: [...used].reduce((t, [e, n]) => t + Math.max(0, n - (listed.get(e) ?? 0)), 0) };
      });
      for (const r of results) delete r.best;
      found[number] = { bookSteps: book.length, same, close, unsure: matches.filter((m) => m.score >= 0.18).length, callouts: callouts.length, unknown, results, ...(many && { units, models }) };
      write('compare.json', found);
    } catch (e) { console.error(number, e.stack); }
  });
  for (const n of numbers) if (found[n]) console.log(n, found[n].none ?? `${found[n].bookSteps} steps, same ${found[n].same}, close ${found[n].close}, ${found[n].unsure}/${found[n].callouts} unsure, ${found[n].unknown} unknown; ` + found[n].results.map((r) => `${r.file}: ${r.fanSteps} fan steps, same ${r.same}, close ${r.close}, mixed up ${r.chance}, list ${r.listOverlap}`).join('; ') + (found[n].models ?? []).map((m) => `\n  ${m.file ?? 'no fan file'} <- ${m.builds.join(', ')}: ${m.steps} steps, same ${m.same}, close ${m.close}, booklet ${m.pieces} pieces, file ${m.fanPieces}, ${m.moreThanListed} more than listed`).join(''));
}
