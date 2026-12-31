// Where pieces can join: studs of one piece in the underside of another. Only upright pieces, no drawing needed.
import { shape, place, layer, combine, inverse } from './ldraw-shape.js';
import { pin } from './pins.js';
import { ends } from './ends.js';
import { recesses } from './shadow.js';

export const near = (p, q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 1;
const known = new Map(), outlines = new Map();
// The stud-sized squares a part covers, seen from above: [x, underside, z, top]. Its underside is taken to hold a stud in each.
// The underside is not at the same height everywhere: a bracket or an arch reaches further down beside it.
function cells(part) {
  if (known.has(part)) return known.get(part);
  const { triangles, studs, bottom } = shape(part), box = [Infinity, Infinity, -Infinity, -Infinity];
  // A stud on the side does not count.
  for (const t of triangles) if (!t.stud) for (const [x, , z] of t.v) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z); }
  const reach = Math.ceil(Math.max(...box.map(Math.abs))) + 2, size = 2 * reach;
  const from = (up) => layer([{ part, at: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }], { around: 0, up, scale: 1, x: reach, y: reach }, size, size);
  const { labels: seen, depth: above } = from(90), { depth: below } = from(-90);
  outlines.set(part, { seen, size, reach });
  // Squares 20 apart. Where the outline is a little off, as on wedges, the studs say where they really are.
  const line = (from, to, k) => {
    const n = Math.max(1, Math.round((to - from) / 20)), even = (v) => Math.abs(v / 10 - Math.round(v / 10)) < 0.01;
    // Where a corner is cut away the part is a little short on that side, so the side that ends on a full stud says where the squares are.
    const whole = Math.abs(to - from - n * 20) > 0.5 && Math.abs(to - from - n * 20) < 5 && even(from) !== even(to), first = whole ? (even(from) ? from + 10 : to - n * 20 + 10) : (from + to) / 2 - (n - 1) * 10, off = studs.length ? ((first - studs[0][k]) % 20 + 30) % 20 - 10 : 0;
    return Array.from({ length: n }, (_, i) => Math.round(first - (Math.abs(off) < 5 ? off : 0) + i * 20));
  };
  const list = [];
  // The slots of a grille go right through it, so its squares are not full. Its edge has no gaps, and that lies on the studs' squares.
  const rows = [Math.round((box[2] - box[0]) / 20), Math.round((box[3] - box[1]) / 20)], open = !studs.length && bottom < 9 && rows.every((n, k) => n > 0 && Math.abs(box[k + 2] - box[k] - 20 * n) < 0.5) && (() => {
    let all = 0, on = 0;
    const look = (x, z) => { all++; if (seen[Math.round(reach - z) * size + Math.round(reach + x)]) on++; };
    for (let x = box[0] + 1.5; x < box[2] - 1; x++) { look(x, box[1] + 1.5); look(x, box[3] - 1.5); }
    for (let z = box[1] + 1.5; z < box[3] - 1; z++) { look(box[0] + 1.5, z); look(box[2] - 1.5, z); }
    return on > 0.6 * all;
  })();
  for (const x of line(box[0], box[2], 0)) for (const z of line(box[1], box[3], 2)) {
    let full = 0, high = Infinity, low = -Infinity, least = -Infinity;
    for (let i = -9; i < 9; i++) for (let j = -9; j < 9; j++) {
      const over = (reach - z + i) * size + reach + x + j, under = (reach + z + i) * size + reach + x + j;
      if (seen[over]) { full++; high = Math.min(high, -above[over]); least = Math.max(least, -above[over]); }
      low = Math.max(low, below[under]);
    }
    const stud = studs.find((s) => near(s, [x, 0, z]));
    // A stud that reaches in from beside, as on a jumper, is not the top of this square.
    const beside = studs.find((s) => Math.hypot(s[0] - x, s[2] - z) < 19 && Math.abs(high - s[1] + 4) < 1);
    if (beside) high = beside[1];
    // A clip beside a plate can hang a bit lower than the plate itself, which still rests on its own underside.
    const own = bottom > 8.4 && bottom < 10.1 && Math.abs(low - 8) < 0.1 ? 8 : bottom;
    if (full > (open ? 0.4 : 0.75) * 324 || stud) { const c = [x, low > bottom - 4 || !Number.isFinite(low) ? own : Math.round(low), z, stud ? stud[1] : Math.round(high), stud ? 0 : least - high]; c[7] = !open && full < 0.95 * 324; list.push(c); }
  }
  // Teeth just inside the rim of a crate go up into its lid as studs do, so the lid lies on the rim and not on the teeth.
  const rim = rimOf(box, (x, z) => { const i = (reach - z) * size + reach + x; return seen[i] ? -above[i] : null; });
  if (rim !== null && !studs.some((s) => Math.abs(s[1] - rim) < 1)) for (const c of list) if (Math.abs(c[3] - rim + 4) < 0.6) { c[3] = Math.round(rim); c[4] = 0; c[6] = true; }
  // How much the top and the underside slope within a square: curved pieces can lie closely on top of each other.
  for (const c of list) c[5] = Math.max(0, ...list.filter((o) => Math.hypot(o[0] - c[0], o[2] - c[2]) < 21).map((o) => Math.abs(o[1] - c[1])));
  for (const s of studs) if (!list.some((c) => near(c, s))) list.push([s[0], bottom, s[2], s[1]]);
  // A wheel with open spokes goes on a stud with the round tube at its middle (step 17 of booklet 2).
  if (!list.length && !studs.length && !shape(part).allStuds.length) {
    const points = triangles.flatMap((t) => t.v), low = points.filter((v) => v[1] > bottom - 0.5), foot = [0, 2].map((k) => low.reduce((m, v) => [Math.min(m[0], v[k]), Math.max(m[1], v[k])], [Infinity, -Infinity])), [x, z] = foot.map(([a, b]) => (a + b) / 2);
    if (foot.every(([a, b]) => b - a > 11 && b - a < 17) && low.every((v) => Math.hypot(v[0] - x, v[2] - z) > 5)) list.push([Math.round(x), bottom, Math.round(z), Math.round(Math.min(...points.map((v) => v[1])))]);
  }
  // A cup stands on one round foot, and its handle sticks out to the side: the foot goes over the stud.
  if (list.length === 1 && !studs.length) {
    const low = triangles.flatMap((t) => t.v).filter((v) => v[1] > bottom - 0.5), foot = [0, 2].map((k) => low.reduce((m, v) => [Math.min(m[0], v[k]), Math.max(m[1], v[k])], [Infinity, -Infinity]));
    const [x, z] = foot.map(([a, b]) => (a + b) / 2);
    if (foot.every(([a, b]) => b - a > 11 && b - a < 17) && Math.hypot(list[0][0] - x, list[0][2] - z) > 1) list[0] = [Math.round(x), list[0][1], Math.round(z), list[0][3]];
  }
  known.set(part, list);
  return list;
}
// The height of a part's rim, if it runs level all around the outline and teeth as high as studs stand inside it, a wall's thickness (4) in.
// Null for other parts. Only teeth with flat tops and gaps between them count: a full second step is not a set of teeth.
function rimOf([x0, z0, x1, z1], heightAt) {
  const ring = (inset) => {
    const [a, b, c, d] = [x0 + inset, z0 + inset, x1 - inset, z1 - inset].map(Math.round), out = [];
    for (let x = a; x <= c; x++) out.push(heightAt(x, b), heightAt(x, d));
    for (let z = b; z <= d; z++) out.push(heightAt(a, z), heightAt(c, z));
    return out;
  };
  if (x1 - x0 < 30 || z1 - z0 < 30) return null;
  const outer = ring(2), rim = outer[0];
  if (rim === null || !outer.every((h) => h !== null && Math.abs(h - rim) < 0.6)) return null;
  const inner = ring(5.5), teeth = inner.filter((h) => h !== null && Math.abs(h - rim + 4) < 0.6).length;
  return teeth > 0.15 * inner.length && teeth < 0.95 * inner.length ? rim : null;
}
// Where a part takes a stud. The connection library decides for the parts it knows: under a slope or an arch is no recess, and on some parts
// the recesses are not in the middle of the squares found here. "yes" says which cells do, "more" are the places that no cell has, and "moved" those of them
// that take the place of a cell beside them. When no cell is right, the library's places replace them all (the chest 30150). The builder uses only those: the round hole in 3176 is listed too, and led to a wrong place (step 145 of 6650710.pdf).
const takers = new Map();
function takes(part) {
  if (!takers.has(part)) {
    const list = cells(part), told = recesses(part), same = (c, o) => near(c, o) && Math.abs(c[1] - o[1]) < 1.5;
    const yes = list.map((c) => !told || !!c[6] || told.some((o) => same(c, o))), more = (told ?? []).filter((o) => !list.some((c) => same(c, o)) && !pins(part).some((c) => same(c, o)));
    takers.set(part, { yes, more, moved: more.filter((o) => !yes.some((v) => v) || list.some((c, i) => !yes[i] && Math.abs(c[1] - o[1]) < 1.5 && Math.hypot(c[0] - o[0], c[2] - o[2]) < 8)) });
  }
  return takers.get(part);
}
// Jumpers: a hollow stud also takes the pin or tube between the squares of the piece above. Rare, so only tried when asked for.
// 'tubes' also lets plain studs into the round tubes, which are only between four squares (the table of step 118).
let halves = false;
export const useHalves = (on) => { halves = on; };
const between = new Map();
function pins(part) {
  if (!between.has(part)) {
    const list = cells(part), has = (x, y, z) => list.some((c) => Math.abs(c[1] - y) < 1 && near(c, [x, 0, z])), out = [];
    for (const [x, y, z] of list) {
      const right = has(x + 20, y, z), down = has(x, y, z + 20);
      if (right && down && has(x + 20, y, z + 20)) out.push([x + 10, y, z + 10, true]);
      if (right && !has(x, y, z - 20) && !down && !has(x + 20, y, z - 20) && !has(x + 20, y, z + 20)) out.push([x + 10, y, z]);
      if (down && !has(x - 20, y, z) && !right && !has(x - 20, y, z + 20) && !has(x + 20, y, z + 20)) out.push([x, y, z + 10]);
    }
    between.set(part, out);
  }
  return between.get(part);
}
// The squares and the places between them where a stud can go in, for placing pieces by hand.
export const undersides = (part) => ({ cells: [...cells(part).filter((_, i) => takes(part).yes[i]), ...takes(part).more], between: pins(part) });
export function body(part, at) {
  const { studs, bottom } = shape(part);
  // A pipe takes a stud with an end that points down.
  if (ends(part).length) {
    const tall = shape(part).triangles.flatMap((t) => t.v.map((v) => place(at, v)[1])), top = Math.min(...tall), low = Math.max(...tall);
    return { studs: [], cells: ends(part).filter((e) => spin(at, e.out)[1] > 0.999).map((e) => [...place(at, e.at), top]), top, bottom: low };
  }
  // Tilted pieces, as on a hinge, neither join nor get in the way here.
  // Pins sit in holes, never on studs.
  // Only a stud of theirs that points up counts: the one on half a pin, or one on the side of a brick that lies down.
  if (at[7] < 0.999 || pin(part)) return { studs: shape(part).allStuds.filter((s) => spin(at, s.down)[1] > 0.999).map((s) => place(at, s.at)), cells: [], top: at[1], bottom: at[1] };
  const half = halves && { hollow: shape(part).allStuds.filter((s) => s.hollow && s.down[1] > 0.99).map((s) => place(at, s.at)), pins: pins(part).map((c) => place(at, c)), tubes: halves === 'tubes' ? pins(part).filter((c) => c[3]).map((c) => place(at, c)) : [] };
  // Turned to an angle on one stud, a piece takes up less of the squares it touches.
  const skew = Math.min(Math.abs(at[3]), Math.abs(at[5])) > 0.01;
  const own = cells(part).map((c) => [...place(at, c), at[1] + c[3], c[4] ?? 0, c[5] ?? 0, !!c[7]]), { yes, moved } = takes(part);
  return { ...half, part, at, skew, takes: [...own.filter((_, i) => yes[i]), ...moved.map((c) => place(at, c))], studs: [...studs, ...cells(part).filter((c) => c[6]).map((c) => [c[0], c[3], c[2]])].map((s) => place(at, s)), cells: own, top: at[1], bottom: at[1] + bottom };
}
// The same for a piece of the model, which is asked for over and over.
const bodyKept = new WeakMap(), bodyOf = (p) => { let k = bodyKept.get(p); if (k?.halves !== halves || k.at !== p.at) bodyKept.set(p, k = { halves, at: p.at, body: body(p.part, p.at) }); return k.body; };
// How far a body reaches, to leave out at once what is nowhere near.
const reachOf = (b) => { if (b.reach) return b.reach; const r = [Infinity, Infinity, -Infinity, -Infinity]; for (const list of [b.studs, b.cells, b.takes, b.hollow, b.pins, b.tubes]) if (list) for (const c of list) { if (c[0] < r[0]) r[0] = c[0]; if (c[2] < r[1]) r[1] = c[2]; if (c[0] > r[2]) r[2] = c[0]; if (c[2] > r[3]) r[3] = c[2]; } return (b.reach = r); };
const apartBy = (n, o, [x, , z]) => { const a = reachOf(n), b = reachOf(o); return a[0] + x > b[2] + 20 || a[2] + x < b[0] - 20 || a[1] + z > b[3] + 20 || a[3] + z < b[1] - 20; };
// Studs can point sideways, or any way on a tilted piece. Each such direction gets a frame of its own in which it is up,
// so whatever goes on those studs is placed there as usual. Frames come in the order of the pieces that need them.
const spin = (m, [x, y, z]) => [m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z, m[9] * x + m[10] * y + m[11] * z];
const known2 = new WeakMap(), square = (at) => at[7] > 0.999;
export function framesOf(model, base = null) {
  // A model that has grown since is looked at again.
  if (known2.get(model)?.size === model.length && known2.get(model).halves === halves) return known2.get(model).frames;
  const first = base && base !== model && base.length < model.length ? framesOf(base) : [], size = first.length || base && base.length < model.length ? base.length : 0, frames = first.map((f) => ({ at: f.at, first: f.bodies }));
  for (const { part, at } of size ? model.slice(size) : model) for (const s of shape(part).allStuds) {
    const down = spin(at, s.down);
    if (down[1] > 0.999 || frames.some((f) => down[0] * f.at[4] + down[1] * f.at[7] + down[2] * f.at[10] > 0.999)) continue;
    const side = [[1, 0, 0], [0, 0, 1], [0, 1, 0]].map((v) => spin(at, v)).find((v) => Math.abs(v[0] * down[0] + v[1] * down[1] + v[2] * down[2]) < 0.01);
    if (!side) continue;
    const third = [side[1] * down[2] - side[2] * down[1], side[2] * down[0] - side[0] * down[2], side[0] * down[1] - side[1] * down[0]];
    frames.push({ at: [...place(at, s.at), ...[0, 1, 2].flatMap((k) => [side[k], down[k], third[k]])] });
  }
  for (const f of frames) {
    const back = inverse(f.at);
    f.bodies = [...f.first ?? [], ...(f.first ? model.slice(size) : model).map((p) => {
      const at = combine(back, p.at), straight = at.map((v, k) => (k < 3 ? v : Math.round(v)));
      const studs = shape(p.part).allStuds.filter((s) => spin(at, s.down)[1] > 0.999).map((s) => place(at, s.at));
      return square(at) || ends(p.part).length ? { ...body(p.part, straight), studs } : { studs, cells: [], top: at[1], bottom: at[1] };
    })];
  }
  known2.set(model, { size: model.length, halves, frames });
  return frames;
}
// What is swung to an angle, as at a hinge, gets a frame for each angle too. A new piece on it takes the same angle, so it is exactly on its studs.
const slant = (at) => { const deg = Math.atan2(at[5], at[3]) * 180 / Math.PI; return ((deg % 90) + 90) % 90; };
const apart = (a, b) => Math.abs(((a - b + 135) % 90) - 45);
// A plant or another small piece can be turned freely on its one stud, and what goes on it need not follow. Only when something larger has the same angle is it part of what swung.
const small = (b) => b.studs.length < 2 && b.cells.length < 2;
const loose = (b, at, model) => b.skew && small(b) && !model.some((p) => square(p.at) && !pin(p.part) && apart(slant(p.at), slant(at)) < 0.3 && !small(body(p.part, p.at)));
const known3 = new WeakMap();
export function swungFrames(model, base = null) {
  if (known3.get(model)?.size === model.length && known3.get(model).halves === halves) return known3.get(model).frames;
  const first = base && base !== model && base.length < model.length ? swungFrames(base) : [], size = base && base.length < model.length ? base.length : 0, frames = first.map((f) => ({ at: f.at, first: f.bodies }));
  for (const { at, part } of size ? model.slice(size) : model) if (square(at) && !pin(part) && apart(slant(at), 0) > 0.6 && !small(body(part, at)) && !frames.some((f) => apart(slant(f.at), slant(at)) < 0.3)) frames.push({ at });
  for (const f of frames) {
    const back = inverse(f.at);
    f.bodies = [...f.first ?? [], ...(f.first ? model.slice(size) : model).map((p) => { const at = combine(back, p.at), round = at.map((v, k) => (k < 3 ? v : Math.round(v))); const b = body(p.part, square(at) && at.every((v, k) => k < 3 || Math.abs(v - round[k]) < 0.006) ? round : at); return { ...b, swung: b.skew }; })];
  }
  known3.set(model, { size: model.length, halves, frames });
  return frames;
}
// New pieces that are not straight on their studs: turned away from what they sit on, with a stud that is beside its place.
export function offStuds(model, fresh) {
  const own = fresh.map((p) => ({ p, b: body(p.part, p.at) })), rest = model.filter((p) => !fresh.includes(p)).map((p) => ({ p, b: body(p.part, p.at) })), out = [];
  for (const a of own) for (const o of rest) {
    const pairs = [[a.b.takes ?? a.b.cells, o.b.studs], [o.b.takes ?? o.b.cells, a.b.studs]].flatMap(([cells, studs]) => cells.flatMap((c) => studs.filter((s) => Math.abs(c[1] - s[1]) < 1).map((s) => Math.hypot(c[0] - s[0], c[2] - s[2])).filter((d) => d < 6)));
    const turn = apart(slant(a.p.at), slant(o.p.at));
    if (turn > 0.6 && pairs.length && !loose(a.b, a.p.at, model) && !loose(o.b, o.p.at, model) && Math.max(...pairs) > 0.3) out.push({ piece: a.p, on: o.p, turn, off: Math.max(...pairs) });
  }
  return out;
}
// `base`: { size, straight }, the straight spots on the first `size` pieces of the model, found before. Then only what the other pieces add or take away has to be looked at.
export function joinSpotsOn(model, unit, base = null) {
  const from = base?.model, fresh = unit.map((p) => body(p.part, p.at)), swung = fresh.every((f) => f.skew) ? [] : swungFrames(model, from), bodies = model.map((p) => { const b = bodyOf(p); return b.skew ? { ...b, swung: !loose(b, p.at, model) } : b; });
  const framed = (f) => { const had = f.first && base.framed.get(f.at); return (had ? moreSpots(f.bodies, fresh, { size: base.size, straight: had }, 100) : joinSpots(f.bodies, fresh, 100)).map((o) => (o.frame ? o : { ...o, frame: f.at })); };
  return [...(base ? moreSpots(bodies, fresh, base) : joinSpots(bodies, fresh)), ...swung.flatMap(framed), ...framesOf(model, from).flatMap(framed), ...sideSpots(model, unit)];
}
// Studs on the side of a new piece can go into the underside of a piece of the model that lies on its side (step 44 of 21319).
const openings = new WeakMap(), opensOf = (p) => { let k = openings.get(p); if (k?.at !== p.at) { const { yes, more } = pin(p.part) || ends(p.part).length ? { yes: [], more: [] } : takes(p.part); openings.set(p, k = { at: p.at, list: p.at[7] > 0.999 ? [] : [...cells(p.part).filter((_, i) => yes[i]), ...more].map((c) => place(p.at, c.slice(0, 3))), way: spin(p.at, [0, 1, 0]) }); } return k; };
const rooms = new Map(), roomOf = (p) => { const key = `${p.part} ${p.at.slice(3).map((v) => Math.round(v * 100))}`; if (!rooms.has(key)) { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const t of shape(p.part).triangles) if (!t.stud) for (const v of t.v) spin(p.at, v).forEach((c, k) => { lo[k] = Math.min(lo[k], c); hi[k] = Math.max(hi[k], c); }); rooms.set(key, [lo, hi]); } return rooms.get(key).map((b) => b.map((c, k) => c + p.at[k])); };
function sideSpots(model, unit) {
  const studs = unit.flatMap((p) => shape(p.part).allStuds.map((s) => ({ at: place(p.at, s.at), down: spin(p.at, s.down) }))).filter((s) => s.down[1] < 0.9), found = new Map();
  if (!studs.length) return [];
  model.forEach((p, i) => { const { list, way } = opensOf(p); if (!list.length) return; for (const s of studs) if (s.down[0] * way[0] + s.down[1] * way[1] + s.down[2] * way[2] > 0.999) for (const at of list) {
    const move = at.map((v, k) => Math.round((v - s.at[k]) * 100) / 100 || 0), key = move.map((v) => Math.round(v * 2)).join(), had = found.get(key);
    if (had) { if (!had.holds.some((h) => h.piece === i + 1 && Math.hypot(h.at[0] - at[0], h.at[1] - at[2]) < 1)) had.holds.push({ piece: i + 1, at: [at[0], at[2]] }); } else found.set(key, { level: 'by its side', move, y: move[1], covers: [], holds: [{ piece: i + 1, at: [at[0], at[2]] }] });
  } });
  const mine = unit.map(roomOf), size = ([lo, hi]) => lo.reduce((t, v, k) => t * (hi[k] - v), 1);
  return [...found.values()].filter(({ move }) => !model.some((p) => { const o = roomOf(p); return mine.some((m) => { const over = [0, 1, 2].map((k) => Math.min(m[1][k] + move[k], o[1][k]) - Math.max(m[0][k] + move[k], o[0][k])); return Math.min(...over) > 3 && over[0] * over[1] * over[2] > 0.25 * Math.min(size(m), size(o)); }); }));
}
// What `joinSpotsOn` found on the first pieces of a model, to go on from when more pieces are on it.
export function spotsToGoOn(model, unit) {
  const straight = [], framed = new Map([...swungFrames(model), ...framesOf(model)].map((f) => [f.at, []]));
  for (const o of joinSpotsOn(model, unit)) (o.frame ? framed.get(o.frame) : straight).push(o);
  return { size: model.length, model, straight, framed };
}
// Every move that joins the new bodies to the built ones without two pieces filling the same space.
// Moves are whole units, or as fine as `per` says.
function moreSpots(built, fresh, { size, straight }, per = 1) {
  const later = built.slice(size), on = joinSpots(built, fresh, per, size), found = new Map(on.map((o) => [o.move.join(), o]));
  // A spot that the later pieces also hold is in both lists; the one from the whole model knows all that holds it.
  // Turned to an angle, a later piece can hold it a hair beside that spot.
  const more = (o) => { if (per === 1) return o; const covers = coveredBy(later, fresh, o.move, size), holds = heldBy(later, fresh, o.move, size); return covers.length || holds.length ? { ...o, bring: undefined, covers: [...o.covers, ...covers], holds: [...o.holds, ...holds] } : o; };
  return [...straight.filter((o) => !found.has(o.move.join()) && !clashes(later, fresh, o.move)).map(more), ...on];
}
const nestle = (over, under, by) => over[5] >= 2 && over[5] <= 14 && under[4] >= 0.9 && under[4] <= 14 && over[1] + by - under[3] < Math.min(9, over[5] + under[4]) && over[3] + by < under[3];
// Two squares that touch need not have anything in the same place: a slanted edge runs right through its squares, and at an angle only a corner may reach over.
const inside = (b, cell, [mx, mz], x, z) => {
  const dx = x - b.at[0] - mx, dz = z - b.at[2] - mz;
  if (Math.hypot(x - cell[0] - mx, z - cell[2] - mz) > 14.2) return false;
  const u = b.at[3] * dx + b.at[9] * dz, v = b.at[5] * dx + b.at[11] * dz, { seen, size, reach } = outlines.get(b.part), i = Math.round(reach - v), j = Math.round(reach + u);
  return i >= 0 && j >= 0 && i < size && j < size && seen[i * size + j] > 0;
};
const really = (n, c, o, d, move) => {
  if (!n.part || !o.part || !(n.skew || o.skew || c[6] || d[6])) return true;
  let same = 0;
  for (let x = c[0] + move[0] - 13; x <= c[0] + move[0] + 13; x += 2) for (let z = c[2] + move[2] - 13; z <= c[2] + move[2] + 13; z += 2) if (inside(n, c, [move[0], move[2]], x, z) && inside(o, d, [0, 0], x, z) && ++same > 8) return true;
  return false;
};
const clashes = (built, fresh, move) => fresh.some((n) => built.some((o) => !apartBy(n, o, move) && n.cells.some((c) => o.cells.some((d) => c[3] + move[1] < d[1] - 1 && c[1] + move[1] > d[3] + 1
        && Math.abs(c[0] + move[0] - d[0]) < (n.skew || o.skew ? 13 : 19) && Math.abs(c[2] + move[2] - d[2]) < (n.skew || o.skew ? 13 : 19) && !nestle(c, d, move[1]) && !nestle(d, c, -move[1]) && really(n, c, o, d, move)))));
const joined = (upper, lower, up, low) => lower.studs.filter((s) => (upper.takes ?? upper.cells).some((c) => Math.abs(c[1] + up[1] - s[1] - low[1]) < 1
  && near([c[0] + up[0], 0, c[2] + up[2]], [s[0] + low[0], 0, s[2] + low[2]]))).map((s) => [s[0] + low[0], s[2] + low[2]]);
const pinned = (upper, lower, up, low) => (upper.pins && lower.hollow ? [...joined({ cells: upper.pins }, { studs: lower.hollow }, up, low), ...joined({ cells: upper.tubes }, { studs: lower.studs.filter((s) => !lower.hollow.some((h) => near(h, s))) }, up, low)] : []);
const still = [0, 0, 0];
// The studs that a piece covers when it goes there, and those of its own that go into something.
const coveredBy = (holding, fresh, move, first = 0) => holding.flatMap((o, i) => fresh.flatMap((n) => (apartBy(n, o, move) ? [] : [...joined(n, o, move, still), ...pinned(n, o, move, still)])).map((at) => ({ piece: first + i + 1, at })));
const heldBy = (holding, fresh, move, first = 0) => holding.flatMap((o, i) => fresh.flatMap((n) => (apartBy(n, o, move) ? [] : [...joined(o, n, still, move), ...pinned(o, n, still, move)])).map((at) => ({ piece: first + i + 1, at })));
// `from`: only spots on the pieces from there on.
export function joinSpots(built, fresh, per = 1, from = 0) {
  const list = [], tried = new Set();
  if (fresh.some((f) => f.skew)) per = Math.max(per, 100);
  // A straight piece does not go on the studs of one at an angle: that one has a frame of its own (swungFrames).
  const holding = fresh.some((f) => f.skew) ? built : built.map((o) => (o.swung ? { ...o, studs: [], cells: [], takes: [], hollow: [], pins: [], tubes: [] } : o));
  // A curved underside on a curved top (step 22 of booklet 3): a square only knows its lowest and its highest point, so they may seem to overlap a bit.
  for (const p of from ? holding.slice(from) : holding) for (const f of fresh) for (const [level, fixed, moving] of [['on top', p.studs, f.takes ?? f.cells], ['underneath', p.takes ?? p.cells, f.studs], ...(halves ? [['on top', p.hollow ?? [], f.pins ?? []], ['underneath', p.pins ?? [], f.hollow ?? []], ['on top', p.studs, f.tubes ?? []], ['underneath', p.tubes ?? [], f.studs]] : [])]) {
    for (const s of fixed) for (const t of moving) {
      const move = s.slice(0, 3).map((v, k) => v - t[k]).map((v) => Math.round(v * per) / per || 0);
      if (tried.has(move.join())) continue;
      tried.add(move.join());
      if (clashes(built, fresh, move)) continue;
      const covers = coveredBy(holding, fresh, move), holds = heldBy(holding, fresh, move);
      list.push({ level, move, y: move[1], covers, holds });
    }
  }
  return list;
}
// The middle of a part's two feet, when the hollow underneath runs on between them: a single stud can hold it there too (the half round tile of
// step 15 of booklet 3).
export function footBetween(part) {
  const feet = cells(part);
  if (feet.length !== 2 || Math.abs(feet[0][1] - feet[1][1]) > 0.5) return null;
  const mid = feet[0].map((v, k) => (v + feet[1][k]) / 2);
  for (const { v } of shape(part).triangles) for (let a = 0; a <= 12; a++) for (let b = 0; a + b <= 12; b++) {
    const [x, y, z] = [0, 1, 2].map((j) => (v[0][j] * a + v[1][j] * b + v[2][j] * (12 - a - b)) / 12);
    if (y > mid[1] - 3 && Math.hypot(x - mid[0], z - mid[2]) < 5.5) return null;
  }
  return mid.slice(0, 3);
}
