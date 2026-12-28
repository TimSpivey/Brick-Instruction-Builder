// Hinges: two pieces that share an axis and can swing. The box picture shows which two go together, and only the
// step's own picture shows how far they are swung, so the swing is measured there.
import { combine, turned, place } from './ldraw-shape.js';

// LDraw draws the halves of a brick hinge around the same axis: 10 below their origin, along x.
// Those of a hinge that swings sideways (1 x 4) stand around an upright axis through their origin.
const FAMILIES = [{ bases: ['3937'], tops: ['6134', '3938'], axis: [0, 10, 0] }, { bases: ['3831'], tops: ['3830'], axis: [0, 0, 0, 'upright'] }];
export const hingeOf = (pieces) => {
  for (const f of FAMILIES) {
    const base = pieces.find((p) => f.bases.includes(p.part)), top = pieces.find((p) => f.tops.includes(p.part));
    if (base && top && !top.swung) return { base, top, axis: f.axis };
  }
  return null;
};
export const isTop = (part) => FAMILIES.some((f) => f.tops.includes(part));
export const sideways = (axis) => axis[3] === 'upright';
const about = ([x, y, z], turn) => combine(combine([x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1], turn), [-x, -y, -z, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
// The top half, put into a base that stands at `at`: either way round, and swung by some degrees.
export function swung(at, axis, flip, degrees) {
  const r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  if (sideways(axis)) return combine(at, [0, 0, 0, c, 0, s, 0, 1, 0, -s, 0, c]);
  return combine(at, combine(about(axis, [0, 0, 0, 1, 0, 0, 0, c, -s, 0, s, c]), turned(flip ? 2 : 0)));
}
// The same unit with its hinge in another position.
export const swing = (unit, flip, degrees) => {
  const h = hingeOf(unit);
  // Sideways, either half can be the one that stands straight on the model.
  if (sideways(h.axis) && flip) return unit.map((p) => (p === h.top ? { ...p, at: h.base.at } : p === h.base ? { ...p, at: swung(h.base.at, h.axis, false, -degrees) } : p));
  return unit.map((p) => (p === h.top ? { ...p, at: swung(h.base.at, h.axis, flip, degrees) } : p));
};
// Units with hinge tops that go onto hinge bases already on the model, such as two roof halves (step 16 of booklet 3).
// For one position of the hinge: every way each unit sits on bases that it alone holds, with the units all swung alike.
const back = (at) => { const m = [at[3], at[6], at[9], at[4], at[7], at[10], at[5], at[8], at[11]]; return [...place([0, 0, 0, ...m], at.slice(0, 3).map((v) => -v)), ...m]; };
export const ontoHinges = (built, units) => units.length > 0 && units.length < 3 && units.every((u) => u.some((p) => isTop(p.part)) && !hingeOf(u)) && FAMILIES.some((f) => built.filter((p) => f.bases.includes(p.part)).length >= units.flat().filter((p) => f.tops.includes(p.part)).length);
export function hung(built, units, flip, degrees) {
  const f = FAMILIES.find((o) => units[0].some((p) => o.tops.includes(p.part))), taken = built.filter((p) => f.tops.includes(p.part));
  const seats = built.filter((p) => f.bases.includes(p.part)).map((p) => swung(p.at, f.axis, flip, degrees)).filter((at) => !taken.some((p) => Math.hypot(...[0, 1, 2].map((k) => p.at[k] - at[k])) < 1));
  const ways = units.map((unit) => {
    const tops = unit.filter((p) => f.tops.includes(p.part));
    return seats.map((seat) => { const frame = combine(seat, back(tops[0].at)); return { frame, on: tops.map((t) => { const at = combine(frame, t.at); return seats.findIndex((s) => s.every((v, k) => Math.abs(v - at[k]) < (k < 3 ? 0.5 : 0.01))); }) }; }).filter((o) => o.on.every((n) => n >= 0));
  });
  return units.length === 1 ? ways[0].map((o) => [o]) : ways[0].flatMap((a) => ways[1].filter((b) => Math.min(...b.on) > Math.min(...a.on) && !b.on.some((n) => a.on.includes(n))).map((b) => [a, b]));
}
