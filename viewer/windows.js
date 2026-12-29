// Windows: glass that clicks into its frame. LDraw draws both around the same origin, so in its place the glass stands exactly where the frame stands.
// pins: where the glass clicks in, as [place, direction out of the glass]. tilts: it hangs by its top edge and can be pushed open, about a line along x through the origin.
const up = [0, -1, 0], down = [0, 1, 0];
const WINDOWS = [
  { frame: /^60592/, glass: /^(60601|86209)/, pins: [[[0, 3, -5], up], [[0, 40, -5], down]] },
  { frame: /^60593/, glass: /^60602/, pins: [[[0, 3, -5], up], [[0, 64, -5], down]] },
  { frame: /^60594/, glass: /^(60603|86210)/, pins: [[[-36, 0, 0], [-1, 0, 0]], [[36, 0, 0], [1, 0, 0]]], tilts: true },
];
export const windowOf = (frame, glass) => WINDOWS.find((w) => w.frame.test(frame) && w.glass.test(glass)) ?? null;
// The pins of a glass, or the holes for them in a frame.
// The holes lie behind the rim of the frame, so they are shown in the corners of the opening.
export const windowPins = (part) => WINDOWS.filter((w) => w.frame.test(part) || w.glass.test(part)).flatMap((w) => w.pins.map(([at, way]) => (w.glass.test(part) ? { kind: 'peg', at, way, show: at.map((v, k) => v + 4 * way[k]), free: true } : { kind: 'hole', at, way, show: w.tilts ? [at[0] - 10 * way[0], 24, 0] : [0, at[1] - (way[1] < 0 ? 21 : 10) * way[1], at[2]], free: true })));
// The glass in a frame that stands at the origin, pushed open by some degrees.
export function tilted(degrees) {
  const r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return [0, 0, 0, 1, 0, 0, 0, c, -s, 0, s, c].map((v) => Math.round(v * 1e6) / 1e6 || 0);
}
