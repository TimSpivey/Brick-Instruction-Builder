// Booklets often draw two steps after each other from the same side, and only move the picture along on the page, sometimes so far that a part of it runs off the paper.
// Then the two pages tell it by themselves: the printed lines of the page before, moved as a whole, lie on those of this page. That gives the camera without trying
// any angles, also where a hinge stands at another angle than in the model.
import { layer, middle } from './ldraw-shape.js';

const INK = 110; // darker than this is a printed line
const inkOf = ({ data, width: w, height: h }) => { const ink = new Uint8Array(w * h); for (let i = 0; i < ink.length; i++) if (Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) < INK) ink[i] = 1; return ink; };
// Lines are thin, so a point may lie "by" pixels beside one. Only what has paper beside it counts as a line: inside a black piece everything is dark.
const wider = (ink, w, h, by) => { const out = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink[y * w + x]) for (let v = Math.max(0, y - by); v <= Math.min(h - 1, y + by); v++) for (let u = Math.max(0, x - by); u <= Math.min(w - 1, x + by); u++) out[v * w + u] = 1; return out; };

// was, now: the two pages as images, "scale" pixels to a point. camera: that of the page before, in points. Gives { x, y } in points, and how many of the lines agree.
export function movedAlong(was, now, model, camera, scale) {
  const w = was.width, h = was.height, W = now.width, H = now.height, seen = camera.aim ? camera : { ...camera, aim: middle(model) };
  const { labels } = layer(model.map((p) => ({ ...p, label: 1 })), { ...seen, scale: seen.scale * scale, x: seen.x * scale, y: seen.y * scale }, w, h), ink = inkOf(was), on = inkOf(now), dots = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (labels[i] && ink[i] && !(ink[i - 1] && ink[i + 1] && ink[i - w] && ink[i + w])) dots.push([x, y]); }
  if (dots.length < 800) return null;
  const sets = [1, 2].map((by) => wider(on, W, H, by)), pick = (n) => { const step = Math.max(1, Math.floor(dots.length / n)), from = []; for (let i = 0; i < dots.length; i += step) from.push(dots[i]); return from; };
  // What falls off the page says nothing, but enough has to be left.
  const agree = (dx, dy, list, to) => { let same = 0, all = 0; for (const [x, y] of list) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; all++; same += to[Y * W + X]; } return all < list.length * 0.35 ? 0 : same / all; };
  const few = pick(300), more = pick(4000), reach = [Math.round(W * 0.6), Math.round(H * 0.6)];
  let tops = [];
  for (let dy = -reach[1]; dy <= reach[1]; dy += 2) for (let dx = -reach[0]; dx <= reach[0]; dx += 2) { const s = agree(dx, dy, few, sets[1]); if (s > 0.45) tops.push({ dx, dy, s }); }
  tops = tops.sort((a, b) => b.s - a.s).slice(0, 300).map((o) => ({ ...o, s: agree(o.dx, o.dy, more, sets[1]) })).sort((a, b) => b.s - a.s).slice(0, 12);
  const fine = tops.flatMap((o) => [-2, -1, 0, 1, 2].flatMap((dy) => [-2, -1, 0, 1, 2].map((dx) => ({ dx: o.dx + dx, dy: o.dy + dy, s: agree(o.dx + dx, o.dy + dy, more, sets[0]) })))).sort((a, b) => b.s - a.s);
  if (!fine.length) return null;
  const [best] = fine, next = fine.find((o) => Math.hypot(o.dx - best.dx, o.dy - best.dy) > 6 * scale / 2)?.s ?? 0;
  return { x: best.dx / scale, y: best.dy / scale, share: best.s, next, sure: best.s > 0.6 && best.s > next + 0.1 };
}
