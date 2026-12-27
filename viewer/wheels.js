// Wheels: a tire over a rim, sometimes with a small round tile in its middle, pushed onto the pins at the sides of a car.
// No studs are involved and the pictures in the box show them lying down, so the parts themselves say how they go together.
import { shape, place, turned } from './ldraw-shape.js';
import { joinSpotsOn } from './joints.js';
import { plugs } from './plugs.js';
import { moved } from './place-units.js';

const span = (part, k) => shape(part).triangles.reduce((m, t) => t.v.reduce((n, v) => [Math.min(n[0], v[k]), Math.max(n[1], v[k])], m), [Infinity, -Infinity]);
const isTire = (p) => /^0 [~=_]?Tyre\b/.test(shape(p.part).title), isRim = (p) => /^0 [~=_]?Wheel\b/.test(shape(p.part).title) && !/Tyre|Holder/.test(shape(p.part).title);

// The step's pieces as wheels that are all the same, and where they go: { units, rests } or null if this step is something else.
// `outer` is -1 where the rim's own stud tells which side faces out, and 0 where both sides look alike.
export function wheelsFor(built, pieces) {
  const kinds = [...Map.groupBy(pieces, (p) => p.element).values()], tires = kinds.filter((k) => isTire(k[0])), rims = kinds.filter((k) => isRim(k[0])), more = kinds.filter((k) => !isTire(k[0]) && !isRim(k[0]));
  if (tires.length !== 1 || rims.length !== 1 || more.length > 1) return null;
  const count = rims[0].length, [rim] = rims[0], [tire] = tires[0];
  if (count < 2 || kinds.some((k) => k.length !== count)) return null;
  const [low, high] = span(rim.part, 2), [front, back] = span(tire.part, 2), at = turned(0);
  if (Math.abs(span(rim.part, 0)[1] - span(rim.part, 1)[1]) > 1 || span(tire.part, 0)[1] < span(rim.part, 0)[1]) return null;
  // The tire sits in the middle of the rim.
  const unit = [{ ...rim, at }, { ...tire, at: turned(0, [0, 0, (low + high) / 2 - (front + back) / 2]) }];
  let out = null;
  const studs = shape(rim.part).allStuds.filter((s) => Math.abs(s.down[2]) > 0.99 && Math.hypot(s.at[0], s.at[1]) < 1);
  if (studs.length === 1) out = -Math.sign(studs[0].down[2]);
  else if (Math.abs(low + high) < 0.5 && !more.length) out = -1; // the same on both sides
  if (!out) return null;
  if (more.length) {
    const [cap] = more[0], spots = joinSpotsOn([{ ...rim, at }], [{ ...cap, at }]).map((o) => moved([{ ...cap, at }], 0, o.move, o.frame)[0]).filter((p) => Math.hypot(p.at[0], p.at[1]) < 1 && p.at[2] * out > 0);
    if (!spots.length) return null;
    unit.push(spots[0]);
  }
  // Pins that stick out sideways, level with each other and across from each other. The wheel goes on until it meets the part that carries its pin.
  const pins = built.flatMap((p) => { const { bars, holes } = plugs(p.part); return [...bars, ...holes].map((b) => { const foot = place(p.at, b.foot), tip = place(p.at, b.tip); return { part: p.part, foot, dir: tip.map((v, k) => (v - foot[k]) / b.long) }; }); }).filter((b) => Math.abs(b.dir[1]) < 0.01 && Math.max(Math.abs(b.dir[0]), Math.abs(b.dir[2])) > 0.99);
  const groups = [...Map.groupBy(pins, (b) => `${b.part} ${Math.round(b.foot[1])} ${Math.abs(b.dir[0]) > 0.5}`).values()].filter((g) => g.length === count && g.every((b) => g.some((o) => b.dir.every((v, k) => Math.abs(v + o.dir[k]) < 0.01) && [0, 2].every((k) => (Math.abs(b.dir[k]) > 0.5 ? (b.foot[k] - o.foot[k]) * b.dir[k] > 20 : Math.abs(o.foot[k] - b.foot[k]) < 1)))));
  if (groups.length !== 1) return null;
  const inner = out < 0 ? high : -low, rests = groups[0].map((b) => {
    const q = [0, 1, 2, 3].find((n) => { const d = place(turned(n), [0, 0, out]); return d.every((v, k) => Math.abs(v - b.dir[k]) < 0.01); });
    return { q, move: b.foot.map((v, k) => Math.round((v + b.dir[k] * inner) * 100) / 100 || 0) };
  });
  return { units: rests.map(() => unit.map((p) => ({ ...p }))), rests };
}
