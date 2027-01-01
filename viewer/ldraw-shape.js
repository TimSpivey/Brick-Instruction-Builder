// Reads LDraw parts as triangles and studs, and draws them without a browser.
// Pictures are label maps: 0 = nothing, 1.. = piece number, DARK = stud side (booklets print those black).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIBRARY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ldraw');
const UNOFFICIAL = LIBRARY + '-unofficial'; // only for parts the official library does not have
const OWN = LIBRARY + '-own'; // parts drawn in this project, because neither library has them
export const DARK = 65535; // far above any number of pieces
const texts = new Map(), shapes = new Map();

function read(name) {
  if (!texts.has(name)) {
    const file = [LIBRARY, UNOFFICIAL, OWN].flatMap((l) => ['parts', 'p'].map((f) => path.join(l, f, name))).find((f) => fs.existsSync(f));
    if (!file) throw new Error(`${name} is not in the LDraw library`);
    texts.set(name, fs.readFileSync(file, 'utf8').split(/\r?\n/));
  }
  return texts.get(name);
}
export const partText = (part) => read(`${part.toLowerCase()}.dat`);
// The parts that a part's own file is put together from.
export const partLines = (part) => read(`${part.toLowerCase()}.dat`).flatMap((l) => { const m = /^\s*1\s+\S+\s+((?:\S+\s+){12})(\S+)\s*$/.exec(l); return m ? [{ file: m[2], at: m[1].trim().split(/\s+/).map(Number) }] : []; });
// A placement is LDraw's own order: x y z, then the 3x3 matrix by rows.
export const place = (m, [x, y, z]) => [m[3] * x + m[4] * y + m[5] * z + m[0], m[6] * x + m[7] * y + m[8] * z + m[1], m[9] * x + m[10] * y + m[11] * z + m[2]];
export function combine(a, b) {
  const columns = [0, 1, 2].map((c) => [0, 1, 2].map((r) => a[3 + r * 3] * b[3 + c] + a[4 + r * 3] * b[6 + c] + a[5 + r * 3] * b[9 + c]));
  return [...place(a, b.slice(0, 3)), ...[0, 1, 2].flatMap((r) => columns.map((c) => c[r]))];
}
// Undoes a placement (turns and moves only).
export const inverse = (m) => { const r = [m[3], m[6], m[9], m[4], m[7], m[10], m[5], m[8], m[11]]; return [...place([0, 0, 0, ...r], m.slice(0, 3)).map((v) => -v), ...r]; };
// Quarter turns about the stud direction, then a move.
export function turned(quarters, move = [0, 0, 0]) {
  const c = [1, 0, -1, 0][quarters & 3], s = [0, 1, 0, -1][quarters & 3];
  return [...move, c, 0, s, 0, 1, 0, -s, 0, c];
}

// Where the opening of one of the library's own clips is: many have their origin on the wall that the clip stands on, up to 10 away from it.
const bores = new Map();
function bore(name) {
  if (bores.has(name)) return bores.get(name);
  let found = { at: [0, 0, 0], dir: [0, 1, 0], share: 0 };
  const spots = [];
  for (const line of read(name)) {
    const t = line.trim().split(/\s+/), child = t.slice(14).join(' ').replaceAll('\\', '/').toLowerCase(), m = t.slice(2, 14).map(Number);
    if (t[0] !== '1') continue;
    if (/^clip\d+\.dat$/.test(child)) { const b = bore(child); spots.push({ at: place(m, b.at), dir: place([0, 0, 0, ...m.slice(3)], b.dir), share: b.share }); continue; }
    const arc = /^(48\/)?(\d+)-(\d+)cyl[io]2?\.dat$/.exec(child), by = [m[4], m[7], m[10]], long = Math.hypot(...by);
    if (!arc || long < 6 || [[3, 6, 9], [5, 8, 11]].some((c) => Math.abs(Math.hypot(...c.map((k) => m[k])) - 4) > 0.02)) continue;
    const at = m.slice(0, 3).map((v, k) => v + by[k] / 2), same = spots.find((s) => Math.hypot(...s.at.map((v, k) => v - at[k])) < 0.5);
    if (same) same.share += arc[2] / arc[3]; else spots.push({ at, dir: by.map((v) => v / long), share: arc[2] / arc[3] });
  }
  for (const s of spots) if (s.share > found.share) found = s;
  bores.set(name, found);
  return found;
}

export function shape(part) {
  if (shapes.has(part)) return shapes.get(part);
  const triangles = [], studs = [], lines = [], allStuds = [], axes = [], bars = [], shaft = /Technic Axle\b(?! *(and Pin |3 x 2 with )?(Joiner|Connector|Adapter|Axial)| (Hole|Nut)\b)/i.test(read(part.toLowerCase() + '.dat')[0] ?? ''); // studs point up, allStuds any way
  const thins = []; // round, 4 thick: thin stalks and the holes for them
  const arcs = []; // pieces of round openings 8 across, which clips are made of
  const walk = (name, m, inStud) => {
    for (const line of read(name)) {
      const t = line.trim().split(/\s+/);
      if (t[0] === '1') {
        const child = t.slice(14).join(' ').replaceAll('\\', '/').toLowerCase(), next = combine(m, t.slice(2, 14).map(Number));
        const stud = /^stud(2|p\d+|a|2a|6a?|9|10|13|15|17a?|26|el)?\.dat$/.test(child);
        // Some studs are drawn taller than 4, from a floor that lies lower, as in the notch of an inverted slope (3665). What stands on one rests 4 below its top.
        const tall = Math.hypot(next[4], next[7], next[10]), by = tall > 1.01 ? 1 / tall : 1, seat = next.slice(0, 3).map((v, k) => v - 4 * (1 - by) * next[4 + 3 * k]);
        if (stud && !inStud) allStuds.push({ at: seat, down: [next[4] * by, next[7] * by, next[10] * by], hollow: /^stud(2a?|6a?|9|10|15|17a?)\.dat$/.test(child) });
        // Holes an axle fits in have shapes of their own, or are a plain round opening of its size, 12 across.
        // A bar as thick as a minifigure's hand holds, 8 thick: it goes into hollow studs and clips.
        if (/^(48\/)?4-4cyl/.test(child)) { const by = [next[4], next[7], next[10]], long = Math.hypot(...by); if (long >= 7 && Math.abs(Math.hypot(next[3], next[6], next[9]) - 4) < 0.01) bars.push({ ends: [next.slice(0, 3), next.slice(0, 3).map((v, k) => v + by[k])], long }); }
        if (/^(48\/)?4-4cyl/.test(child)) { const by = [next[4], next[7], next[10]]; if (Math.hypot(...by) > 3.5 && [[3, 6, 9], [5, 8, 11]].every((c) => Math.abs(Math.hypot(...c.map((k) => next[k])) - 2) < 0.01)) thins.push([next.slice(0, 3), next.slice(0, 3).map((v, k) => v + by[k])]); }
        const arc = /^(48\/)?(\d+)-(\d+)cyli2?\.dat$/.exec(child);
        if (arc && arc[2] !== arc[3]) { const by = [next[4], next[7], next[10]], long = Math.hypot(...by); if (long > 6 && long < 12 && Math.abs(Math.hypot(next[3], next[6], next[9]) - 4) < 0.01 && Math.abs(Math.hypot(next[5], next[8], next[11]) - 4) < 0.01) arcs.push({ at: next.slice(0, 3).map((v, k) => v + by[k] / 2), dir: by.map((v) => v / long), long, share: arc[2] / arc[3] }); }
        if (/^clip\d+\.dat$/.test(child)) { const b = bore(child), by = place([0, 0, 0, ...next.slice(3)], b.dir), size = Math.hypot(...by); arcs.push({ at: place(next, b.at), dir: by.map((v) => v / size), long: 8, share: 0.7, named: true }); }
        if (/^(48\/)?(axl\d?h|axleh|axleend|peghole|npegh|connhol|beamhole)/.test(child) || (/^(48\/)?4-4ndis\.dat$/.test(child) && Math.abs(Math.hypot(next[3], next[6], next[9]) - 6) < 0.01)) { const n = Math.hypot(next[4], next[7], next[10]); axes.push({ at: next.slice(0, 3), dir: [next[4] / n, next[7] / n, next[10] / n], shaft, round: /(peghole|npegh|connhol|beamhole)/.test(child) }); }
        if (stud && next[7] > 0.99) studs.push(seat.map((v) => Math.round(v * 100) / 100));
        walk(child, next, inStud || (stud && [next[4], next[7], next[10]])); // which way the stud points
      } else if (t[0] === '2' || t[0] === '5') {
        // Type 5 lines only show where the surface turns away from the viewer; two more points tell when.
        const v = Array.from({ length: t[0] === '2' ? 2 : 4 }, (_, i) => place(m, t.slice(2 + i * 3, 5 + i * 3).map(Number)));
        lines.push({ ends: v.slice(0, 2), sides: v.slice(2) });
      } else if (t[0] === '3' || t[0] === '4') {
        const n = Number(t[0]), v = Array.from({ length: n }, (_, i) => place(m, t.slice(2 + i * 3, 5 + i * 3).map(Number)));
        const [a, b, c] = v, p = b.map((q, i) => q - a[i]), q = c.map((r, i) => r - a[i]);
        const normal = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
        const side = inStud && Math.abs(normal[0] * inStud[0] + normal[1] * inStud[1] + normal[2] * inStud[2]) < 0.5 * Math.hypot(...normal);
        triangles.push({ v: [a, b, c], side, stud: !!inStud });
        if (n === 4) triangles.push({ v: [a, c, v[3]], side, stud: !!inStud });
      }
    }
  };
  walk(part.toLowerCase() + '.dat', [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], false);
  // Some studs are drawn as plain shapes, such as those with a notch at the ends of a door frame. They are 6 around and 4 high, in line with the others.
  const plain = triangles.filter((t) => !t.stud);
  for (const [sx, sy, sz] of studs.slice()) for (const [dx, dz] of [[20, 0], [-20, 0], [0, 20], [0, -20]]) {
    const x = sx + dx, z = sz + dz, inside = (v) => Math.abs(v[0] - x) < 10 && Math.abs(v[2] - z) < 10;
    if (studs.some((o) => Math.hypot(o[0] - x, o[1] - sy, o[2] - z) < 1)) continue;
    const top = plain.flatMap((t) => t.v).filter((v) => inside(v) && v[1] < sy - 0.5), far = top.map((v) => Math.hypot(v[0] - x, v[2] - z));
    if (top.length < 24 || Math.abs(Math.max(...far) - 6) > 0.1 || top.some((v) => v[1] < sy - 4.1) || far.filter((r) => r > 5.9).length < 0.3 * far.length) continue;
    studs.push([x, sy, z]); allStuds.push({ at: [x, sy, z], down: [0, 1, 0], hollow: false });
    for (const t of plain) if (t.v.every((v) => inside(v) && v[1] <= sy + 0.01 && Math.hypot(v[0] - x, v[2] - z) < 6.1) && t.v.some((v) => v[1] < sy - 0.5)) { t.stud = true; t.side = t.v.some((v) => v[1] > sy - 0.5); }
  }
  // A clip goes more than half way round, but not all the way.
  const clips = arcs.filter((a, i) => arcs.findIndex((b) => Math.hypot(...a.at.map((v, k) => v - b.at[k])) < 0.5) === i).filter((a) => { if (arcs.some((b) => b.named && Math.hypot(...a.at.map((v, k) => v - b.at[k])) < 0.5)) return true; const all = arcs.filter((b) => Math.hypot(...a.at.map((v, k) => v - b.at[k])) < 0.5).reduce((sum, b) => sum + b.share, 0); return all > 0.55 && all < 0.95; }).map(({ at, dir, long }) => ({ at, dir, long }));
  let bottom = -Infinity;
  for (const t of triangles) for (const v of t.v) bottom = Math.max(bottom, v[1]);
  const result = { title: read(part.toLowerCase() + '.dat')[0] ?? '', triangles, studs, bottom, lines, allStuds, axes, bars, clips, thins };
  shapes.set(part, result);
  return result;
}

// around and up are the camera's degrees; the viewer's starting view is around -35, up 35.
// The camera looks straight at `aim`, from a distance of 1 / flat. flat = 0 draws without perspective.
// What is as far away as `aim` keeps its size, what is nearer is drawn larger. LDraw's origin always lands on the camera's x, y.
// `over`: the model is turned over, with its studs down, as some boxes start.
// `roll`: degrees the picture is turned on the page. After a sign to turn the model it can lean a little (step 4 of booklet 4).
export function project([x, y, z], { around, up, flat = 0, aim, over, roll = 0 }) {
  const a = around * Math.PI / 180, e = up * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e), cr = Math.cos(roll * Math.PI / 180), sr = Math.sin(roll * Math.PI / 180);
  // LDraw's Y axis points down
  const see = (x, y, z) => { if (over) { y = -y; z = -z; } const back = x * sa - z * ca; const u = x * ca + z * sa, v = back * se + y * ce, d = back * ce - y * se; return roll ? [u * cr - v * sr, u * sr + v * cr, d] : [u, v, d]; };
  const p = see(x, y, z);
  if (!flat || !aim) return p;
  const m = see(...aim), size = 1 / (1 - flat * (p[2] - m[2])), still = 1 / (1 + flat * m[2]);
  return [(p[0] - m[0]) * size + m[0] * still, (p[1] - m[1]) * size + m[1] * still, p[2]];
}
// The same for many points: what only depends on the camera is worked out once.
function projector({ around, up, flat = 0, aim, over, roll = 0 }) {
  const a = around * Math.PI / 180, e = up * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e), cr = Math.cos(roll * Math.PI / 180), sr = Math.sin(roll * Math.PI / 180), deep = flat && aim;
  const see = (x, y, z) => { if (over) { y = -y; z = -z; } const back = x * sa - z * ca; const u = x * ca + z * sa, v = back * se + y * ce, d = back * ce - y * se; return roll ? [u * cr - v * sr, u * sr + v * cr, d] : [u, v, d]; };
  const m = deep ? see(...aim) : null, still = deep ? 1 / (1 + flat * m[2]) : 1;
  return ([x, y, z]) => { const p = see(x, y, z); if (!deep) return p; const size = 1 / (1 - flat * (p[2] - m[2])); p[0] = (p[0] - m[0]) * size + m[0] * still; p[1] = (p[1] - m[1]) * size + m[1] * still; return p; };
}
// The middle of the box around the pieces: what the booklet's camera looks at.
export function middle(pieces) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const { part, at } of pieces) for (const t of shape(part).triangles) for (const v of t.v) place(at, v).forEach((c, k) => { if (c < low[k]) low[k] = c; if (c > high[k]) high[k] = c; });
  return low.map((v, k) => (v + high[k]) / 2);
}

const corners = (pieces, camera) => { const see = projector(camera), out = []; pieces.forEach(({ part, at }, i) => { for (const t of shape(part).triangles) out.push({ v: [see(place(at, t.v[0])), see(place(at, t.v[1])), see(place(at, t.v[2]))], label: t.side ? DARK : i + 1 }); }); return out; };

// Adds the scale and position that make the pieces fill `box` ([left, top, right, bottom]).
export function fit(pieces, camera, box) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { v } of corners(pieces, camera)) for (const [x, y] of v) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  const scale = Math.sqrt(((box[2] - box[0]) * (box[3] - box[1])) / ((b[2] - b[0]) * (b[3] - b[1])));
  return { ...camera, scale, x: (box[0] + box[2]) / 2 - scale * (b[0] + b[2]) / 2, y: (box[1] + box[3]) / 2 - scale * (b[1] + b[3]) / 2 };
}

// Draws pieces ({part, at}). camera: around and up in degrees, scale in pixels per LDraw unit,
// and x, y = where LDraw's origin lands in the w x h picture.
export const work = { drawings: 0 }; // counts what placing a piece costs
export const draw = (pieces, camera, w, h) => layer(pieces, camera, w, h).labels;
// The same, with how near each pixel is, so that drawings can be laid over each other.
export function layer(pieces, camera, w, h) {
  work.drawings++;
  const { scale, x: ox, y: oy } = camera;
  const labels = new Uint16Array(w * h), depth = new Float32Array(w * h).fill(-Infinity);
  for (const { v, label } of corners(pieces, camera)) {
    for (const p of v) { p[0] = p[0] * scale + ox; p[1] = p[1] * scale + oy; }
    const [a, b, c] = v, area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5)), x1 = Math.min(w - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5)), y1 = Math.min(h - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
    if (x1 < x0) continue;
    const ax = a[0], az = a[2], bx = b[0], bz = b[2], cx = c[0], cz = c[2];
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5, ay = a[1] - py, by = b[1] - py, cy = c[1] - py;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, p = ((bx - px) * cy - by * (cx - px)) / area; if (p < -1e-6) continue;
        const q = ((cx - px) * ay - cy * (ax - px)) / area; if (q < -1e-6) continue;
        const r = 1 - p - q; if (r < -1e-6) continue;
        const z = p * az + q * bz + r * cz, i = y * w + x;
        if (z > depth[i] + 1e-3) { depth[i] = z; labels[i] = label; }
      }
    }
  }
  return { labels, depth };
}

// The printed outlines of the pieces: 1 where a line shows, given how near each pixel of the drawing is.
export function outlines(pieces, camera, w, h, depth) {
  const out = new Uint16Array(w * h), { scale, x: ox, y: oy } = camera, see = projector(camera), on = (at, v) => { const p = see(place(at, v)); p[0] = p[0] * scale + ox; p[1] = p[1] * scale + oy; return p; };
  for (const { part, at } of pieces) for (const { ends, sides } of shape(part).lines) {
    const a = on(at, ends[0]), b = on(at, ends[1]), c = sides.length ? on(at, sides[0]) : undefined, d = sides.length ? on(at, sides[1]) : undefined;
    if (c) {
      const side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      if (side(c) * side(d) <= 0) continue;
    }
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 1.5));
    for (let i = 0; i <= n; i++) {
      const x = Math.floor(a[0] + (b[0] - a[0]) * i / n), y = Math.floor(a[1] + (b[1] - a[1]) * i / n), z = a[2] + (b[2] - a[2]) * i / n;
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      // A line lies on the edge of its surface, so the pixel beside it may be the one that carries the surface.
      const at = y * w + x, nearest = Math.min(depth[at], depth[at - 1], depth[at + 1], depth[at - w], depth[at + w]);
      if (z > nearest - 1) out[at] = 1;
    }
  }
  return out;
}
