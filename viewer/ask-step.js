// A step that place-step.js is not sure of, with the help of an LLM. The app finds the places by the connection points of the pieces (point-placer.js) and works out the exact
// positions. The LLM only looks: for each new piece it gets the page beside up to six numbered places, and says which one the page shows, or none.
// Only when every new piece is confirmed where it stands, the step is written. A piece that moved makes the ones that touch it on the page open again.
// node ask-step.js <set> <booklet.pdf> <step> [--dry] [--out <file>] [--ask <folder>]
// --ask <folder>: puts the questions in that folder as <name>.png and waits for <name>.json with { option, sure }, instead of asking over the internet. For tests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadImage } from '@napi-rs/canvas';
import { solveStep } from './point-step.js';
import { boxOnPage, different, nameOfUnit, picture, sameLook } from './question.js';
import { stepFiles } from './placements.js';
import { stampOf } from './report.js';
import { place, saveAs } from './settle.js';
import { combine, place as pointAt, shape } from './ldraw-shape.js';
import { posed } from './hinge-pose.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const PAGES = 4, ROUNDS = 5; // how many times six places are shown for a piece, and how often moved pieces are looked at again
const unpack = (o) => ({ ...o, labels: new Uint16Array(new Uint8Array(Buffer.from(o.labels, 'base64')).buffer) });
const over = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const keyOf = (pieces) => pieces.map((p) => `${p.part}/${p.at.map((v) => Math.round(v * 10)).join()}`).sort().join('|');

// What was asked about a step, kept so that the same is not asked twice. It holds while the model before the step is the same.
const askedFile = (set, booklet, step) => path.join(ROOT, 'data', set, 'asked', `${path.basename(booklet, '.pdf')}-step-${String(step).padStart(3, '0')}.json`);
const priorStamp = (prior) => stampOf(fs.readFileSync(prior, 'utf8'));
const UNREAD = 'the step could not be read'; // no answer: a later version of the app may be able to read it
export function askedBefore(set, booklet, step, prior, unread = false) {
  try { const saved = JSON.parse(fs.readFileSync(askedFile(set, booklet, step), 'utf8')); return saved.before === priorStamp(prior) && (unread || saved.why !== UNREAD) ? saved : null; } catch { return null; }
}
// What Claude said about each new piece of a step it settled, for who looks at the step later: [{ name, why }].
export function reasonsOf(set, booklet, step) { try { const o = JSON.parse(fs.readFileSync(askedFile(set, booklet, step), 'utf8')); return o.settled ? o.reasons ?? [] : []; } catch { return []; } }
export const saidBy = (o) => (!o ? ' I tried to ask Claude about it, but that did not work.' : o.settled ? '' : o.why === UNREAD ? ' I could not read enough of the step to ask Claude about it.' : !o.asked ? '' : ` I asked Claude ${o.asked} question${o.asked > 1 ? 's' : ''} about it: ${o.why}.`);

export async function askStep(set, booklet, step, { ask, tell = () => {}, dry = false, minutes = 15, limit = null, knows = null } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-')), file = knows ?? path.join(temp, 'knows.json');
  try {
    if (!knows) await place([set, booklet, String(step), '--dry', '--knows', file], minutes);
    if (!fs.existsSync(file)) return { settled: false, why: UNREAD, asked: 0 };
    const d = JSON.parse(fs.readFileSync(file, 'utf8')); d.page = unpack(d.page); d.whole = unpack(d.whole);
    const page = await loadImage(Buffer.from(d.picture, 'base64')), found = solveStep(d, { weights: JSON.parse(fs.readFileSync(path.join(HERE, 'point-weights.json'), 'utf8')), keep: 60 });
    if (!found) return { settled: false, why: 'no places were found', asked: 0 };
    const big = found.view.big, sure = new Set(), lost = new Set(), usage = [], most = limit ?? 4 * d.units.length + 4;
    let list = found.all[0].list.map((o) => ({ ...o })), asked = 0, why = null;
    const start = list.flatMap((o) => o.c.pieces);
    tell(`${list.length} to place, share ${found.share.toFixed(2)}`);
    // Which place the page shows for one piece, with all others where they stand now.
    const about = async (k) => {
      const model = [...d.built, ...list.filter((_, i) => i !== k).flatMap((o) => o.c.pieces)], now = list[k].c, all = found.options(k, 200, list), mine = { c: now, pieces: now.pieces, box: now.box }, had = [];
      for (let round = 0; round < PAGES; round++) {
        // Where it stands now is always among the first ones.
        const options = different([...(round ? [] : [mine]), ...all.filter((o) => keyOf(o.pieces) !== keyOf(now.pieces))].slice(0, 60), { model, big, had });
        if (!options.length || asked >= most) return { none: true, spent: asked >= most };
        had.push(...options); asked++;
        // The order tells nothing.
        const order = options.map((o) => ({ o, r: [...keyOf(o.pieces)].reduce((n, ch) => (n * (31 + 6 * (list[k].looks ?? 0)) + ch.charCodeAt(0)) % 99991, 7) })).sort((a, b) => a.r - b.r).map((x) => x.o);
        const a = await ask({ name: `${path.basename(booklet, '.pdf')}-${step}-${k}-${asked}`, image: picture(order, { model, big, page }), text: `The piece: ${nameOfUnit(now.pieces)}.`, count: order.length });
        if (a.usage) usage.push(...a.usage);
        tell(`  ${nameOfUnit(now.pieces)}: ${a.option ? `option ${a.option} of ${order.length}` : `none of ${order.length}`}${a.sure ? '' : ', unsure'}${a.why ? ` (${a.why})` : ''}`);
        if (a.option) return { why: a.why, pick: order[a.option - 1], stays: order[a.option - 1] === mine, sure: a.sure };
      }
      return { none: true };
    };
    for (let round = 0; round < ROUNDS && !why; round++) {
      const open = list.map((_, k) => k).filter((k) => !sure.has(k) && !lost.has(k)); // a piece that fitted nowhere is asked about again only once something beside it moved
      if (!open.length) break;
      const answers = await Promise.all(open.map(about)), moved = [];
      let again = false; // an answer that is not sure counts once a second look, with the places in another order, says the same
      open.forEach((k, i) => { const a = answers[i]; if (a.none) { lost.add(k); return; } list[k].why = a.why; if (!a.stays) { moved.push(k); list[k] = { ...list[k], c: a.pick.c, looks: 0 }; } if (a.sure || list[k].looks) sure.add(k); else { list[k].looks = 1; again = true; } });
      if (answers.some((a) => a.spent)) why = 'it took too many questions';
      // Where something changed on the page, the others there are looked at again. If nothing did, asking again would give the same.
      for (const m of moved) list.forEach((o, k) => { if (k !== m && over(boxOnPage(o.c, big), boxOnPage(list[m].c, big))) { sure.delete(k); lost.delete(k); } });
      if (!moved.length && !again) break;
    }
    if (!why && list.some((_, k) => !sure.has(k))) why = lost.size ? 'the page shows a piece somewhere that is not among the places I found' : 'the places kept changing';
    // Two places can look the same on the page, such as a panel with a plate behind it, upside down. The page does not tell which it is, so neither can Claude.
    const same = why ? [] : twins(list, { built: d.built, big, options: found.options });
    if (same.length) why = `two places look the same on the page for ${same[0]}`;
    // A hinge of the model can be turned for this page. What was placed on the half that turns goes back with it, as in place-step.js.
    const turned = d.swung && posed(d.swung.saved, { swings: new Set(d.swung.swings), axis: d.swung.axis }, d.swung.degrees), back = list.map((o) => turned && turned.home(o.c.pieces));
    if (!why && turned && back.some((b) => !b)) why = 'a piece holds both halves of a hinge that stands at another angle in the model';
    const pieces = list.flatMap((o, k) => o.c.pieces.map(({ part, colour, at }) => ({ part, colour, at: back[k] ? combine(back[k], at) : at }))), result = { settled: !why, why, asked, usage, reasons: list.map((o) => ({ name: nameOfUnit(o.c.pieces), why: o.why ?? '' })), pieces, start: start.map(({ part, colour, at }) => ({ part, colour, at })), open: list.map((_, k) => k).filter((k) => !sure.has(k)).length };
    if (!dry && !why && !await saveAs(set, booklet, step, [pieces], 'Settled by Claude from the places that fit')) return { ...result, settled: false, why: 'the answer does not use all pieces' };
    return result;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

// A bush that is rolled about its axle fills the same room, so it makes no difference which of the two it is.
const corners = (p) => [...new Map(shape(p.part).triangles.flatMap((t) => t.v).map((v) => [v.map((c) => Math.round(c * 2)).join(), pointAt(p.at, v)])).values()];
const beside = (a, b) => a.every((p) => b.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 2.6));
const rolled = (a, b) => a.length === b.length && a.every((p, i) => { if (p.part !== b[i].part) return false; const u = corners(p), v = corners(b[i]); return beside(u, v) && beside(v, u); });
// The pieces of which another place looks just the same on the page, though it is another place: seen from behind and below it differs.
export function twins(list, { built, big, options }) {
  const back = { ...big, around: big.around + 180, up: -big.up }, close = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 80), bare = (pieces) => ({ pieces });
  return list.flatMap(({ c }, k) => {
    const model = [...built, ...list.filter((_, i) => i !== k).flatMap((o) => o.c.pieces)], box = boxOnPage(bare(c.pieces), big);
    return options(k, 200, list).some((o) => keyOf(o.pieces) !== keyOf(c.pieces) && close(boxOnPage(bare(o.pieces), big), box) && sameLook(bare(c.pieces), bare(o.pieces), { model, big }) && !sameLook(bare(c.pieces), bare(o.pieces), { model: [], big: back }) && !rolled(c.pieces, o.pieces)) ? [nameOfUnit(c.pieces)] : [];
  });
}

// Questions through a folder: whoever answers them writes the answer beside the picture.
export const askFolder = (folder, minutes = 120) => async ({ name, image, text, count }) => {
  fs.mkdirSync(folder, { recursive: true });
  const answer = path.join(folder, `${name}.json`), until = Date.now() + minutes * 60_000;
  fs.writeFileSync(path.join(folder, `${name}.txt`), text); fs.writeFileSync(path.join(folder, `${name}.png`), image);
  while (Date.now() < until) {
    try { const a = JSON.parse(fs.readFileSync(answer, 'utf8')); if (Number.isInteger(a.option) && a.option >= 0 && a.option <= count) return a; } catch { /* not there yet */ }
    await new Promise((done) => setTimeout(done, 1500));
  }
  throw new Error(`No answer to ${name}`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [set, booklet, step, ...flags] = process.argv.slice(2), option = (n) => (flags.includes(n) ? flags[flags.indexOf(n) + 1] : null);
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+\.pdf$/.test(booklet ?? '') || !(Number(step) > 0)) { console.error('Usage: node ask-step.js <set> <booklet.pdf> <step> [--dry] [--out <file>] [--ask <folder>]'); process.exit(1); }
  const ask = option('--ask') ? askFolder(option('--ask')) : (await import('./llm.js')).askClaude;
  const dry = flags.includes('--dry'), said = [], prior = (await stepFiles(path.join(ROOT, 'models', set, path.basename(booklet, '.pdf')))).get(Number(step) - 1);
  const before = prior && priorStamp(prior), r = await askStep(set, booklet, Number(step), { ask, tell: (line) => { said.push(line); console.log(line); }, dry, knows: option('--knows') });
  if (!dry && before) {
    const file = askedFile(set, booklet, step), { settled, why, asked, usage, reasons } = r;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ before, settled, why, asked, usage, reasons, said, on: new Date().toISOString() }));
  }
  if (option('--out')) fs.writeFileSync(option('--out'), JSON.stringify(r));
  console.log(r.settled ? `Step ${step}: every piece is confirmed, ${r.asked} questions` : `Step ${step} stays open: ${r.why} (${r.asked} questions)`);
}
