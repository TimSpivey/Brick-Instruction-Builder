// Stage 6: writes catalog.csv (every set, and where and why it dropped out), shortlist.csv (what is left, best first) and funnel.json.
import fs from 'node:fs';
import path from 'node:path';
import { HERE, write } from './fetch.js';
import { booklets, compare, dropped, good, mainFile, reading, sets } from './select.js';

const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const csv = (name, rows) => fs.writeFileSync(path.join(HERE, name), [Object.keys(rows[0]), ...rows.map((r) => Object.values(r))].map((r) => r.map(cell).join(',')).join('\n') + '\n');
// What 7-positions.js found, for the sets it was run on. The control is the run with one piece per step moved on purpose.
const checked = {};
for (const { number } of sets) {
  const [found, control] = ['', '-spoiled'].map((x) => { const f = path.join(HERE, 'positions', `${number}${x}.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; });
  if (!found) continue;
  const count = (steps, v, only = () => true) => steps.flatMap((e) => e.new ?? []).filter((p) => p.verdict === v && only(p)).length, sum = (k) => found.reduce((t, e) => t + (e[k] ?? 0), 0);
  checked[number] = { steps: found.length, laidOverThePage: found.filter((e) => e.new).length, right: count(found, 'right'), wrong: count(found, 'wrong'), unclear: count(found, 'unclear'), sameColor: sum('sameColor'), colorsCompared: sum('pieces'),
    ...(control && { movedOnPurpose: Object.fromEntries(['wrong', 'right', 'unclear'].map((v) => [v === 'wrong' ? 'noticed' : v === 'right' ? 'missed' : v, count(control, v, (p) => p.spoiled)])) }) };
}
if (Object.keys(checked).length) write('positions.json', checked);
const picks = JSON.parse(fs.readFileSync(path.join(HERE, 'picks.json'), 'utf8')); // the 12 sets to start with, kept by hand
const percent = (a, b) => (b ? Math.round((a / b) * 100) : '');
const funnel = {};
const rows = sets.map((s) => {
  const out = dropped(s.number), f = mainFile(s.number), r = reading(s.number), b = booklets[s.number];
  let c = compare[s.number];
  const models = c?.models && good(s.number), called = (m) => m.file.replace('.mpd', '').replace(s.number, '').replace(/^_/, '').replaceAll('-', ' ') || 'main model'; // the main file is named after the set alone
  if (models?.length) { const sum = (k) => models.reduce((t, m) => t + m[k], 0); c = { ...c, bookSteps: sum('steps'), same: sum('same'), close: sum('close') }; }
  if (out) { funnel[out[0]] ??= {}; funnel[out[0]][out[1]] = (funnel[out[0]][out[1]] ?? 0) + 1; }
  return {
    set: s.number, name: s.name, theme: s.theme, year: s.year, 'dropped at stage': out?.[0] ?? '', why: out?.[1] ?? (c ? 'still in' : 'not compared yet'),
    'official pieces': b?.pieces ?? '', booklets: b?.booklets.length ?? '', 'fan file pieces': f?.pieces ?? '', 'fan file steps': f?.steps ?? '', 'unofficial parts': f?.unofficial.length ?? '',
    'booklet steps': r.steps || '', 'step 1 to be pointed out': r.steps ? (r.pointedOut ? 'yes' : 'no') : '', 'steps compared': c?.bookSteps ?? '', 'same pieces %': c?.bookSteps ? percent(c.same, c.bookSteps) : '', 'about the same %': c?.bookSteps ? percent(c.close, c.bookSteps) : '',
    'parts list overlap %': c?.results ? Math.round(Math.max(...c.results.map((x) => x.listOverlap)) * 100) : '',
    'same color %': checked[s.number] ? percent(checked[s.number].sameColor, checked[s.number].colorsCompared) : '', 'place confirmed %': checked[s.number] ? percent(checked[s.number].right, checked[s.number].right + checked[s.number].wrong + checked[s.number].unclear) : '',
    '3-in-1': /3-in-1/.test(s.theme) ? 'yes' : '', 'models compared one by one': models?.map((m) => `${called(m)}: ${m.same} of ${m.steps} steps the same, ${m.pieces} pieces`).join('; ') ?? '',
    'models without a matching fan file': c?.models ? new Set(c.models.filter((m) => !models.includes(m)).map((m) => m.builds[0].split('/')[0])).size : '',
    pick: picks[s.number] ?? '',
    author: f?.authors.join('; ') ?? '', license: f?.licenses.join('; ') ?? '', 'fan file': `https://library.ldraw.org/omr/sets/${s.omr}`, 'booklet page': b?.booklets.length ? `https://www.lego.com/en-us/service/building-instructions/${s.number.split('-')[0]}` : '',
  };
});
csv('catalog.csv', rows);
const left = rows.filter((r) => r.why === 'still in').sort((a, b) => b['same pieces %'] - a['same pieces %'] || b['steps compared'] - a['steps compared']).map((r) => { const { why, 'dropped at stage': _, ...rest } = r; return rest; });
if (left.length) csv('shortlist.csv', left);
write('funnel.json', { all: sets.length, dropped: funnel, left: left.length });
console.log(JSON.stringify(funnel, null, 1), `${left.length} left, ${rows.filter((r) => r.why === 'not compared yet').length} not compared yet`);
for (const r of left.slice(0, 40)) console.log(r.set, r.name, r.year, r.theme, `${r['official pieces']} pcs, ${r['steps compared']} steps, same ${r['same pieces %']}%, close ${r['about the same %']}%, list ${r['parts list overlap %']}%, pointed ${r['step 1 to be pointed out']}`);
