// Some steps show a new piece lifted off the model, with red arrows to the studs it goes on (step 27).
// Such a piece stands apart on the page, so it is recognised by its shape there. It was moved straight up or down,
// so it can only join where the page's left-to-right place agrees, and its arrows end where it joins.
import { shape, place, layer, project, DARK } from './ldraw-shape.js';
import { RED, UNSURE } from './page-labels.js';
import { body, joinSpots } from './joints.js';
import { moved } from './place-units.js';

// Takes separate shapes with a red line around them off the page. Changes `page`, and returns what it took off.
export function takeLifted(page, least) {
  const { w, h, labels } = page, seen = new Uint8Array(w * h), list = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !labels[s] || labels[s] === RED || labels[s] === UNSURE) continue;
    const dots = [s]; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) for (const j of [dots[n] - 1, dots[n] + 1, dots[n] - w, dots[n] + w]) if (labels[j] && !seen[j] && labels[j] !== RED && labels[j] !== UNSURE) { seen[j] = 1; dots.push(j); }
    if (dots.length > least) list.push(dots);
  }
  list.sort((a, b) => b.length - a.length);
  const blobs = [];
  for (const dots of list.slice(1)) {
    const box = [w, h, 0, 0];
    let edge = 0, red = 0, bare = 0;
    for (const i of dots) {
      const x = i % w, y = Math.floor(i / w);
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
      for (const [d, one] of [[-3, -1], [3, 1], [-3 * w, -w], [3 * w, w]]) if (!labels[i + one] || labels[i + one] === RED) { edge++; if (labels[i + one] === RED || labels[i + d] === RED) red++; if (!labels[i + 4 * d]) bare++; }
    }
    if (bare < 0.7 * edge) continue; // part of the model, cut off by the red line
    if (red < 0.5 * edge) continue; // not a new piece: a page number, or the figure that walks along the page
    const own = new Uint8Array(w * h), arrows = new Uint8Array(labels);
    for (const i of dots) own[i] = labels[i];
    blobs.push({ dots, own, box, before: arrows });
  }
  for (const { dots, box } of blobs) {
    for (const i of dots) labels[i] = 0;
    // Its red line goes as well, and the arrows as far as they are over bare page.
    for (let y = Math.max(0, box[1] - 10); y < Math.min(h, box[3] + 10); y++) for (let x = Math.max(0, box[0] - 10); x < Math.min(w, box[2] + 10); x++) if (labels[y * w + x] === RED) labels[y * w + x] = 0;
    for (let x = box[0]; x < box[2]; x++) for (const [from, by] of [[box[3], 1], [box[1] - 1, -1]]) for (let y = from; y >= 0 && y < h && (!labels[y * w + x] || labels[y * w + x] === RED); y += by) labels[y * w + x] = 0;
  }
  return blobs;
}

// Which unit the shape shows, in which turn, and where that unit's origin lands on the page.
export function recogniseLifted(blob, page, camera, units) {
  const list = [], [l, t, r, b] = blob.box;
  units.forEach((unit, u) => {
    for (let q = 0; q < 4; q++) {
      const pieces = moved(unit, q, [0, 0, 0]), view = { ...camera, flat: 0 };
      const reach = Math.ceil(Math.max(...pieces.flatMap((p) => shape(p.part).triangles.flatMap((s) => s.v.map((v) => Math.hypot(...place(p.at, v)))))) * camera.scale) + 4, size = 2 * reach;
      const { labels } = layer(pieces, { ...view, x: reach, y: reach }, size, size), dots = [], box = [size, size, 0, 0];
      labels.forEach((v, i) => { if (!v) return; const x = i % size, y = Math.floor(i / size); dots.push([x, y, v === DARK ? DARK : pieces[v - 1].label]); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); });
      const cx = Math.round((l + r - box[0] - box[2]) / 2), cy = Math.round((t + b - box[1] - box[3]) / 2);
      if (Math.abs(box[2] - box[0] - r + l) > 16 || Math.abs(box[3] - box[1] - b + t) > 16) continue; // another size altogether
      for (let dx = cx - 4; dx <= cx + 4; dx++) for (let dy = cy - 4; dy <= cy + 4; dy++) {
        let on = 0, same = 0;
        for (const [x, y, v] of dots) { const a = blob.own[(y + dy) * page.w + x + dx]; if (a) { on++; if (a === v) same++; } }
        list.push({ unit: u, q, x: dx + reach, y: dy + reach, score: (on + same) / 2 / (dots.length + blob.dots.length - on) });
      }
    }
  });
  return list.sort((a, b) => b.score - a.score);
}

// Where the lifted unit joins the model: straight below or above where it is drawn, at the end of its arrows.
export function seat(blob, seen, page, camera, model, unit) {
  const { w, h } = page, red = (x, y) => [-2, -1, 0, 1, 2].some((d) => blob.before[y * w + x + d] === RED);
  const land = (p) => { const [x, y] = project(p, camera); return [camera.x + x * camera.scale, camera.y + y * camera.scale]; };
  const bodies = model.map((p) => body(p.part, p.at)), fresh = moved(unit, seen.q, [0, 0, 0]).map((p) => body(p.part, p.at));
  return joinSpots(bodies, fresh).map((o) => {
    const [x, y] = land(o.move), down = y > seen.y, points = [...o.covers, ...o.holds], level = o.level === 'on top' ? o.move[1] + Math.max(...fresh.map((f) => f.bottom)) : o.move[1];
    // Follow the red line from the piece towards each stud. It should end there.
    const miss = points.map(({ at }) => {
      const [X, Y] = land([at[0], level, at[1]]).map(Math.round);
      let end = null;
      for (let v = down ? blob.box[1] : blob.box[3] - 1, gap = 0; v >= 0 && v < h; v += down ? 1 : -1) {
        if (red(X, v)) { end = v; gap = 0; } else if (end !== null && ++gap > 4 && !blob.own[v * w + X] && (down ? v > blob.box[3] : v < blob.box[1])) break;
      }
      return end === null ? h : Math.abs(end - Y);
    });
    return { ...o, q: seen.q, aside: Math.abs(x - seen.x) / camera.scale, miss: miss.reduce((a, b) => a + b, 0) / miss.length / camera.scale };
  }).filter((o) => o.aside < 4 && (o.level === 'on top') === (land(o.move)[1] > seen.y)).sort((a, b) => a.miss - b.miss);
}
