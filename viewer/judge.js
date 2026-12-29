// How sure is a first choice? The limits in place-step.js were set by hand on a few sets, and refuse many answers that are right. This learns it from the
// steps that were placed by hand or checked: learn.js keeps how each of their likely places looked, and which of them was the right one.
import fs from 'node:fs';
import path from 'node:path';

const ENOUGH = 40, FOLDS = 10; // so many right and so many wrong ones it takes before it says anything
const SLIP = 0.02; // of the wrong places in steps held back, so many may get through
// It only has a say where place-step.js finds that an answer does not match the page well enough. With a rival right behind it, it stays refused.
export const refused = (c) => (c.follows + c.colours) / 2 < 0.65 && c.lead >= 0.03;
// The red line and the colors on the page, how far ahead of the next choice, and which of the two is right where they differ.
const measures = (c) => [1, c.follows, c.colours, Math.min(1.5, Math.max(0, c.lead)), c.mine - c.theirs, Math.log1p(c.differ) / 9, c.view];
const NAMES = ['follows', 'colours', 'lead', 'differ', 'mine', 'theirs', 'view'];

// From one practiced step: each of its likely places, as if those before it were not there. The one that was made by hand is right.
export function samplesOf(r) {
  return (r.clues ?? []).slice(0, 3).filter((c) => c.count && c.follows != null && c.differ > 0).map((c) => ({ ...Object.fromEntries(NAMES.map((k) => [k, Math.round(c[k] * 1000) / 1000])), right: c.right === c.count }));
}

const chance = (w, x) => 1 / (1 + Math.exp(-x.reduce((n, v, k) => n + v * w[k], 0)));
// Logistic regression, by Newton's method. Right and wrong ones count for as much.
function train(list, hold = 0.5) {
  const n = 7, w = Array(n).fill(0), rights = list.filter((s) => s.right).length, share = [list.length / 2 / Math.max(1, list.length - rights), list.length / 2 / Math.max(1, rights)];
  for (let round = 0; round < 25; round++) {
    const g = w.map((v, k) => (k ? -hold * v : 0)), H = w.map((_, a) => w.map((__, b) => (a === b ? (a ? hold : 1e-6) : 0)));
    for (const { x, right } of list) {
      const p = chance(w, x), m = share[right ? 1 : 0], e = m * ((right ? 1 : 0) - p), d = m * p * (1 - p);
      for (let a = 0; a < n; a++) { g[a] += e * x[a]; for (let b = 0; b < n; b++) H[a][b] += d * x[a] * x[b]; }
    }
    // Gauss elimination
    const M = H.map((row, i) => [...row, g[i]]);
    for (let i = 0; i < n; i++) { let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r; [M[i], M[p]] = [M[p], M[i]]; for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; } }
    let step = 0;
    for (let i = 0; i < n; i++) { const by = M[i][n] / M[i][i]; w[i] += by; step = Math.max(step, Math.abs(by)); }
    if (step < 1e-5) break;
  }
  return w;
}

// `steps`: [{ key, samples }]. Steps are held back in turn, and the limit is set by how the wrong places in the steps held back come out.
export function learned(steps) {
  const list = steps.flatMap(({ key, samples }, i) => samples.map((s) => ({ ...s, key, fold: i % FOLDS, x: measures(s) }))), rights = list.filter((s) => s.right).length;
  if (rights < ENOUGH || list.length - rights < ENOUGH) return null;
  const tested = Array.from({ length: FOLDS }, (_, f) => { const w = train(list.filter((s) => s.fold !== f)); return list.filter((s) => s.fold === f).map((s) => ({ ...s, p: chance(w, s.x) })); }).flat();
  const wrong = tested.filter((s) => !s.right && refused(s)).map((s) => s.p).sort((a, b) => b - a), limit = Math.max(0.6, wrong[Math.floor(SLIP * wrong.length)] ?? 1);
  return { steps: steps.length, rights, wrongs: list.length - rights, limit, weights: train(list), tested };
}
export const sureness = (judge, clue) => chance(judge.weights, measures(clue));

// Everything learned so far: what comes with the program, and what this PC learned since, which counts instead for the same step.
export function lessonsLearned(root, except = null) {
  const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } }, start = json(path.join(root, 'viewer', 'learned-start.json')), data = path.join(root, 'data');
  const sets = new Set([...Object.keys(start), ...fs.readdirSync(data)]), list = [];
  for (const set of sets) for (const [key, o] of Object.entries({ ...start[set], ...json(path.join(data, set, 'learned.json')) })) if (o.samples?.some((s) => s.differ > 0) && `${set} ${key}` !== except) list.push({ key: `${set} ${key}`, samples: o.samples.filter((s) => s.differ > 0) });
  return list;
}
