import { RUN } from './public/step-name.js';

// First guess at the rectangle each step covers. Tim's corrections are kept separately.
export const LAYOUT = 3; // goes up when this program finds steps in another way, so that a set without models is read again
const FOOTER = 24; // height of the progress bar strip at the bottom of a page

// Gives each number on a page its rectangle: side by side in columns, and above each other within one.
function arrange(page, numbers) {
  const columns = [];
  for (const step of [...numbers].sort((a, b) => a.x - b.x)) {
    const last = columns.at(-1);
    if (last && step.x - last.x < 100) last.steps.push(step);
    else columns.push({ x: step.x, steps: [step] });
  }
  columns.forEach((column, i) => {
    const edge = (from, to) => page.lines.find((l) => l[2] - l[0] < 3 && l[0] > from && l[0] < to)?.[0] ?? to - 10;
    // Steps that start halfway across leave room for a minifigure or a new bag on the left.
    column.left = i ? edge(columns[i - 1].x + 100, column.x) : column.x > page.width * 0.4 ? edge(0, column.x) : 0;
    if (i) columns[i - 1].right = column.left;
  });
  columns.at(-1).right = page.width;
  for (const column of columns) {
    column.steps.sort((a, b) => a.top - b.top);
    // A line across the column parts two steps where the lower one has no parts box.
    for (const [i, step] of column.steps.entries()) {
      const line = i && page.lines.find((l) => l[3] - l[1] < 3 && l[2] - l[0] > 0.6 * (column.right - column.left) && l[1] > column.steps[i - 1].top + 30 && l[1] < step.top);
      if (line) step.top = line[1] + 6;
    }
    column.steps.forEach((step, i) => {
      const bottom = column.steps[i + 1] ? column.steps[i + 1].top - 6 : page.height - FOOTER;
      step.rect = [column.left, i ? step.top - 6 : 0, column.right, bottom];
    });
  }
}

// starts: where the user said that a build begins: [{ page, rect, only }]. "only": nothing before it counts.
export function layoutSteps(pages, starts = []) {
  const from = Math.max(0, ...starts.filter((s) => s.only).map((s) => s.page));
  let size = null; // of the step numbers, where the user pointed at a number of another size
  const numbered = (t) => /^\d+$/.test(t.s) && (size ? Math.abs(t.size - size) < 0.7 : t.size >= 25 && t.size <= 28), textsOf = (page) => (size ? page.digits : page.big);
  const boxed = (page, t) => page.pieces.some((p) => !p.element && p.label[0] > t.x - 6 && p.label[3] <= t.y - t.size * 0.8 + 4 && t.y - t.size * 0.8 - p.label[3] < 40);
  let steps = [];
  const runs = [{ base: 0, expected: 1 }]; // a run is a build with its own numbers
  let run = runs[0], current = null, figures = 0;
  for (const page of pages) {
    if (page.page < from) continue;
    const start = starts.find((s) => s.page === page.page);
    // The cover shows the numbers of the bags, as large as those of steps.
    if (page.page === 1 && !start && !page.pieces.some((p) => !p.element)) continue;
    const within = (t) => start && t.x > start.rect[0] - 3 && t.x < start.rect[2] && t.y > start.rect[1] && t.y < start.rect[3] + 3;
    const pointed = start && page.digits.filter((t) => t.s === '1' && within(t)).sort((a, b) => b.size - a.size)[0];
    if (pointed) size = pointed.size >= 25 && pointed.size <= 28 ? null : pointed.size;
    const has = (p, s) => textsOf(p).some((t) => numbered(t) && t.s === s && boxed(p, t));
    if (start || (run.expected > 1 && has(page, '1') && pages.some((p) => p.page >= page.page && p.page <= page.page + 3 && has(p, '2')))) {
      // Numbers before the first piece of the booklet are no steps, such as those of the page about LEGO's app (21319).
      if (!start && runs.length === 1 && !pages.some((p) => p.page < page.page && p.pieces.some((o) => !o.element))) { steps = []; runs[0].expected = 1; }
      else if (steps.some((s) => Number.isInteger(s.step))) runs.push(run = { base: runs.length * RUN, expected: 1 });
      current = null;
    }
    const numbers = [], own = [], fits = (r, n) => n >= r.expected && n <= r.expected + 6;
    if (start && !pointed) numbers.push({ n: 1, run, x: start.rect[0], top: start.rect[1] });
    for (const t of [...textsOf(page)].sort((a, b) => Number(a.s) - Number(b.s))) {
      if (!numbered(t)) continue;
      const n = Number(t.s);
      if (start && (n === 1 ? t !== pointed && !(pointed && t.s === pointed.s && within(t) && Math.abs(t.x - pointed.x) < 1) : !numbers.some((o) => o.n === n - 1))) continue; // what else is on that page belongs to the build before
      // After a small build of its own, the numbers can go on where the one before it was left.
      const mine = fits(run, n) ? run : boxed(page, t) ? runs.findLast((r) => r !== run && n > r.expected && fits(r, n)) : null;
      if (!mine || numbers.some((o) => o.n === n)) continue;
      // The pictures of a minifigure can be numbered as large as steps. The step itself comes a page or so later, under the pieces it needs.
      if (!(start && n === 1) && !boxed(page, t) && pages.some((p) => p.page > page.page && p.page <= page.page + 3 && textsOf(p).some((o) => numbered(o) && o.s === t.s && boxed(p, o)))) { own.push({ n: `Minifigure ${n}`, x: t.x, top: t.y - t.size * 0.8 }); continue; }
      numbers.push({ n, run: mine, x: t.x, top: t.y - t.size * 0.8 });
    }
    if (page.big.some((t) => t.size > 35 && /^\d+$/.test(t.s))) current = null; // a new bag starts
    // A minifigure's numbers start over, so its steps go by a name of their own.
    if (!numbers.length && own.length) {
      if (own.some((o) => o.n === 'Minifigure 1')) figures++;
      for (const o of own) if (figures > 1) o.n = o.n.replace('Minifigure', `Minifigure ${figures}, step`);
      arrange(page, own);
      for (const o of own.sort((a, b) => (a.n < b.n ? -1 : 1))) steps.push({ step: o.n, regions: [{ page: page.page, rect: o.rect }] });
      current = null;
      continue;
    }
    if (!numbers.length) {
      // Pages without a number carry on the step before them.
      // After the last step only one such page counts: it shows the finished model, then come adverts.
      const last = !pages.some((p) => p.page > page.page && textsOf(p).some(numbered));
      if (current && page.page === current.regions.at(-1).page + 1 && !(last && current.ended) && !page.pieces.some((p) => p.element)) {
        current.ended = last;
        current.regions.push({ page: page.page, rect: [0, 0, page.width, page.height - FOOTER] });
      }
      continue;
    }
    for (const step of [...numbers].sort((a, b) => b.top - a.top)) {
      // Not a box that another step's number stands under: this step has no parts of its own then.
      const box = page.boxes.filter((b) => Math.abs(b[0] - step.x) < 6 && b[3] <= step.top + 4 && !numbers.some((o) => o !== step && Math.abs(o.x - step.x) < 30 && o.top < step.top && o.top >= b[3] - 4)).sort((a, b) => b[3] - a[3])[0];
      if (box) step.top = box[1];
    }
    arrange(page, numbers);
    // The picture of the step before can be left of the first step, where an arrow comes in from the page before (step 199 of 21319).
    const free = Math.min(...numbers.map((s) => s.rect[0]));
    if (free > 100 && !start && current && current.regions.at(-1).page === page.page - 1 && page.arrives?.some((x) => x < free)) current.regions.push({ page: page.page, rect: [0, 0, free, page.height - FOOTER] });
    if (start) {
      // What the user drew counts, unless the rectangle found around that number has all of the same pieces.
      const first = numbers.find((s) => s.n === 1), lies = (p, [l, t, r, b]) => p.rect && (p.rect[0] + p.rect[2]) / 2 > l && (p.rect[0] + p.rect[2]) / 2 < r && (p.rect[1] + p.rect[3]) / 2 > t && (p.rect[1] + p.rect[3]) / 2 < b;
      if (!pointed || page.pieces.some((p) => lies(p, start.rect) && !lies(p, first.rect))) first.rect = [...start.rect];
    }
    for (const step of numbers.sort((a, b) => a.run.base + a.n - b.run.base - b.n)) {
      const id = step.run.base + step.n, known = steps.find((s) => s.step === id);
      if (known) known.regions.push({ page: page.page, rect: step.rect });
      else steps.push({ step: id, regions: [{ page: page.page, rect: step.rect }] });
      step.run.expected = Math.max(step.run.expected, step.n); // a step can repeat its number on the next page
      run = step.run;
    }
    current = steps.at(-1);
  }
  for (const s of steps) delete s.ended;
  for (const s of steps) for (const r of s.regions) r.rect = r.rect.map((v) => Math.round(v * 10) / 10);
  return steps;
}
