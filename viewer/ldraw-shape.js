// Reads LDraw parts as triangles and studs, and draws them without a browser.
// Pictures are label maps: 0 = nothing, 1.. = piece number, DARK = stud side (booklets print those black).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIBRARY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ldraw');
export const DARK = 255;
const texts = new Map(), shapes = new Map();

function read(name) {
  if (!texts.has(name)) {
    const file = ['parts', 'p'].map((f) => path.join(LIBRARY, f, name)).find((f) => fs.existsSync(f));
    if (!file) throw new Error(`${name} is not in the LDraw library`);
    texts.set(name, fs.readFileSync(file, 'utf8').split(/\r?\n/));
  }
  return texts.get(name);
}
// A placement is LDraw's own order: x y z, then the 3x3 matrix by rows.
export const place = (m, [x, y, z]) => [m[3] * x + m[4] * y + m[5] * z + m[0], m[6] * x + m[7] * y + m[8] * z + m[1], m[9] * x + m[10] * y + m[11] * z + m[2]];
export function combine(a, b) {
  const columns = [0, 1, 2].map((c) => [0, 1, 2].map((r) => a[3 + r * 3] * b[3 + c] + a[4 + r * 3] * b[6 + c] + a[5 + r * 3] * b[9 + c]));
  return [...place(a, b.slice(0, 3)), ...[0, 1, 2].flatMap((r) => columns.map((c) => c[r]))];
}
// Quarter turns about the stud direction, then a move.
export function turned(quarters, move = [0, 0, 0]) {
  const c = [1, 0, -1, 0][quarters & 3], s = [0, 1, 0, -1][quarters & 3];
  return [...move, c, 0, s, 0, 1, 0, -s, 0, c];
}

export function shape(part) {
  if (shapes.has(part)) return shapes.get(part);
  const triangles = [], studs = [];
  const walk = (name, m, inStud) => {
    for (const line of read(name)) {
      const t = line.trim().split(/\s+/);
      if (t[0] === '1') {
        const child = t.slice(14).join(' ').replaceAll('\\', '/').toLowerCase(), next = combine(m, t.slice(2, 14).map(Number));
        const stud = /^stud(2|p\d+|a|2a)?\.dat$/.test(child);
        if (stud) studs.push(next.slice(0, 3).map((v) => Math.round(v * 100) / 100));
        walk(child, next, inStud || stud);
      } else if (t[0] === '3' || t[0] === '4') {
        const n = Number(t[0]), v = Array.from({ length: n }, (_, i) => place(m, t.slice(2 + i * 3, 5 + i * 3).map(Number)));
        const [a, b, c] = v, p = b.map((q, i) => q - a[i]), q = c.map((r, i) => r - a[i]);
        const normal = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
        const side = inStud && Math.abs(normal[1]) < 0.5 * Math.hypot(...normal);
        triangles.push({ v: [a, b, c], side });
        if (n === 4) triangles.push({ v: [a, c, v[3]], side });
      }
    }
  };
  walk(part.toLowerCase() + '.dat', [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], false);
  let bottom = -Infinity;
  for (const t of triangles) for (const v of t.v) bottom = Math.max(bottom, v[1]);
  const result = { triangles, studs, bottom };
  shapes.set(part, result);
  return result;
}

// around and up are the camera's degrees; the viewer's starting view is around -35, up 35.
export function project([x, y, z], { around, up }) {
  const a = around * Math.PI / 180, e = up * Math.PI / 180;
  const X = x, Y = -y, Z = -z; // LDraw's Y axis points down
  const back = X * Math.sin(a) + Z * Math.cos(a);
  return [X * Math.cos(a) - Z * Math.sin(a), back * Math.sin(e) - Y * Math.cos(e), back * Math.cos(e) + Y * Math.sin(e)];
}

const corners = (pieces, camera) => pieces.flatMap(({ part, at }, i) => shape(part).triangles.map((t) => ({ v: t.v.map((p) => project(place(at, p), camera)), label: t.side ? DARK : i + 1 })));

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
export function draw(pieces, camera, w, h) {
  work.drawings++;
  const { scale, x: ox, y: oy } = camera;
  const labels = new Uint8Array(w * h), depth = new Float32Array(w * h).fill(-Infinity);
  for (const { v, label } of corners(pieces, camera)) {
    const [a, b, c] = v.map(([x, y, z]) => [x * scale + ox, y * scale + oy, z]);
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5)), x1 = Math.min(w - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5)), y1 = Math.min(h - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const p = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area, q = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area, r = 1 - p - q;
      if (p < -1e-6 || q < -1e-6 || r < -1e-6) continue;
      const z = p * a[2] + q * b[2] + r * c[2], i = y * w + x;
      if (z > depth[i] + 1e-3) { depth[i] = z; labels[i] = label; }
    }
  }
  return labels;
}
