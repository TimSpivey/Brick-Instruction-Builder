// Where a print or sticker (an entry of data\<set>\decals.json) lies on its LDraw part. Used by the viewer and by the export.
const OFF = 0.1; // just off the surface, in LDraw units, so that it is not half hidden in it

// Upright strips from left to right: [{ u, top, bottom }], u from 0 to 1.
// face:  [top left, top right, bottom left] on a flat side.
// curve: { radius, width, top, height }, upright on the outside of a quarter cylinder around the part's Y axis, between
//        +X and -Z, and centered on it. width is measured along the curve.
export function strips({ face, curve }) {
  if (curve) {
    const { radius, width, top, height } = curve, half = width / radius / 2, step = Math.PI / 24; // LDraw's fine curves turn 7.5 degrees at a time
    const turns = [half];
    for (let t = Math.floor((half - 1e-6) / step) * step; t > -half + 1e-6; t -= step) turns.push(t);
    turns.push(-half);
    return turns.map((t) => {
      const a = Math.PI / 4 + t, r = radius + OFF, at = (y) => [r * Math.cos(a), y, -r * Math.sin(a)];
      return { u: (half - t) / half / 2, top: at(top), bottom: at(top + height) };
    });
  }
  const [tl, tr, bl] = face, across = tr.map((v, i) => v - tl[i]), down = bl.map((v, i) => v - tl[i]);
  const out = [0, 1, 2].map((i) => down[(i + 1) % 3] * across[(i + 2) % 3] - down[(i + 2) % 3] * across[(i + 1) % 3]), size = Math.hypot(...out);
  const lift = (p) => p.map((v, i) => v + out[i] / size * OFF);
  return [0, 1].map((u) => ({ u, top: lift(tl.map((v, i) => v + u * across[i])), bottom: lift(bl.map((v, i) => v + u * across[i])) }));
}

// The names that the submodel holding the decal's piece can have: in its own booklet, and in later ones, which hold the
// earlier submodels with the booklet's number in front. Null means any: such a piece is in the booklet's main model,
// which gets other names in later booklets and exports.
export const modelNames = ({ on }, booklet) => {
  if (!on.model) return null;
  const own = on.booklet.replace(/\.pdf$/i, '');
  return [own === booklet ? on.model : `${own}-${on.model}`];
};
