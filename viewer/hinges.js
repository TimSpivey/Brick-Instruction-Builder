// Hinges: two pieces that share an axis and can swing. The box picture shows which two go together, and only the
// step's own picture shows how far they are swung, so the swing is measured there.
import { combine, turned } from './ldraw-shape.js';

// LDraw draws the halves of a brick hinge around the same axis: 10 below their origin, along x.
const FAMILIES = [{ bases: ['3937'], tops: ['6134', '3938'], axis: [0, 10, 0] }];
export const hingeOf = (pieces) => {
  for (const f of FAMILIES) {
    const base = pieces.find((p) => f.bases.includes(p.part)), top = pieces.find((p) => f.tops.includes(p.part));
    if (base && top) return { base, top, axis: f.axis };
  }
  return null;
};
export const isTop = (part) => FAMILIES.some((f) => f.tops.includes(part));
const about = ([x, y, z], turn) => combine(combine([x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1], turn), [-x, -y, -z, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
// The top half, put into a base that stands at `at`: either way round, and swung by some degrees.
export function swung(at, axis, flip, degrees) {
  const r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return combine(at, combine(about(axis, [0, 0, 0, 1, 0, 0, 0, c, -s, 0, s, c]), turned(flip ? 2 : 0)));
}
// The same unit with its hinge in another position.
export const swing = (unit, flip, degrees) => {
  const h = hingeOf(unit);
  return unit.map((p) => (p === h.top ? { ...p, at: swung(h.base.at, h.axis, flip, degrees) } : p));
};
