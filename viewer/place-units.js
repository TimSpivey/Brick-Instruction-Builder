// Places the loose pieces (or boxed assemblies) of one step on what is already built, in whatever order they join.
// What is built is drawn once, and every new piece once per quarter turn. Trying a spot then only means sliding the
// piece's drawing over the page and seeing which pixels get better, which hides nothing wrongly because both
// drawings remember how far away each pixel is.
import { shape, place, combine, turned, inverse, layer, project, DARK } from './ldraw-shape.js';
import { RED, UNSURE } from './page-labels.js';
import { body, joinSpotsOn } from './joints.js';

const grow = (m, w, by) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (v || m[i - 1] || m[i + 1] || m[i - w] || m[i + w] ? 1 : 0)); return m; };
const thin = (m, w, by) => { for (let n = 0; n < by; n++) m = m.map((v, i) => (v && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] ? 1 : 0)); return m; };
const KEEP = 5; // ways to go on with after each piece
// Where a unit lands. `frame` is the tilted piece it sits on, if any.
export const landing = (q, move, frame) => (frame ? combine(frame, turned(q, move)) : turned(q, move));
export const moved = (unit, q, move, frame) => unit.map((p) => ({ ...p, at: combine(landing(q, move, frame), p.at) }));

// units: lists of pieces ({part, at, label}) that move together. `line` is how thick the red line is in pixels.
export function placeUnits({ target, camera, built, units, line, many = false }) {
  const { w, h } = target, dots = [];
  target.labels.forEach((v, i) => { if (v === RED) dots.push([i % w, Math.floor(i / w)]); });
  const level = { ...camera, flat: 0 }, aim = camera.aim ? project(camera.aim, level)[2] : 0;
  const kindOf = (u) => u.map((p) => [p.part, p.label, ...p.at].join()).join(';');
  const sprites = new Map();
  // With perspective a piece is drawn larger the nearer it is, so there is one drawing for every 2% of size.
  function sprite(unit, q, move, frame) {
    const tilt = frame && [0, 0, 0, ...frame.slice(3)], heart = place(landing(q, move, tilt), unit[0].at.slice(0, 3)), size1 = Math.round(50 / (1 - (camera.flat ?? 0) * (project(heart, level)[2] - aim))) / 50;
    const key = `${kindOf(unit)}/${q}/${size1}/${tilt ?? ''}`, near = { ...level, scale: camera.scale * size1 };
    if (sprites.has(key)) return sprites.get(key);
    const pieces = moved(unit, q, [0, 0, 0], tilt), middle = place(pieces[0].at, [0, 0, 0]);
    const reach = Math.ceil(Math.max(...pieces.flatMap((p) => shape(p.part).triangles.flatMap((t) => t.v.map((v) => Math.hypot(...place(p.at, v)))))) * camera.scale) + 12, size = 2 * reach;
    const { labels, depth } = layer(pieces, { ...near, x: reach, y: reach }, size, size), own = [];
    labels.forEach((v, i) => { if (v) own.push([i % size - reach, Math.floor(i / size) - reach, v === DARK ? DARK : pieces[v - 1].label, depth[i]]); });
    // The red line is printed just outside the piece.
    const solid = labels.map((v) => (v ? 1 : 0)), inner = thin(solid, size, 3), band = (out) => grow(solid, size, out).map((v, i) => (v && !inner[i] ? 1 : 0));
    const s = { own, middle, scale: near.scale, from: project(middle, near), reach, size, near: band(line), wide: band(line + 2) };
    sprites.set(key, s);
    return s;
  }
  const area = units.reduce((sum, u) => sum + sprite(u, 0, camera.aim ?? [0, 0, 0]).own.length, 0);
  const at = (s, move) => {
    const [x, y, z] = project(s.middle.map((v, k) => v + move[k]), camera), [x0, y0, z0] = s.from;
    return [Math.round(camera.x + x * camera.scale - x0 * s.scale), Math.round(camera.y + y * camera.scale - y0 * s.scale), z - z0];
  };
  // How much of the red line lies along the edge of the pieces, on top of what others already explain.
  function follow(s, ox, oy, known) {
    let gain = 0, marks = [];
    dots.forEach(([x, y], n) => {
      const X = x - ox + s.reach, Y = y - oy + s.reach;
      if (X < 0 || Y < 0 || X >= s.size || Y >= s.size) return;
      const v = (s.near[Y * s.size + X] + s.wide[Y * s.size + X]) / 2;
      if (v > known[n]) { gain += v - known[n]; marks.push([n, v]); }
    });
    return { gain, marks };
  }
  // Pixels that become right minus those that become wrong.
  function colours(s, ox, oy, z, state, every) {
    let gain = 0;
    for (let n = 0; n < s.own.length; n += every) {
      const [dx, dy, v, d] = s.own[n], X = ox + dx, Y = oy + dy;
      if (X < 0 || Y < 0 || X >= w || Y >= h) { gain--; continue; }
      const i = Y * w + X, a = target.labels[i];
      if (a === RED || a === UNSURE || d + z <= state.depth[i] + 0.05) continue;
      gain += (a === v ? 1 : 0) - (a === state.labels[i] ? 1 : 0);
    }
    return gain * every;
  }
  const worth = (gain, red) => gain / area + red / Math.max(1, dots.length);
  const base = layer(built, camera, w, h);
  base.labels = base.labels.map((v) => (v && v !== DARK ? built[v - 1].label : v));
  let states = [{ ...base, known: new Float32Array(dots.length), red: 0, gain: 0, placed: [], model: built, left: units.map((_, i) => i), rank: 0 }];
  let tried = 0;
  const studKey = (p) => {
    if (p.at[7] > 0.999) { const b = body(p.part, p.at); return `${p.label}|${b.top}|${b.bottom}|${b.studs.concat(b.cells).map((s) => s.map(Math.round).join()).sort().join(' ')}`; }
    const b = body(p.part, turned(0)); // tilted or on its side
    return `${p.label}|${b.bottom}|${b.studs.concat(b.cells).map((s) => place(p.at, s).map((v) => Math.round(v * 2) || 0).join()).sort().join(' ')}`;
  };
  for (let round = 0; round < units.length; round++) {
    const next = [], keep = many ? KEEP * (round === units.length - 1 ? 16 : 3) : KEEP; // a long list, for settle.js
    for (const state of states) {
      const kinds = new Set();
      for (const u of state.left) {
        const unit = units[u], kind = kindOf(unit);
        if (kinds.has(kind)) continue;
        kinds.add(kind);
        for (let q = 0; q < 4; q++) {
          for (const o of joinSpotsOn(state.model, moved(unit, q, [0, 0, 0]))) {
            const shift = o.frame ? place(o.frame, o.move) : o.move, s = sprite(unit, q, o.frame ? place(inverse([0, 0, 0, ...o.frame.slice(3)]), shift) : shift, o.frame), [ox, oy, z] = at(s, shift), f = follow(s, ox, oy, state.known), gain = state.gain + colours(s, ox, oy, z, state, 5);
            tried++;
            next.push({ from: state, u, q, o, s, ox, oy, z, f, rank: worth(gain, state.red + f.gain) });
          }
        }
      }
    }
    if (!next.length) return { list: [], tried };
    next.sort((a, b) => b.rank - a.rank);
    const seen = new Set(), kept = [];
    for (const n of next.slice(0, many ? 2000 : 400)) {
      const pieces = moved(units[n.u], n.q, n.o.move, n.o.frame), placed = [...n.from.placed, { unit: n.u, q: n.q, ...n.o, pieces }];
      // The same pieces in the same places, in another order or turned about a symmetric shape, is the same answer.
      const key = placed.flatMap((p) => p.pieces.map(studKey)).sort().join('\n');
      const twin = kept.find((k) => k.key === key);
      if (!twin && kept.length >= 4 * keep) break;
      const gain = n.from.gain + colours(n.s, n.ox, n.oy, n.z, n.from, 1), red = n.from.red + n.f.gain, state = { ...n, key, placed, gain, red, rank: worth(gain, red) };
      if (!twin) kept.push(state);
      else if (state.rank > twin.rank + 0.002) kept[kept.indexOf(twin)] = state;
    }
    kept.sort((a, b) => b.rank - a.rank);
    states = kept.slice(0, keep).map((n) => {
      const labels = n.from.labels.slice(), depth = n.from.depth.slice(), known = n.from.known.slice();
      for (const [m, v] of n.f.marks) known[m] = v;
      for (const [dx, dy, v, d] of n.s.own) {
        const X = n.ox + dx, Y = n.oy + dy, i = Y * w + X;
        if (X >= 0 && Y >= 0 && X < w && Y < h && d + n.z > depth[i] + 0.05) { depth[i] = d + n.z; labels[i] = v; }
      }
      return { key: n.key, labels, depth, known, red: n.red, gain: n.gain, rank: n.rank, placed: n.placed, left: n.from.left.filter((u) => u !== n.u), model: [...n.from.model, ...n.placed.at(-1).pieces] };
    });
  }
  let same = 0, all = 0;
  for (const s of states) {
    same = all = 0;
    s.labels.forEach((b, i) => { const a = target.labels[i]; if ((!a && !b) || a === RED || a === UNSURE) return; all++; if (a === b) same++; });
    s.colours = same / all; s.follows = dots.length ? s.red / dots.length : null;
    s.score = s.follows === null ? s.colours : (s.colours + s.follows) / 2;
  }
  // Where two answers draw something different, how often each one is right.
  const [best, rival] = states;
  if (rival) {
    let mine = 0, theirs = 0, differ = 0;
    best.labels.forEach((a, i) => { const b = rival.labels[i], t = target.labels[i]; if (a === b || t === RED || t === UNSURE) return; differ++; if (a === t) mine++; if (b === t) theirs++; });
    best.duel = { differ, mine: mine / Math.max(1, differ), theirs: theirs / Math.max(1, differ) };
  }
  return { list: states, tried };
}
