// First guess at the rectangle each step covers. Tim's corrections are kept separately.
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

export function layoutSteps(pages) {
  const steps = [], numbered = (t) => t.size >= 25 && t.size <= 28 && /^\d+$/.test(t.s), boxed = (page, t) => page.pieces.some((p) => !p.element && p.label[0] > t.x - 6 && p.label[3] <= t.y - t.size * 0.8 + 4 && t.y - t.size * 0.8 - p.label[3] < 40);
  let expected = 1, current = null, figures = 0;
  for (const page of pages) {
    const numbers = [], own = [];
    for (const t of page.big) {
      if (t.size < 25 || t.size > 28 || !/^\d+$/.test(t.s)) continue;
      const n = Number(t.s);
      if (n < expected || n > expected + 6 || numbers.some((o) => o.n === n)) continue;
      // The pictures of a minifigure can be numbered as large as steps. The step itself comes a page or so later, under the pieces it needs.
      if (!boxed(page, t) && pages.some((p) => p.page > page.page && p.page <= page.page + 3 && p.big.some((o) => numbered(o) && o.s === t.s && boxed(p, o)))) { own.push({ n: `Minifigure ${n}`, x: t.x, top: t.y - t.size * 0.8 }); continue; }
      numbers.push({ n, x: t.x, top: t.y - t.size * 0.8 });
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
      const last = !pages.some((p) => p.page > page.page && p.big.some((t) => t.size >= 25 && t.size <= 28 && /^\d+$/.test(t.s)));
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
    for (const step of numbers.sort((a, b) => a.n - b.n)) {
      const known = steps.find((s) => s.step === step.n);
      if (known) known.regions.push({ page: page.page, rect: step.rect });
      else steps.push({ step: step.n, regions: [{ page: page.page, rect: step.rect }] });
    }
    expected = Math.max(...numbers.map((s) => s.n)); // a step can repeat its number on the next page
    current = steps.at(-1);
  }
  for (const s of steps) delete s.ended;
  for (const s of steps) for (const r of s.regions) r.rect = r.rect.map((v) => Math.round(v * 10) / 10);
  return steps;
}
