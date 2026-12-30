// Draws the same as `layer`, `fit` and `middle` in ..\viewer\ldraw-shape.js, but many times faster when one model is drawn from many sides:
// its triangles are worked out once.
import { DARK, shape } from '../viewer/ldraw-shape.js';

export function scene(pieces) {
  const all = pieces.map(({ part }) => shape(part).triangles), n = all.reduce((sum, t) => sum + t.length, 0), v = new Float64Array(n * 9), label = new Uint16Array(n);
  let i = 0;
  for (const [k, triangles] of all.entries()) { const m = pieces[k].at; for (const t of triangles) { label[i] = t.side ? DARK : k + 1; for (let c = 0; c < 3; c++) { const [x, y, z] = t.v[c], o = i * 9 + c * 3; v[o] = m[3] * x + m[4] * y + m[5] * z + m[0]; v[o + 1] = m[6] * x + m[7] * y + m[8] * z + m[1]; v[o + 2] = m[9] * x + m[10] * y + m[11] * z + m[2]; } i++; } }
  return { n, v, label };
}
export function middleOf({ v }) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i++) { const k = i % 3; if (v[i] < low[k]) low[k] = v[i]; if (v[i] > high[k]) high[k] = v[i]; }
  return low.map((x, k) => (x + high[k]) / 2);
}
// project() of ldraw-shape.js, without `over` and `roll`.
function seen({ v }, { around, up, flat = 0, aim }) {
  const a = around * Math.PI / 180, e = up * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e), out = new Float64Array(v.length);
  const back0 = aim[0] * sa - aim[2] * ca, mu = aim[0] * ca + aim[2] * sa, mv = back0 * se + aim[1] * ce, md = back0 * ce - aim[1] * se, still = 1 / (1 + flat * md);
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], z = v[i + 2], back = x * sa - z * ca, d = back * ce - y * se, size = 1 / (1 - flat * (d - md));
    out[i] = (x * ca + z * sa - mu) * size + mu * still; out[i + 1] = (back * se + y * ce - mv) * size + mv * still; out[i + 2] = d;
  }
  return out;
}
export function fitTo(s, camera, box) {
  const p = seen(s, camera);
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (let i = 0; i < p.length; i += 3) { if (p[i] < l) l = p[i]; if (p[i] > r) r = p[i]; if (p[i + 1] < t) t = p[i + 1]; if (p[i + 1] > b) b = p[i + 1]; }
  const scale = Math.sqrt(((box[2] - box[0]) * (box[3] - box[1])) / ((r - l) * (b - t)));
  return { ...camera, scale, x: (box[0] + box[2]) / 2 - scale * (l + r) / 2, y: (box[1] + box[3]) / 2 - scale * (t + b) / 2 };
}
export function drawScene(s, camera, w, h) {
  const p = seen(s, camera), { scale, x: ox, y: oy } = camera, labels = new Uint16Array(w * h), depth = new Float32Array(w * h).fill(-Infinity);
  for (let i = 0, o = 0; i < s.n; i++, o += 9) {
    const ax = p[o] * scale + ox, ay = p[o + 1] * scale + oy, az = p[o + 2], bx = p[o + 3] * scale + ox, by = p[o + 4] * scale + oy, bz = p[o + 5], cx = p[o + 6] * scale + ox, cy = p[o + 7] * scale + oy, cz = p[o + 8];
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    if (x0 > x1) continue;
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(h - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    if (y0 > y1) continue;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5, e = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area, f = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area, g = 1 - e - f;
      if (e < -1e-6 || f < -1e-6 || g < -1e-6) continue;
      const z = e * az + f * bz + g * cz, k = y * w + x;
      if (z > depth[k] + 1e-3) { depth[k] = z; labels[k] = s.label[i]; }
    }
  }
  return { labels, depth };
}
