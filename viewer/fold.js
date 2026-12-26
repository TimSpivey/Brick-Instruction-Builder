// A beam that hangs on a pin of the model at one end, and at the other carries a piece on a pin of its own (step 135).
// It is folded until that piece stands on a stud. How far apart the pins are leaves only a few places, with an angle for each.
import { place, combine } from './ldraw-shape.js';
import { body, joinSpots } from './joints.js';
import { moved } from './place-units.js';
import { pin, pinSpots, mouths, freeTips } from './pins.js';

const spin = (at, v) => place([0, 0, 0, ...at.slice(3)], v), dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0), minus = (a, b) => a.map((v, k) => v - b[k]);
// The parts of a unit that studs hold together, once a pin is taken out. The pin stays with the larger one.
function halves(unit) {
  const list = [];
  unit.forEach((p, i) => {
    if (!pin(p.part)) return;
    const rest = unit.map((_, k) => k).filter((k) => k !== i), bodies = unit.map((o) => body(o.part, o.at)), touch = (a, b) => [[a, b], [b, a]].some(([up, low]) => bodies[low].studs.some((s) => bodies[up].cells.some((c) => Math.abs(c[1] - s[1]) < 1 && Math.hypot(c[0] - s[0], c[2] - s[2]) < 1)));
    const groups = [];
    while (rest.length) { const g = [rest.shift()]; for (const a of g) for (const b of [...rest]) if (touch(a, b)) { g.push(b); rest.splice(rest.indexOf(b), 1); } groups.push(g); }
    if (groups.length !== 2) return;
    const [arm, end] = groups.sort((a, b) => b.length - a.length);
    list.push({ arm: [...arm, i], end, pin: p });
  });
  return list;
}
export function foldsOn(model, unit) {
  const list = [], still = model.map((p) => body(p.part, p.at));
  if (!freeTips(model).length) return list;
  for (const { arm, end, pin: own } of halves(unit)) for (let q = 0; q < 4; q++) {
    const armPieces = moved(arm.map((i) => unit[i]), q, [0, 0, 0]), endPieces = moved(end.map((i) => unit[i]), q, [0, 0, 0]), [axle] = moved([own], q, [0, 0, 0]);
    for (const { move } of pinSpots(model, armPieces)) {
      // The line it turns about, through the hole that is on the model's pin, and the line of its own pin.
      const line = armPieces.flatMap((p) => mouths(p.part).map((m) => ({ at: place(p.at, m.at).map((v, k) => v + move[k]), dir: spin(p.at, m.dir) })))
        .find((m) => freeTips(model).some((t) => Math.abs(dot(t.dir, m.dir)) > 0.99 && Math.hypot(...minus(minus(t.at, m.at), m.dir.map((v) => v * dot(minus(t.at, m.at), m.dir)))) < 1));
      if (!line) continue;
      const a = line.dir, flat = (v) => minus(v, a.map((w) => w * dot(v, a))), from = flat(minus(axle.at.slice(0, 3).map((v, k) => v + move[k]), line.at)), long = Math.hypot(...from);
      for (const o of joinSpots(still, endPieces.map((p) => body(p.part, p.at)))) {
        const by = minus(o.move, move), to = flat(minus(axle.at.slice(0, 3).map((v, k) => v + o.move[k]), line.at));
        if (o.level !== 'on top' || Math.abs(dot(by, a)) > 0.6 || Math.abs(Math.hypot(...to) - long) > 0.6) continue;
        const cross = [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0]], angle = Math.atan2(dot(cross, a), dot(from, to)), about = turnAbout(line, angle);
        const frame = (m) => { const [p] = moved([{ at: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], part: own.part }], q, m); return p.at; };
        list.push({ arm: arm.map((i) => unit[i]), end: end.map((i) => unit[i]), armAt: combine(about, frame(move)), endAt: frame(o.move), angle: angle * 180 / Math.PI, off: Math.hypot(...to) - long, on: o.covers.length });
      }
    }
  }
  return list;
}
// The turn by `angle` (radians) about a line through `at` along `dir`, as a frame.
function turnAbout({ at, dir: [x, y, z] }, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const turn = [c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s, y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s, z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)];
  return [...minus(at, place([0, 0, 0, ...turn], at)), ...turn];
}
// A unit without an end of its own to fold onto a stud: it goes onto a pin and tilts until it rests (step 147).
// Each place comes with a way to get the unit's frame for any angle, in degrees.
export function tiltsOn(model, unit) {
  const list = [];
  for (let q = 0; q < 4; q++) for (const { move, deep } of pinSpots(model, moved(unit, q, [0, 0, 0]))) {
    const pieces = moved(unit, q, move), tips = freeTips(model), off = (t, m) => Math.hypot(...minus(minus(t.at, m.at), m.dir.map((v) => v * dot(minus(t.at, m.at), m.dir))));
    let line = pieces.flatMap((p) => mouths(p.part).map((m) => ({ at: place(p.at, m.at), dir: spin(p.at, m.dir) }))).find((m) => tips.some((t) => Math.abs(dot(t.dir, m.dir)) > 0.99 && Math.hypot(...minus(minus(t.at, m.at), m.dir.map((v) => v * dot(minus(t.at, m.at), m.dir)))) < 1));
    // Or it has a pin of its own, which goes into a hole of the model (step 24 of booklet 3).
    if (!line) line = model.flatMap((p) => mouths(p.part).map((m) => ({ at: place(p.at, m.at), dir: spin(p.at, m.dir) }))).find((m) => freeTips(pieces).some((t) => dot(t.dir, m.dir) > 0.99 && off(t, m) < 1 && Math.abs(dot(minus(t.at, m.at), m.dir)) < 25));
    if (!line) continue;
    // Always the same way round, so that angles can be compared.
    if (line.dir.find((v) => Math.abs(v) > 0.5) < 0) line.dir = line.dir.map((v) => -v || 0);
    const [{ at: start }] = moved([{ ...unit[0], at: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }], q, move);
    list.push({ q, move, deep, line, at: (angle) => combine(turnAbout(line, angle * Math.PI / 180), start) });
  }
  return list;
}
