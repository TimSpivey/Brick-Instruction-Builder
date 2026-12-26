// node ldraw-own/make-60447-winch-rope.js
// Writes parts/60447-winch-rope.dat: the rope of set 60447 (LEGO ID 6096957), wound on its hose reel (78333), with the hook end hanging in front.
// The real rope is loose, so this is one shape for this one winch. The origin and the axes are those of the reel: the axis is x, the reel's stud points up (-y),
// and the front of the truck is -z. The turns are laid neatly by hand; there are fewer than the real rope's length would give.
import fs from 'node:fs';

const THICK = 1.5, SIDES = 8, PER_TURN = 20; // the rope is 3 thick, as in LDraw's own strings
// Where the hook (30395) hangs, found by fitting its ball, studs and tip to pages 36 and 41 of the booklet, which show it from two sides.
export const HOOK = [-2.17, -3.617, -17.877, -0.654, 0.431, 0.622, 0.129, 0.873, -0.469, -0.746, -0.226, -0.627];
const at = (m, [x, y, z]) => [0, 1, 2].map((r) => m[r] + m[3 + r * 3] * x + m[4 + r * 3] * y + m[5 + r * 3] * z);
const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0), unit = (a) => a.map((v) => v / Math.hypot(...a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// The winding: how many turns from the top of the reel over its front, how far from the axis, and where along it.
const WINDING = [
  [0.105, 14.6, -9.3], [0.17, 11.6, -10.4], [0.3, 11, -10.4], [0.8, 11, -10.4], // from the end stud on the reel to the left side
  [1.0, 11, -13.4], [1.7, 11, -13.4], [1.85, 14, -13.4], [2.0, 14, -12.2], [2.35, 14, -12.2], // second layer, then under the reel to the right side
  [2.47, 14, -6], [2.6, 11, 4], [2.75, 11, 10.4], [3.55, 11, 10.4], [3.75, 11, 13.4], // the right side is wound the same way
  [4.45, 11, 13.4], [4.6, 14, 13.4], [4.8, 14, 11.9], [5.35, 14, 11.9], [5.5, 16.8, 11.9], [5.8, 16.8, 10.4], // three layers here, and off to the hook
];
const ease = (t) => t * t * (3 - 2 * t);
const spot = (turn, r, x) => { const a = turn * 2 * Math.PI; return [x, -r * Math.cos(a), -r * Math.sin(a)]; };
const end = at(HOOK, [0, 0, 8].map((v, i) => v + [0, 20, 0][i])); // the middle of the end stud on the hook
const last = WINDING.at(-1), far = Math.hypot(end[1], end[2]);
const leave = Math.ceil(last[0]) + (Math.atan2(-end[2], -end[1]) - Math.acos(last[1] / far)) / 2 / Math.PI; // where a straight rope to the hook touches the winding
const path = [[-5.3, -13.5, -5.3], [-6.9, -13.5, -6.7]];
const keys = [...WINDING, [leave, last[1], last[2]]];
for (let i = 1; i < keys.length; i++) {
  const [a, b] = [keys[i - 1], keys[i]], n = Math.max(1, Math.round((b[0] - a[0]) * PER_TURN));
  for (let k = i === 1 ? 0 : 1; k <= n; k++) { const t = k / n; path.push(spot(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * ease(t), a[2] + (b[2] - a[2]) * ease(t))); }
}
path.push(add(end, unit(add(path.at(-1), end, -1)), 7.3));
const length = path.slice(1).reduce((s, p, i) => s + Math.hypot(...add(p, path[i], -1)), 0);

// A tube along the path. Each ring is carried on from the one before, so that the tube does not twist.
const way = path.map((p, i) => unit(add(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)], -1)));
let side = unit(cross(way[0], [0, 1, 0]));
const rings = path.map((p, i) => {
  side = unit(add(side, way[i], -dot(side, way[i])));
  const up = cross(way[i], side);
  return Array.from({ length: SIDES }, (_, k) => { const a = k / SIDES * 2 * Math.PI; return add(add(p, side, THICK * Math.cos(a)), up, THICK * Math.sin(a)); });
});
const P = (v) => v.map((c) => String(Math.round(c * 1000) / 1000 + 0)).join(' '), out = [];
for (let i = 1; i < rings.length; i++) for (let k = 0; k < SIDES; k++) {
  const n = (k + 1) % SIDES, b = (k + SIDES - 1) % SIDES, [r, s] = [rings[i - 1], rings[i]];
  // Two triangles, as the four corners are not quite in one plane where the rope bends.
  out.push(`3 16 ${P(r[k])} ${P(r[n])} ${P(s[n])}`, `3 16 ${P(r[k])} ${P(s[n])} ${P(s[k])}`, `5 24 ${P(r[k])} ${P(s[k])} ${P(r[n])} ${P(r[b])}`);
}
const turn = (m) => m.map((v) => Math.round(v * 1e4) / 1e4 + 0).join(' ');
const h = HOOK, plug = [...at(HOOK, [0, 20, 12]), h[3], -h[5], h[4], h[6], -h[8], h[7], h[9], -h[11], h[10]]; // its studs point away from the hook
const text = `0 String Braided with End Studs Wound on Hose Reel 78333 (Set 60447 Winch)
0 Name: 60447-winch-rope.dat
0 Author: [Author name to be chosen]
0 !LDRAW_ORG Unofficial_Part
0 !LICENSE Licensed under CC BY 4.0 : see CAreadme.txt

0 BFC CERTIFY CCW

0 !KEYWORDS rope, winch, Set 60447, Rebrickable 14226c41

0 // Not an official part, but the loose rope 14226c41 in the shape it has on the winch of set 60447.
0 // Simplified: neat turns, and fewer than the length of the real rope would give.
0 // Origin and axes are those of 78333.dat. The hook 30395.dat goes at ${turn(HOOK)}

0 // End stud on the reel
1 16 0 -17.5 0 1 0 0 0 1 0 0 0 1 71149k01.dat
0 // End stud on the hook
1 16 ${turn(plug)} 71149k01.dat
0 // Rope
`;
fs.writeFileSync(new URL('parts/60447-winch-rope.dat', import.meta.url), [...text.split('\n'), ...out, ''].join('\r\n'));
let near = Infinity; path.forEach((p, i) => path.forEach((q, j) => { if (j - i > 6) near = Math.min(near, Math.hypot(...add(p, q, -1))); }));
console.log({ points: path.length, lines: out.length, length: Math.round(length), closestTurns: near.toFixed(2), leave });
