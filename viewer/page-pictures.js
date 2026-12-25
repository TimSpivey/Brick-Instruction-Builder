// Finds the pictures and long lines on a booklet page, without drawing it.
const multiply = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

// Rectangles are [left, top, right, bottom] in PDF points with the origin at the page's top left.
export async function pictures(page, height, OPS) {
  const list = await page.getOperatorList();
  const images = [], lines = [];
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  list.fnArray.forEach((fn, i) => {
    const a = list.argsArray[i];
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() ?? m;
    else if (fn === OPS.transform) m = multiply(m, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (a[0]) m = multiply(m, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() ?? m;
    else if (fn === OPS.paintImageXObject) {
      const xs = [m[4], m[4] + m[0] + m[2]], ys = [m[5], m[5] + m[1] + m[3]];
      images.push([Math.min(...xs), height - Math.max(...ys), Math.max(...xs), height - Math.min(...ys)]);
    } else if (fn === OPS.constructPath && a[2] && a[0] !== OPS.endPath) {
      const [x0, y0, x1, y1] = a[2];
      const r = [x0, height - y1, x1, height - y0];
      const w = x1 - x0, h = y1 - y0;
      if ((w < 2 && h > 60) || (h < 2 && w > 60)) lines.push(r);
    }
  });
  return { images, lines };
}
