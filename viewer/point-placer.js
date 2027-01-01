// Places the new pieces of a step by their connection points: a point of the piece is put on a free point of the model, which fixes where it stands and how it is turned.
// The page only has to tell which of those places it shows. No list of rules per kind of piece.
import { points, cornerPoints, placed, meets, connections } from './points.js';
import { shape, place, combine, inverse, project, turned, middle } from './ldraw-shape.js';
import { meet, moveConnector, about, EYE } from './public/hand-math.js';
import { overlap } from './overlaps.js';
import { redArrowsOn } from './page-arrows.js';
import { evidence, sketch, good, total, worthOfAll } from './page-match.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], spin = (m, v) => place([0, 0, 0, ...m.slice(3)], v), size = (v) => Math.hypot(...v);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const SQUARE = [];
for (const x of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) for (const y of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) if (!dot(x, y)) { const z = cross(x, y); SQUARE.push([0, 0, 0, ...[0, 1, 2].flatMap((k) => [x[k], y[k], z[k]])]); }
const ASIDE = 9, SHORT = 48; // pixels of the large page picture: how far beside the point it means an arrow may end, and how far before it
const turns = new Map(); // the 24 ways to stand square to a piece that is turned like this
const turnsFor = (host, own) => { const key = `${host.slice(3).map((v) => Math.round(v * 1e4))}/${own.slice(3).map((v) => Math.round(v * 1e4))}`; if (!turns.has(key)) { const h = [0, 0, 0, ...host.slice(3)], b = inverse([0, 0, 0, ...own.slice(3)]); turns.set(key, SQUARE.map((s) => combine(combine(h, s), b))); } return turns.get(key); };
const tidy = (m) => m.map((v, k) => { const r = k < 3 ? Math.round(v * 100) / 100 : Math.round(v * 1e5) / 1e5; return r || 0; });
export const poseKey = (m) => m.map((v, k) => Math.round(v * (k < 3 ? 2 : 50))).join();
const boxes = new Map(), boxOf = (part) => { if (!boxes.has(part)) { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const t of shape(part).triangles) for (const v of t.v) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], v[k]); b[k + 3] = Math.max(b[k + 3], v[k]); } boxes.set(part, b); } return boxes.get(part); };
const roomOf = (p) => { const b = boxOf(p.part), o = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const x of [0, 3]) for (const y of [1, 4]) for (const z of [2, 5]) place(p.at, [b[x], b[y], b[z]]).forEach((v, k) => { o[k] = Math.min(o[k], v); o[k + 3] = Math.max(o[k + 3], v); }); return o; };

// The turns that leave a part looking the same, as with a brick turned half round. Two places that differ only by one of them are one place.
const twins = new Map();
export function sameTurns(part) {
  if (!twins.has(part)) {
    const b = boxOf(part), mid = [0, 1, 2].map((k) => (b[k] + b[k + 3]) / 2), key = (v) => v.map((c) => Math.round(c * 2 + 0.013) || 0).join(), dots = [...new Map(shape(part).triangles.flatMap((t) => t.v).map((v) => [key(v), v])).values()], had = new Set(dots.flatMap((v) => [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => key(v.map((c, k) => c + 0.25 * [x, y, z][k])))))));
    twins.set(part, SQUARE.map((s) => tidy([...less(mid, spin(s, mid)), ...s.slice(3)])).filter((m) => dots.every((v) => had.has(key(place(m, v))))));
  }
  return twins.get(part);
}
const oneOf = (part, at) => { const l = sameTurns(part); if (l.length < 2) return at; let best = null, name = ''; for (const s of l) { const a = tidy(combine(at, s)), k = poseKey(a); if (!best || k < name) { best = a; name = k; } } return best; };
// The points of a model that nothing is on yet.
export function freePoints(model) {
  const used = new Set(connections(model).flatMap((c) => [`${c.a} ${c.aPoint}`, `${c.b} ${c.bPoint}`]));
  return model.flatMap((p, i) => placed(p).filter((c) => !used.has(`${i} ${c.name}`) || c.kind === 'clip' && false).map((c) => ({ ...c, i })));
}
// A bar can sit anywhere along a clip. Besides its end, the places count where the piece lies on the same grid of half studs as the piece that holds it.
const evenSlides = (peg, sign, to, own, host) => { const far = Math.min(peg.reach ?? 0, 80), first = dot(less(less(to.at, own), host), to.way), out = []; for (let by = ((-sign * first) % 10 + 10) % 10; by <= far + 0.5; by += 10) out.push(Math.round(by * 100) / 100); return out.slice(0, 9); };
// Every place where a point of the unit goes on a free point of the model.
export function places(free, unit, near = null) {
  const own = unit.length > 1 ? freePoints(unit) : points(unit[0].part).map((c) => ({ ...c, piece: { at: EYE }, i: 0 })), base = unit.length > 1 ? null : unit[0].at, found = new Map();
  const start = unit.length > 1 ? unit : [{ ...unit[0], at: EYE }];
  for (const t of free) {
    if (near && !near(t.at)) continue;
        for (const c of own) {
      // One round point alone leaves open how far the piece is turned about it.
      const lone = (c.lone ??= unit.length === 1 && sameTurns(unit[0].part).length < 4 && own.filter((o) => (o.group === c.group || c.group === 'tube' && o.group === 'recess' || c.group === 'recess' && o.group === 'tube') && dot(o.way, c.way) > 0.99).length === 1);
      const m = meet(c, t); if (!m) continue;
      const peg = m.find((q) => q.kind === 'peg'), mineIsPeg = peg && peg === m[0];
      const slides = peg?.reach !== undefined && Math.min(peg.reach, m.find((q) => q !== peg).reach ?? peg.reach) > 3 ? Array.from({ length: Math.min(9, Math.floor(Math.min(peg.reach, 80) / 10) + 1) }, (_, k) => 10 * k) : [0];
      for (const square of turnsFor(t.piece.at, c.piece.at)) {
        if (dot(spin(square, m[0].way), m[1].way) < 0.999) continue;
        for (const turn of lone ? [square, combine([0, 0, 0, ...about([0, 0, 0], m[1].way, 45).slice(3)], square)] : [square])
        for (const by of peg && slides.length + peg.reach > 1 ? [...new Set([...slides, ...evenSlides(peg, mineIsPeg ? 1 : -1, m[1], spin(turn, m[0].at), t.piece.at)])] : slides) {
          const to = m[1].at.map((v, k) => v + (peg ? (mineIsPeg ? 1 : -1) * by * m[1].way[k] : 0)), at = tidy([...less(to, spin(turn, m[0].at)), ...turn.slice(3)]), key = poseKey(at), had = found.get(key);
          if (had) { if (had.by.length < 40) had.by.push([c, t]); } else found.set(key, { at, by: [[c, t]] });
        }
      }
    }
  }
  if (unit.length > 1 || sameTurns(unit[0].part).length < 2) return { start, list: [...found.values()] };
  const one = new Map(); for (const c of found.values()) { const at = oneOf(unit[0].part, c.at), key = poseKey(at), had = one.get(key); if (had) had.by.push(...c.by); else one.set(key, { ...c, at }); }
  return { start, list: [...one.values()] };
}
export function placer({ page, camera, whole, big, built }, { log = () => {}, weights = null } = {}) {
  const e = evidence(page, 1), { w, h } = page, level = { ...camera, flat: 0 }, aimZ = camera.aim ? project(camera.aim, level)[2] : 0;
  const sprites = new Map(), kind = (u) => u.map((p) => [p.part, p.label, ...p.at].join()).join(';');
  function sprite(unit, name, at, cam, lev, slack) {
    const heart = place(at, unit[0].at.slice(0, 3)), zoom = Math.round(50 / (1 - (cam.flat ?? 0) * (project(heart, lev)[2] - aimZ))) / 50, key = `${name}/${at.slice(3).map((v) => Math.round(v * 100))}/${zoom}/${slack}`;
    if (sprites.has(key)) return sprites.get(key);
    const near = { ...lev, scale: cam.scale * zoom }, pieces = unit.map((p) => ({ ...p, at: combine([0, 0, 0, ...at.slice(3)], p.at) })), centre = pieces[0].at.slice(0, 3);
    const reach = Math.ceil(Math.max(...pieces.flatMap((p) => shape(p.part).triangles.flatMap((t) => t.v.map((v) => size(place(p.at, v)))))) * near.scale) + 4, n = 2 * reach, { labels, depth } = sketch(pieces, { ...near, x: reach, y: reach }, n, n, slack), own = {};
    let count = 0; for (let i = 0; i < labels.length; i++) if (labels[i]) count++;
    Object.assign(own, { length: count, x: new Int16Array(count), y: new Int16Array(count), v: new Uint16Array(count), d: new Float32Array(count) });
    for (let i = 0, k = 0; i < labels.length; i++) if (labels[i]) { own.x[k] = i % n - reach; own.y[k] = Math.floor(i / n) - reach; own.v[k] = labels[i]; own.d[k++] = depth[i]; }
    const s = { own, centre, scale: near.scale, from: project(centre, near) }; sprites.set(key, s); return s;
  }
  const spotOf = (s, move, cam) => { const [x, y, z] = project(s.centre.map((v, k) => v + move[k]), cam), [x0, y0, z0] = s.from; return [Math.round(cam.x + x * cam.scale - x0 * s.scale), Math.round(cam.y + y * cam.scale - y0 * s.scale), z - z0]; };
  const gain = (s, [ox, oy, z], state, every, ev = e, W = w, H = h) => {
    let sum = 0, seen = 0;
    const o = s.own, all = o.length; for (let n = 0; n < all; n += every) { const v = o.v[n], d = o.d[n], X = ox + o.x[n], Y = oy + o.y[n]; if (X < 0 || Y < 0 || X >= W || Y >= H) { sum -= ev.cut && Y >= H ? 0 : 2; continue; } const i = Y * W + X; if (d + z <= state.depth[i] + 0.05) continue; seen++; sum += good(ev, v, i) - state.worth[i]; }
    return { gain: sum * every, seen: seen * every };
  };
  const first = sketch(built, camera, w, h, 1), start = () => ({ labels: first.labels.slice(), depth: first.depth.slice(), worth: worthOfAll(e, first.labels), model: built });
  const drawOn = (st, s, spot) => { const o = s.own; for (let n = 0; n < o.length; n++) { const v = o.v[n], d = o.d[n], X = spot[0] + o.x[n], Y = spot[1] + o.y[n], i = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && d + spot[2] > st.depth[i] + 0.05) { st.depth[i] = d + spot[2]; st.labels[i] = v; st.worth[i] = good(e, v, i); } } };
  // How far two pieces go into each other depends only on how they stand to each other.
  const intos = new Map(), into = (p, q) => { const key = `${p.part}/${q.part}/${combine(inverse(q.at), p.at).map((v) => Math.round(v * 1000))}`; if (!intos.has(key)) intos.set(key, overlap(p, q, 1)); return intos.get(key); };
  const clashes = (pieces, model, but) => pieces.some((p) => { const a = roomOf(p); return model.some((q, i) => { const b = q.room ??= roomOf(q); if (a.every((v, k) => Math.abs(v - b[k]) < 1.5) && p.part === q.part) return true; if (![0, 1, 2].every((k) => a[k] < b[k + 3] - 1 && b[k] < a[k + 3] - 1)) return false; const skew = [3, 5].map((k) => p.at[k] * q.at[3] + p.at[k + 3] * q.at[6] + p.at[k + 6] * q.at[9]).every((v) => Math.abs(v) > 0.1 && Math.abs(v) < 0.99), o = into(p, q); return o.depth > (skew && !but.has(i) ? 1.1 : but.has(i) ? 3.4 : o.count < 60 && !skew ? 2.1 : 1.9) && o.count > 3; }); });
  const boundsOf = { cache: new Map() };
  // The best places of one unit on what is there now.
  function ways(st, unit, most = 6) {
    const free = (st.free ??= freePoints(st.model)), name = kind(unit), { start: base, list } = places(free, unit, (v) => { const [x, y] = project(v, camera), X = camera.x + x * camera.scale, Y = camera.y + y * camera.scale; return X > -40 && Y > -40 && X < w + 40 && Y < h + 40; });
    let l = list.map((c) => { const s = sprite(base, name, c.at, camera, level, 1), spot = spotOf(s, c.at.slice(0, 3), camera), g = gain(s, spot, st, 23); return { ...c, s, spot, ...g }; });
    for (const [n, every] of [[1500, 7], [250, 1]]) l = l.sort((a, b) => b.gain - a.gain).slice(0, n).map((c) => ({ ...c, ...gain(c.s, c.spot, st, every) }));
    const out = [];
    for (const c of l.sort((a, b) => b.gain - a.gain)) { if (out.length >= most) break; const pieces = base.map((p) => ({ ...p, at: tidy(combine(c.at, p.at)) })); if (clashes(pieces, st.model, new Set(c.by.map(([, t]) => t.i)))) continue; out.push({ ...c, pieces, tried: list.length }); }
    return out;
  }
  // What tells the places of a unit apart, measured on the large picture.
  const E1 = whole && evidence(whole, 2), bigLevel = { ...big, flat: 0 }, seenBig = () => { if (!boundsOf.big) { boundsOf.big = sketch(built, big, whole.w, whole.h, 2); boundsOf.big.worth = worthOfAll(E1, boundsOf.big.labels); } return boundsOf.big; };
  function offered(st, unit) { const free = (st.free ??= freePoints(st.model)), { start: base, list } = places(free, unit); return list.map((c) => ({ ...c, start: base })); }
  function measure(st, unit, most) {
    const name = kind(unit), free = (st.free ??= freePoints(st.model)), { start: base, list } = places(free, unit, (v) => { const [x, y] = project(v, camera), X = camera.x + x * camera.scale, Y = camera.y + y * camera.scale; return X > -40 && Y > -40 && X < w + 40 && Y < h + 40; });
    let l = list.map((c) => { const s = sprite(base, name, c.at, camera, level, 1), spot = spotOf(s, c.at.slice(0, 3), camera); return { ...c, s, spot, start: base, ...rough(s, spot, st, 11) }; }).filter((c) => c.seen > 0.12 * c.s.own.length);
    const by = (f, n) => [...l].sort((a, b) => f(b) - f(a)).slice(0, n); l = [...new Set([...by((c) => c.gain, most), ...by((c) => c.part, most)])].map((c) => ({ ...c, ...rough(c.s, c.spot, st, 1) }));
    l = [...new Set([...by((c) => c.gain, most / 4), ...by((c) => c.part, most / 2)])];
    const was = seenBig();
    return l.map((c) => ({ ...c })).map((c) => Object.assign(c, { m: { gain: c.gain, part: c.part, ...lines(base, name, c, was) } }));
  }
  function rough(s, [ox, oy, z], state, every) { let sum = 0, seen = 0, ok = 0, most = 0; const o = s.own, all = o.length, depth = state.depth, worth = state.worth; for (let n = 0; n < all; n += every) { const X = ox + o.x[n], Y = oy + o.y[n]; if (X < 0 || Y < 0 || X >= w || Y >= h) { sum -= 2; most += 1; seen++; ok -= 1; continue; } const i = Y * w + X; if (o.d[n] + z <= depth[i] + 0.05) continue; const g = good(e, o.v[n], i); seen++; sum += g - worth[i]; ok += g; most += Math.abs(g); } return { gain: sum * every, seen: seen * every, part: ok / Math.max(1, most) }; }
  // A unit drawn exactly as the booklet's camera sees it there: [x, y, what, how near] for each pixel.
  function exact(base, at) {
    const pieces = base.map((p) => ({ ...p, at: combine(at, p.at) })), b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of pieces) for (const t of shape(p.part).triangles) for (const v of t.v) { const [x, y] = project(place(p.at, v), big), X = big.x + x * big.scale, Y = big.y + y * big.scale; b[0] = Math.min(b[0], X); b[1] = Math.min(b[1], Y); b[2] = Math.max(b[2], X); b[3] = Math.max(b[3], Y); }
    const x0 = Math.floor(b[0]) - 4, y0 = Math.floor(b[1]) - 4, n = Math.ceil(b[2]) + 4 - x0, m = Math.ceil(b[3]) + 4 - y0, { labels, depth } = sketch(pieces, { ...big, x: big.x - x0, y: big.y - y0 }, n, m, 2); let count = 0; for (let i = 0; i < labels.length; i++) if (labels[i]) count++;
    const own = { length: count, X: new Int32Array(count), Y: new Int32Array(count), v: new Uint16Array(count), d: new Float32Array(count) };
    for (let i = 0, k = 0; i < labels.length; i++) if (labels[i]) { own.X[k] = i % n + x0; own.Y[k] = Math.floor(i / n) + y0; own.v[k] = labels[i]; own.d[k++] = depth[i]; }
    return { own, box: [x0, y0, x0 + n, y0 + m] };
  }
  // Lines found, faces of the right color, and whether the lines fit best right here or a little beside this place.
  function lines(base, name, c, was, by = 9) {
    const s = exact(base, c.at), z = 0, W = whole.w, H = whole.h, L = [], F = []; let sum = 0, ok = 0, most = 0;
    c.own = s.own; c.box = s.box; for (let k = 0; k < s.own.length; k++) { const X = s.own.X[k], Y = s.own.Y[k], v = s.own.v[k], d = s.own.d[k]; if (X < by || Y < by || X >= W - by || Y >= H - by) continue; const i = Y * W + X; if (d + z <= was.depth[i] + 0.05) continue; if (v === 65531 || v === 65528) L.push([i, v]); else F.push([i, v]); if (d + z > was.depth[i] + 0.05) { const g = good(E1, v, i); sum += g - was.worth[i]; ok += g; most += Math.abs(g); } }
    const jump = Math.max(1, Math.floor(L.length / 700)), hit = (o, k = jump) => { let n = 0, m = 0; for (let j = 0; j < L.length; j += k) { const [i, v] = L[j]; m++; if (v === 65531 ? E1.near[i + o] : E1.pale[i + o]) n++; } return n / Math.max(1, m); };
    let line = hit(0), best = line, off = 0, fresh = 0, news = 0, right = 0, bare = 0, faces = 0;
    for (let y = -by; y <= by; y += 3) for (let x = -by; x <= by; x += 3) { const n = hit(y * W + x); if (n > best + 0.005) { best = n; off = Math.hypot(x, y); } }
    for (const [i, v] of L) if (was.labels[i] !== 65531 && was.labels[i] !== 65530) { news++; if (v === 65531 ? E1.near[i] : E1.pale[i]) fresh++; }
    for (const [i, v] of F) { const a = whole.labels[i]; if (a === 65534 || a === 65533 || v >= 65529 && v !== 65535) continue; faces++; if (a === v) right++; if (!a) bare++; }
    return { big: sum, share: ok / Math.max(1, most), size: s.own.length, lines: L.length, line, best, off, fresh: fresh / Math.max(1, news), news, face: right / Math.max(1, faces), bare: bare / Math.max(1, faces), faces };
  }
  // Pieces drawn apart: an arrow ends at the point where the piece goes on, and the piece hovers the other way. So the page is compared with the piece drawn there.
  const arrows = whole ? redArrowsOn(whole, big).filter((a) => a.units > 27) : [];
  const onPage = (v) => { const [x, y] = project(v, big); return [big.x + x * big.scale, big.y + y * big.scale]; };
  // How far an arrow ends from a point: beside it, and before it.
  const from = (a, v) => { const [x, y] = onPage(v), dx = x - a.tip[0], dy = y - a.tip[1], n = Math.hypot(a.tip[0] - a.tail[0], a.tip[1] - a.tail[1]), ux = (a.tip[0] - a.tail[0]) / n, uy = (a.tip[1] - a.tail[1]) / n, before = dx * ux + dy * uy, aside = Math.abs(dy * ux - dx * uy); return aside < ASIDE && before > -8 && before < SHORT ? aside + 0.3 * Math.abs(before - 14) : null; };
  function hovering(st, unit, most = 24) {
    if (!arrows.length) return [];
    const name = kind(unit), free = (st.free ??= freePoints(st.model)), ends = (v) => arrows.filter((a) => from(a, v) !== null);
    const { start: base, list } = places(free, unit, (v) => ends(v).length > 0), out = [];
    for (const c of list) {
      const hit = new Map(); let off = 0;
      for (const [, p] of c.by) for (const a of ends(p.at)) { const d = from(a, p.at); if (!hit.has(a) || hit.get(a) > d) hit.set(a, d); }
      for (const way of new Set([...hit.keys()].map((a) => a.way))) {
        const mine = [...hit].filter(([a]) => a.way === way), long = Math.max(...mine.map(([a]) => a.units)); off = mine.reduce((s, [, d]) => s + d, 0) / mine.length;
        let best = null;
        const look = (far, every) => { const s = sprite(base, name, c.at, camera, level, 1), at = c.at.slice(0, 3).map((v, k) => v - far * way[k]), g = rough(s, spotOf(s, at, camera), st, every); if (!best || g.gain > best.gain) best = { ...g, far, size: s.own.length }; };
        for (let far = long - 12; far <= long + 90; far += 3) look(far, 5);
        const f = best.far; best = null; for (let far = f - 3; far <= f + 3; far++) look(far, 1);
        out.push({ ...c, start: base, way, lift: best.far, ends: mine.length, off, gain: best.gain, part: best.part });
      }
    }
    return out.filter((c) => c.part > 0.3).sort((a, b) => b.gain - a.gain).slice(0, most).map((c) => { const seen = exact(base, [...c.at.slice(0, 3).map((v, k) => v - c.lift * c.way[k]), ...c.at.slice(3)]); let sum = 0; const was = seenBig(), o = seen.own; for (let k = 0; k < o.length; k++) { const X = o.X[k], Y = o.Y[k]; if (X < 0 || Y < 0 || X >= whole.w || Y >= whole.h) continue; const i = Y * whole.w + X; if (o.d[k] > was.depth[i] + 0.05) sum += good(E1, o.v[k], i) - was.worth[i]; } return { ...c, ...seen, m: { big: sum - 30 * c.off + 400 * (c.ends - 1) } }; });
  }
  const put = (st, c) => { drawOn(st, c.s, c.spot); st.model = [...st.model, ...c.pieces]; st.free = null; return st; };
  function solve(units) {
    const names = units.map(kind), left = units.map((_, i) => i), done = new Map(); let st = start();
    // The clearest piece goes first.
    while (left.length) {
      const seen = new Map(), all = left.map((u) => { if (!seen.has(names[u])) seen.set(names[u], ways(st, units[u])); return { u, l: seen.get(names[u]) }; }).filter((o) => o.l.length);
      if (!all.length) return null;
      const clear = ({ l: [a] }) => a.gain / Math.max(60, a.s.own.length), top = all.sort((a, b) => clear(b) - clear(a))[0];
      done.set(top.u, top.l[0]); put(st, top.l[0]); left.splice(left.indexOf(top.u), 1);
      log(`  ${units[top.u].map((p) => p.part).join('+')} ${clear(top).toFixed(2)}, ${top.l[0].by.map(([c, t]) => `${c.name} to ${t.piece.part} (${t.i}) ${t.name}`).slice(0, 2).join(', ')}, next best ${top.l[1] ? Math.round(top.l[0].gain - top.l[1].gain) + ' less' : 'none'}`);
    }
    // Each one is looked for again with all others there. What stands on it has to have something else to stand on.
    const worth = () => { let s = 0; for (let i = 0; i < st.worth.length; i++) s += st.worth[i]; return s; };
    const build = (map) => { const s = start(); for (const c of map.values()) put(s, c); return s; }, hangs = (map) => { const model = [...built, ...[...map.values()].flatMap((c) => c.pieces)], c = connections(model, (i) => i >= built.length), near = new Set(built.map((_, i) => i)); let owner = []; [...map.values()].forEach((x, k) => x.pieces.forEach(() => owner.push(k)));
      const joined = new Set(); for (let grew = true; grew;) { grew = false; for (const { a, b } of c) for (const [x, y] of [[a, b], [b, a]]) { const kx = x < built.length ? -1 : owner[x - built.length], ky = y < built.length ? -1 : owner[y - built.length]; if ((kx < 0 || joined.has(kx)) && ky >= 0 && !joined.has(ky)) { joined.add(ky); grew = true; } } } return joined.size === map.size; };
    let sum = worth();
    for (let pass = 0; pass < 3; pass++) {
      let better = false;
      for (const u of [...done.keys()]) {
        const rest = new Map([...done].filter(([k]) => k !== u)), s = build(rest);
        for (const c of ways(s, units[u], 3)) {
          if (poseKey(c.at) === poseKey(done.get(u).at)) break;
          const next = new Map([...rest, [u, c]]); if (!hangs(next)) continue;
          const t = build(next); let n = 0; for (let i = 0; i < t.worth.length; i++) n += t.worth[i];
          if (n > sum + 5) { done.clear(); for (const [k, v] of next) done.set(k, v); st = t; log(`  ${units[u].map((p) => p.part).join('+')} fits ${Math.round(n - sum)} better elsewhere`); sum = n; better = true; break; }
        }
      }
      if (!better) break;
    }
    return { pieces: [...done.values()].flatMap((c) => c.pieces), done, sum, st, build, hangs };
  }
  // All pieces together. Each unit has its places on what was built, looked at once; a place that another new piece touches is looked at again.
  // The few best ways so far are kept, as the clearest piece is not always the right one to start with.
  const learned = (m) => { if (!weights) return m.big; const x = [m.gain / Math.max(60, m.size / 4), m.part, m.line, m.off / 6, m.fresh, m.face, m.bare, Math.min(1, (m.faces + m.lines) / m.size), Math.min(1, m.news / Math.max(1, m.lines)), m.best, m.big / Math.max(240, m.size / 4), m.share]; return x.reduce((a, v, k) => a + (v - weights.m[k]) / weights.sd[k] * weights.w[k], 0); };
  function together(units, { wide = 5, keep = 24, finish = 12 } = {}) {
    const W = whole.w, H = whole.h, was = seenBig(), names = units.map(kind), base = new Map(), st0 = start(), clear0 = new Map();
    const ready = (c, unit) => { if (!c.own) Object.assign(c, exact(c.start, c.at)); c.pieces ??= c.start.map((p) => ({ ...p, at: tidy(combine(c.at, p.at)) })); return c; };
    const pick = (l) => [...new Set([...[...l].sort((a, b) => learned(b.m) - learned(a.m)).slice(0, keep), ...[...l].sort((a, b) => b.m.big - a.m.big).slice(0, keep)])];
    const fits = (c) => (c.free0 ??= !clashes(c.pieces, built, new Set(c.by.map(([, t]) => t.i))));
    units.forEach((u, i) => { if (!base.has(names[i])) base.set(names[i], [...hovering(st0, u).map((c) => ready(c)).filter(fits), ...pick(measure(st0, u, 200)).map((c) => ready(c)).filter(fits)]); });
    const value = (scene, c) => { const on = scene.list.filter((p) => over(p.box, c.box)).map((p) => (p.id ??= ++count)).sort((a, b) => a - b).join(), had = (c.worths ??= new Map()); if (!had.has(on)) had.set(on, valueNow(on ? scene.at : was, c)); return had.get(on); };
    let count = 0; const valueNow = (scene, c) => { let n = 0; const o = c.own; for (let k = 0; k < o.length; k++) { const X = o.X[k], Y = o.Y[k], v = o.v[k], d = o.d[k]; if (X < 0 || Y < 0 || X >= W || Y >= H) { n -= whole.cut && Y >= H ? 0 : 2; continue; } const i = Y * W + X; if (d <= scene.depth[i] + 0.05) continue; n += good(E1, v, i) - good(E1, scene.labels[i], i); } return n; };
    const drawn = (list) => { let s = null; return { list, get at() { return (s ??= drawNow(list)); } }; };
    const drawNow = (list) => { if (!list.length) return was; const s = { labels: was.labels.slice(), depth: was.depth.slice() }; for (const { own: o } of list) for (let k = 0; k < o.length; k++) { const X = o.X[k], Y = o.Y[k], v = o.v[k], d = o.d[k]; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const i = Y * W + X; if (d > s.depth[i] + 0.05) { s.depth[i] = d; s.labels[i] = v; } } return s; };
    const over = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3], hosted = new Map();
    // The places of a unit on the new pieces of a state.
    const more = (name, unit, c) => { const key = `${name}@${poseKey(c.at)}@${kind(c.pieces)}`; if (!hosted.has(key)) { const { start: s, list } = places(freePoints(c.pieces), unit); let l = list.map((o) => ({ ...o, start: s, onNew: true })).map((o) => { const sp = sprite(s, name, o.at, camera, level, 1), g = rough(sp, spotOf(sp, o.at.slice(0, 3), camera), st0, 7); return { ...o, g: g.gain }; }).sort((a, b) => b.g - a.g).slice(0, 40).map((o) => ready(o)); hosted.set(key, [...hovering({ ...st0, model: c.pieces, free: null }, unit, 12).map((o) => ready({ ...o, onNew: true })), ...l].filter((o) => (o.free0 ??= !clashes(o.pieces, built, new Set())))); } return hosted.get(key); };
    const waysIn = (state, u, scene) => { const seen = new Set(), l = []; for (const c of [...base.get(names[u]), ...state.list.flatMap((p) => more(names[u], units[u], p.c))]) { const key = `${poseKey(c.at)}${c.lift ? '^' : ''}`; if (seen.has(key)) continue; seen.add(key); if (!state.list.some((p) => over(p.c.box, c.box))) { l.push({ c, n: value({ list: [] }, c) }); } else l.push({ c, n: value(scene, c) }); } return l.sort((a, b) => b.n - a.n); };
    const pair = new Map(), free = (state, c) => !state.list.some((p) => { const [x, y] = [c, p.c].map((o) => (o.id ??= ++count)).sort((a, b) => a - b), key = `${x} ${y}`; if (!pair.has(key)) pair.set(key, clashes(c.pieces, p.c.pieces.map((q) => ({ ...q })), new Set(p.c.pieces.map((_, i) => i)))); return pair.get(key); });
    const id = (list) => list.map((p) => p.c.pieces.map((q) => `${q.part}${q.label}${poseKey(q.at)}`).sort().join()).sort().join('|');
    let states = [{ list: [], sum: 0 }];
    for (let round = 0; round < units.length; round++) {
      const next = [];
      for (const state of states) {
        const scene = drawn(state.list.map((p) => p.c)), done = new Set();
        units.forEach((_, u) => { if (state.list.some((p) => p.u === u) || done.has(names[u])) return; done.add(names[u]); let n = 0; for (const w of waysIn(state, u, scene)) { if (n >= (units.length > 1 ? 6 : 24)) break; if (!free(state, w.c)) continue; n++; next.push({ list: [...state.list, { u, c: w.c }], sum: state.sum + w.n, own: w.c.own.length }); } });
      }
      const ids = new Set(); const last = round === units.length - 1;
      states = next.sort((a, b) => b.sum - a.sum).filter((s) => { const k = id(s.list); return !ids.has(k) && ids.add(k); }).slice(0, last ? finish : wide * (units.length > 4 ? 2 : 1));
      if (!states.length) return null;
      log(`  round ${round + 1}: ${states.length} ways, best ${Math.round(states[0].sum)}`);
    }
    const hangs = (list) => { const model = [...built, ...list.flatMap((p) => p.c.pieces)], owner = list.flatMap((p, k) => p.c.pieces.map(() => k)), c = connections(model, (i) => i >= built.length), on = new Set(); for (let grew = true; grew;) { grew = false; for (const { a, b } of c) for (const [x, y] of [[a, b], [b, a]]) { const kx = x < built.length ? -1 : owner[x - built.length], ky = y < built.length ? -1 : owner[y - built.length]; if ((kx < 0 || on.has(kx)) && ky >= 0 && !on.has(ky)) { on.add(ky); grew = true; } } } return on.size === list.length; };
    const sumOf = (list) => { let sum = 0; const at = []; for (const p of list) { const sc = drawn(at); sum += value(sc, p.c); at.push(p.c); } return sum; };
    // Take one off and look for it again, and two at once when two touch each other on the page.
    const better = (s) => { for (let pass = 0; pass < 4; pass++) { let changed = false;
      for (let k = 0; k < s.list.length; k++) { const rest = s.list.filter((_, i) => i !== k), state = { list: rest }, scene = drawn(rest.map((p) => p.c)), now = value(scene, s.list[k].c); for (const w of waysIn(state, s.list[k].u, scene)) { if (w.n <= now + 20) break; if (!free(state, w.c)) continue; const list = [...rest, { u: s.list[k].u, c: w.c }]; if (!hangs(list)) continue; s = { list, sum: s.sum + w.n - now }; changed = true; break; } }
      if (!changed && s.list.length < 12) for (let i = 0; i < s.list.length && !changed; i++) for (let j = 0; j < s.list.length && !changed; j++) { if (i === j || !over(s.list[i].c.box, s.list[j].c.box)) continue; const rest = s.list.filter((_, k) => k !== i && k !== j), state = { list: rest }, scene = drawn(rest.map((p) => p.c)), first = waysIn(state, s.list[i].u, scene).slice(0, 8), before = value(scene, s.list[i].c) + value(drawn([...rest, s.list[i]].map((p) => p.c)), s.list[j].c);
        for (const a of first) { if (!free(state, a.c)) continue; const one = { list: [...rest, { u: s.list[i].u, c: a.c }] }, sc = drawn(one.list.map((p) => p.c)), b = waysIn(one, s.list[j].u, sc).slice(0, 6).find((x) => free(one, x.c)); if (!b || a.n + b.n <= before + 20) continue; const list = [...one.list, { u: s.list[j].u, c: b.c }]; if (!hangs(list)) continue; s = { list, sum: s.sum + a.n + b.n - before }; changed = true; break; } }
      if (!changed) break; } return s; };
    const top = states.slice(0, 3).map(better), ids = new Set(), all = [...top, ...states].sort((a, b) => b.sum - a.sum).filter((s) => { const k = id(s.list); return !ids.has(k) && ids.add(k); }).filter((s, i) => i > 5 || hangs(s.list));
    // Where else one of the pieces could go with all others where they are, best first, and only places that keep the model in one piece.
    const options = (k, most = 40, now = all[0].list) => { const s = { list: now }, rest = s.list.filter((_, i) => i !== k), state = { list: rest }, out = []; for (const w of waysIn(state, s.list[k].u, drawn(rest.map((p) => p.c)))) { if (out.length >= most) break; if (free(state, w.c) && hangs([...rest, { u: s.list[k].u, c: w.c }])) out.push({ c: w.c, pieces: w.c.pieces, n: w.n, box: w.c.box }); } return out; };
    return { pieces: all[0].list.flatMap((p) => p.c.pieces), sum: all[0].sum, all, options };
  }
  // How well the page is explained with these pieces on the model.
  const judge = (list) => { const s = sketch([...built, ...list], big, whole.w, whole.h, 2); return total(E1, s.labels) - total(E1, seenBig().labels); };
  return { judge, together, hovering, arrows, onPage, measure, offered, ways, solve, start, put, sum: (st) => { let s = 0; for (const v of st.worth) s += v; return s; } };
}
