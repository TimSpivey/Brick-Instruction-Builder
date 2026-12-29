// Turning and moving a piece so that its studs and recesses meet those that were clicked. No drawing and no page, so it can be tried in Node.
// A placement is LDraw's own order: x y z, then the 3x3 turn by rows. A connector is { kind, at, way, show }, see ../connectors.js.
export const EYE = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const spin = (m, [x, y, z]) => [m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z, m[9] * x + m[10] * y + m[11] * z];
export const place = (m, v) => spin(m, v).map((c, k) => c + m[k]);
export function combine(a, b) {
  const columns = [0, 1, 2].map((c) => spin(a, [b[3 + c], b[6 + c], b[9 + c]]));
  return [...place(a, b.slice(0, 3)), ...[0, 1, 2].flatMap((r) => columns.map((c) => c[r]))];
}
export const inverse = (m) => { const r = [m[3], m[6], m[9], m[4], m[7], m[10], m[5], m[8], m[11]]; return [...spin([0, 0, 0, ...r], m.slice(0, 3)).map((v) => -v), ...r]; };
// A hole for the glass of a window is taken once the glass is in it.
export const openOnly = (list) => { const own = list.filter((c) => c.free); return list.filter((c) => !c.free || !own.some((o) => o.kind !== c.kind && Math.hypot(...o.at.map((v, k) => v - c.at[k])) < 2)); };
export const moveConnector = (m, c) => ({ ...c, at: place(m, c.at), way: spin(m, c.way), show: place(m, c.show) });
// A turn about a line through "through", in degrees.
export function about(through, axis, degrees) {
  const n = Math.hypot(...axis), [x, y, z] = axis.map((v) => v / n), a = degrees * Math.PI / 180, exact = (v) => (Math.abs(v - Math.round(v)) < 1e-9 ? Math.round(v) : v), c = exact(Math.cos(a)), s = exact(Math.sin(a)), t = 1 - c;
  const r = [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  return [...less(through, spin([0, 0, 0, ...r], through)), ...r];
}
const SQUARE = []; // the 24 ways to turn a box
for (const x of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) for (const y of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) if (!dot(x, y)) { const z = cross(x, y); SQUARE.push([0, 0, 0, ...[0, 1, 2].flatMap((k) => [x[k], y[k], z[k]])]); }

const MALE = ['stud', 'hollow', 'peg'];
// Whether two connectors can go together, and how they then meet: a bar goes into a hollow stud from its top.
export function meet(a, b) {
  if (a.kind === 'corner' || b.kind === 'corner') return a.kind === b.kind ? [a, b] : null;
  if (!MALE.includes(a.kind)) return MALE.includes(b.kind) ? meet(b, a)?.toReversed() ?? null : null;
  if ((a.kind === 'stud' || a.kind === 'hollow') && (b.kind === 'recess' || b.kind === 'tube')) return [a, b];
  if (a.kind === 'peg' && b.kind === 'hole') return [a, b];
  if (a.kind === 'peg' && b.kind === 'clip') return a.reach === undefined || a.axle ? null : [a, b]; // a clip holds a bar, not a Technic pin or axle
  const top = (s) => ({ ...s, at: s.at.map((v, k) => v + 4 * s.way[k]), way: s.way.map((v) => -v) });
  if (a.kind === 'peg' && b.kind === 'hollow') return [a, top(b)];
  if (a.kind === 'hollow' && b.kind === 'peg') return [top(a), b];
  return null;
}
// One pair says where the piece goes and which way is up, but not how far it is turned round: of the four quarter turns, the one that turns
// it least from how it is now. "host" is how the other piece is turned, so that they line up when that one is tilted.
// In an assembly it is the piece with the stud that lines up: the brick of a hinge can stand at an angle to the rest.
export function fromOne([mine, theirs], now, host = EYE) {
  const own = inverse([0, 0, 0, ...(mine.host ?? EYE).slice(3)]), lined = SQUARE.map((s) => combine(combine([0, 0, 0, ...host.slice(3)], s), own)).filter((m) => dot(spin(m, mine.way), theirs.way) > 0.999);
  const like = (m) => m.slice(3).reduce((sum, v, k) => sum + v * now[3 + k], 0);
  let turn = lined.sort((a, b) => like(b) - like(a))[0];
  if (!turn) { // it is at an angle to its own piece, so turn it only as far as it takes
    const from = spin(now, mine.way), axis = cross(from, theirs.way), far = Math.atan2(Math.hypot(...axis), dot(from, theirs.way)) * 180 / Math.PI;
    const any = Math.abs(from[0]) < 0.9 ? cross(from, [1, 0, 0]) : cross(from, [0, 0, 1]);
    turn = combine(about([0, 0, 0], Math.hypot(...axis) > 1e-6 ? axis : any, far), [0, 0, 0, ...now.slice(3)]);
  }
  return [...less(theirs.at, spin(turn, mine.at)), ...turn.slice(3)];
}
// Pairs of corners say where points go, but not which way is up. One of them moves the piece without turning it. Two also turn it, and
// the way that turns it least counts. Pairs of a stud and a recess can be among them: those say which way is up as well.
export function fromCorners(pairs, now, host = EYE) {
  const points = pairs.flatMap(([m, t]) => (m.kind === 'corner' ? [[m.at, t.at]] : [[m.at, t.at], [m.at.map((v, k) => v + 20 * m.way[k]), t.at.map((v, k) => v + 20 * t.way[k])]]));
  const like = (m) => m.slice(3).reduce((sum, v, k) => sum + v * now[3 + k], 0), at = (turn) => [...less(points[0][1], spin(turn, points[0][0])), ...turn.slice(3)], off = (m) => Math.max(...points.map(([a, b]) => Math.hypot(...less(place(m, a), b))));
  const turns = [now, ...[host, now].flatMap((h) => SQUARE.map((s) => combine([0, 0, 0, ...h.slice(3)], s)))].map(at).filter((m) => off(m) < 0.6).sort((a, b) => like(b) - like(a));
  if (turns.length) return { at: turns[0], off: off(turns[0]) };
  const [a, b] = points, u = less(b[0], a[0]), v = less(b[1], a[1]), from = spin(now, u), axis = cross(from, v), size = Math.hypot(...axis), third = points.slice(2).some(([p]) => Math.hypot(...cross(u, less(p, a[0]))) > 0.01 * dot(u, u));
  let m;
  if (third) m = horn(points);
  else {
    const any = Math.abs(from[0]) < 0.9 * Math.hypot(...from) ? cross(from, [1, 0, 0]) : cross(from, [0, 0, 1]);
    m = at(combine(about([0, 0, 0], size > 1e-6 ? axis : any, Math.atan2(size, dot(from, v)) * 180 / Math.PI), [0, 0, 0, ...now.slice(3)]));
  }
  return { at: m, off: off(m) };
}
// Two or more pairs: the turn and move that bring all of them together as closely as possible, as when two scans are laid over each other
// (Horn, 1987). The ways the studs point count as well, so two pairs are enough and three also check each other.
// Gives { at, off, tilt }: the placement, how far the worst pair is off in LDraw units, and its worst angle in degrees.
export function fromMany(pairs) {
  const LONG = 20, points = pairs.flatMap(([m, t]) => [[m.at, t.at], [m.at.map((v, k) => v + LONG * m.way[k]), t.at.map((v, k) => v + LONG * t.way[k])]]), at = horn(points);
  return { at, off: Math.max(...pairs.map(([m, t]) => Math.hypot(...less(place(at, m.at), t.at)))), tilt: Math.max(...pairs.map(([m, t]) => Math.acos(Math.min(1, dot(spin(at, m.way), t.way))) * 180 / Math.PI)) };
}
// points: [from, to] pairs. The placement that brings each "from" as near to its "to" as can be.
function horn(points) {
  const mid = (i) => [0, 1, 2].map((k) => points.reduce((sum, p) => sum + p[i][k], 0) / points.length), a = mid(0), b = mid(1), s = [0, 1, 2].map(() => [0, 0, 0]);
  for (const [p, q] of points) { const u = less(p, a), v = less(q, b); for (const i of [0, 1, 2]) for (const j of [0, 1, 2]) s[i][j] += u[i] * v[j]; }
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = s;
  const n = [[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, yy - xx - zz, yz + zy], [xy - yx, zx + xz, yz + zy, zz - xx - yy]];
  const [w, x, y, z] = largest(n);
  const tidy = (v) => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) + 0 : v), r = [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z].map(tidy);
  return [...less(b, spin([0, 0, 0, ...r], a)).map((v) => tidy(Math.round(v * 1e6) / 1e6)), ...r];
}
// The eigenvector of the largest eigenvalue of a symmetric 4x4 matrix, by Jacobi's turns.
function largest(m) {
  const a = m.map((r) => [...r]), v = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? 1 : 0)));
  for (let round = 0; round < 60; round++) {
    let p = 0, q = 1;
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) if (Math.abs(a[i][j]) > Math.abs(a[p][q])) [p, q] = [i, j];
    if (Math.abs(a[p][q]) < 1e-12) break;
    const t = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]), c = Math.cos(t), s = Math.sin(t);
    for (let k = 0; k < 4; k++) [a[k][p], a[k][q]] = [c * a[k][p] - s * a[k][q], s * a[k][p] + c * a[k][q]];
    for (let k = 0; k < 4; k++) [a[p][k], a[q][k]] = [c * a[p][k] - s * a[q][k], s * a[p][k] + c * a[q][k]];
    for (let k = 0; k < 4; k++) [v[k][p], v[k][q]] = [c * v[k][p] - s * v[k][q], s * v[k][p] + c * v[k][q]];
  }
  const best = [0, 1, 2, 3].reduce((i, j) => (a[j][j] > a[i][i] ? j : i), 0);
  return v.map((r) => r[best]);
}
// How many of a piece's connectors meet one of the others. Both lists as they stand in the model.
// A pin that is longer than one hole is deep can be in a hole in more than one place: how far each is from its collar.
export const slots = (peg) => (peg.kind !== 'peg' || peg.reach !== undefined || peg.free ? [0] : Array.from({ length: Math.max(1, Math.round(Math.hypot(...less(peg.show, peg.at)) / 20)) }, (_, k) => 20 * k));
const outTo = (peg, by) => ({ ...peg, at: peg.at.map((v, k) => v + by * peg.way[k]) });
// Those places that no hole of "list" is in already.
export const freeSlots = (peg, list) => slots(peg).filter((by) => !list.some((h) => { const d = less(h.at, peg.at), t = dot(d, peg.way); return h.kind === 'hole' && dot(h.way, peg.way) > 0.999 && Math.abs(t - by) < 19 && Math.hypot(...less(d, peg.way.map((v) => v * t))) < 0.6; }));
export const atSlot = (met, by) => met.map((c) => (c.kind === 'peg' ? outTo(c, by) : c));
// Whether a hole of one piece and a hole of another lie over each other: then the two pieces are in the same spot.
export function sharesHole(mine, theirs) {
  const across = (h, list) => Math.max(0, ...list.filter((c) => c.kind === 'hole' && dot(c.way, h.way) < -0.999).map((c) => { const d = less(c.at, h.at), t = dot(d, h.way); return t < 45 && Math.hypot(...less(d, h.way.map((v) => v * t))) < 0.6 ? t : 0; }));
  // The bore of a hollow pin does not count, as that pin does go into a hole.
  const bore = (h, list) => list.some((c) => { const d = less(c.at, h.at), t = dot(d, h.way); return c.kind === 'peg' && String(c.host) === String(h.host) && Math.abs(dot(c.way, h.way)) > 0.999 && Math.hypot(...less(d, h.way.map((v) => v * t))) < 0.6; });
  mine = mine.filter((h) => h.kind !== 'hole' || !bore(h, mine));
  return mine.some((a) => a.kind === 'hole' && theirs.some((b) => {
    if (b.kind !== 'hole' || Math.abs(dot(a.way, b.way)) < 0.999) return false;
    const d = less(b.at, a.at), t = dot(d, a.way); if (Math.hypot(...less(d, a.way.map((v) => v * t))) > 0.6 || Math.abs(t) > 60 || bore(b, theirs)) return false;
    const la = across(a, mine), lb = across(b, theirs), [from, to] = dot(a.way, b.way) > 0 ? [t, t + lb] : [t - lb, t];
    return Math.min(la, to) - Math.max(0, from) > 2;
  }));
}
export function joined(mine, theirs) {
  let n = 0;
  // A clip holds a bar anywhere along it, and counts once, though it is listed for both its ends.
  const held = new Set(), clipped = (a, b) => { const d = less(b.at, a.at), t = dot(d, a.way); return meet(a, b) && Math.abs(dot(a.way, b.way)) > 0.999 && t < 0.6 && t > -a.reach - 0.6 && Math.hypot(...less(d, a.way.map((v) => v * t))) < 0.6; };
  for (const [bars, clips] of [[mine, theirs], [theirs, mine]]) for (const b of clips) if (b.kind === 'clip' && bars.some((a) => a.kind === 'peg' && clipped(a, b))) held.add(b.at.map((v) => Math.round(v)).join());
  // So does a bar in a hole, as deep as it goes.
  const inHole = (a, b) => a.kind === 'peg' && b.kind === 'hole' && a.reach !== undefined && b.reach !== undefined, sunk = (a, b) => { const d = less(b.at, a.at), t = dot(d, a.way); return dot(a.way, b.way) > 0.999 && t < 0.6 && t > -a.reach - 4.6 && Math.hypot(...less(d, a.way.map((v) => v * t))) < 0.6; };
  for (const [bars, holes] of [[mine, theirs], [theirs, mine]]) for (const a of bars) if (holes.some((b) => inHole(a, b) && sunk(a, b))) held.add(`in ${a.at.map((v, k) => Math.round(v - a.way[k] * a.reach / 2)).join()}`);
  n += held.size;
  for (const a of mine) if (a.kind !== 'clip' && theirs.some((b) => { if (b.kind === 'clip' || inHole(a, b) || inHole(b, a)) return false; if (Math.abs(a.at[0] - b.at[0]) > 46) return false; const m = meet(a, b); return m && slots(m.find((c) => c.kind === 'peg') ?? m[0]).some((by) => { const [p, q] = atSlot(m, by); return Math.hypot(...less(p.at, q.at)) < 0.6; }) && dot(m[0].way, m[1].way) > 0.999; })) n++;
  return n;
}
