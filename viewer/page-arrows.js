// The red arrows on a page picture: where each one points, and along which direction of the model it moves its piece. A piece drawn apart hovers in the opposite direction.
import { project } from './ldraw-shape.js';
const RED = 65534, WAYS = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
const shaftOf = (wide, a, b) => { const l = wide.slice(a, Math.max(a + 1, b)).filter(Boolean).sort((p, q) => p - q); return l[l.length >> 1] ?? 0; };
export function redArrowsOn({ labels, w, h }, camera, { least = 28 } = {}) {
  const seen = new Uint8Array(w * h), out = [], level = { ...camera, flat: 0 }, [ox, oy] = project([0, 0, 0], level);
  // How a direction of the model runs over the page.
  const ways = WAYS.map((v) => { const [x, y] = project(v, level), d = [x - ox, y - oy], n = Math.hypot(...d); return { v, d: [d[0] / n, d[1] / n], per: n * camera.scale }; }).filter((o) => o.per > 0.25 * camera.scale);
  for (let i = 0; i < seen.length; i++) {
    if (labels[i] !== RED || seen[i]) continue;
    const part = [i]; seen[i] = 1;
    for (let k = 0; k < part.length; k++) { const x = part[k] % w, y = (part[k] - x) / w; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = x + dx, Y = y + dy, j = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && !seen[j] && labels[j] === RED) { seen[j] = 1; part.push(j); } } }
    if (part.length < 60) continue;
    const found = [];
    for (const way of ways) {
      const along = (p) => (p % w) * way.d[0] + Math.floor(p / w) * way.d[1], aside = (p) => (p % w) * -way.d[1] + Math.floor(p / w) * way.d[0], a = part.map(along), lo = Math.min(...a.slice(0, 1e5)), hi = Math.max(...a.slice(0, 1e5)), long = hi - lo;
      if (long < least) continue;
      // Widths along it: a thin shaft, then a head that starts wide and ends in the tip.
      const n = Math.ceil(long) + 1, left = new Float32Array(n).fill(Infinity), right = new Float32Array(n).fill(-Infinity); part.forEach((p, k) => { const b = Math.floor(a[k] - lo), s = aside(p); left[b] = Math.min(left[b], s); right[b] = Math.max(right[b], s); });
      const wide = [...left].map((v, k) => (right[k] >= v ? right[k] - v + 1 : 0)), most = Math.max(...wide), at = wide.lastIndexOf(most), shaft = wide.slice(0, Math.max(1, Math.floor(at - most))).filter(Boolean).sort((p, q) => p - q), thin = shaft[shaft.length >> 1] ?? 0, head = n - at;
      // The head gets narrower all the way to the tip, and the shaft is as thin near its end as near the head.
      const early = shaftOf(wide, 0, Math.floor(at / 2)), late = shaftOf(wide, Math.floor(at / 2), Math.floor(at - 0.5 * most)), later = shaftOf(wide, at + Math.floor(0.6 * (n - at)), n);
      if (most < 12 || most > 40 || !thin || thin > 0.6 * most || early > 0.6 * most || late > 0.6 * most || !early || head > 2.6 * most || head < 0.6 * most || later > 0.7 * most || at < 0.3 * n) continue;
      const mid = (left[at] + right[at]) / 2, spot = (t) => [t * way.d[0] - mid * way.d[1], t * way.d[1] + mid * way.d[0]].map(Math.round);
      found.push({ even: Math.abs(early - late) + (shaft.at(-1) - shaft[0]), way: way.v, tip: spot(hi), tail: spot(lo), long: Math.round(long), units: long / way.per, wide: most, thin });
    }
    if (found.length) out.push(found.sort((a, b) => a.even - b.even)[0]);
  }
  return out;
}
