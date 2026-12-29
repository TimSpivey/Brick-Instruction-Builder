// The handles of what minifigures hold: tools, weapons, food on a stick. A hand or a clip takes them wherever they are about as thick as a bar,
// also where the library has not drawn them as a plain round bar: ribbed, tapered, or put together from other shapes. So the part is cut across in slices.
import { partText, shape } from './ldraw-shape.js';

const known = new Map(), STEP = 1, LEAST = 7;
const held = (part) => { const text = partText(part), kind = text.find((l) => /^0 !CATEGORY /.test(l))?.slice(12).trim() ?? '', title = (text[0] ?? '').slice(2).replace(/^[~=_| ]+/, ''); return kind === 'Minifig Accessory' || !kind && /^Minifig (?!Hips|Leg|Torso|Head|Hair|Helmet|Hat|Cap|Arm|Hand\b)/.test(title); };
// Each handle as { ends: [a, b], long }, along one of the part's three axes.
export function grips(part) {
  if (known.has(part)) return known.get(part);
  const out = [];
  known.set(part, out);
  if (!held(part)) return out;
  const { triangles } = shape(part);
  if (triangles.length > 60_000) return out; // a string or a chain
  for (const axis of [1, 0, 2]) {
    const [u, w] = [0, 1, 2].filter((k) => k !== axis), all = triangles.flatMap((t) => t.v.map((v) => v[axis])), [low, high] = all.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
    if (high - low < LEAST || high - low > 400) continue;
    let open = [];
    for (let t = low + 0.31; t < high; t += STEP) {
      // Where the slice cuts the faces, and which of those cuts hang together.
      const cuts = [], group = [], top = (i) => { while (group[i] !== i) i = group[i]; return i; }, at = new Map();
      for (const { v } of triangles) {
        const p = [];
        for (let i = 0; i < 3; i++) { const a = v[i], b = v[(i + 1) % 3]; if (a[axis] < t !== b[axis] < t) { const f = (t - a[axis]) / (b[axis] - a[axis]); p.push([a[u] + f * (b[u] - a[u]), a[w] + f * (b[w] - a[w])]); } }
        if (p.length !== 2) continue;
        const n = cuts.push(p) - 1;
        group.push(n);
        for (const q of p) for (const k of [`${Math.round(q[0] * 4)},${Math.round(q[1] * 4)}`]) { if (at.has(k)) group[top(n)] = top(at.get(k)); else at.set(k, n); }
      }
      const loops = [...Map.groupBy(cuts.flatMap((p, i) => p.map((q) => ({ q, g: top(i) }))), (o) => o.g).values()].map((l) => l.map((o) => o.q)), found = [];
      for (const l of loops) {
        const box = [0, 1].map((k) => [Math.min(...l.map((q) => q[k])), Math.max(...l.map((q) => q[k]))]), size = box.map(([a, b]) => b - a), mid = box.map(([a, b]) => (a + b) / 2);
        if (size.some((s) => s < 6.4 || s > 8.7)) continue;
        // Round about, and not only a corner of it.
        const ways = l.map((q) => Math.atan2(q[1] - mid[1], q[0] - mid[0])).sort((a, b) => a - b), hole = Math.max(...ways.map((a, i) => (ways[i + 1] ?? ways[0] + 2 * Math.PI) - a)), far = Math.max(...l.map((q) => Math.hypot(q[0] - mid[0], q[1] - mid[1])));
        if (hole > 1.7 || far > 4.7 || loops.some((o) => o !== l && o.some((q) => { const d = Math.hypot(q[0] - mid[0], q[1] - mid[1]); return d > 4.7 && d < 5.6; }))) continue; // something right beside it leaves no room for a clip
        found.push(mid);
      }
      const next = [];
      for (const mid of found) { const was = open.find((o) => Math.hypot(o.mid[0] - mid[0], o.mid[1] - mid[1]) < 0.4 && t - o.to < 2.5 * STEP); if (was) { was.to = t; next.push(was); } else next.push({ mid, from: t, to: t }); }
      for (const o of open) if (!next.includes(o)) (t - o.to < 2.5 * STEP ? next : out).push(o.axis === undefined ? Object.assign(o, { axis }) : o);
      open = next;
    }
    out.push(...open.map((o) => Object.assign(o, { axis })));
  }
  const point = (o, t) => { const p = [0, 0, 0], [u, w] = [0, 1, 2].filter((k) => k !== o.axis); p[o.axis] = t; p[u] = o.mid[0]; p[w] = o.mid[1]; return p.map((v) => Math.round(v * 10) / 10 + 0); };
  out.splice(0, out.length, ...out.filter((o) => o.to - o.from >= LEAST).map((o) => ({ ends: [point(o, o.from - 0.3), point(o, o.to + 0.3)], long: o.to - o.from + 0.6 })));
  return out;
}
