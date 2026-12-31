// Where every piece of a step model sits, and the checks Tim makes in the viewer.
//
// ../data/<set>/checks.json is the answer key. Per step ("6619357.pdf/18"):
//   checked: { at, pieces, added, except }  the placements that were on screen when the step was confirmed.
//            "added" are the ones the step before did not have. "except" are pieces already marked wrong.
//   wrong:   [{ at, piece, note, pieces }]  placements that are wrong, each with the model it was seen in.
//            With kind: "orientation" it is the right piece in the right spot, turned the wrong way. "hint" may say how
//            (one of HINTS). Such a mark holds until the piece is turned: moving it alone does not fix it.
// A placement is one line: color, x y z, the nine turn numbers, part. Assemblies are unfolded, so it does not
// matter how the file is written or in which order. Try it with: node check-models.js <set>
import fsp from 'node:fs/promises';
import path from 'node:path';
import { buildOf } from './public/step-name.js';

// A step in which a part of the model turned (see movement.js): { axis: [x, z], degrees }, or null.
export function movedIn(text) { const m = text.match(/^0 !MOVED (\S+) (\S+) (\S+)\s*$/m)?.slice(1).map(Number); return m ? { axis: m.slice(0, 2), degrees: m[2] } : null; }

export const normalize = (name) => name.trim().replaceAll('\\', '/').toLowerCase();

// Splits an MPD into its "0 FILE" sections. A plain LDR becomes one section.
export function splitSections(text, fallbackName) {
  const sections = [];
  let current = null;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const file = line.match(/^\s*0\s+FILE\s+(.+)$/i);
    if (file) sections.push(current = { name: normalize(file[1]), lines: [] });
    else if (/^\s*0\s+NOFILE\b/i.test(line)) current = null;
    else if (current) current.lines.push(line);
    else if (!sections.length && line.trim()) sections.push(current = { name: normalize(fallbackName), lines: [line] });
  }
  return sections;
}

const tidy = (value, digits) => Number(value.toFixed(digits)) + 0; // + 0 turns -0 into 0
const IDENTITY = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
// Places b, given inside a, in the space around a. Both are x y z followed by a 3 x 3 turn, row by row.
function combine(a, b) {
  const row = (r, x, y, z) => a[3 + r * 3] * x + a[4 + r * 3] * y + a[5 + r * 3] * z;
  const out = [0, 1, 2].map((r) => a[r] + row(r, b[0], b[1], b[2]));
  for (const r of [0, 1, 2]) for (const c of [0, 1, 2]) out.push(row(r, b[3 + c], b[6 + c], b[9 + c]));
  return out;
}

// Lists the pieces of a model file in file order, as placement lines. "given" is its text, if it is not saved yet.
export async function readPlacements(full, given = null) {
  const sections = new Map();
  const load = async (file, name) => {
    const text = file === full && given !== null ? given : await fsp.readFile(file, 'utf8');
    const found = splitSections(text, name);
    if (found.length && !sections.has(name)) sections.set(name, found[0].lines);
    for (const s of found) if (!sections.has(s.name)) sections.set(s.name, s.lines);
    return found[0]?.lines ?? [];
  };
  const placements = [];
  const walk = async (lines, at, colour, above) => {
    for (const line of lines) {
      const m = line.match(/^\s*1\s+(\S+)\s+((?:\S+\s+){12})(.+)$/);
      if (!m) continue;
      const name = normalize(m[3]), place = combine(at, m[2].trim().split(/\s+/).map(Number));
      const own = m[1] === '16' ? colour : m[1];
      if (!sections.has(name) && !name.endsWith('.dat')) await load(path.join(path.dirname(full), path.basename(name)), name).catch(() => {});
      if (sections.has(name)) { if (!above.includes(name)) await walk(sections.get(name), place, own, [...above, name]); }
      else placements.push([own, ...place.map((v, i) => tidy(v, i < 3 ? 2 : 4)), name].join(' '));
    }
  };
  await walk(await load(full, normalize(path.basename(full))), IDENTITY, '16', [normalize(path.basename(full))]);
  return placements;
}

export function readPlacement(line) {
  const t = line.split(' ');
  return { colour: t[0], place: t.slice(1, 13).map(Number), part: t.slice(13).join(' ') };
}
function same(a, b) {
  if (a === b) return true;
  const p = readPlacement(a), q = readPlacement(b);
  return p.part === q.part && p.colour === q.colour && p.place.every((v, i) => Math.abs(v - q.place[i]) <= (i < 3 ? 0.1 : 0.01));
}
// Compares two lists of placements, whatever their order. "gone" are only in the first, "fresh" only in the second.
export function compare(before, now) {
  const fresh = [...now], gone = [];
  for (const line of before) {
    let at = fresh.indexOf(line);
    if (at < 0) at = fresh.findIndex((other) => same(line, other));
    if (at < 0) gone.push(line); else fresh.splice(at, 1);
  }
  return { gone, fresh };
}
const holds = (placements, line) => placements.some((other) => same(line, other));

export const HINTS = ['upside down', 'turned sideways', 'back to front'];
export const describeMark = (m) => [m.kind === 'orientation' ? `wrong orientation${m.hint ? `, ${m.hint}` : ''}` : '', m.note].filter(Boolean).join(': ');

// The placement a mark is about as it is in the model now, or null if it was fixed.
const NEAR = 60; // LDraw units a piece may shift and still count as the one that was marked
function findMarked(mark, pieces) {
  if (holds(pieces, mark.piece)) return mark.piece;
  if (mark.kind !== 'orientation') return null;
  const old = readPlacement(mark.piece);
  const away = (line) => Math.hypot(...readPlacement(line).place.slice(0, 3).map((v, i) => v - old.place[i]));
  const nearest = compare(mark.pieces, pieces).fresh
    .filter((line) => { const p = readPlacement(line); return p.part === old.part && p.colour === old.colour && away(line) <= NEAR; })
    .sort((a, b) => away(a) - away(b))[0];
  return nearest && readPlacement(nearest).place.slice(3).every((v, i) => Math.abs(v - old.place[i + 3]) <= 0.01) ? nearest : null;
}

// What the saved checks say about a booklet's steps now. models: Map of step number -> placements.
// "now" is where a marked piece is at present.
// state: "wrong" (a marked piece is still there), "checked", "again" (it changed since) or null.
// A step that was checked stays so when an earlier step was corrected and that only moved pieces which this step's own ones do not touch.
// touches(a, b) tells that of two placements; without it every change counts.
export function judge(checks, booklet, models, touches = null) {
  const result = new Map(), carried = (saved, d, earlier) => { const own = saved.added ?? []; return !!touches && own.length > 0 && !!earlier && d.gone.every((p) => !holds(own, p)) && d.fresh.every((p) => holds(earlier, p)) && ![...d.gone, ...d.fresh].some((p) => own.some((o) => touches(p, o))); };
  let known = [], build = 1; // wrong pieces marked in earlier steps of the same build
  for (const [step, pieces] of [...models].sort((a, b) => a[0] - b[0])) {
    if (buildOf(step) !== build) { known = []; build = buildOf(step); }
    const saved = checks[`${booklet}/${step}`] ?? {};
    const marks = (saved.wrong ?? []).map((mark) => ({ ...mark, now: findMarked(mark, pieces) }));
    const wrong = marks.filter((m) => m.now);
    const earlier = known.map((k) => ({ ...k, now: findMarked(k, pieces) })).filter((k) => k.now && !wrong.some((m) => same(m.now, k.now)));
    let state = null, changed = [], gone = [];
    if (saved.checked) {
      // Pieces left out of the check because they were wrong may stay or be fixed; a fixed one is new and needs a look.
      const except = saved.checked.except ?? [];
      const d = compare([...saved.checked.pieces], pieces);
      changed = d.fresh.filter((p) => !holds(except, p));
      gone = d.gone;
      if ((changed.length || gone.length) && !except.length && carried(saved.checked, d, models.get(step - 1))) changed = gone = [];
      state = changed.length || gone.length ? 'again' : 'checked';
    } else if (marks.length) {
      state = 'again';
      changed = compare(marks.at(-1).pieces, pieces).fresh;
    }
    if (wrong.length) state = 'wrong';
    result.set(step, { state, changed, gone, wrong, earlier, except: saved.checked?.except ?? [] });
    known = [...known, ...wrong.map((m) => ({ ...m, step }))];
  }
  return result;
}

// The steps of one booklet that have a model: Map of step number -> file.
export async function stepFiles(folder) {
  const names = await fsp.readdir(folder).catch(() => []);
  const files = new Map();
  for (const name of names.sort()) {
    const m = name.match(/^step-(\d+)\.(ldr|mpd)$/i);
    if (m && !files.has(Number(m[1]))) files.set(Number(m[1]), path.join(folder, name));
  }
  return new Map([...files].sort((a, b) => a[0] - b[0]));
}
