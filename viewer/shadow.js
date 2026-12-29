// Where parts connect according to the LDCad Shadow Library (https://github.com/RolandMelkert/LDCadShadowLibrary, by Roland Melkert and others, CC BY-SA 4.0).
// Its files have the names of the LDraw files they add to, and what a file says also holds for every part that uses that file.
// The library itself is not in this repository: get-downloads.js fetches it into ldraw-shadow\. Without it the app goes by the shapes of the parts alone.
import fs from 'node:fs';
import path from 'node:path';
import { partLines, combine, shape } from './ldraw-shape.js';

const LIBRARY = path.join(import.meta.dirname, '..', 'ldraw-shadow');
export const hasShadow = () => fs.existsSync(path.join(LIBRARY, 'parts'));
const FLAT = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], size = (v) => Math.hypot(...v);

// Pins drawn in the parts library that this one forgot. They are as long as the usual one, and start at the same spot.
const SAME = new Map(['connect10', 'confric4', 'confric6', 'confric12'].map((n) => [`${n}.dat`, 'connect.dat']));
const files = new Map();
function lines(name) {
  let key = name.toLowerCase().replaceAll('\\', '/');
  if (SAME.has(key) && !fs.existsSync(path.join(LIBRARY, 'p', key))) key = SAME.get(key);
  if (!files.has(key)) {
    const file = ['parts', 'p'].map((d) => path.join(LIBRARY, d, key)).find((f) => fs.existsSync(f));
    files.set(key, !file ? [] : fs.readFileSync(file, 'utf8').split(/\r?\n/).flatMap((l) => {
      const m = /^\s*0\s+!LDCAD\s+(SNAP_\w+)\s*(.*)$/.exec(l);
      return m ? [{ kind: m[1].slice(5), ...Object.fromEntries([...m[2].matchAll(/\[\s*(\w+)\s*=\s*([^\]]*?)\s*\]/g)].map((o) => [o[1].toLowerCase(), o[2]])) }] : [];
    }));
  }
  return files.get(key);
}
const numbers = (v) => v.trim().split(/\s+/).map(Number);
// "C 4 C 2 20 20": 4 along x and 2 along z, 20 apart. A C puts the middle of the row on the spot itself. With three counts, the second is along y.
function grid(text) {
  if (!text) return [[0, 0, 0]];
  const words = text.trim().split(/\s+/), counts = [];
  let i = 0;
  const many = words.filter((w) => !/^c$/i.test(w)).length / 2;
  for (; counts.length < many; i++) { const mid = /^c$/i.test(words[i]); if (mid) i++; counts.push({ mid, n: Number(words[i]) }); }
  const steps = words.slice(i).map(Number), row = ({ mid, n }, step) => Array.from({ length: n }, (_, k) => (k - (mid ? (n - 1) / 2 : 0)) * step);
  const [x, y, z] = many === 3 ? counts.map((c, k) => row(c, steps[k])) : [row(counts[0], steps[0]), [0], row(counts[1], steps[1])];
  return x.flatMap((a) => y.flatMap((b) => z.map((c) => [a, b, c])));
}
// Whether what a file says still holds where that file is used stretched.
function kept(scale, at) {
  const [x, y, z] = [0, 1, 2].map((k) => size([at[3 + k], at[6 + k], at[9 + k]])), same = (v) => Math.abs(v - 1) < 0.002, how = (scale ?? 'none').toLowerCase();
  return same(x) && same(y) && same(z) || how === 'yonly' && same(x) && same(z) || how === 'ronly' && same(y) && Math.abs(x - z) < 0.002 || how === 'yandr' && Math.abs(x - z) < 0.002;
}
const here = (o) => grid(o.grid).map((g) => { const at = [...numbers(o.pos ?? '0 0 0'), ...numbers(o.ori ?? '1 0 0 0 1 0 0 0 1')]; return combine(at, [...g, ...FLAT.slice(3)]); });

const own = (o) => here(o).map((at) => ({ kind: o.kind.toLowerCase(), id: o.id, group: o.group, gender: (o.gender ?? 'M').toUpperCase(), caps: (o.caps ?? 'one').toLowerCase(), slide: o.slide === 'true', center: o.center === 'true', scale: o.scale, radius: Number(o.radius ?? 0), length: Number(o.length ?? 0), fingers: numbers(o.seq ?? '0'),
  secs: [...(o.secs ?? '').matchAll(/(\w+)\s+([\d.]+)\s+([\d.]+)/g)].map((m) => ({ shape: m[1].toUpperCase(), radius: Number(m[2]), length: Number(m[3]) })), at }));
// What the library itself says in one file. SNAP_INCL takes over what another of its files says.
function said(name, list = [], deep = 0) {
  for (const o of lines(name)) {
    if (o.kind === 'CLEAR') list = o.id ? list.filter((s) => s.id?.toLowerCase() !== o.id.toLowerCase()) : [];
    else if (o.kind === 'INCL') { if (deep < 9) { const from = said(o.ref, [], deep + 1); for (const at of here(o)) list = [...list, ...from.map((s) => ({ ...s, at: combine(at, s.at) }))]; } }
    else list = [...list, ...own(o)];
  }
  return list;
}
const known = new Map();
// Everything it says about a part: { kind: cyl, clp, fgr, gen or sph, gender, secs, at, ... }. Each points along the negative y of its own "at".
export function snaps(file, deep = 0) {
  const name = file.toLowerCase().replaceAll('\\', '/').replace(/(\.dat)?$/, '.dat');
  if (!known.has(name)) {
    known.set(name, []); // a file that uses itself ends here
    const under = deep > 12 ? [] : partLines(name.slice(0, -4)).flatMap((l) => snaps(l.file, deep + 1).filter((s) => kept(s.scale, l.at)).map((s) => ({ ...s, at: combine(l.at, s.at) })));
    known.set(name, said(name, under));
  }
  return known.get(name);
}
const way = (at) => [-at[4], -at[7], -at[10]], along = (p, d, by) => p.map((v, k) => v + d[k] * by);
// The places underneath that take a stud, as [x, y, z], or null when the library does not say anything about them.
const under = new Map();
export function recesses(part) {
  if (!under.has(part)) {
    const list = [];
    if (hasShadow()) for (const s of snaps(part)) {
      if (s.kind !== 'cyl' || s.gender !== 'F' || s.secs[0]?.radius !== 6 || !/[RS]/.test(s.secs[0].shape) || way(s.at)[1] > -0.99) continue;
      const long = s.secs.reduce((sum, o) => sum + o.length, 0), at = along(s.at.slice(0, 3), way(s.at), s.center ? -long / 2 : 0);
      if (!list.some((o) => Math.hypot(...o.map((v, k) => v - at[k])) < 0.5)) list.push(at);
    }
    under.set(part, list.length ? list : null);
  }
  return under.get(part);
}
// The bars, pins, pin holes and clips it lists: { kind: "bar", foot, tip, dir }, { kind: "pin", collar, tip, dir }, { kind: "hole", ends: [at, at], dir } or { kind: "clip", at, dir, long }.
const others = new Map();
export function rods(part) {
  if (!others.has(part)) {
    const list = [];
    if (hasShadow()) for (const s of snaps(part)) {
      const dir = way(s.at), long = s.kind === 'cyl' ? s.secs.reduce((sum, o) => sum + o.length, 0) : s.length, foot = along(s.at.slice(0, 3), dir, s.center ? -long / 2 : 0), tip = along(foot, dir, long);
      const [first] = s.secs, wide = s.secs.map((o) => o.radius), all = (shape) => s.secs.every((o) => shape.test(o.shape));
      if (s.kind === 'clp' && s.radius === 4) list.push({ kind: 'clip', at: along(foot, dir, long / 2), dir, long });
      else if (s.kind !== 'cyl' || s.group || !first) continue;
      else if (s.gender === 'M' && all(/^R$/) && wide.every((r) => r === 4) && long > 5) list.push({ kind: 'bar', foot, tip, dir });
      else if (s.gender === 'M' && first.radius === 8 && first.length < 3 && wide[1] === 6 && long > 7) list.push({ kind: 'pin', collar: foot, tip, dir });
      else if (s.gender === 'F' && all(/^R$/) && s.slide && s.caps === 'none' && first.radius === 8 && wide.at(-1) === 8 && wide.includes(6)) list.push({ kind: 'hole', ends: [foot, tip], dir });
    }
    others.set(part, list);
  }
  return others.get(part);
}
// A pin or an axle with a stop at one end, drawn along x: { ends: [its free end], span, collar: where the mouth of the hole comes, axle }.
export function stopped(part) {
  if (!hasShadow()) return null;
  const all = snaps(part).filter((s) => s.kind === 'cyl' && s.gender === 'M' && !s.group), [s] = all;
  if (all.length !== 1 || Math.abs(way(s.at)[0]) < 0.99 || Math.hypot(s.at[1], s.at[2]) > 0.1) return null;
  const long = s.secs.reduce((sum, o) => sum + o.length, 0), foot = s.at[0] - (s.center ? way(s.at)[0] * long / 2 : 0), tip = foot + way(s.at)[0] * long, stop = (o) => o.shape === 'R' && o.radius === 8 && o.length < 3;
  const [first, last] = [s.secs[0], s.secs.at(-1)], xs = shape(part).triangles.flatMap((t) => t.v.map((v) => v[0])), span = [Math.min(...xs), Math.max(...xs)];
  if (s.secs.length < 2 || long < 20 || stop(first) === stop(last)) return null;
  const rest = s.secs.filter((o) => !stop(o)), axle = rest.every((o) => o.shape === 'A');
  if (!axle && !rest.some((o) => o.shape === 'R' && o.radius === 6)) return null;
  return { ends: [stop(first) ? tip : foot], span, collar: stop(first) ? foot : tip, ...(axle && { axle }) };
}
// Upright hinge lines, such as those of a door and its frame. Two belong together when their group, radius and length are the same.
export function hangs(part) {
  if (!hasShadow()) return [];
  return snaps(part).filter((s) => s.kind === 'fgr' && Math.abs(s.at[7]) > 0.99 && s.fingers.length % 2 && s.fingers.length < 4).map((s) => ({ x: s.at[0], y: s.at[1], z: s.at[2], group: s.group ?? '', radius: s.radius, long: Math.max(...s.fingers), whole: s.fingers.length === 1 }));
}
