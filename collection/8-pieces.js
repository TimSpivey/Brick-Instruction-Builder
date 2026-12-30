// Stage 8: does each picture in a parts box get the right piece? The fan's file is the answer key, for the steps where it adds as many pieces as the booklet.
// Usage: node 8-pieces.js <set number>        writes which-piece/<set>.json: per picture the piece it got, and what the fan's file has there instead if it has another
import fs from 'node:fs';
import path from 'node:path';
import { HERE, read, write } from './fetch.js';
import { align, bookletSteps, molds } from './5-compare.js';
import { builds } from './7-positions.js';

const number = process.argv[2], units = read('compare.json')[number]?.units ?? null, list = await bookletSteps(number, read('readable.json')[number], units);
const key = (part) => [...molds([part]).keys()][0];
const fans = fs.readdirSync(path.join(HERE, 'files', number)).filter((f) => f.endsWith('.mpd')).map((f) => {
  const kept = builds(fs.readFileSync(path.join(HERE, 'files', number, f), 'utf8')).map((s) => s.added).map((l) => [l, molds(l.map((p) => p.part))]).filter(([, m]) => m.size);
  const at = [...list.shown.keys()].filter((i) => !units || list.shown[i].model === f), best = new Map();
  align(at.map((i) => list.book[i]), kept.map(([, m]) => m)).forEach((b, k) => { if (b) best.set(at[k], b); });
  return { kept, best };
});
const out = [];
for (const [i, s] of list.shown.entries()) {
  const fan = fans.filter((f) => f.best.has(i)).sort((a, b) => b.best.get(i).like - a.best.get(i).like)[0];
  if (!fan) continue;
  const { like, fan: [a, b] } = fan.best.get(i), left = new Map(), own = s.own.map((o) => { const p = list.parts[o.element]; return { ...o, mold: p && key(p.part ?? p.number), color: p?.colour, known: !!p }; });
  for (const p of fan.kept.slice(a, b + 1).flatMap(([l]) => l)) { const m = key(p.part); if (m) left.set(`${m}|${p.color}`, (left.get(`${m}|${p.color}`) ?? 0) + 1); }
  const total = [...left.values()].reduce((x, y) => x + y, 0);
  if (own.some((o) => o.known && !o.mold)) continue; // minifigures are not in the answer key
  if (total !== own.reduce((n, o) => n + o.quantity, 0)) continue;
  const take = (k, n) => { if ((left.get(k) ?? 0) < n) return false; left.set(k, left.get(k) - n); return true; };
  for (const o of own) o.right = o.known && take(`${o.mold}|${o.color}`, o.quantity);
  for (const o of own) {
    const m = list.matches[o.callout], c = list.callouts[o.callout], rest = [...left].filter(([, n]) => n > 0);
    out.push({ step: list.names[i], picture: c.crop, element: o.element, quantity: o.quantity, score: +m.score.toFixed(4), margin: +m.margin.toFixed(4), next: m.next, over: !!m.over, like: +like.toFixed(2),
      ...(o.right ? { right: true } : { right: false, had: `${o.mold}|${o.color}`, fan: rest.map(([k, n]) => `${k}x${n}`) }) });
  }
}
write(`which-piece/${number}.json`, out);
console.log(number, 'pictures', out.length, 'right', out.filter((o) => o.right).length);
