// Finds the pictures, long lines and framed boxes on a booklet page, without drawing it.
const multiply = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

// Rectangles are [left, top, right, bottom] in PDF points with the origin at the page's top left.
export async function pictures(page, height, OPS) {
  const list = await page.getOperatorList();
  const images = [], lines = [], frames = [], signs = [];
  const fills = [];
  let colour = '';
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  list.fnArray.forEach((fn, i) => {
    const a = list.argsArray[i];
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() ?? m;
    else if (fn === OPS.transform) m = multiply(m, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (a[0]) m = multiply(m, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() ?? m;
    else if (fn === OPS.setFillRGBColor) colour = typeof a[0] === 'string' ? a[0] : `#${Array.from(a).slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    else if (fn === OPS.paintImageXObject) {
      const xs = [m[4], m[4] + m[0] + m[2]], ys = [m[5], m[5] + m[1] + m[3]];
      images.push([Math.min(...xs), height - Math.max(...ys), Math.max(...xs), height - Math.min(...ys)]);
    } else if (fn === OPS.constructPath && a[2] && a[0] !== OPS.endPath) {
      const [x0, y0, x1, y1] = a[2];
      const r = [x0, height - y1, x1, height - y0];
      const w = x1 - x0, h = y1 - y0;
      // Signs are white squares of one size: with a number in it a sticker that goes on, without one that the model is turned.
      if (w > 43 && w < 47 && Math.abs(w - h) < 1 && /^#f[c-f]f[c-f]f[c-f]$/i.test(colour) && !signs.some((s) => s.every((v, k) => Math.abs(v - r[k]) < 2))) signs.push(r);
      if ((w < 2 && h > 60) || (h < 2 && w > 60)) lines.push(r);
      // A box can be drawn as a shape: a colored one, and its dark edge right on top of it. A white one is a sign.
      const pale = (c) => /^#[0-9a-f]{6}$/i.test(c) && [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
      if (w > 18 && h > 18) {
        const now = pale(colour);
        if (now && Math.max(...now) > 150 && Math.min(...now) < 252) fills.push(r);
        const under = now && Math.max(...now) < 60 && fills.find((f) => r.every((v, k) => Math.abs(v - f[k]) < 1));
        if (under && !frames.includes(under)) frames.push(under);
      }
    }
  });
  return { images, lines, frames, signs };
}
