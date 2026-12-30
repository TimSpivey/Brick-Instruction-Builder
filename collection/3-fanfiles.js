// Stage 3: fetches the fan-built files of the sets that have a booklet, and looks into them. Writes fanfiles.json.
// Files stay in files\<set>\ on this PC, unchanged, with their author and license lines.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, each, fetchOnce, read, write } from './fetch.js';

const folders = ['ldraw', 'ldraw-unofficial', 'ldraw-own'].map((f) => path.join(ROOT, f)), known = new Map();
const lies = (i, name) => { const key = `${i}|${name}`; if (!known.has(key)) known.set(key, ['parts', 'p'].some((d) => fs.existsSync(path.join(folders[i], d, name)))); return known.get(key); };
export const cleaned = (name) => name.trim().replaceAll('\\', '/').toLowerCase();
export function parse(text) {
  const files = new Map();
  let main = null, current = null;
  for (const line of text.split(/\r?\n/)) {
    const start = line.match(/^\s*0\s+FILE\s+(.+)/i);
    if (start) { current = { name: cleaned(start[1]), lines: [] }; main ??= current.name; if (!files.has(current.name)) files.set(current.name, current); continue; }
    if (/^\s*0\s+NOFILE/i.test(line)) { current = null; continue; }
    if (!current && !main && line.trim()) { current = { name: '(main)', lines: [] }; main = current.name; files.set(main, current); }
    current?.lines.push(line.trim());
  }
  const isPart = (f) => f.name.endsWith('.dat') || f.lines.some((l) => /^0\s+!LDRAW_ORG\s+(Unofficial_)?(Part|Subpart|Primitive|Shortcut)/i.test(l));
  return { files, main, isPart };
}
const REF = /^1\s+(\S+)\s+(?:\S+\s+){12}(.+)$/;
// The parts that each step adds, in building order: the steps of a submodel come before the step that uses it. Used again, it counts again.
export function fanSteps(text) {
  const { files, main, isPart } = parse(text), out = [];
  const walk = (name, trail) => {
    let step = [];
    for (const l of [...files.get(name).lines, '0 STEP']) {
      const m = REF.exec(l), child = m && cleaned(m[2]);
      if (m && files.has(child) && !isPart(files.get(child))) { if (!trail.includes(child)) walk(child, [...trail, child]); } else if (m) step.push(child.replace(/\.dat$/, ''));
      else if (/^0\s+(STEP|ROTSTEP)\b/i.test(l) && step.length) { out.push(step); step = []; }
    }
  };
  walk(main, [main]);
  return out;
}
// How many pieces and steps a file has, and what cannot be drawn.
export function analyse(text) {
  const { files, main, isPart } = parse(text);
  const memo = new Map(), missing = new Map(), parts = {}, used = new Set();
  const count = (name, times, trail) => {
    const f = files.get(name);
    used.add(name);
    for (const l of f.lines) {
      const m = REF.exec(l);
      if (!m) continue;
      const child = cleaned(m[2]);
      if (files.has(child) && !isPart(files.get(child))) { if (!trail.includes(child)) count(child, times, [...trail, child]); continue; }
      const key = `${child.replace(/\.dat$/, '')}|${m[1]}`;
      parts[key] = (parts[key] ?? 0) + times;
      if (files.has(child)) memo.set(child, 'inside'); else if (!lies(0, child)) (lies(1, child) || lies(2, child) ? memo : missing).set(child, 'unofficial');
    }
  };
  count(main, 1, [main]);
  let steps = 0, mainSteps = 0, largest = 0;
  for (const name of used) {
    let own = 0, pieces = 0;
    for (const l of [...files.get(name).lines, '0 STEP']) {
      if (/^1\s/.test(l)) pieces++;
      else if (/^0\s+(STEP|ROTSTEP)\b/i.test(l) && pieces) { own++; largest = Math.max(largest, pieces); pieces = 0; }
    }
    steps += own;
    if (name === main) mainSteps = own;
  }
  const head = (key) => [...new Set([...files.values()].filter((f) => used.has(f.name)).flatMap((f) => f.lines.map((l) => l.match(new RegExp(`^0\\s+${key}\\s*(.+)`, 'i'))?.[1].trim()).filter(Boolean)))];
  return {
    pieces: Object.values(parts).reduce((a, b) => a + b, 0), steps, mainSteps, submodels: used.size - 1, largestStep: largest,
    authors: head('Author:'), licenses: head('!LICENSE'), missing: [...missing.keys()], unofficial: [...memo].filter(([, v]) => v === 'unofficial').map(([k]) => k), inside: [...memo].filter(([, v]) => v === 'inside').map(([k]) => k),
    notes: [...new Set([...files.values()].filter((f) => used.has(f.name)).flatMap((f) => f.lines.filter((l) => /^0\s/.test(l) && /substitut|instead of|missing|not available|unavailable|replaced|does ?n.t exist|not (yet )?in (the )?ldraw|placeholder/i.test(l))))].slice(0, 10), parts,
  };
}

if (process.argv[1]?.endsWith('3-fanfiles.js')) {
  const sets = read('sets.json'), booklets = read('booklets.json', {}), out = {};
  const images = new Map(); // where the list's picture of each set is tells where its file is
  for (const f of fs.readdirSync(new URL('pages/list', import.meta.url))) for (const m of fs.readFileSync(new URL(`pages/list/${f}`, import.meta.url), 'utf8').matchAll(/column\.image"[\s\S]*?omr\/sets\/(\d+)"[\s\S]*?omr_models\/(\d+)\/conversions\/([^"?]+)-thumb\.png/g)) images.set(Number(m[1]), [m[2], m[3]]);
  const FROM = 2010; // of 33 older booklets that were tried, from 1996 to 2009, the step finder could read none: their numbers are drawn, not text
  const todo = sets.filter((s) => s.year >= FROM && booklets[s.number]?.booklets.length);
  let failed = 0;
  await each(todo, 3, async (s) => {
    try {
      let models = images.has(s.omr) ? [images.get(s.omr)] : [];
      if (s.models > 1 || !models.length) {
        const html = String(await fetchOnce(`https://library.ldraw.org/omr/sets/${s.omr}`, `pages/sets/${s.omr}.html`));
        models = [...new Map([...html.matchAll(/omr_models\/(\d+)\/(?!conversions)([^"?]+)\.png/g)].map((m) => [m[1], [m[1], m[2]]])).values()];
      }
      out[s.number] = [];
      for (const [id, name] of models) {
        const file = `${decodeURIComponent(name.replaceAll('&#039;', "'").replaceAll('&amp;', '&')).replace(/[^\w.,' ()&+-]/g, '_')}.mpd`;
        const body = await fetchOnce(`https://library.ldraw.org/media/omr_models/${id}/${encodeURIComponent(file)}`, `files/${s.number}/${file}`);
        out[s.number].push(body ? { file, ...analyse(String(body)) } : { file, gone: true });
      }
    } catch (e) { failed++; console.error(s.number, e.message); }
  });
  write('fanfiles.json', out);
  const all = Object.values(out).flat();
  console.log(`${Object.keys(out).length} sets, ${all.length} files, ${all.filter((f) => f.gone).length} not found, ${failed} failed`);
}
