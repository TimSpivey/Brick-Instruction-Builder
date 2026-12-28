// Some steps show a new piece lifted off the model, with red arrows to the studs it goes on (step 27).
// Such a piece stands apart on the page, so it is recognised by its shape there. It was moved straight away from its
// studs, mostly up, but sideways from studs on the side (step 48). So it can only join along that line, where its arrows end.
import { shape, place, layer, project, DARK } from './ldraw-shape.js';
import { RED, UNSURE } from './page-labels.js';
import { joinSpotsOn } from './joints.js';
import { moved } from './place-units.js';

// Takes separate shapes with a red line around them off the page. Changes `page`, and returns what it took off.
// `ways`: the directions on the page in which studs point.
// `some`: a few of those can be on it already, and only the others are drawn apart (step 102 of booklet 2 of 60494).
// `few`: a model of its own starts here with this many more pieces. Then those have no red line around them, only arrows (step 130).
export function takeLifted(page, least, ways, few = 0, some = false, theirs = new Set()) {
  const { w, h, labels } = page, seen = new Uint16Array(w * h), list = [];
  // Without a red line around them, the soft edges of the arrows tie the shapes together.
  if (few) {
    let red = labels.map((v) => (v === RED ? 1 : 0));
    for (let n = 0; n < 3; n++) red = red.map((v, i) => (v || red[i - 1] || red[i + 1] || red[i - w] || red[i + w] ? 1 : 0));
    red.forEach((v, i) => { if (v) seen[i] = 1; });
  }
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !labels[s] || labels[s] === RED || labels[s] === UNSURE) continue;
    const dots = [s]; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) for (const j of [dots[n] - 1, dots[n] + 1, dots[n] - w, dots[n] + w]) if (labels[j] && !seen[j] && labels[j] !== RED && labels[j] !== UNSURE) { seen[j] = 1; dots.push(j); }
    if (dots.length > least) list.push(dots);
  }
  list.sort((a, b) => b.length - a.length);
  const blobs = [], stays = [], taken = new Uint16Array(w * h);
  for (let dots of list) {
    if (taken[dots[0]]) continue;
    const box = [w, h, 0, 0];
    let edge = 0, red = 0, bare = 0;
    for (const i of dots) {
      const x = i % w, y = Math.floor(i / w);
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
      for (const [d, one] of [[-3, -1], [3, 1], [-3 * w, -w], [3 * w, w]]) if (!labels[i + one] || labels[i + one] === RED) { edge++; if (labels[i + one] === RED || labels[i + d] === RED) red++; if (!labels[i + 4 * d]) bare++; }
    }
    // A black piece is printed with white lines, which look like gaps in it. Then the closed red line tells what belongs to it.
    if (bare < 0.7 * edge && red > 0.4 * edge) {
      const ring = within(page, dots, 0.1 * w * h);
      if (ring) {
        dots = ring.dots; bare = red = edge; ring.box.forEach((v, k) => { box[k] = v; });
        for (const i of dots) taken[i] = 1;
      }
    }
    // The model itself is what has no red line all around it.
    // With a closed red line and nothing at all of the model beyond it, its own nooks may leave little bare page (the sign of step 166).
    let apart = false;
    if (red > 0.98 * edge && bare < 0.65 * edge && bare > 0.5 * edge) {
      const mine = new Set(dots); let other = 0;
      for (const i of dots) for (const [d, one] of [[-3, -1], [3, 1], [-3 * w, -w], [3 * w, w]]) if (labels[i + one] === RED) { const v = labels[i + 4 * d]; if (v && v !== RED && !mine.has(i + 4 * d)) other++; }
      apart = other < 0.05 * edge;
    }
    const alone = apart ? 0.5 : red > 0.98 * edge ? 0.65 : 0.7; // with a red line all around it, a little more may be hidden, such as by its arrow
    if (bare < alone * edge || red < 0.5 * edge) stays.push(dots.length);
    if (bare < alone * edge) continue; // part of the model, cut off by the red line
    // Something behind it and no arrow anywhere: it is already in place, sticking out of the model (step 145).
    if (bare < 0.95 * edge && !labels.some((v, i) => v === RED && !(i % w >= box[0] - 10 && i % w < box[2] + 10 && i >= (box[1] - 10) * w && i < (box[3] + 10) * w))) continue;
    if (red < 0.5 * edge) continue; // not a new piece: a page number, or the figure that walks along the page
    const own = new Uint16Array(w * h), arrows = new Uint16Array(labels);
    for (const i of dots) own[i] = labels[i];
    // How much of its edge has the rest of the model right behind the red line.
    const mine = new Set(dots); let beside = 0;
    for (const i of dots) for (const [d, one] of [[-3, -1], [3, 1], [-3 * w, -w], [3 * w, w]]) if (labels[i + one] === RED) { const v = labels[i + 4 * d]; if (v && v !== RED && v !== UNSURE && !mine.has(i + 4 * d)) beside++; }
    blobs.push({ dots, own, box, before: arrows, beside: beside / edge });
  }
  // The first piece need not be the largest shape: the colors of the others (`theirs`) tell which is which.
  if (few && theirs.size) { const share = new Map(list.map((d) => [d, d.filter((i) => theirs.has(labels[i])).length / d.length])); list.sort((a, b) => (Math.abs(share.get(a) - share.get(b)) > 0.3 ? share.get(a) - share.get(b) : b.length - a.length)); }
  if (few && !blobs.length && labels.includes(RED) && (list.length === 1 + few || some && list.length > 1 && list.length < 1 + few)) for (const dots of list.slice(1)) {
    if (blobs.length === few) break;
    const box = [w, h, 0, 0], own = new Uint16Array(w * h);
    for (const i of dots) { const x = i % w, y = Math.floor(i / w); own[i] = labels[i]; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); }
    blobs.push({ dots, own, box, before: new Uint16Array(labels) });
  }
  // Mostly the model is the largest shape. Only a new piece can be larger than a model that is still small (step 69).
  if (blobs[0]?.dots === list[0] && !(Math.max(0, ...stays) > 0.25 * list[0].length)) blobs.shift();
  for (const { dots, box, own } of blobs) {
    for (const i of dots) labels[i] = 0;
    // Its red line goes as well, and the arrows as far as they are over bare page.
    for (let y = Math.max(0, box[1] - 10); y < Math.min(h, box[3] + 10); y++) for (let x = Math.max(0, box[0] - 10); x < Math.min(w, box[2] + 10); x++) if (labels[y * w + x] === RED) labels[y * w + x] = 0;
    const arrows = ways.map(([ux, uy]) => {
      const hit = new Set();
      for (let n = 0; n < dots.length; n += 7) for (const by of [1, -1]) {
        const x0 = dots[n] % w, y0 = Math.floor(dots[n] / w);
        for (let t = 1; ; t++) {
          const x = Math.round(x0 + ux * by * t), y = Math.round(y0 + uy * by * t), i = y * w + x;
          if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1 || (labels[i] && labels[i] !== RED)) break;
          for (const k of [i, i - 1, i + 1, i - w, i + w]) if (labels[k] === RED) hit.add(k);
        }
      }
      return hit;
    }).sort((a, b) => b.size - a.size)[0];
    for (const i of arrows) labels[i] = 0;
  }
  return blobs;
}

// All that lies within the red line around `dots`, if that line is closed and has bare page beyond it.
function within({ w, h, labels }, dots, most) {
  const seen = new Uint16Array(w * h), all = [], box = [w, h, 0, 0];
  const over = [];
  all.push(dots[0]); seen[dots[0]] = 1;
  for (let n = 0; n < all.length; n++) {
    if (all.length > most) return null;
    const i = all[n], x = i % w, y = Math.floor(i / w);
    if (x < 9 || y < 9 || x >= w - 9 || y >= h - 9) return null;
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
    for (const d of [1, -1, w, -w]) {
      if (labels[i + d] !== RED) { if (!seen[i + d]) { seen[i + d] = 1; all.push(i + d); } continue; }
      let t = 1;
      while (t < 14 && labels[i + t * d] === RED) t++;
      over.push([i, t, d]);
    }
  }
  // Red lines within the shape, such as around the gaps between the spokes of a wheel, have more of it on their other side.
  const outer = over.filter(([i, t, d]) => { for (let j = i + t * d, x = j % w, y = Math.floor(j / w); x >= box[0] && x < box[2] && y >= box[1] && y < box[3]; j += d, x = j % w, y = Math.floor(j / w)) if (seen[j]) return false; return true; });
  const beyond = outer.length, bare = outer.filter(([i, t, d]) => [2, 4].some((n) => !labels[i + (t + n) * d])).length; // the line can have a soft edge
  return bare > 0.7 * beyond ? { dots: all.filter((i) => labels[i] && labels[i] !== UNSURE), box } : null;
}

// Which unit the shape shows, in which turn, and where that unit's origin lands on the page.
// `frames`: the frames of the model, for pieces that go on studs that do not point up.
export function recogniseLifted(blob, page, camera, units, frames) {
  const list = [], [l, t, r, b] = blob.box;
  units.forEach((unit, u) => {
    for (const frame of [undefined, ...frames.map((f) => f.at)]) for (let q = 0; q < 4; q++) {
      const pieces = moved(unit, q, [0, 0, 0], frame && [0, 0, 0, ...frame.slice(3)]), view = { ...camera, flat: 0 };
      const reach = Math.ceil(Math.max(...pieces.flatMap((p) => shape(p.part).triangles.flatMap((s) => s.v.map((v) => Math.hypot(...place(p.at, v)))))) * camera.scale) + 4, size = 2 * reach;
      const { labels } = layer(pieces, { ...view, x: reach, y: reach }, size, size), dots = [], box = [size, size, 0, 0];
      labels.forEach((v, i) => { if (!v) return; const x = i % size, y = Math.floor(i / size); dots.push([x, y, v === DARK ? DARK : pieces[v - 1].label]); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); });
      const cx = Math.round((l + r - box[0] - box[2]) / 2), cy = Math.round((t + b - box[1] - box[3]) / 2);
      if (Math.abs(box[2] - box[0] - r + l) > 16 || Math.abs(box[3] - box[1] - b + t) > 16) continue; // another size altogether
      for (let dx = cx - 4; dx <= cx + 4; dx++) for (let dy = cy - 4; dy <= cy + 4; dy++) {
        let on = 0, same = 0;
        for (const [x, y, v] of dots) { const a = blob.own[(y + dy) * page.w + x + dx]; if (a) { on++; if (a === v) same++; } }
        list.push({ unit: u, q, frame, x: dx + reach, y: dy + reach, score: (on + same) / 2 / (dots.length + blob.dots.length - on) });
      }
    }
  });
  return list.sort((a, b) => b.score - a.score);
}

// Where the lifted unit joins the model: straight below or above where it is drawn, at the end of its arrows.
// Not every stud needs an arrow: `arrows` says how many there are, if known.
export function seat(blob, seen, page, camera, model, unit, arrows = Infinity) {
  const { w, h } = page, land = (p) => { const [x, y] = project(p, camera); return [camera.x + x * camera.scale, camera.y + y * camera.scale]; };
  const world = (o, p) => (o.frame ? place(o.frame, p) : p), standing = unit.filter((p) => p.at[7] > 0.999), low = Math.max(...(standing.length ? standing : unit).map((p) => p.at[1] + shape(p.part).bottom)); // a wheel on its side can hang lower, but joins nothing
  return joinSpotsOn(model, moved(unit, seen.q, [0, 0, 0])).filter((o) => String(o.frame) === String(seen.frame)).map((o) => {
    // Which way the studs point on the page, just here.
    const [x, y] = land(world(o, o.move)), tip = land(world(o, o.move.map((v, k) => (k === 1 ? v - 20 : v)))), size = Math.hypot(tip[0] - x, tip[1] - y), u = [(tip[0] - x) / size, (tip[1] - y) / size], across = Math.abs(u[0]) > 0.7;
    const red = (px, py) => [-2, -1, 0, 1, 2].map((d) => blob.before[(py + (across ? d : 0)) * w + px + (across ? 0 : d)]).some((v) => v === RED || (page.redPiece && v === page.redPiece)); // a wide arrowhead can pass for a red piece
    const dx = x - seen.x, dy = y - seen.y, along = dx * u[0] + dy * u[1];
    const points = [...o.covers, ...o.holds], level = o.level === 'on top' ? o.move[1] + low : o.move[1];
    // Follow the red line from the piece towards each stud. It should end there.
    const miss = points.map(({ at }) => {
      const [X, Y] = land(world(o, [at[0], level, at[1]])), sign = Math.sign(along) || 1;
      const from = ((blob.box[0] + blob.box[2]) / 2 - X) * u[0] + ((blob.box[1] + blob.box[3]) / 2 - Y) * u[1];
      const reach = (Math.abs(u[0]) * (blob.box[2] - blob.box[0]) + Math.abs(u[1]) * (blob.box[3] - blob.box[1])) / 2;
      let end = null, left = false;
      for (let t = from, gap = 0; ; t += sign) {
        const px = Math.round(X + u[0] * t), py = Math.round(Y + u[1] * t);
        if (px < 3 || py < 3 || px >= w - 3 || py >= h - 3) break;
        if (blob.own[py * w + px]) { end = null; left = true; continue; }
        if (red(px, py)) { end = t; gap = 0; } else if (left && end !== null && ++gap > 4 && Math.abs(t - from) > reach) break;
      }
      return end === null ? h : Math.abs(end);
    }).sort((a, b) => a - b).slice(0, arrows);
    return { ...o, q: seen.q, along, points: points.map(({ at }) => world(o, [at[0], level, at[1]])), aside: Math.abs(dx * u[1] - dy * u[0]) / camera.scale, miss: miss.reduce((a, b) => a + b, 0) / miss.length / camera.scale };
  }).filter((o) => o.aside < 4 && (o.level === 'on top') === (o.along < 0)).sort((a, b) => a.miss - b.miss);
}
