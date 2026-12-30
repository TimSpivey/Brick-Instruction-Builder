// The rules of the elimination, cheapest check first. dropped(number) gives the stage and reason a set fell out, or null while it is still in.
import { read } from './fetch.js';

export const sets = read('sets.json'), booklets = read('booklets.json', {}), fan = read('fanfiles.json', {}), readable = read('readable.json', {}), compare = read('compare.json', {});
const byNumber = new Map(sets.map((s) => [s.number, s]));
// The file that covers most of the set.
export const mainFile = (number) => (fan[number] ?? []).filter((f) => !f.gone).sort((a, b) => b.pieces - a.pieces)[0];
export const MOST = 10; // pieces per step in the fan's file; booklets add about 2 to 6
export function dropped(number, upTo = 9) {
  const s = byNumber.get(number), official = booklets[number]?.pieces;
  if (s.year < 1996) return [1, 'From before 1996, LEGO has no booklet online'];
  if (!booklets[number]?.booklets.length) return [2, 'LEGO has no booklet online'];
  if (s.year < 2010) return [3, 'Booklet from before 2010, its numbers are drawn and not text'];
  const f = mainFile(number);
  if (!f) return [4, 'No fan file could be read'];
  if (f.missing.length) return [4, 'The fan file uses parts that are not in the LDraw library'];
  if (official && f.pieces < official * 0.8) return [4, 'The fan file holds only a part of the set'];
  if (f.pieces / f.steps >= MOST) return [4, `The fan file has no real building steps (${MOST} or more pieces per step)`];
  if (upTo < 5) return null;
  const read = readable[number];
  if (!read) return null; // not looked at yet
  const r = reading(number);
  if (!r.steps) return [5, 'No step numbers found in the booklet'];
  if (!r.called || !r.listed) return [5, 'No parts boxes or parts list found in the booklet'];
  if (r.steps < r.last * 0.95 || r.called < official * 0.7) return [5, 'The step finder misses too many steps or pieces'];
  if (upTo < 6 || !compare[number]) return null;
  const c = compare[number];
  if (c.none) return [5, 'No parts boxes or parts list found in the booklet'];
  if (c.models ? !good(number).length : c.close / c.bookSteps < 0.5) return [6, 'The fan file is built in other steps than the booklet'];
  return null;
}
// In a set with several models (3-in-1), each is compared by itself. These are the ones that a fan's file follows; models without a file do not count against the set.
export const good = (number) => (compare[number]?.models ?? []).filter((m) => m.file && m.close / m.steps >= 0.5);
// What the step finder made of a set's booklets, with step 1 pointed out where that reads more.
export function reading(number) {
  const all = { steps: 0, last: 0, called: 0, listed: 0, pages: 0, megabytes: 0, asIs: 0, pointedOut: false };
  for (const b of readable[number] ?? []) {
    if (b.gone || b.unreadable) continue;
    const sum = (l, k) => (l ?? []).reduce((n, x) => n + x[k], 0), pointed = sum(b.pointed?.builds, 'found'), plain = sum(b.asIs, 'found'), use = pointed > plain ? b.pointed.builds : b.asIs;
    all.steps += sum(use, 'found'); all.last += sum(use, 'last'); all.asIs += plain; if (pointed > plain) all.pointedOut = true;
    all.called += b.called; all.listed += Object.keys(b.inventory).length; all.pages += b.pages; all.megabytes += b.megabytes;
  }
  return all;
}
