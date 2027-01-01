// One step: from which side the page shows the model, and where the new pieces go. Both at once, as a small model alone can look right from several sides.
import { placer } from './point-placer.js';
import { evidence, good, findView, explains, explainsShare, sketch, total } from './page-match.js';
import { settle } from './closeup.js';
import { middle } from './ldraw-shape.js';

const USUAL = { up: 35.2, scale: 0.805 }; // how nearly every page of a booklet is drawn; points per unit
export function views(d, most = 5) {
  const F = d.big.scale / d.camera.scale, off = [d.big.x - F * d.camera.x, d.big.y - F * d.camera.y], unit = 4, scale = USUAL.scale * unit / F, aim = middle(d.built), e = evidence(d.page, 1);
  const from = Array.from({ length: 32 }, (_, k) => ({ around: ((-35 + 11.25 * k + 540) % 360) - 180, up: USUAL.up, scale, flat: 0.000245, aim })), toBig = (c) => ({ ...c, scale: c.scale * F, x: c.x * F + off[0], y: c.y * F + off[1] });
  const seen = findView(e, d.built, from), out = [];
  const quarter = (o) => Math.abs((((o.camera.around + 35) % 90) + 90) % 90) < 1;
  for (const o of new Set([...seen.slice(0, most), ...(most > 2 ? seen.filter(quarter) : [])])) { const f = settle(d.whole, toBig(o.camera), d.built), ok = f.share > 0.3 && Math.abs(f.camera.up - USUAL.up) < 2 && Math.abs(f.camera.scale / unit / USUAL.scale - 1) < 0.02, big = ok ? f.camera : toBig(o.camera); out.push({ score: o.score, share: f.share, big, camera: { ...big, scale: big.scale / F, x: (big.x - off[0]) / F, y: (big.y - off[1]) / F } }); }
  return out;
}
const usual = (c) => Math.abs(c.up - USUAL.up) < 2 && Math.abs(c.scale / 4 / USUAL.scale - 1) < 0.02;
export function solveStep(d, { log = () => {}, weights = null, keep = 24 } = {}) {
  const small = d.built.length <= 40, list = [...(usual(d.big) || !small ? [{ camera: d.camera, big: d.big, given: true }] : []), ...(small || !usual(d.big) ? views(d, small ? 5 : 2) : [])], kept = [];
  for (const v of list) if (!kept.some((k) => Math.abs(((k.big.around - v.big.around + 540) % 360) - 180) < 3 && Math.hypot(k.big.x - v.big.x, k.big.y - v.big.y) < 12)) kept.push(v);
  const e = evidence(d.whole, 2), tries = [];
  let sure = null; // a side that explains nearly the whole page; then only the side across from it is still worth a try
  for (const v of kept) {
    if (sure && Math.abs(Math.abs(((v.big.around - sure.big.around + 540) % 360) - 180) - 180) > 3) continue;
    const o = { ...d, camera: v.camera, big: v.big }, r = placer(o, { weights }).together(d.units, { keep }); if (!r) continue;
    const model = [...d.built, ...r.pieces], explained = total(e, sketch(model, v.big, d.whole.w, d.whole.h, 2).labels);
    const share = explainsShare(e, model, v.big); const w = d.whole.w, h = d.whole.h, now = sketch(model, v.big, w, h, 2).labels, was = sketch(d.built, v.big, w, h, 2).labels; let ok = 0, all = 0; for (let i = 0; i < now.length; i++) if (now[i] !== was[i]) { const g = good(e, now[i], i); all += Math.abs(g); if (g > 0) ok += g; }
    tries.push({ ...r, view: v, explained, share, fresh: ok / Math.max(1, all) }); if (share > 0.9) sure ??= v; log(`  seen from ${v.big.around.toFixed(1)}/${v.big.up.toFixed(1)}: ${Math.round(explained)}, ${r.pieces.length} pieces, share ${share.toFixed(3)}`);
  }
  if (!tries.length) return null;
  tries.sort((a, b) => b.explained - a.explained);
  return { ...tries[0], second: tries[1]?.explained ?? null, tries };
}
