// Builds the small assembly that a booklet shows in a box of numbered pictures.
// Each picture shows what is built so far plus something new. The new piece is either pulled apart, with red arrows
// that show where it goes, or already in place, and then it is whatever the pieces so far do not explain.
import { clipBars, clipsIn, inClip, rolled } from './clip.js';
import { thinStalk, inHoles } from './thin.js';
import { stalk, underFeet, inStuds, freePegs, plantPulled } from './stalk.js';
import { shape, place, combine, turned, draw, layer, outlines, project, middle, DARK } from './ldraw-shape.js';
import { lay, RED, UNSURE } from './page-labels.js';
import { body, joinSpots, useHalves, joinSpotsOn, framesOf, footBetween } from './joints.js';
import { landing, moved } from './place-units.js';
import { axes, isShaft, upright, slides } from './axles.js';
import { closeup, settle } from './closeup.js';
import { recogniseLifted, seat } from './lifted.js';
import { hingeOf, swung } from './hinges.js';
import { windowOf } from './windows.js';
import { pin, pinned } from './pins.js';
import { pluggedPairs, pinStacks, standsOn, overPin } from './plugs.js';
import { fits } from './fits.js';
import { ends, standing, against } from './ends.js';
import { connectors } from './connectors.js';
import { overlap } from './overlaps.js';
import { about, dot, fromOne, less, meet, moveConnector } from './public/hand-math.js';

const skip = (v) => v === RED || v === UNSURE;
// The box around a shape, leaving out thin bits such as the pale edge an arrow leaves behind.
function solidBox(points) {
  const range = (k) => {
    const count = new Map();
    for (const p of points) count.set(p[k], (count.get(p[k]) ?? 0) + 1);
    const least = Math.max(...count.values()) * 0.12, kept = [...count].filter(([, n]) => n > least).map(([v]) => v);
    return [Math.min(...kept), Math.max(...kept) + 1];
  };
  const [l, right] = range(0), [t, b] = range(1);
  return [l, t, right, b];
}
const sprites = new Map();
// One drawing of a piece per quarter turn, reused wherever the piece is tried.
function sprite(piece, q, camera, frame) {
  const key = [piece.part, piece.label, q, camera.around, camera.up, !!camera.over, ...(frame?.slice(3) ?? [])].join();
  if (!sprites.has(key)) {
    const reach = Math.ceil(Math.max(...shape(piece.part).triangles.flatMap((t) => t.v.map((v) => Math.hypot(...v)))) * camera.scale) + 2, size = 2 * reach;
    const dots = [];
    draw([{ part: piece.part, at: landing(q, [0, 0, 0], frame && [0, 0, 0, ...frame.slice(3)]) }], { ...camera, x: reach, y: reach }, size, size).forEach((v, i) => {
      if (!v) return;
      const x = i % size - reach, y = Math.floor(i / size) - reach;
      dots.push([x, y, v === DARK ? DARK : piece.label]);
    });
    sprites.set(key, { dots, box: solidBox(dots) });
  }
  return sprites.get(key);
}
// Separate shapes in a picture, or its red arrows.
function shapes({ w, h, labels }, wanted, least) {
  const seen = new Uint16Array(w * h), list = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !wanted(labels[s])) continue;
    const dots = [s]; seen[s] = 1;
    for (let n = 0; n < dots.length; n++) {
      const i = dots[n], x = i % w;
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]]) if (ok && !seen[j] && wanted(labels[j])) { seen[j] = 1; dots.push(j); }
    }
    if (dots.length < least) continue;
    const box = [w, h, 0, 0];
    for (const i of dots) { const x = i % w, y = Math.floor(i / w); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); }
    list.push({ dots, box });
  }
  return list;
}
// An arrow's head holds most of its ink, so it points to the end nearest its middle of mass, even with the tip hidden.
const cutOut = (picture, blob) => { const labels = new Uint16Array(picture.labels.length); for (const i of blob.dots) labels[i] = picture.labels[i]; return { ...picture, labels }; };
function arrow({ dots, box }, w) {
  const down = dots.reduce((sum, i) => sum + Math.floor(i / w) + 0.5, 0) / dots.length > (box[1] + box[3]) / 2;
  // An upright arrow of which only the head is in sight is wide too, but it does not lean.
  const mx = dots.reduce((sum, i) => sum + i % w, 0) / dots.length, my = dots.reduce((sum, i) => sum + Math.floor(i / w), 0) / dots.length;
  let xy = 0, xx = 0, yy = 0;
  for (const i of dots) { const x = i % w - mx, y = Math.floor(i / w) - my; xy += x * y; xx += x * x; yy += y * y; }
  return { leans: Math.abs(xy) / Math.sqrt(xx * yy || 1) > 0.4, x: (box[0] + box[2]) / 2, tip: down ? box[3] : box[1], down, box, size: dots.length };
}
// It has one stud at most and stands on one.
const round = (p) => { const b = body(p.part, turned(0)); return b.studs.length < 2 && b.cells.length === 1; };
// It can stand on one stud with its middle, which is where its own stud is, if it has one.
const centred = (p) => { const b = body(p.part, turned(0)); return b.studs.length < 2 && b.cells.some((c) => !b.studs[0] || Math.hypot(c[0] - b.studs[0][0], c[2] - b.studs[0][2]) < 1); };
const spun = (deg, move = [0, 0, 0]) => { const a = deg * Math.PI / 180, c = Math.cos(a), t = Math.sin(a); return [...move, c, 0, t, 0, 1, 0, -t, 0, c]; };
// Which piece, turned how, a separate shape shows.
function recognise(picture, blob, pieces, camera, ways = [0, 1, 2, 3], drawn = sprite) {
  const own = new Uint16Array(picture.w * picture.h), points = blob.dots.map((i) => [i % picture.w, Math.floor(i / picture.w)]), [l, t, r, b] = solidBox(points);
  const size = points.filter(([x, y]) => x >= l && x < r && y >= t && y < b).length;
  for (const i of blob.dots) own[i] = 1;
  const list = [];
  for (const piece of new Map(pieces.map((p) => [p.element, p])).values()) for (const q of ways) {
    const { dots, box } = drawn(piece, q, camera);
    const cx = Math.round((l + r - box[0] - box[2]) / 2), cy = Math.round((t + b - box[1] - box[3]) / 2);
    for (const x of [cx - 1, cx, cx + 1]) for (const y of [cy - 1, cy, cy + 1]) {
      let same = 0, covered = 0, all = 0;
      for (const [dx, dy, v] of dots) {
        const X = x + dx, Y = y + dy, i = Y * picture.w + X, on = X >= 0 && Y >= 0 && X < picture.w && Y < picture.h;
        if (on && skip(picture.labels[i])) continue;
        all++;
        if (on && own[i]) { covered++; if (picture.labels[i] === v) same++; }
      }
      list.push({ piece, q, x, y, score: same / Math.max(all, all + size - covered) });
    }
  }
  return list.sort((a, b) => b.score - a.score || a.q - b.q);
}
// A first picture that shows several pieces together: the one whose own color is seen best starts it.
// What is seen of it can be cut off at any side, so it is set against each edge of its color.
function startOf(picture, blob, pieces, camera, clear) {
  const list = [];
  for (const piece of new Map(pieces.filter((p) => !clear.has(p.label)).map((p) => [p.element, p])).values()) {
    const points = blob.dots.filter((i) => picture.labels[i] === piece.label).map((i) => [i % picture.w, Math.floor(i / picture.w)]);
    if (points.length < 100) continue;
    const [l, t, r, b] = solidBox(points);
    for (let q = 0; q < 4; q++) {
      const { dots, box } = sprite(piece, q, camera), few = dots.filter((_, i) => i % 5 === 0);
      const fit = (some, x, y) => { let same = 0, own = 0; for (const [dx, dy, v] of some) { const X = x + dx, Y = y + dy, a = X >= 0 && Y >= 0 && X < picture.w && Y < picture.h ? picture.labels[Y * picture.w + X] : 0; if (a === v) { same++; if (v === piece.label) own++; } } return (same / some.length) * Math.min(1, own * dots.length / some.length / points.length); };
      let best = { score: -1 };
      for (const x0 of new Set([l - box[0], r - box[2]])) for (const y0 of new Set([t - box[1], b - box[3]])) for (let x = x0 - 6; x <= x0 + 6; x += 2) for (let y = y0 - 6; y <= y0 + 6; y += 2) { const score = fit(few, x, y); if (score > best.score) best = { x, y, score }; }
      for (let x = best.x - 1, x1 = best.x + 1; x <= x1; x++) for (let y = best.y - 1; y <= best.y + 1; y++) { const score = fit(dots, x, y); if (score > best.score) best = { x, y, score }; }
      list.push({ piece, q, ...best });
    }
  }
  return list.sort((a, b) => b.score - a.score || a.q - b.q);
}
// A box of its own with only a window in it, its glass still beside it: which of the windows that are left it is, by the look of its frame (step 49 of build 2 of 6650709.pdf).
export function windowIn(picture, pieces, views, log) {
  const pairs = pieces.flatMap((frame) => pieces.filter((glass) => windowOf(frame.part, glass.part)).map((glass) => ({ frame, glass }))).filter((o, i, all) => all.findIndex((p) => p.frame.element === o.frame.element && p.glass.element === o.glass.element) === i);
  if (!pairs.length) return null;
  // The box can draw it from another angle than the page, and in shades that do not say which piece it is. So only its shape counts, with the opening in it.
  const blobs = shapes(picture, (v) => v && !skip(v), picture.w * picture.h * 0.01);
  if (blobs.length < 2) return null;
  const masks = blobs.map((b) => { const own = new Uint8Array(picture.w * picture.h); for (const i of b.dots) own[i] = 1; return { ...b, own }; });
  const alike = ({ own, dots: { length }, box: [l, t, r, b] }, frame, camera) => {
    const [L, T, R, B] = sprite(frame, 0, camera).box, scale = camera.scale * (b - t) / (B - T);
    if (Math.abs((R - L) * scale / camera.scale / (r - l) - 1) > 0.15 || Math.abs(scale / camera.scale - 1) > 0.35) return 0;
    const { dots, box } = sprite(frame, 0, { ...camera, scale }), x = Math.round((l + r - box[0] - box[2]) / 2), y = Math.round((t + b - box[1] - box[3]) / 2);
    let both = 0, all = 0;
    for (const [dx, dy] of dots) { const X = x + dx, Y = y + dy, i = Y * picture.w + X, on = X >= 0 && Y >= 0 && X < picture.w && Y < picture.h; if (on && skip(picture.labels[i])) continue; all++; if (on && own[i]) both++; }
    return both / (all + length - both);
  };
  const angles = Array.from({ length: 48 }, (_, k) => ({ ...views[0], around: k * 7.5 })).flatMap((c) => [25, 35, 45].map((up) => ({ ...c, up })));
  const list = pairs.map((o) => ({ ...o, ...angles.flatMap((camera) => masks.map((m) => ({ camera, score: alike(m, o.frame, camera) }))).sort((x, y) => y.score - x.score)[0] })).sort((x, y) => y.score - x.score), [best, next] = list;
  log(`Box: a window, ${list.map((o) => `${name(o.frame)} with its glass ${o.score.toFixed(3)} (around ${o.camera.around}, up ${o.camera.up})`).join(', ')}`);
  if (!(best.score > 0.75) || next?.score > best.score - 0.08) return null;
  const built = [{ ...best.frame, at: turned(0) }, { ...best.glass, at: turned(0) }], left = [...pieces];
  for (const p of [best.frame, best.glass]) left.splice(left.indexOf(p), 1);
  return { built, left };
}
// How much of a new piece's own outline is printed there, give or take 2 pixels. Clear pieces have little else to go by.
function outlined(model, piece, camera, { w, h, labels }) {
  const { depth } = layer([...model, piece], camera, w, h), out = outlines([piece], camera, w, h, depth);
  let all = 0, on = 0;
  out.forEach((v, i) => {
    if (!v) return;
    all++;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (labels[i + y * w + x] === DARK) { on++; return; }
  });
  return on / Math.max(1, all);
}
const name = (p) => `${p.element} (${p.part})`;
const lead = (list, best) => list.find((o) => o.piece.element !== best.piece.element)?.score.toFixed(3) ?? 'none';

// Where a pin that is in already can go as well: the free holes that open to the same side as the one it is in, just as far.
function holesBeside(built, twin) {
  const on = (list, kind) => list.flatMap((p) => connectors(p.part).filter((c) => c.kind === kind).map((c) => moveConnector(p.at, c)));
  const beside = (p, o) => { const d = less(p, o.at), t = dot(d, o.way); return Math.hypot(...less(d, o.way.map((v) => v * t))); }, along = (p, o) => Math.abs(dot(less(p, o.at), o.way));
  const holes = on(built.filter((p) => p !== twin), 'hole'), pegs = on(built, 'peg'), its = holes.filter((h) => on([twin], 'peg').some((o) => dot(o.way, h.way) > 0.99 && beside(o.at, h) < 1 && along(o.at, h) < 12));
  if (its.length !== 1) return [];
  const [h] = its;
  return holes.filter((o) => dot(o.way, h.way) > 0.99 && along(o.at, h) < 0.5 && !pegs.some((q) => Math.abs(dot(q.way, o.way)) > 0.99 && beside(q.at, o) < 1)).map((o) => [...twin.at.slice(0, 3).map((v, k) => v + o.at[k] - h.at[k]), ...twin.at.slice(3)]);
}

// A piece of a door, swung further open by some degrees.
export function swingDoor(at, { x, z, way }, by) {
  const a = by * way * Math.PI / 180, c = Math.cos(a), t = Math.sin(a);
  return combine([x - c * x + t * z, 0, z - t * x - c * z, c, 0, -t, 0, 1, 0, t, 0, c], at).map((v) => Math.round(v * 1e6) / 1e6 || 0);
}
// Where a part can go on the pins of what is there, or with its own pins into the holes: turned about the pin by quarters.
function onPegs(built, part) {
  const spots = new Map(), round = (c) => c.kind === 'peg' || c.kind === 'hole';
  for (const host of built) for (const c of connectors(host.part).filter(round)) for (const own of connectors(part).filter(round)) {
    const theirs = moveConnector(host.at, c), pair = meet(own, theirs);
    if (!pair) continue;
    const first = fromOne(pair, turned(0), host.at);
    // A pin can be deeper in than its collar, or go through one piece into the next, so also a stud's width further on and back.
    const peg = pair[0], from = own.kind === 'peg' ? part : host.part, base = own.kind === 'peg' ? own : c, along = shape(from).triangles.flatMap((t) => t.v).map((v) => dot(less(v, base.at), base.way)), back = Math.min(...along), front = Math.max(...along);
    for (const by of [0, 20, -20]) {
      if (Math.min(by + 20, front) - Math.max(by, back) < 6) continue;
      const slid = own.kind === 'peg' ? -by : by, moved = first.map((v, k) => (k < 3 ? v + peg.way[k] * slid : v));
      for (let k = 0; k < 4; k++) { const at = combine(about(theirs.at, theirs.way, 90 * k), moved); spots.set(at.map((v) => Math.round(v * 10)).join(), at); }
    }
  }
  return [...spots.values()];
}
// "more": start gives what is there after some of the pictures, { built, from }, for going on from there. stages gets what each picture leads to.
export function buildAssembly(pictures, pieces, views, clear = new Set(), log = console.log, { start = null, stages = [] } = {}) {
  let left = [...pieces], built = [], camera = null, looked = 0;
  // A door that hangs in its frame: which pieces turn with it, about which line, and how far it stands open.
  let door = null;
  const kept = () => door && { on: door.on.map((p) => built.indexOf(p)), x: door.x, z: door.z, way: door.way, deg: door.deg };
  const hang = (leaf, frame, { x, z, shut, out }) => { const [px, , pz] = place(frame, [x, 0, z]); door = { on: [leaf], x: px, z: pz, way: shut[0] * out[1] - shut[1] * out[0], deg: 0 }; };
  const swing = (deg) => {
    if (!door || deg === door.deg) return;
    for (const p of built) if (door.on.includes(p)) p.at = swingDoor(p.at, door, deg - door.deg);
    door.deg = deg;
  };
  const use = (piece, at) => { built.push({ ...piece, at }); left = left.filter((p) => p !== piece); };
  const bodies = () => built.map((p) => body(p.part, p.at));
  const colours = () => [0, ...built.map((p) => p.label)];

  // With a turn to come, the first picture can show the model upside down.
  if (pictures.some((p, n) => n && p.turned)) views = views.flatMap((v) => [v, { ...v, over: true }]);
  const read = (picture, n) => {
    if (n && picture.turned && built.length) {
      const ways = [false, true].flatMap((over) => [0, 90, 180, 270].map((by) => ({ ...camera, over, around: camera.around + by }))).map((c) => ({ c, score: lay(picture, built, c, colours(), new Set(left.map((p) => p.label))).score })).sort((a, b) => b.score - a.score);
      log(`Box ${n + 1}: turned${!!ways[0].c.over === !!camera.over ? '' : ' over'}, agreement ${ways[0].score.toFixed(3)}; the other way up ${ways.find((o) => o.c.over !== ways[0].c.over).score.toFixed(3)}`);
      camera = ways[0].c;
    }
    // The sign of a sticker with its number points at this picture, so it adds no piece, unless one is left and something in the picture is marked in red.
    if (picture.sticker && built.length && !(left.length && shapes(picture, (v) => v === RED, 12).some((s) => s.dots.length >= Math.max(picture.w * picture.h * 0.0005, 40)))) { log(`Box ${n + 1}: shows where sticker ${picture.sticker} goes`); return; }
    // One piece and nothing left to add: this picture shows a sticker going on it (step 88).
    // Or it shows from close by what is there, such as a cold bottle (67.2 of build 2 of booklet 1 of 60494).
    if (built.length && !left.length) { if (built.length > 1) log(`Box ${n + 1}: nothing left to add, so this shows ${door ? 'a sticker' : 'it finished'}`); return; }
    const least = picture.w * picture.h * 0.004;
    const strokes = shapes(picture, (v) => v === RED, 12), least0 = Math.max(least / 8, 40), heads = strokes.filter((s) => s.dots.length >= least0);
    // The shaft can be cut off from its head by a pixel or two (step 34 of booklet 4).
    for (const s of heads) for (const t of [...strokes, ...strokes].filter((t) => !heads.includes(t))) if (!s.with?.has(t) && t.box[2] - t.box[0] < 0.6 * (s.box[2] - s.box[0]) && Math.abs(t.box[0] + t.box[2] - s.box[0] - s.box[2]) < 6 && t.box[3] - t.box[1] > 1.5 * (t.box[2] - t.box[0]) && Math.max(t.box[1] - s.box[3], s.box[1] - t.box[3]) < 6) { (s.with ??= new Set()).add(t); s.dots.push(...t.dots); s.box = s.box.map((v, k) => Math[k < 2 ? 'min' : 'max'](v, t.box[k])); }
    const arrows = heads.map((s) => arrow(s, picture.w));
    // The red line around a piece that is in place can run into an arrow, and then that arrow says little. But what is lifted off is the shape that
    // the pieces so far do not explain, and below it the arrow runs straight on from it (step 48 of build 2 of 6650709.pdf).
    const sortOut = (blobs, arrows) => {
      if (!built.length || blobs.length !== 2 || !arrows.length) return;
      const [upper, lower] = blobs, now = draw(built, lay(cutOut(picture, lower), built, camera, colours(), new Set(left.map((p) => p.label))).camera, picture.w, picture.h), share = (b) => b.dots.filter((i) => now[i]).length / b.dots.length;
      if (arrows[0].down || lower.dots.length < 2 * upper.dots.length || share(lower) < 0.5 || upper.box[3] > lower.box[1] + 0.7 * (lower.box[3] - lower.box[1])) return;
      // The ring is taken out, and that can cut the arrow in two. Its parts stand right above each other.
      const under = arrows.filter((a) => a.x > upper.box[0] && a.x < upper.box[2] && a.box[1] > upper.box[1]).sort((a, b) => b.size - a.size), whole = [];
      for (const a of under) { const o = whole.find((o) => Math.min(o.box[2], a.box[2]) > Math.max(o.box[0], a.box[0])); if (o) { o.box = o.box.map((v, k) => Math[k < 2 ? 'min' : 'max'](v, a.box[k])); o.size += a.size; } else whole.push({ ...a }); }
      if (!whole.length) return;
      log(`Box ${n + 1}: ${name(built[0])} and what is on it stay, so the shape above is lifted off, with ${whole.length} arrow${whole.length > 1 ? 's' : ''}`);
      // The widest part of an arrow is its head, and the shaft runs through the middle of that.
      arrows.splice(0, arrows.length, ...whole.map((a) => ({ ...a, x: (a.box[0] + a.box[2]) / 2, leans: false, down: true, tip: a.box[3] })));
    };
    // Joins a shape that is pulled apart from the pieces so far. `origin` is where those stand on the page.
    const attach = (moving, arrows, origin, down) => {
      const list = recognise(picture, moving, left, camera), best = list[0];
    // Pulled apart means moved straight up or down, so it can only join where the page's left-to-right place agrees.
      const top = down !== !!camera.over, level = top ? 'on top' : 'underneath', page = origin.aim ? origin : camera, off = (o) => Math.abs(project(o.move, page)[0] * page.scale - (best.x - origin.x)) / page.scale;
      const inLine = (wide) => joinSpots(bodies(), [body(best.piece.part, turned(best.q))]).filter((o) => o.level === level && off(o) < 2.5 + wide).map((o) => {
        const points = [...o.covers, ...o.holds].map(({ at }) => { const y = top ? o.move[1] + shape(best.piece.part).bottom : o.move[1], [px, py] = project([at[0], y, at[1]], page); return [origin.x + px * page.scale, origin.y + py * page.scale]; });
        const miss = arrows.map((a) => Math.min(...points.map(([x]) => Math.abs(x - a.x))) / camera.scale), far = arrows.map((a) => Math.min(...points.map(([x, y]) => Math.hypot(x - a.x, y - a.tip))) / camera.scale);
        return { ...o, missed: miss.filter((m) => m > 3 + wide).length, far: far.reduce((x, y) => x + y, 0) / far.length };
      }).sort((x, y) => x.missed - y.missed || x.far - y.far);
      let spots = inLine(0);
      // Pulled far apart, the perspective moves it sideways a bit (the stack of step 29 of booklet 4).
      if ((!spots.length || spots[0].missed) && best.score > 0.5) { const wide = inLine(Math.min(4, 0.03 * Math.abs(best.y - origin.y) / camera.scale)); if (wide.length === 1 && !wide[0].missed) spots = wide; }
      if (!spots.length || spots[0].missed) log(`Box ${n + 1}: ${name(best.piece)}, turn ${best.q}, agreement ${best.score.toFixed(3)}, ${spots.length} spots in line, the best ${spots[0]?.far.toFixed(1)} from the arrows`);
      if ((!spots.length || spots[0].missed) && down && top && ontoPin(moving, arrows, origin)) return;
      // What stands on a single stud can be turned to any angle, such as leaves (step 79 of booklet 2). The arrow names the stud.
      if ((!spots.length || spots[0].missed) && down && top && arrows.length === 1 && round(best.piece)) {
        const seen = recognise(picture, moving, left.filter(round), camera, Array.from({ length: 24 }, (_, k) => k * 15), (piece, deg) => sprite(piece, 0, camera, spun(deg)))[0];
        const [spot] = joinSpots(bodies(), [body(seen.piece.part, turned(0))]).filter((o) => o.level === level).map((o) => ({ ...o, far: Math.abs(project(o.move, camera)[0] * camera.scale - (seen.x - origin.x)) / camera.scale, tip: Math.hypot(...[0, 1].map((k) => project([o.move[0], o.move[1] + shape(seen.piece.part).bottom, o.move[2]], camera)[k] * camera.scale + [origin.x, origin.y][k] - [arrows[0].x, arrows[0].tip][k])) / camera.scale })).filter((o) => o.far < 4 && o.tip < 14).sort((a, b) => a.tip - b.tip);
        if (spot && seen.score > 0.4) {
          use(seen.piece, spun(seen.q, spot.move));
          log(`Box ${n + 1}: ${name(seen.piece)} turned freely to ${seen.q} on its stud at ${spot.move.join(',')}, agreement ${seen.score.toFixed(3)}, by quarter turns ${best.score.toFixed(3)}; the arrow points ${spot.tip.toFixed(1)} off`);
          return;
        }
        log(`Box ${n + 1}: ${name(seen.piece)} turned freely to ${seen.q}: agreement ${seen.score.toFixed(3)}, ${spot ? 'a' : 'no'} stud at the arrow`);
      }
      const mid = (!spots.length || spots[0].missed) && down && top && arrows.length === 1 && footBetween(best.piece.part);
      if (mid) {
        const studs = bodies().flatMap((b) => b.studs).map((s) => { const at = place(turned(best.q), mid), to = s.map((v, k) => v - at[k]), [px, py] = project(s, camera); return { to, off: Math.abs(project(to, camera)[0] * camera.scale - (best.x - origin.x)) / camera.scale, tip: Math.hypot(origin.x + px * camera.scale - arrows[0].x, origin.y + py * camera.scale - arrows[0].tip) / camera.scale }; }).sort((x, y) => x.off + x.tip - y.off - y.tip);
        if (studs[0]?.off < 3 && studs[0].tip < 12) {
          log(`Box ${n + 1}: ${name(best.piece)}, turn ${best.q}, with its middle on the stud, agreement ${best.score.toFixed(3)}, ${studs[0].off.toFixed(1)} aside; the arrow points ${studs[0].tip.toFixed(1)} off`);
          use(best.piece, turned(best.q, studs[0].to));
          return;
        }
      }
      if (!spots.length || spots[0].missed) throw new Error(`Box picture ${n + 1}: no spot fits the arrows for ${name(best.piece)}`);
      use(best.piece, turned(best.q, spots[0].move));
      log(`Box ${n + 1}: ${arrows.length} arrow${arrows.length > 1 ? 's' : ''} ${down ? 'down' : 'up'}, ${name(best.piece)}, turn ${best.q}, ${level} at ${spots[0].move.join(',')}, agreement ${best.score.toFixed(3)}, next piece ${lead(list, best)}; ${spots.length} spot${spots.length > 1 ? 's' : ''} fit`);
    };
    if (arrows.length || !built.length) {
      // Arrows blend into what they cross, so leave out a thin edge around them as well.
      const printedRed = picture.labels.slice();
      let red = picture.labels.map((v) => (v === RED ? 1 : 0));
      for (let by = 0; by < 3; by++) red = red.map((v, i) => (v || red[i - 1] || red[i + 1] || red[i - picture.w] || red[i + picture.w] ? 1 : 0));
      picture = { ...picture, labels: picture.labels.map((v, i) => (red[i] ? RED : v)) };
      const blobs = shapes(picture, (v) => v && !skip(v), least).sort((a, b) => b.dots.length - a.dots.length), wanted = arrows.length ? 2 : 1;
      // The page shows through a clear piece in places, which can leave bits of it apart. They belong to what they lie in (step 72 of booklet 2).
      if (clear.size && blobs.length > wanted) for (const bit of blobs.splice(wanted)) {
        const over = (o) => Math.max(0, Math.min(o.box[2], bit.box[2]) - Math.max(o.box[0], bit.box[0])) * Math.max(0, Math.min(o.box[3], bit.box[3]) - Math.max(o.box[1], bit.box[1])), host = blobs.slice(0, wanted).sort((a, b) => over(b) - over(a))[0];
        if (bit.dots.length > 0.1 * host.dots.length || !over(host)) { blobs.push(bit); continue; }
        host.dots.push(...bit.dots); host.box = [0, 1, 2, 3].map((k) => Math[k < 2 ? 'min' : 'max'](host.box[k], bit.box[k]));
      }
      // Text such as "2x" is mostly black. So are black pieces, but an arrow goes from each to the next.
      const black = arrows.length > 1 && blobs.length === arrows.length + 1 && left.some((p) => p.label === DARK);
      while (!black && blobs.length > wanted && blobs.at(-1).dots.filter((i) => picture.labels[i] === DARK).length > 0.5 * blobs.at(-1).dots.length) blobs.pop();
      // The halves of a hinge fit together in one way only. How far it is swung shows in the step's own picture.
      const hinge = !built.length && arrows.length ? hingeOf(left) : null;
      if (hinge) {
        const found = views.flatMap((v) => blobs.map((b) => recognise(picture, b, [hinge.base], v)[0])).sort((a, b) => b.score - a.score)[0];
        log(`Box ${n + 1}: a hinge, ${name(hinge.top)} in ${name(hinge.base)}, base agreement ${found.score.toFixed(3)}`);
        // With more pictures to come, the hinge can be part of a later one (step 21 of booklet 4).
        if (found.score < 0.4 && n === pictures.length - 1) throw new Error(`Box picture ${n + 1}: the base of the hinge is not there`);
        if (found.score >= 0.4) {
          use(hinge.base, turned(0));
          use(hinge.top, swung(turned(0), hinge.axis, false, 0));
          return;
        }
      }
      if (!camera) camera = views.map((v) => ({ v, score: blobs.reduce((sum, b) => sum + recognise(picture, b, left, v)[0].score, 0) })).sort((a, b) => b.score - a.score)[0].v;
      // Nothing pulled apart and no single piece looks like it: several pieces together, one of which starts it.
      if (!built.length && !arrows.length && left.length > 1 && recognise(picture, blobs[0], left, camera)[0].score < 0.4) {
        const start = (ways) => ways.map((v) => ({ v, list: startOf(picture, blobs[0], left, v, clear) })).filter((o) => o.list.length).sort((a, b) => b.list[0].score - a.list[0].score)[0];
        let seen = start(views);
        // It can be built upside down from the beginning, without a word (step 27 of booklet 4).
        if (!views.some((v) => v.over) && !(seen?.list[0].score > 0.5)) { const over = start(views.map((v) => ({ ...v, over: true }))); log(`Box ${n + 1}: upright ${seen?.list[0].score.toFixed(3)}, upside down ${over?.list[0].score.toFixed(3)}`); if (over?.list[0].score > (seen?.list[0].score ?? 0) + 0.05) seen = over; }
        if (seen?.list[0].score > 0.4) {
          camera = seen.v;
          use(seen.list[0].piece, turned(seen.list[0].q));
          log(`Box ${n + 1}: several pieces at once, starts with ${name(seen.list[0].piece)}, turn ${seen.list[0].q}, fit ${seen.list[0].score.toFixed(3)}, next piece ${lead(seen.list, seen.list[0])}`);
          inPlace();
          return;
        }
      }
      // No studs between them: a pin of one goes into a hole of the other. The outer size of each shape tells which is which.
      const kinds = [...new Map(left.map((p) => [p.element, p])).values()];
      if (!built.length && arrows.length === 1 && blobs.length === 2 && kinds.length === 2 && kinds.every((p) => !shape(p.part).studs.length)) {
        const [above, below] = [...blobs].sort((a, b) => a.box[1] - b.box[1]), size = (b) => [b.box[2] - b.box[0], b.box[3] - b.box[1]];
        const outer = (part, at, v) => { const dots = []; draw([{ part, at }], { ...v, x: 200, y: 200 }, 400, 400).forEach((c, i) => { if (c) dots.push([i % 400, Math.floor(i / 400)]); }); const xs = dots.map((d) => d[0]), ys = dots.map((d) => d[1]); return [Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1]; };
        const ways = [kinds, [...kinds].reverse()].flatMap(([low, up]) => pluggedPairs(low.part, up.part).map((o) => {
          const v = views[0], far = [[below, low, o.lower], [above, up, o.upper]].reduce((sum, [b, p, at]) => { const [w1, h1] = size(b), [w2, h2] = outer(p.part, [0, 0, 0, ...at.slice(3)], v); return sum + Math.abs(w1 - w2) + Math.abs(h1 - h2); }, 0);
          return { low, up, ...o, far: far / v.scale };
        })).sort((a, b) => a.far - b.far);
        if (ways.length && ways[0].far < 14 && (!ways[1] || ways[1].far - ways[0].far > 4)) {
          const [o] = ways;
          camera = views[0];
          use(o.low, o.lower); use(o.up, o.upper);
          log(`Box ${n + 1}: ${name(o.up)} plugs into ${name(o.low)}, sizes ${o.far.toFixed(1)} units off${ways[1] ? `, another way ${ways[1].far.toFixed(1)}` : ''}`);
          return;
        }
        if (ways.length) log(`Box ${n + 1}: plugging does not fit: ${ways.map((o) => `${name(o.low)} below, ${o.far.toFixed(1)} off`).join('; ')}`);
      }
      // A stack of round pieces on one line, each with its pin in the one below (the pipes of step 31 of booklet 4).
      if (arrows.length && arrows.every((a) => a.down) && blobs.length === arrows.length + 1 && kinds.filter((p) => shape(p.part).studs.length).length < 2 && blobs.every((b) => Math.abs(b.box[0] + b.box[2] - blobs[0].box[0] - blobs[0].box[2]) < 4 * views[0].scale)) {
        const line = [...blobs].sort((a, b) => b.box[3] - a.box[3]), v = camera ?? views[0], sizes = new Map();
        const cost = (p, at, i) => {
          const id = `${p.part} ${at.slice(3)}`, b = line[i], main = [...Map.groupBy(b.dots, (d) => picture.labels[d])].sort((x, y) => y[1].length - x[1].length)[0]?.[0];
          if (!sizes.has(id)) { const dots = []; draw([{ part: p.part, at: [0, 0, 0, ...at.slice(3)] }], { ...v, x: 200, y: 200 }, 400, 400).forEach((c, k) => { if (c) dots.push([k % 400, Math.floor(k / 400)]); }); const [xs, ys] = [0, 1].map((k) => dots.map((d) => d[k])); sizes.set(id, [Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1]); }
          return (Math.abs(b.box[2] - b.box[0] - sizes.get(id)[0]) + Math.abs(b.box[3] - b.box[1] - sizes.get(id)[1])) / v.scale + (main && main !== p.label ? 20 : 0);
        };
        const top = built.length ? [...built].sort((a, b) => a.at[1] - b.at[1])[0] : null, ways = pinStacks(left, line.length, cost, top);
        if (ways.length) log(`Box ${n + 1}: a stack on its pins, ${ways[0].made.map((m) => name(m.kind)).join(', ')} from below, sizes ${ways[0].far.toFixed(1)} units off, next ${ways[1]?.far.toFixed(1) ?? 'none'}`);
        if (ways.length && ways[0].far < 7 * line.length && (!ways[1] || ways[1].far - ways[0].far > 4)) { camera = v; for (const m of ways[0].made) use(m.kind, m.at); return; }
      }
      // Several pieces pulled apart in one stack: from the lowest one up, each goes on top of the one below.
      if (!built.length && arrows.length && blobs.length > wanted && blobs.length <= left.length) {
        const [lowest, ...others] = blobs.sort((a, b) => b.box[3] - a.box[3]), list = recognise(picture, lowest, left, camera), origin = list[0];
        use(origin.piece, turned(origin.q));
        log(`Box ${n + 1}: a stack of ${blobs.length}, starts with ${name(origin.piece)}, turn ${origin.q}, agreement ${origin.score.toFixed(3)}, next piece ${lead(list, origin)}`);
        let under = lowest;
        for (const next of others) {
          const between = arrows.filter((a) => (a.box[1] + a.box[3]) / 2 > (next.box[1] + next.box[3]) / 2 && (a.box[1] + a.box[3]) / 2 < (under.box[1] + under.box[3]) / 2);
          attach(next, between, origin, true);
          under = next;
        }
        return;
      }
      // One long arrow through everything: an axle goes down through a stack (step 76). Each piece goes against what is there, the axle last.
      if (built.length && blobs.length === 1 + left.length && left.every((p) => axes(p.part).length) && left.some((p) => isShaft(p.part))) {
        const view = lay(picture, built, camera, colours(), new Set()).camera, page = { ...camera, flat: 0, x: view.x, y: view.y }, [, middleY] = project(middle(built), page), level = view.y + middleY * camera.scale;
        const rows = blobs.map((b) => ({ b, y: (b.box[1] + b.box[3]) / 2 })).sort((a, b) => Math.abs(a.y - level) - Math.abs(b.y - level)).slice(1);
        const frames = [1, -1].map((s) => ({ at: [0, 0, 0, 1, 0, 0, 0, s, 0, 0, 0, s] })), named = rows.map(({ b, y }) => {
          const own = new Uint16Array(picture.w * picture.h);
          for (const i of b.dots) own[i] = picture.labels[i];
          const list = recogniseLifted({ ...b, own }, picture, page, left.map((p) => [{ ...p, at: upright(p.part) }]), frames).filter((o) => o.frame);
          // Either end can be up; the lines tell which.
          const [first] = list, ends = first ? frames.map((f) => list.find((o) => o.unit === first.unit && o.frame === f.at)).filter(Boolean) : [];
          for (const o of ends) o.lines = closeup({ ...picture, labels: printedRed }, { ...page, x: o.x, y: o.y }, moved([{ ...left[o.unit], at: upright(left[o.unit].part) }], o.q, [0, 0, 0], o.frame), 0, true).find((t) => !t.q).edges;
          ends.sort((a, b) => b.lines - a.lines);
          if (!first) throw new Error(`Box picture ${n + 1}: a shape on the axle looks like none of the pieces`);
          return { piece: left[first.unit], seen: ends[0], other: ends[1] };
        });
        if (new Set(named.map((o) => o.piece)).size !== left.length) throw new Error(`Box picture ${n + 1}: cannot tell the pieces on the axle apart`);
        for (const { piece, seen, other } of [...named.filter((o) => !isShaft(o.piece.part)), ...named.filter((o) => isShaft(o.piece.part))]) {
          let show = seen;
          const slide = (o) => { const pulled = moved([{ ...piece, at: upright(piece.part) }], o.q, [0, 0, 0], o.frame); return { o, pulled, spot: slides(built, pulled, page, o, !isShaft(piece.part))[0] }; };
          // The arrow runs through everything, so an axle goes in the way round that lets it in the furthest: with its stop behind.
          const ways = [seen, ...(isShaft(piece.part) && other ? [other] : [])].map(slide).filter((s) => s.spot), { pulled, spot } = ways.sort((a, b) => b.spot.far - a.spot.far)[0] ?? {};
          if (ways[0]) show = ways[0].o;
          if (!spot || spot.aside > 4) throw new Error(`Box picture ${n + 1}: ${name(piece)} is not in line with a hole`);
          use(piece, [...pulled[0].at.slice(0, 3).map((v, k) => v + spot.move[k]), ...pulled[0].at.slice(3)]);
          log(`Box ${n + 1}: ${name(piece)} on the axle, ${show.frame[7] > 0 ? 'upright' : 'upside down'} (lines ${show.lines.toFixed(3)}, other way ${(show === seen ? other : seen)?.lines.toFixed(3)}), agreement ${seen.score.toFixed(3)}, slid ${spot.far.toFixed(0)} to ${spot.move.join(',')}, ${spot.aside.toFixed(1)} aside`);
        }
        return;
      }
      // A pin pulled out of its hole, in line with it. Which end goes in, and how it is turned, shows on the page.
      if (!built.length && blobs.length === 2 && (arrows.length === 1 || arrows.length === 2 && arrows.every((a) => a.leans)) && left.some((p) => pin(p.part))) { // the arrow can come out of the other side of the hole
        const heart = (b) => [(b.box[0] + b.box[2]) / 2, (b.box[1] + b.box[3]) / 2], page = { ...camera, flat: 0 }, ways = [];
        for (const guest of left.filter((p) => pin(p.part))) for (const host of left.filter((p) => p !== guest)) for (const [k, goal] of blobs.entries()) {
          const own = new Uint16Array(picture.w * picture.h), other = blobs[1 - k], [gx, gy] = heart(goal), [mx, my] = heart(other), seen = recognise(picture, goal, [host], camera);
          for (const i of other.dots) own[i] = picture.labels[i];
          for (let q = 0; q < 4; q++) {
            const h = seen.find((o) => o.q === q);
            if (!h || h.score < 0.4) continue;
            for (const way of pinned(host.part, guest.part)) {
              const at = combine(turned(q), way.at), dir = place([0, 0, 0, ...turned(q).slice(3)], way.dir), [dx, dy] = project(dir, page), size = Math.hypot(dx, dy) || 1, [cx, cy] = project([at[0], at[1], at[2]], page);
              // Seen from the hole, the pin lies back along the way in, and not beside it.
              const px = mx - h.x - cx * camera.scale, py = my - h.y - cy * camera.scale, back = -(px * dx + py * dy) / size, aside = Math.abs(px * dy - py * dx) / size / camera.scale;
              if (back < 0 || aside > 5) continue;
              const like = recogniseLifted({ ...other, own }, picture, page, [[{ ...guest, at: [0, 0, 0, ...at.slice(3)] }]], []).find((o) => o.q === 0);
              if (!like) continue;
              const lines = closeup({ ...picture, labels: printedRed }, { ...page, x: like.x, y: like.y }, [{ ...guest, at: [0, 0, 0, ...at.slice(3)] }], 0, true).find((t) => !t.q).edges;
              ways.push({ host, guest, q, at, way, aside, score: h.score + like.score + lines });
            }
          }
        }
        ways.sort((a, b) => b.score - a.score);
        if (ways[0]?.score > 1) {
          const [w] = ways, next = ways.find((o) => o.way.end !== w.way.end), roll = ways.find((o) => o.way.roll !== w.way.roll);
          use(w.host, turned(w.q)); use(w.guest, w.at);
          log(`Box ${n + 1}: pin ${name(w.guest)} in ${name(w.host)}, turn ${w.q}, ${w.way.deep} deep, ${w.aside.toFixed(1)} aside, agreement ${w.score.toFixed(3)}; the other end first ${next?.score.toFixed(3) ?? 'none'}, rolled a quarter ${roll?.score.toFixed(3) ?? 'none'}`);
          return;
        }
      }
      // The same with more than one piece there already (step 62 of booklet 2).
      if (built.length && blobs.length === 2 && arrows.length && arrows.length < 3 && arrows.every((a) => a.leans) && left.some((p) => pin(p.part))) {
        const view = lay(picture, built, camera, colours(), new Set()).camera, page = { ...view, flat: 0 }, ways = [];
        const now = draw(built, view, picture.w, picture.h), other = [...blobs].sort((a, b) => a.dots.filter((i) => now[i]).length / a.dots.length - b.dots.filter((i) => now[i]).length / b.dots.length)[0], own = new Uint16Array(picture.w * picture.h);
        for (const i of other.dots) own[i] = picture.labels[i];
        for (const guest of left.filter((p) => pin(p.part))) for (const host of built) for (const way of pinned(host.part, guest.part)) {
          const at = combine(host.at, way.at), dir = place([0, 0, 0, ...host.at.slice(3)], way.dir), [dx, dy] = project(dir, page), size = Math.hypot(dx, dy) || 1, [cx, cy] = project(at.slice(0, 3), page);
          const px = (other.box[0] + other.box[2]) / 2 - page.x - cx * page.scale, py = (other.box[1] + other.box[3]) / 2 - page.y - cy * page.scale, back = -(px * dx + py * dy) / size, aside = Math.abs(px * dy - py * dx) / size / page.scale;
          if (back < 0 || aside > 6) continue;
          const like = recogniseLifted({ ...other, own }, picture, page, [[{ ...guest, at: [0, 0, 0, ...at.slice(3)] }]], []).find((o) => o.q === 0);
          if (like) ways.push({ guest, host, at, way, aside, score: like.score + closeup({ ...picture, labels: printedRed }, { ...page, x: like.x, y: like.y }, [{ ...guest, at: [0, 0, 0, ...at.slice(3)] }], 0, true).find((t) => !t.q).edges });
        }
        ways.sort((a, b) => b.score - a.score);
        if (ways[0]?.score > 0.7) {
          const [w] = ways;
          log(`Box ${n + 1}: pin ${name(w.guest)} into ${name(w.host)}, ${w.way.deep} deep, ${w.aside.toFixed(1)} aside, agreement ${w.score.toFixed(3)}; another hole ${ways.find((o) => Math.hypot(...o.at.slice(0, 3).map((v, k) => v - w.at[k])) > 1)?.score.toFixed(3) ?? 'none'}`);
          use(w.guest, w.at);
          return;
        }
      }
      // Arrows at a slant, to an opening: a pane goes into a door leaf, or a leaf with all that is on it into its frame.
      if (blobs.length === 2 && arrows.length && arrows.every((a) => a.leans) && intoOpening(blobs, arrows)) return;
      // Something round goes against the open end of a pipe. The pipe stands on its other end.
      if (!built.length && blobs.length === 2 && arrows.length === 1 && left.some((p) => ends(p.part).length)) {
        const middleOf = (b) => [(b.box[0] + b.box[2]) / 2, (b.box[1] + b.box[3]) / 2], ways = [];
        // Nothing here stands upright, so the angle seen before says nothing.
        for (const camera of views) for (const pipe of left.filter((p) => ends(p.part).length)) for (const pose of standing(pipe.part)) for (const [mine, other] of [blobs, [...blobs].reverse()]) {
          const [a, b, [x, y]] = [middleOf(mine), middleOf(other), project(pose.out, { ...camera, x: 0, y: 0 })], to = [b[0] - a[0], b[1] - a[1]], along = (to[0] * x + to[1] * y) / Math.hypot(...to) / (Math.hypot(x, y) || 1);
          if (along < 0.93) continue;
          const host = recognise(picture, mine, [pipe], camera, [0], (p) => sprite(p, 0, camera, pose.at))[0];
          for (const cap of left.filter((p, i) => p !== pipe && left.findIndex((o) => o.element === p.element) === i && centred(p))) {
            const at = against(cap.part, pose), guest = recognise(picture, other, [cap], camera, [0], (p) => sprite(p, 0, camera, at))[0];
            ways.push({ camera, pipe, pose, cap, at, along, host, guest, score: host.score + guest.score });
          }
        }
        ways.sort((a, b) => b.score - a.score);
        const [w, second] = [ways[0], ways.find((o) => o.score < ways[0].score - 0.001)];
        if (w) log(`Box ${n + 1}: ${name(w.cap)} against the end of ${name(w.pipe)}, agreement ${w.host.score.toFixed(3)} and ${w.guest.score.toFixed(3)}, along the arrow ${w.along.toFixed(3)}; another way ${second?.score.toFixed(3) ?? 'none'} against ${w.score.toFixed(3)}, seen from ${w.camera.around.toFixed(1)}`);
        if (w && w.host.score > 0.4 && w.guest.score > 0.4) { camera = w.camera; use(w.pipe, w.pose.at); use(w.cap, w.at); return; }
      }
      // Arrows at a slant: a piece is slid onto studs on the side. Either shape can be the one that stays.
      if (blobs.length === 2 && arrows.every((a) => a.leans && a.box[2] - a.box[0] > 0.4 * (a.box[3] - a.box[1]))) {
        const ways = blobs.map((goal, k) => {
          const standing = built.length ? null : recognise(picture, goal, left, camera)[0];
          const model = standing ? [{ ...standing.piece, at: turned(standing.q) }] : built, view = standing ?? lay(picture, built, camera, colours(), new Set()).camera, moving = blobs[1 - k];
          const own = new Uint16Array(picture.w * picture.h);
          for (const i of moving.dots) own[i] = picture.labels[i];
          const rest = left.filter((p) => p !== standing?.piece), page = { ...camera, flat: 0, x: view.x, y: view.y };
          const seen = rest.length ? recogniseLifted({ ...moving, own }, picture, page, rest.map((p) => [{ ...p, at: turned(0) }]), framesOf(model)).find((o) => o.frame) : null;
          return { standing, model, moving: { ...moving, own, before: printedRed }, rest, page, seen, score: (standing?.score ?? 0.5) + (seen?.score ?? 0) };
        }).sort((a, b) => b.score - a.score), [{ standing, model, moving, rest, page, seen }] = ways;
        if (!seen) throw new Error(`Box picture ${n + 1}: no piece looks like the one that slides on`);
        const piece = rest[seen.unit], seats = seat(moving, seen, picture, page, model, [{ ...piece, at: turned(0) }], arrows.length);
        let [spot, second] = seats;
        // Studs that point away from us are hidden, and so are the ends of the arrows. Then the one place that takes a stud for each arrow is it.
        const away = seen.frame && project([seen.frame[4], seen.frame[7], seen.frame[10]].map((v) => -v), { ...camera, flat: 0 })[2] < -0.1;
        // Some arrows lean a little differently than the studs do. Then the place where the arrow's tip ends is it.
        if (!spot && !away && seen.frame) {
          const [mx, my] = [(moving.box[0] + moving.box[2]) / 2, (moving.box[1] + moving.box[3]) / 2];
          const tips = arrows.map(({ box: [l, t, r, b] }) => [[l, t], [l, b], [r, t], [r, b]].sort((a, b) => Math.hypot(b[0] - mx, b[1] - my) - Math.hypot(a[0] - mx, a[1] - my))[0]);
          const near = joinSpotsOn(model, moved([{ ...piece, at: turned(0) }], seen.q, [0, 0, 0])).filter((o) => String(o.frame) === String(seen.frame) && o.covers.length && !o.holds.length).map((o) => {
            const [x, y] = project(place(o.frame, o.move), page);
            return { ...o, q: seen.q, aside: 0, miss: Math.min(...tips.map(([tx, ty]) => Math.hypot(page.x + x * page.scale - tx, page.y + y * page.scale - ty))) / page.scale };
          }).sort((a, b) => a.miss - b.miss);
          log(`Box ${n + 1}: the arrow does not run along the studs; its tip ends ${near[0]?.miss.toFixed(1) ?? 'far'} off a stud, next ${near[1]?.miss.toFixed(1) ?? 'none'}`);
          if (near[0]?.miss < 8) [spot, second] = near;
        }
        if (away && (!spot || spot.miss > 8 || (second && second.miss - spot.miss < 3))) {
          const full = joinSpotsOn(model, moved([{ ...piece, at: turned(0) }], seen.q, [0, 0, 0])).filter((o) => String(o.frame) === String(seen.frame) && o.covers.length === arrows.length && !o.holds.length);
          log(`Box ${n + 1}: the studs point away; ${full.length} place${full.length === 1 ? '' : 's'} on ${arrows.length} of them`);
          if (full.length === 1) { spot = { ...full[0], miss: 0, aside: 0 }; second = null; }
        }
        // A bar goes straight into a hollow stud, turned any way (step 23 of booklet 2).
        if ((!spot || spot.miss > 8) && freePegs([{ ...piece, at: turned(0) }]).length) {
          const { list } = plantPulled(model, [{ ...piece, at: turned(0) }], page, moving, picture), [first, next] = list;
          if (first) log(`Box ${n + 1}: ${name(piece)} goes with its bar into the stud at ${first.top.map(Math.round).join(',')}, turned ${first.deg.toFixed(1)} degrees, agreement ${first.score.toFixed(3)}, another way ${first.next.toFixed(3)}, ${first.aside.toFixed(1)} aside; next stud ${next?.score.toFixed(3) ?? 'none'}`);
          if (first?.score > 0.4 && !(next && next.aside - first.aside < 3)) {
            if (standing) use(standing.piece, turned(standing.q));
            use(piece, first.model[0].at);
            return;
          }
        }
        if (!spot || spot.miss > 8 || (second && second.miss - spot.miss < 3)) throw new Error(`Box picture ${n + 1}: the slanted arrows do not show where ${name(piece)} goes`);
        if (standing) use(standing.piece, turned(standing.q));
        use(piece, landing(seen.q, spot.move, spot.frame));
        log(`Box ${n + 1}: slanted arrows, ${name(piece)}, turn ${seen.q}, on the side at ${spot.move.join(',')}, agreement ${ways[0].score.toFixed(3)}, other way about ${ways[1].score.toFixed(3)}; arrows end ${spot.miss.toFixed(1)} off`);
        return;
      }
      // The red ring around a new piece can cut it off from what it already stands on.
      while (built.length && blobs.length > wanted) {
        const gap = (a, b) => (Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]) > 0 ? Math.max(a.box[1], b.box[1]) - Math.min(a.box[3], b.box[3]) : Infinity);
        const [pair] = blobs.flatMap((a, i) => blobs.slice(i + 1).map((b) => ({ a, b, by: gap(a, b) }))).sort((x, y) => x.by - y.by);
        if (pair.by > 6 * camera.scale) break;
        blobs.splice(blobs.indexOf(pair.b), 1);
        pair.a.dots = pair.a.dots.concat(pair.b.dots);
        pair.a.box = pair.a.box.map((v, k) => Math[k < 2 ? 'min' : 'max'](v, pair.b.box[k]));
      }
      // Everything in one shape, and what is red is only a part of a new piece that is in place already.
      if (built.length && blobs.length === 1 && left.length) { log(`Box ${n + 1}: nothing is pulled apart`); inPlace(); return; }
      const later = built.length && blobs.length === 2 && arrows.every((a) => a.down) ? hingeOf(left) : null;
      if (later && ontoStuds(later, [...blobs].sort((a, b) => a.box[1] - b.box[1])[0], arrows)) return;
      if (blobs.length !== wanted) throw new Error(`Box picture ${n + 1} shows ${blobs.length} separate shapes, which this cannot read yet`);
      blobs.sort((a, b) => a.box[1] - b.box[1]);
      // An arrow partly hidden by a piece can seem to point the other way, so the most visible one counts.
      arrows.sort((a, b) => b.size - a.size);
      for (const a of arrows) if (a.down !== arrows[0].down) { a.down = arrows[0].down; a.tip = a.down ? a.box[3] : a.box[1]; }
      sortOut(blobs, arrows);
      const down = arrows[0]?.down, [goal, moving] = !arrows.length ? [blobs[0]] : down ? [blobs[1], blobs[0]] : [blobs[0], blobs[1]];
      let origin;
      // Beside the lifted piece another can be in place already.
      if (built.length && moving && left.length > 1) {
        const all = picture;
        picture = { ...picture, labels: picture.labels.slice() };
        for (let y = moving.box[1]; y < moving.box[3]; y++) for (let x = moving.box[0]; x < moving.box[2]; x++) picture.labels[y * picture.w + x] = 0;
        inPlace(true);
        picture = all;
      }
      if (built.length) {
        // What is lifted off can have the same color, so it is left out while looking for the pieces so far (the black seat of step 27 of 60494).
        const rest = { ...picture, labels: picture.labels.slice() };
        for (const i of moving?.dots ?? []) rest.labels[i] = 0;
        origin = lay(rest, built, camera, colours(), new Set()).camera;
        if (camera.roll !== undefined && built.length > 1) { const fit = settle(picture, origin, built); if (fit.share > 0.5) origin = fit.camera; }
      } else {
        const list = recognise(picture, goal, left, camera);
        origin = list[0];
        use(list[0].piece, turned(list[0].q));
        log(`Box ${n + 1}: starts with ${name(list[0].piece)}, turn ${list[0].q}, agreement ${list[0].score.toFixed(3)}, next piece ${lead(list, list[0])}`);
      }
      if (!moving) return;
      attach(moving, arrows, origin, down);
      return;
    }
    const had = built.length;
    inPlace();
    if (n && built.length === had && left.length) onPins();
    // In place already: what the pieces so far do not explain is new.
    // A bar can go into a hollow stud. A piece can go over a pin with a hollow stud, and what carries the pin can stand on a pin itself, already in place without a word.
    function ontoPin(moving, arrows, origin) {
      const list = [], stands = [null, ...left.filter((p, i) => left.findIndex((o) => o.element === p.element) === i).flatMap((p) => standsOn(built, p.part).map((at) => ({ ...p, at, from: p })))];
      const own = new Uint16Array(picture.w * picture.h);
      for (const i of moving.dots) own[i] = 1;
      for (const under of stands) for (const piece of left.filter((p) => p !== under?.from)) for (const { foot, tip, at } of [...overPin(under ? [...built, under] : built, piece.part), ...(under ? [] : inStuds(built, piece.part).map((o) => ({ foot: o.top, tip: o.top, at: o.at })))]) {
        const x = origin.x + project(foot, camera)[0] * camera.scale, off = Math.min(...arrows.map((a) => Math.abs(a.x - x))) / camera.scale;
        // The arrow ends at the top of the pin.
        const short = Math.abs(origin.y + project(tip, camera)[1] * camera.scale - arrows[0].tip) / camera.scale;
        if (off > 3 || short > 12) continue;
        // Drawn in place, and then lifted to where the shape is.
        const flat = [{ part: piece.part, at: [0, 0, 0, ...at.slice(3)] }], reach = 200, page = { ...camera, flat: 0, x: reach, y: reach }, { labels, depth } = layer(flat, page, 2 * reach, 2 * reach), lines = outlines(flat, page, 2 * reach, 2 * reach, depth), dots = [];
        labels.forEach((v, i) => { if (v) dots.push([i % (2 * reach) - reach, Math.floor(i / (2 * reach)) - reach, lines[i]]); });
        const box = [0, 1].flatMap((k) => [dots.reduce((m, d) => Math.min(m, d[k]), Infinity), dots.reduce((m, d) => Math.max(m, d[k]), -Infinity)]), cx = Math.round((moving.box[0] + moving.box[2] - box[0] - box[1]) / 2), cy = Math.round((moving.box[1] + moving.box[3] - box[2] - box[3]) / 2);
        let score = -1;
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
          let on = 0, edge = 0, met = 0;
          for (const [px, py, l] of dots) {
            const X = px + cx + dx, Y = py + cy + dy, i = Y * picture.w + X;
            if (X < 0 || Y < 0 || X >= picture.w || Y >= picture.h) continue;
            if (own[i]) on++;
            // Black pieces are printed with pale lines, all others with dark ones.
            if (l) { edge++; if ((picture.labels[i] === DARK) !== (piece.colour === 0)) met++; }
          }
          score = Math.max(score, on / (dots.length + moving.dots.length - on) + met / Math.max(1, edge) - short / 40);
        }
        list.push({ under, piece, at, score, off });
      }
      const best = list.sort((a, b) => b.score - a.score)[0];
      if (!best || best.score < 0.9) return false;
      if (best.under) { const { from, ...stand } = best.under; use(from, stand.at); }
      use(best.piece, best.at);
      log(`Box ${n + 1}: ${best.under ? `${name(best.under)} stands on a pin, and ` : ''}${name(best.piece)} goes over a pin, agreement ${best.score.toFixed(3)}, next ${list.slice(1, 4).map((o) => o.score.toFixed(3)).join(', ') || 'none'}`);
      return true;
    }
    // A hinge that is put together already, and swung, goes on as one. How far it is swung is measured here.
    function ontoStuds({ base, top, axis }, moving, arrows) {
      const own = new Uint16Array(picture.w * picture.h), page = { ...camera, flat: 0 }, view = lay(picture, built, camera, colours(), new Set()).camera, seen = new Map();
      for (const i of moving.dots) own[i] = picture.labels[i];
      const look = (list) => { for (const [flip, deg] of list) if (deg > -100 && deg < 100 && !seen.has(`${flip} ${deg}`)) seen.set(`${flip} ${deg}`, recogniseLifted({ ...moving, own }, picture, page, [[{ ...base, at: turned(0) }, { ...top, at: swung(turned(0), axis, flip, deg) }]], []).slice(0, 1).map((o) => ({ ...o, flip, deg }))[0]); return [...seen.values()].filter(Boolean).sort((a, b) => b.score - a.score); };
      let list = look([false, true].flatMap((flip) => Array.from({ length: 13 }, (_, k) => [flip, k * 15 - 90])));
      for (const by of [7.5, 3.75, 2]) list = look(list.slice(0, 3).flatMap((o) => [[o.flip, o.deg - by], [o.flip, o.deg + by]]));
      const [best] = list;
      if (!best) return false;
      const spots = joinSpots(bodies(), [body(base.part, turned(best.q))]).filter((o) => o.level === 'on top').map((o) => ({ ...o, off: Math.abs(project(o.move, camera)[0] * camera.scale - (best.x - view.x)) / camera.scale })).sort((a, b) => b.covers.length - a.covers.length || a.off - b.off).filter((o) => o.off < 4);
      log(`Box ${n + 1}: a hinge, ${name(top)} in ${name(base)}, turn ${best.q}${best.flip ? ', top the other way round' : ''}, swung ${best.deg} degrees, agreement ${best.score.toFixed(3)}, further on ${list.find((o) => o.flip !== best.flip || o.q !== best.q || Math.abs(o.deg - best.deg) > 12)?.score.toFixed(3)}; ${spots.length} spots in line`);
      if (best.score < 0.4 || !spots.length) return false;
      const at = turned(best.q, spots[0].move);
      use(base, at);
      use({ ...top, swung: true }, swung(at, axis, best.flip, best.deg));
      left = left.filter((p) => p !== top);
      return true;
    }
    function intoOpening(blobs, arrows) {
      const pairs = built.length ? left.flatMap((host) => built.map((guest) => ({ host, guest })).concat(built.map((b) => ({ host: b, guest: host, onto: true })))) : left.flatMap((host) => left.filter((p) => p !== host).map((guest) => ({ host, guest })));
      const ways = [], onLines = new Map();
      // How much of its own lines is printed, once it is moved the last few pixels onto them.
      const drawnLines = (piece, h) => {
        const key = `${piece.element} ${h.q} ${h.x} ${h.y}`;
        if (!onLines.has(key)) {
          let best = -1;
          for (let x = h.x - 6; x <= h.x + 6; x += 2) for (let y = h.y - 6; y <= h.y + 6; y += 2) best = Math.max(best, outlined([], { ...piece, at: turned(h.q) }, { ...camera, x, y }, picture));
          onLines.set(key, best);
        }
        return onLines.get(key);
      };
      for (const { host, guest, onto } of pairs) for (const fit of fits(host.part, guest.part)) for (const [k, goal] of blobs.entries()) {
        // The host and the guest each show how they are turned. A pane looks the same from both sides, so only its host counts.
        const other = blobs[1 - k], hosts = onto ? null : recognise(picture, goal, [host], camera);
        if (onto || fit.kind === 'pane') {
          // Its color can be hard to tell from that of the host, so its size says whether it is the pane.
          const sizes = [0, 1, 2, 3].map((q) => sprite(guest, q, camera).box), wide = other.box[2] - other.box[0], high = other.box[3] - other.box[1];
          const like = Math.max(...sizes.map(([l, t, r, b]) => Math.min(wide / (r - l), (r - l) / wide) * Math.min(high / (b - t), (b - t) / high)));
          if (like < 0.8) continue;
          if (onto) ways.push({ host, guest, fit, onto, q: null, score: 0.5 + like });
          else for (const h of hosts.filter((o, i) => o.score > 0.4 && hosts.findIndex((x) => x.q === o.q) === i)) ways.push({ host, guest, fit, q: h.q, score: h.score + like + drawnLines(host, h) });
        } else for (const h of hosts.filter((o, i) => hosts.findIndex((x) => x.q === o.q) === i)) {
          const g = built.length ? lay(cutOut(picture, other), built, camera, colours(), new Set()).score : recognise(picture, other, [guest], camera).find((o) => o.q === (h.q + fit.q) % 4)?.score ?? 0;
if (!built.length) {
            // The leaf is drawn as it hangs: shut, or swung open a quarter turn. The arrows end where its hinge goes into the frame.
            const poses = [[(h.q + fit.q) % 4, g, 'shut']], frame = turned(h.q), at = combine(frame, fit.at), { hinge } = fit;
            const dir = ([x, z]) => [frame[3] * x + frame[5] * z, frame[9] * x + frame[11] * z], shut = dir(hinge.shut), out = dir(hinge.out), turn = shut[0] * out[1] - shut[1] * out[0];
            const swungAt = combine([0, 0, 0, 0, 0, -turn, 0, 1, 0, turn, 0, 0], [0, 0, 0, ...at.slice(3)]), open = [0, 1, 2, 3].find((q) => turned(q).slice(3).every((v, k) => Math.abs(v - swungAt[3 + k]) < 0.01));
            poses.push([open, recognise(picture, other, [guest], camera).find((o) => o.q === open)?.score ?? 0, 'open']);
            const mx = (other.box[0] + other.box[2]) / 2, my = (other.box[1] + other.box[3]) / 2, ends = hinge.y.map((y) => project(place(frame, [hinge.x, y, hinge.z]), camera)).map(([x, y]) => [h.x + x * camera.scale, h.y + y * camera.scale]);
            const tips = arrows.map(({ box: [l, t, r, b] }) => [Math.abs(l - mx) > Math.abs(r - mx) ? l : r, Math.abs(t - my) > Math.abs(b - my) && arrows.length < 2 ? t : null, (t + b) / 2]);
            const miss = tips.reduce((sum, [x]) => sum + Math.min(...ends.map((e) => Math.abs(e[0] - x))), 0) / tips.length / camera.scale;
            for (const [, seen, told] of poses) if (h.score > 0.3 && seen > 0.3) ways.push({ host, guest, fit, q: h.q, score: h.score + seen + drawnLines(host, h) - miss / 40, told: `drawn ${told}, arrows end ${miss.toFixed(1)} off its hinge` });
            continue;
          }
          if (h.score < 0.2 || g < 0.4) continue;
          // The leaf is drawn as it hangs: closed, or swung open a quarter turn towards the side of the frame with the holes.
          const leaf = [guest.at[3], guest.at[9]], frame = turned(h.q), side = Math.sign(fit.at[2]) || 1, out = [frame[5] * side, frame[11] * side], own = combine(frame, fit.at);
          const closed = Math.abs(own[3] - leaf[0]) + Math.abs(own[9] - leaf[1]) < 0.1, open = Math.abs(out[0] - leaf[0]) + Math.abs(out[1] - leaf[1]) < 0.1;
          if (!closed && !open) continue;
          // The arrows end at the holes that the pins go in.
          const mx = (other.box[0] + other.box[2]) / 2, my = (other.box[1] + other.box[3]) / 2, tips = arrows.map(({ box: [l, t, r, b] }) => (Math.abs(l - mx) > Math.abs(r - mx) ? l : r));
          const [x] = project(own.slice(0, 3), camera), miss = tips.reduce((sum, t) => sum + Math.abs(h.x + x * camera.scale - t), 0) / tips.length / camera.scale;
          // What is built keeps its turn, so the frame is turned to where the leaf closes.
          const q = [0, 1, 2, 3].find((q) => String(combine(turned(q), fit.at).slice(3).map(Math.round)) === String(guest.at.slice(3).map(Math.round)));
          ways.push({ host, guest, fit, q, score: h.score + g + drawnLines(host, h) - miss / 40, told: `${open ? 'drawn open' : 'closed'}, arrows end ${miss.toFixed(1)} off` });
        }
      }
      const best = ways.sort((a, b) => b.score - a.score)[0];
      if (!best || best.score < 0.8) return false;
      const { host, guest, fit, onto, q } = best;
      if (onto) use(guest, combine(host.at, fit.at));
      else if (built.length) {
        const seat = combine(turned(q), fit.at);
        use(host, [...guest.at.slice(0, 3).map((v, k) => v - seat[k]), ...turned(q).slice(3)]);
      } else { use(host, turned(q)); use(guest, combine(turned(q), fit.at)); }
      if (fit.kind === 'leaf') { const at = (p) => built.find((o) => o.element === p.element); hang(at(guest), at(host).at, fit.hinge); }
      const next = ways.find((o) => o !== best && (o.host !== host || o.guest !== guest || o.q !== q || o.fit !== fit));
      log(`Box ${n + 1}: ${name(guest)} goes into the opening of ${name(host)}${q === null ? '' : `, turn ${q}`}${best.told ? `, ${best.told}` : ''}, agreement ${best.score.toFixed(3)}, next best ${next?.score.toFixed(3) ?? 'none'}`);
      return true;
    }
    function inPlace(some = false) { for (;;) {
      // A door can stand open in this picture, by any angle.
      if (door && door.seen !== n) {
        door.seen = n;
        const look = (deg) => { swing(deg); const o = lay(picture, built, camera, colours(), new Set(left.map((p) => p.label))); return { deg, score: o.score + outlined(built.filter((p) => !door.on.includes(p)), door.on[0], o.camera, picture) }; };
        const ways = Array.from({ length: 13 }, (_, k) => look(k * 7.5)).sort((a, b) => b.score - a.score), shut = ways.find((o) => !o.deg);
        for (const by of [-5, -2.5, 2.5, 5]) if (ways[0].deg + by >= 0) ways.push(look(ways[0].deg + by));
        const [open] = ways.sort((a, b) => b.score - a.score);
        swing(open.score > shut.score + 0.02 ? open.deg : 0);
        log(`Box ${n + 1}: the door stands ${door.deg ? `${door.deg} degrees open` : 'shut'}, agreement ${open.score.toFixed(3)}, shut ${shut.score.toFixed(3)}`);
      }
      // Several clear pieces can be new at once, so then the first piece with a color of its own shows where the model is.
      const anchor = clear.size && !clear.has(built[0].label) && ![...built.slice(1), ...left].some((p) => p.element === built[0].element) && startOf(picture, { dots: Array.from(picture.labels.keys()).filter((i) => picture.labels[i]) }, [built[0]], camera, clear).find((o) => String(turned(o.q)) === String(built[0].at));
      const view = anchor?.score > 0.4 ? { camera: { ...camera, x: anchor.x, y: anchor.y } } : lay(picture, built, camera, colours(), new Set(left.map((p) => p.label)));
      // A round first piece looks the same from every side, so the angle can only be told once there is more (step 42 of booklet 2).
      if (!anchor && !clear.size && built.length > 1 && view.score < 0.65 && looked !== built.length) {
        looked = built.length;
        const other = views.filter((v) => !picture.turned || !!v.over === !!camera.over).flatMap((v) => [0.95, 1].map((s) => ({ ...v, scale: v.scale * s }))).map((c) => lay(picture, built, c, colours(), new Set(left.map((p) => p.label)))).sort((a, b) => b.score - a.score)[0];
        if (other.score > view.score + 0.08) { log(`Box ${n + 1}: seen from ${other.camera.around} instead of ${camera.around}, agreement ${other.score.toFixed(3)} instead of ${view.score.toFixed(3)}`); camera = other.camera; view.camera = other.camera; }
      }
      if (clear.size) log(`Box ${n + 1}: the model so far fits ${view.score?.toFixed(3) ?? 'by its first piece'}, first piece ${anchor ? anchor.score.toFixed(3) : 'unsure'}`);
      // From below, a long piece shows how far the angle is off. Then the lines settle it first.
      if (camera.over && built.length > 1) {
        const fresh = new Set(left.map((p) => p.label)), from = camera.roll !== undefined ? [view.camera] : [-3, 0, 3].flatMap((by) => [0, 3].flatMap((up) => [-2.5, 0, 2.5].flatMap((roll) => [1, 1.03].map((size) => lay(picture, built, { ...camera, around: camera.around + by, up: camera.up + up, roll, scale: camera.scale * size }, colours(), fresh).camera))));
        const [fit] = from.map((c) => settle(picture, { ...c, roll: c.roll ?? 0 }, built)).filter((o) => Math.abs(o.camera.around - camera.around) < 5 && Math.abs(o.camera.up - camera.up) < 5).sort((a, b) => b.share - b.off / camera.scale - a.share + a.off / camera.scale);
        if (fit?.share > 0.5) {
          log(`Box ${n + 1}: settled by its lines, ${(fit.share * 100).toFixed()}% found, around ${fit.camera.around.toFixed(1)}, up ${fit.camera.up.toFixed(1)}, leaning ${fit.camera.roll.toFixed(1)}`);
          view.camera = fit.camera;
          if (camera.roll === undefined) camera = { ...camera, around: fit.camera.around, up: fit.camera.up, scale: fit.camera.scale, roll: fit.camera.roll };
        }
      }
      const now = draw(built, view.camera, picture.w, picture.h); let open = picture.labels.map((v, i) => (v && !skip(v) && v !== DARK && !now[i] ? 1 : 0));
      // Black pieces are printed as dark as the sides of studs, so each way to add one is drawn, and what gets dark there is compared.
      if (left.length && left.every((p) => p.colour === 0) && !clear.size) {
        const kinds = [...new Map(left.map((p) => [p.element, p])).values()], darkAt = (x, y) => x >= 0 && y >= 0 && x < picture.w && y < picture.h && picture.labels[y * picture.w + x] === DARK && now[y * picture.w + x] !== DARK;
        const rough = kinds.flatMap((piece) => [0, 1, 2, 3].flatMap((q) => joinSpots(bodies(), [body(piece.part, turned(q))]).map((o) => {
          const { dots } = sprite(piece, q, camera), [mx, my] = project(o.move, camera), ox = Math.round(view.camera.x + mx * camera.scale), oy = Math.round(view.camera.y + my * camera.scale);
          let on = 0; for (const [dx, dy] of dots) if (darkAt(ox + dx, oy + dy)) on++;
          return { piece, q, move: o.move, size: dots.length, on: on / dots.length };
        }))).sort((a, b) => b.on - a.on).slice(0, 16);
        const ways = rough.map((o) => {
          const at = turned(o.q, o.move), labels = draw([...built, { part: o.piece.part, at }], view.camera, picture.w, picture.h), last = built.length + 1, plain = draw([{ part: o.piece.part, at }], view.camera, picture.w, picture.h);
          let on = 0, all = 0;
          labels.forEach((v, i) => { if (!plain[i] || (v !== last && !(v === DARK && now[i] !== DARK)) || skip(picture.labels[i])) return; all++; if (picture.labels[i] === DARK) on++; });
          return { ...o, at, score: (on - 0.5 * (all - on)) / o.size };
        }).sort((a, b) => b.score - a.score || a.q - b.q);
        // Two next to each other are looked for together: one alone also fits halfway between them.
        const sets = left.length === 1 ? ways.map((o) => [o]) : ways.flatMap((a) => { const others = joinSpots([...bodies(), body(a.piece.part, a.at)], [body(left.find((p) => p !== a.piece).part, turned(a.q))]); return ways.filter((b) => b.q === a.q && others.some((o) => String(o.move) === String(b.move))).map((b) => [a, b]); });
        const sum = (list) => list.reduce((x, o) => x + o.score, 0) / list.length, where = (list) => list.map((o) => String(o.move)).sort().join(' and ');
        sets.sort((a, b) => sum(b) - sum(a) || a[0].q - b[0].q);
        const [first] = sets, next = sets.find((o) => where(o) !== where(first ?? []));
        if (!first || sum(first) < 0.15) return;
        // A pin can carry it instead of studs. The picture as a whole tells which.
        if (n && onPins(seenAs([...built, ...first.map((o) => ({ ...o.piece, at: o.at }))], view.camera))) continue;
        log(`Box ${n + 1}: black ${first.map((o) => name(o.piece)).join(' and ')}, turn ${first[0].q}, at ${where(first)}, score ${sum(first).toFixed(3)}, elsewhere ${next ? sum(next).toFixed(3) : 'none'}`);
        for (const o of first) use(left.find((p) => p.element === o.piece.element), o.at);
        continue;
      }
      // A drawing never fits to the pixel, so slivers along the edges do not count.
      let core = open;
      for (let by = 0; by < 3; by++) core = core.map((v, i) => (v && core[i - 1] && core[i + 1] && core[i - picture.w] && core[i + picture.w] ? 1 : 0));
      let [largest] = shapes({ ...picture, labels: core }, (v) => v, least / 6).sort((a, b) => b.dots.length - a.dots.length);
      // The handle of a door lies wholly in front of the model. Then its color tells, when nothing built has it. (Without a door this found pieces a picture too early, so then only in the last picture.)
      if ((door || n && n === pictures.length - 1) && !largest && !some && left.length && !clear.size) {
        const fresh = new Set(left.map((p) => p.label).filter((v) => v !== DARK && !built.some((p) => p.label === v)));
        const over = picture.labels.map((v, i) => (fresh.has(v) && now[i] ? 1 : 0)), [spot] = shapes({ ...picture, labels: over }, (v) => v, least / 6).sort((a, b) => b.dots.length - a.dots.length);
        if (spot) { largest = spot; open = over; log(`Box ${n + 1}: a new piece in front of the model`); }
      }
      if (!largest || (some && left.length < 2)) return;
      if (!left.length && largest.dots.length < 0.01 * picture.labels.filter((v) => v).length) return;
      if (!left.length) {
        // Something drawn beside it that is no brick at all, such as the paw prints of step 29 of 60494. Then no shape there is as large as the model.
        const size = draw(built, { ...camera, x: picture.w / 2, y: picture.h / 2 }, picture.w, picture.h).filter((v) => v).length, most = Math.max(...shapes(picture, (v) => v && !skip(v), 12).map((s) => s.dots.length));
        if (n) log(`Box ${n + 1}: every piece is in place already; the largest shape is ${(100 * most / size).toFixed(0)}% as large as the model`);
        if (n && most < 0.6 * size) return;
        throw new Error(`Box picture ${n + 1} shows more than the pieces listed`);
      }
      // A bar in a clip turns freely, and so does the clip, when it stands in a stud with a bar of its own. The picture tells both.
      const clipped = left.find((p) => clipBars(p.part).length && (p.label === DARK || largest.dots.filter((i) => picture.labels[i] === p.label).length > 0.1 * largest.dots.length));
      if (clipped && clipsIn(built).length) {
        const seen = new Map(), sites = [...new Set(clipBars(clipped.part).map((b) => b.site ?? 0))], plain = clipBars(clipped.part).every((b) => b.plain), look = (c, roll, side, deg, site = 0) => {
          const key = [c, (roll + 360) % 360, side, (deg + 360) % 360, site].join();
          if (seen.has(key)) return null;
          const host = rolled(built, clipsIn(built)[c].piece, roll);
          const way = host && inClip(clipsIn(host)[c], clipped.part, deg).find((o) => o.side === side && o.site === site);
          const o = way ? { c, roll, side, deg, site, host, at: way.at, score: lay(picture, [...host, { ...clipped, at: way.at }], camera, [...colours(), clipped.label], new Set()).score } : null;
          seen.set(key, o);
          return o;
        };
        const best = (list) => list.filter(Boolean).sort((a, b) => b.score - a.score), turns = Array.from({ length: 12 }, (_, k) => k * 30);
        const start = best(clipsIn(built).flatMap((_, c) => turns.flatMap((roll) => [1, -1].flatMap((side) => sites.flatMap((site) => (plain ? [0] : turns).map((deg) => look(c, roll, side, deg, site)))))));
        let ways = start.slice(0, 4);
        for (const by of plain ? [] : [15, 7.5]) ways = best([...ways, ...ways.slice(0, 3).flatMap((o) => [[by, 0], [-by, 0], [0, by], [0, -by], [by, by], [-by, -by], [by, -by], [-by, by]].map(([a, b]) => look(o.c, o.roll + a, o.side, o.deg + b)))]);
        // Straight to the rest, when that looks about as good.
        const straight = plain ? null : best([0, 1].flatMap((k) => [0, 1].map((m) => { const o = ways[0], a = (Math.floor(o.roll / 45) + k) * 45, b = (Math.floor(o.deg / 45) + m) * 45; return look(o.c, a, o.side, b) ?? [...seen.values()].find((q) => q && q.c === o.c && q.side === o.side && (q.roll - a) % 360 === 0 && (q.deg - b) % 360 === 0); })))[0];
        const pick = straight?.score > ways[0].score - 0.02 ? straight : ways[0];
        log(`Box ${n + 1}: ${name(clipped)} in the clip of ${name(built[clipsIn(built)[pick.c].piece])}, that turned ${pick.roll} degrees, itself ${pick.deg}, agreement ${pick.score.toFixed(3)}; next ${start.find((o) => o.side !== pick.side || Math.abs(((o.deg - pick.deg + 540) % 360) - 180) > 40)?.score.toFixed(3)}`);
        built = pick.host;
        use(clipped, pick.at);
        if (!left.length && pick.score > 0.75) return; // the angles come out within a few degrees, which leaves an edge
        continue;
      }
      // A stem holds what is there on its tip, at any angle.
      const thin = left.find((p) => thinStalk(p.part)), stem = thin && inHoles(built, thin.part).length ? thin : left.find((p) => stalk(p.part));
      if (stem) {
        const look = (o) => { const seen = lay(picture, [...built, { ...stem, at: o.at }], camera, [...colours(), stem.label], new Set()); return { ...o, score: seen.score + (stem === thin ? outlined(built, { ...stem, at: o.at }, seen.camera, picture) : 0) }; }, ways = (stem === thin ? inHoles : underFeet)(built, stem.part).map(look).sort((a, b) => b.score - a.score);
        log(`Box ${n + 1}: ${name(stem)} ${stem === thin ? 'stands in the hole' : 'holds it up'} at ${ways[0].foot.slice(0, 3).join(',')}, turned ${ways[0].deg} degrees, agreement ${ways[0].score.toFixed(3)}; next ${ways[1].deg} degrees ${ways[1].score.toFixed(3)}, another foot ${ways.find((o) => o.foot !== ways[0].foot)?.score.toFixed(3) ?? 'none'}`);
        use(stem, ways[0].at);
        continue;
      }
      // What is uncovered has none of the colors still to come: the drawing only differs a little there.
      const coming = new Set(left.map((p) => p.label));
      if (built.length > 1 && !clear.size && largest.dots.filter((i) => coming.has(picture.labels[i])).length < 0.15 * largest.dots.length) return;
      const total = open.reduce((x, y) => x + y, 0), options = [], alike = clear.size ? (p) => `${p.part} ${p.label}` : (p) => p.element;
      const kindsLeft = [...new Map(left.map((p) => [alike(p), p])).values()];
      for (const piece of kindsLeft) for (let q = 0; q < 4; q++) {
        for (const o of joinSpotsOn(built, [{ ...piece, at: turned(q) }])) {
          const { dots } = sprite(piece, q, camera, o.frame), [mx, my] = project(o.frame ? place(o.frame, o.move) : o.move, camera), ox = Math.round(view.camera.x + mx * camera.scale), oy = Math.round(view.camera.y + my * camera.scale);
          let hit = 0, bare = 0, gain = 0;
          for (const [dx, dy, v] of dots) {
            const X = ox + dx, Y = oy + dy, i = Y * picture.w + X, on = X >= 0 && Y >= 0 && X < picture.w && Y < picture.h;
            if (on && v !== DARK) gain += (picture.labels[i] === v ? 1 : 0) - (picture.labels[i] === (now[i] === DARK ? DARK : colours()[now[i]]) ? 1 : 0);
            if (!on || !picture.labels[i]) bare++; // the page shows through, so nothing is there
            else if (open[i] && (picture.labels[i] === v || clear.has(v))) hit++;
          }
          options.push({ ...o, piece, q, gain, score: hit / (total + bare) });
        }
      }
      options.sort((a, b) => b.score - a.score || a.q - b.q);
      if (!options.length) {
        // The same pin again, without a word: there are as many free holes beside the one it is in as there are pins left.
        const twin = left.every((p) => p.element === left[0].element) && built.find((p) => p.element === left[0].element), free = twin ? holesBeside(built, twin) : [];
        if (!free.length || free.length !== left.length) throw new Error(`Box picture ${n + 1}: nothing can join here`);
        log(`Box ${n + 1}: ${name(twin)}, ${free.length} more in the hole${free.length === 1 ? '' : 's'} beside it`);
        for (const at of free) use(left[0], at);
        return;
      }
      if (some && options[0].score < 0.15) return; // no piece explains it, so it is only how the drawing differs
      // Only the likely ones are drawn on the model, which also shows what hides what.
      // A piece in front of others covers little bare page, so those that explain the most colors are drawn too.
      const likely = options.filter((o) => o.score > options[0].score - 0.1).slice(0, clear.size ? 40 : 8), front = clear.size ? [] : [...options].sort((a, b) => b.gain - a.gain).slice(0, 8).filter((o) => o.gain > 0 && !likely.includes(o));
      const drawn = [...likely, ...front].map((o) => {
        const labels = draw([...built, { part: o.piece.part, at: landing(o.q, o.move, o.frame) }], view.camera, picture.w, picture.h), of = [...colours(), o.piece.label];
        let same = 0, all = 0;
        labels.forEach((v, i) => { const a = picture.labels[i], b = v === DARK ? DARK : of[v]; if ((!a && !b) || skip(a)) return; all++; if (a === b || (a && a !== DARK && clear.has(b))) same++; });
        if (clear.has(o.piece.label)) { same = outlined(built, { part: o.piece.part, at: landing(o.q, o.move, o.frame) }, view.camera, picture); all = 1; }
        return { ...o, score: same / all };
      }).sort((a, b) => b.score - a.score || a.q - b.q);
      // The new piece can hide most of what was there, so that it is hard to find. Then the shape as a whole tells more:
      // each way to add a piece is drawn, set on the printed shape by its outer edges, and compared.
      // A cup, on one foot and with nothing on top, can be turned to any angle however well it fits.
      const foot = (p) => { const b = body(p.part, turned(0)); return b.cells.length === 1 && !b.studs.length; }, footed = foot(drawn[0].piece);
      const lost = clear.size && built.length > 1 && !(anchor && anchor.score > 0.4) && view.score < 0.6; // hardly anything of the model is in sight as it was (step 72 of booklet 2)
      if ((drawn[0].score < (some ? 0.75 : 0.6) || footed) && (!clear.size || lost)) {
        // The red ring that was taken out can have parted the model, so then all of it counts.
        const all = shapes(picture, (v) => v && !skip(v), least).sort((a, b) => b.dots.length - a.dots.length), main = lost || some && all.length ? { dots: all.flatMap((o) => o.dots), box: [0, 1, 2, 3].map((k) => Math[k < 2 ? 'min' : 'max'](...all.map((o) => o.box[k]))) } : all[0], [l, t, r, b] = main.box, own = new Uint16Array(picture.w * picture.h);
        for (const i of main.dots) own[i] = 1;
        const { w, h } = picture, asWhole = (o, reach = 2, noLines = false) => {
          const model = [...built, { part: o.piece.part, at: o.at ?? landing(o.q, o.move, o.frame) }], of = [...colours(), o.piece.label], view0 = { ...camera, x: w, y: h }, W = 2 * w, H = 2 * h;
          const labels = draw(model, view0, W, H), box = [W, H, 0, 0];
          labels.forEach((v, i) => { if (!v) return; const x = i % W, y = Math.floor(i / W); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); });
          if (Math.abs(box[2] - box[0] - r + l) > 0.15 * (r - l) + 4 || Math.abs(box[3] - box[1] - b + t) > 0.15 * (b - t) + 4) return { ...o, score: 0 };
          const cx = Math.round((box[0] + box[2] - l - r) / 2), cy = Math.round((box[1] + box[3] - t - b) / 2);
          let score = 0;
          for (const dx of [cx - reach, cx, cx + reach]) for (const dy of [cy - reach, cy, cy + reach]) {
            let same = 0, all = 0;
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
              const i = y * w + x, a = own[i] ? picture.labels[i] : 0, X = x + dx, Y = y + dy, v = X >= 0 && Y >= 0 && X < W && Y < H ? labels[Y * W + X] : 0, c = v === DARK ? DARK : of[v];
              if ((!a && !c) || skip(picture.labels[i]) || (noLines && a === DARK && c && c !== DARK)) continue;
              all++; if (a === c) same++;
            }
            score = Math.max(score, same / all);
          }
          return { ...o, score };
        }, whole = options.map((o) => asWhole(o)).sort((x, y) => y.score - x.score || x.q - y.q);
        const elsewhere = whole.find((o) => o.piece !== whole[0].piece || String(o.move) !== String(whole[0].move));
        if (lost && whole[0].score > 0.4 && whole[0].score - (elsewhere?.score ?? 0) > 0.08) { const alike = whole.filter((o) => o.score > whole[0].score - 0.005).sort((x, y) => x.q - y.q); drawn.splice(0, drawn.length, ...alike, ...whole.filter((o) => !alike.includes(o)).slice(0, 7)); }
        else if (whole[0].score > drawn[0].score) drawn.splice(0, drawn.length, ...whole.slice(0, 8));
        // Half a stud over: studs also go into the tubes of a plate.
        if (drawn[0].score < 0.6 && !lost) {
          useHalves('tubes');
          const had = new Set(options.map((o) => `${o.q} ${o.move} ${o.frame ?? ''}`)), half = kindsLeft.flatMap((piece) => [0, 1, 2, 3].flatMap((q) => joinSpotsOn(built, [{ ...piece, at: turned(q) }]).filter((o) => !had.has(`${q} ${o.move} ${o.frame ?? ''}`)).map((o) => asWhole({ ...o, piece, q })))).sort((x, y) => y.score - x.score);
          useHalves(false);
          if (half[0]?.score > drawn[0].score + 0.03) {
            log(`Box ${n + 1}: half a stud over ${half[0].score.toFixed(3)}, on whole studs ${drawn[0].score.toFixed(3)}`);
            drawn.splice(0, drawn.length, ...half.slice(0, 8));
          }
        }
        // Held by one stud only, a piece can be turned to any angle (step 107).
        if ((drawn[0].score < 0.6 || footed) && !lost) {
          const turnedBy = (o, deg) => {
            const [x, z] = o.on.at, a = deg * Math.PI / 180, c = Math.cos(a), t = Math.sin(a), at = landing(o.q, o.move);
            return { ...o, deg, at: combine([x - c * x - t * z, 0, z + t * x - c * z, c, 0, t, 0, 1, 0, -t, 0, c], at) };
          };
          const single = options.filter((o) => !o.frame && o.q === 0).flatMap((o) => [...o.covers, ...o.holds].map((on) => ({ ...o, on }))).slice(0, 30), free = single.flatMap((o) => Array.from({ length: 24 }, (_, k) => k * 15).filter((d) => d % 90).map((d) => asWhole(turnedBy(o, d), 2, true))).sort((x, y) => y.score - x.score);
          for (const by of [7.5, 3.75]) for (const o of free.slice(0, 3)) for (const d of [-by, by]) free.push(asWhole(turnedBy(o, o.deg + d), 1, true));
          free.sort((x, y) => y.score - x.score);
          const square = Math.max(...drawn.slice(0, 4).map((o) => asWhole(o, 2, true).score)), other = free.find((o) => Math.abs(((o.deg - free[0].deg + 540) % 360) - 180) > 30 || String(o.move) + o.on.at !== String(free[0].move) + free[0].on.at);
          log(`Box ${n + 1}: turned freely on one stud ${free[0]?.score.toFixed(3)} at ${free[0]?.deg} degrees, another way ${other?.score.toFixed(3)}, square ${square.toFixed(3)}`);
          if (free[0]?.score > square + (footed ? 0.02 : 0.08)) drawn.splice(0, drawn.length, ...free.slice(0, 8));
        }
      }
      const best = drawn[0], where = (o) => `${o.piece.element} turn ${o.q} at ${o.move.join(',')}`;
      use({ ...best.piece, shown: { n, camera: view.camera }, ...(best.on && best.at ? { pivot: best.on.at } : {}) }, best.at ?? landing(best.q, best.move, best.frame));
      left = left.filter((p) => p !== best.piece);
      // What goes on the door turns with it.
      if (door) { const p = built.at(-1); if (joinSpotsOn(door.on, [{ ...p, at: turned(best.q) }]).some((o) => landing(best.q, o.move, o.frame).every((v, k) => Math.abs(v - p.at[k]) < 0.1))) door.on.push(p); }
      log(`Box ${n + 1}: ${name(best.piece)}, turn ${best.q}, ${best.level} at ${best.move.join(',')}, agreement ${best.score.toFixed(3)}; ${drawn.length} of ${options.length} drawn${drawn[1] ? `, next ${where(drawn[1])} ${drawn[1].score.toFixed(3)}` : ''}`);
    } }
    // Pieces that go on a pin, or carry one, when no stud explains what is new. Each is drawn in every way that a pin and a hole allow.
    function onPins(studs = 0) {
      for (let done = false; ; done = true) {
        const view = lay(picture, built, camera, colours(), new Set(left.map((p) => p.label))), bare = seenAs(built, view.camera), ways = [];
        // First roughly, on a drawing a third as large.
        for (const piece of new Map(left.map((p) => [p.element, p])).values()) for (const at of onPegs(built, piece.part)) ways.push({ piece, at, rough: seenAs([...built, { ...piece, at }], view.camera, 3) });
        ways.sort((a, b) => b.rough - a.rough);
        const tried = ways.length;
        ways.splice(16);
        for (const o of ways) o.score = seenAs([...built, { ...o.piece, at: o.at }], view.camera);
        ways.sort((a, b) => b.score - a.score);
        // The best one that does not go into another piece, unless a much better one does.
        const enough = Math.max(bare, studs) + 0.05, pick = ways.find((o) => o.score >= enough && o.score >= ways[0].score - 0.03 && !built.some((b) => { const c = overlap({ part: o.piece.part, at: o.at }, b, 1); return c.count && c.depth > 2; }));
        if (!pick) return done;
        log(`Box ${n + 1}: ${tried} ways onto a pin, now ${bare.toFixed(3)}${ways.slice(0, 3).map((o) => `, ${name(o.piece)} at ${o.at.map((v) => +v.toFixed(1)).join(' ')} ${o.score.toFixed(3)}`).join('')}`);
        use(pick.piece, pick.at);
        if (!left.length || studs) return true;
      }
    }
    // How well a model fits the picture as a whole, black parts and their pale lines included.
    function seenAs(model, at, by = 1) {
      const w = Math.ceil(picture.w / by), h = Math.ceil(picture.h / by), of = [0, ...model.map((p) => p.label)], labels = draw(model, by === 1 ? at : { ...at, x: at.x / by, y: at.y / by, scale: at.scale / by, ...(at.flat && { flat: at.flat * by }) }, w, h);
      let same = 0, all = 0;
      labels.forEach((v, i) => { const a = picture.labels[by === 1 ? i : Math.min(picture.h - 1, Math.floor(i / w) * by + 1) * picture.w + Math.min(picture.w - 1, i % w * by + 1)], b = v === DARK ? DARK : of[v]; if ((!a && !b) || skip(a)) return; all++; if (a === b) same++; });
      return same / Math.max(1, all);
    }
  };
  if (start) { built = start.built.map((p) => ({ ...p })); for (const p of built) left.splice(left.findIndex((o) => o.element === p.element), 1); camera = views[0]; }
  pictures.forEach((picture, n) => {
    if (start && n < start.from) return;
    const had = built.length;
    if (start && n === start.from) camera = views.map((v) => lay(picture, built, v, colours(), new Set(left.map((p) => p.label)))).sort((a, b) => b.score - a.score)[0].camera;
    if (picture.sticker && had) { const now = left; try { read(picture, n); } catch (error) { log(`Box ${n + 1}: ${error.message}, but it shows a sticker, so it can do without a piece`); built = built.slice(0, had); left = now; } }
    else read(picture, n);
    stages.push({ n, nothing: n > 0 && !picture.sticker && built.length === had && left.length > 0, pieces: built.map(({ part, colour, element, at }) => ({ part, colour, element, at: [...at] })) });
  });
  if (door?.deg) {
    // Half open is only for showing how it goes; it stands open for good when the last picture shows that.
    if (door.seen === pictures.length - 1 && door.deg > 20) log(`The door stays ${door.deg} degrees open, as in the last picture`);
    else swing(0);
  }
  // The same piece again, without a word: when the parts list has more of it for each copy of the assembly, and there are exactly
  // as many places left beside the one that is there, it fills those (the stove's burners in step 102, the backs of the chairs in 117).
  const count = (list, p) => list.filter((o) => o.element === p.element).length, copies = Math.min(...built.map((p) => Math.floor(count(pieces, p) / count(built, p))));
  for (const twin of built.filter((p, i) => built.findIndex((o) => o.element === p.element) === i)) {
    const more = count(pieces, twin) / copies - count(built, twin), way = (at) => at.slice(3).map((v) => Math.round(v * 100) || 0).join();
    if (!(more >= 1) || more % 1) continue;
    const spots = [0, 1, 2, 3].flatMap((q) => joinSpotsOn(built, [{ ...twin, at: turned(q) }]).map((o) => ({ ...o, at: landing(q, o.move, o.frame) })))
      .filter((o) => way(o.at) === way(twin.at) && Math.abs([0, 1, 2].reduce((sum, k) => sum + (o.at[k] - twin.at[k]) * twin.at[4 + 3 * k], 0)) < 0.1 && !o.holds.length);
    const most = Math.max(0, ...spots.map((o) => o.covers.length)), free = spots.filter((o) => o.covers.length === most);
    log(`${name(twin)}: ${more} more for each of ${copies}, ${free.length} place${free.length === 1 ? '' : 's'} beside it`);
    if (free.length === more) for (const o of free) use(left.find((p) => p.element === twin.element), o.at);
  }
  // Small round-ended pieces all around a ring fan out from its middle instead of standing square (step 163).
  for (const [, ring] of Map.groupBy(built, (p) => p.element)) {
    const part = ring[0].part, flat = shape(part).triangles.flatMap((t) => t.v);
    if (ring.length < 6 || flat.some((v) => Math.abs(v[0]) > 11 || Math.abs(v[2]) > 11) || ring.some((p) => p.at[7] < 0.999 || Math.abs(p.at[1] - ring[0].at[1]) > 1)) continue;
    const mid = [0, 2].map((k) => ring.reduce((sum, p) => sum + p.at[k], 0) / ring.length), far = ring.map((p) => Math.hypot(p.at[0] - mid[0], p.at[2] - mid[1]));
    if (Math.max(...far) - Math.min(...far) > 1 || far[0] < 15) continue;
    const { n } = ring.find((p) => p.shown)?.shown ?? {};
    if (n === undefined) continue;
    const fanned = (by) => built.map((p) => { if (!ring.includes(p)) return p; const a = Math.atan2(p.at[2] - mid[1], p.at[0] - mid[0]) + by * Math.PI / 180, c = Math.cos(a), t = Math.sin(a); return { ...p, at: [...p.at.slice(0, 3), c, 0, -t, 0, 1, 0, t, 0, c].map((v) => Math.round(v * 1e6) / 1e6 || 0) }; });
    const like = (model) => lay(pictures[n], model, camera, colours(), new Set()).score, ways = Array.from({ length: 24 }, (_, k) => ({ by: k * 15, model: fanned(k * 15) })).map((o) => ({ ...o, score: like(o.model) })).sort((x, y) => y.score - x.score), square = like(built);
    log(`${name(ring[0])}: ${ring.length} around a ring, fanned out at ${ways[0].by} degrees ${ways[0].score.toFixed(3)}, at ${ways[1].by} ${ways[1].score.toFixed(3)}, square ${square.toFixed(3)}`);
    if (ways[0].score > square + 0.005) built = ways[0].model;
  }
  return { built, left, camera, door: kept() }; // more pieces than the box shows can be loose, or the same assembly again
}
