// The white box with a faded picture that stands above a parts box: the booklet's sign that a model of its own starts here.
// The picture shows that model finished, and a large "2x" in the box says how often it is built.
// images: the pictures on the page, look: its canvas context, scale: canvas pixels per point, boxes: the pieces in this step's parts box.
export function ghostAbove(images, look, scale, pieces, within) {
  if (!pieces.length) return null;
  const top = Math.min(...pieces.map((r) => r[1])), pixel = (x, y) => look.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data, white = (d) => Math.min(d[0], d[1], d[2]) > 250;
  const found = images.filter((r) => within(r) && r[2] - r[0] > 15 && r[3] - r[1] > 10 && r[3] < top + 1).filter((r) => {
    // White all around it, and pale all over: nothing in it is as dark as a drawn line.
    const [l, t, R, b] = r, rim = [0.02, 0.5, 0.98].flatMap((k) => [[l + k * (R - l), t - 1], [l + k * (R - l), b + 1], [l - 1, t + k * (b - t)], [R + 1, t + k * (b - t)]]);
    if (rim.filter(([x, y]) => white(pixel(x, y))).length < 10) return false;
    const { data } = look.getImageData(Math.round(l * scale), Math.round(t * scale), Math.round((R - l) * scale), Math.round((b - t) * scale));
    let dark = 0, drawn = 0;
    for (let i = 0; i < data.length; i += 4) { const v = Math.min(data[i], data[i + 1], data[i + 2]); if (v < 250) drawn++; if (Math.max(data[i], data[i + 1], data[i + 2]) < 110) dark++; }
    return drawn > 0.1 * data.length / 4 && dark < 0.02 * drawn;
  });
  return found.length ? found.reduce((a, r) => [Math.min(a[0], r[0]), Math.min(a[1], r[1]), Math.max(a[2], r[2]), Math.max(a[3], r[3])]) : null;
}
