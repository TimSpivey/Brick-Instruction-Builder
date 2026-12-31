// Black arrows that run from a box, or from the page before, to the spot on the model where that small build goes (step 27 of set 21319).
// They are black with a white edge: a straight line, with corners in it at times, and a pointed head.
// image: { data, width, height } of the page, `scale` pixels per point. Returns [{ tip: [x, y], way: [dx, dy], start: [x, y] }] in points.
export function calloutArrows({ data, width: w, height: h }, scale) {
  const black = (x, y) => { if (x < 0 || y < 0 || x >= w || y >= h) return false; const i = (y * w + x) * 4; return data[i] < 70 && data[i + 1] < 70 && data[i + 2] < 70; };
  const white = (x, y) => { if (x < 0 || y < 0 || x >= w || y >= h) return false; const i = (y * w + x) * 4; return data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235; };
  const pt = (v) => Math.round(v * scale), found = [];
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    // How wide the black is across the arrow, `back` pixels behind the tip.
    const wide = (x, y, back) => { const X = x - dx * back, Y = y - dy * back; if (!black(X, Y)) return 0; let a = 0, b = 0; while (a < pt(9) && black(X + dy * (a + 1), Y + dx * (a + 1))) a++; while (b < pt(9) && black(X - dy * (b + 1), Y - dx * (b + 1))) b++; return a + b + 1; };
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      if (!black(x, y) || black(x + dx, y + dy)) continue;
      if (!black(x - dx * pt(3), y - dy * pt(3)) || !black(x - dx * pt(14), y - dy * pt(14)) || !black(x - dx * pt(8), y - dy * pt(8))) continue;
      const near = wide(x, y, pt(2)), mid = wide(x, y, pt(5)), far = wide(x, y, pt(8)), shaft = [15, 17, 19].map((v) => wide(x, y, pt(v)));
      if (near > pt(4) || mid < pt(1.8) || mid > pt(6) || far < pt(4) || far > pt(9.5) || far <= mid || shaft.some((v) => !v || v > pt(2))) continue;
      // The white edge on both sides of the line. Without it, it is some line of the model.
      const edged = [15, 17, 19].filter((v) => { const X = x - dx * pt(v), Y = y - dy * pt(v); return [1, -1].every((side) => { let n = 0; while (n < pt(2) && black(X + dy * side * n, Y + dx * side * n)) n++; return [1, 2, 3].some((o) => white(X + dy * side * (n + o), Y + dx * side * (n + o))); }); });
      if (edged.length < 2) continue;
      const at = [x / scale, y / scale], same = found.find((f) => f.way[0] === dx && f.way[1] === dy && Math.hypot(f.tip[0] - at[0], f.tip[1] - at[1]) < 6);
      if (!same) found.push({ tip: at, way: [dx, dy], from: [x, y] });
      else if ((at[0] - same.tip[0]) * dx + (at[1] - same.tip[1]) * dy > 0) Object.assign(same, { tip: at, from: [x, y] });
    }
  }
  // Back along the line, round its corners, to where it starts.
  for (const f of found) {
    let [x, y] = f.from, [dx, dy] = f.way.map((v) => -v);
    x += dx * pt(16); y += dy * pt(16);
    { let a = 0, b = 0; while (black(x + dy * (a + 1), y + dx * (a + 1))) a++; while (black(x - dy * (b + 1), y - dx * (b + 1))) b++; const c = (a - b) >> 1; x += dy * c; y += dx * c; }
    f.path = [f.tip];
    for (let n = 0; n < 6; n++) {
      let long = 0; while (black(x + dx, y + dy)) { x += dx; y += dy; long++; }
      f.path.push([x / scale, y / scale]);
      const turns = [[dy, dx], [-dy, -dx]].map(([a, b]) => { let best = 0; for (let o = 0; o < pt(2); o++) { let k = 0; while (k < pt(200) && black(x - dx * o + a * (k + 1), y - dy * o + b * (k + 1))) k++; if (k > best) best = k; } return { a, b, best }; }).sort((p, q) => q.best - p.best);
      if (turns[0].best < pt(8) || turns[1].best > pt(8)) break; // both ways: the frame of a box
      for (let o = 0; o < pt(2); o++) if (black(x - dx * o + turns[0].a * pt(4), y - dy * o + turns[0].b * pt(4))) { x -= dx * o; y -= dy * o; break; }
      [dx, dy] = [turns[0].a, turns[0].b];
    }
    f.start = [x / scale, y / scale]; delete f.from;
  }
  return found;
}
// The arrows that start at a box, also when they branch off from another one that does.
export function arrowsFrom(arrows, [l, t, r, b]) {
  const at = ([x, y]) => x > l - 5 && x < r + 5 && y > t - 5 && y < b + 5, on = ([x, y], path) => path.some((p, i) => i && x > Math.min(p[0], path[i - 1][0]) - 2 && x < Math.max(p[0], path[i - 1][0]) + 2 && y > Math.min(p[1], path[i - 1][1]) - 2 && y < Math.max(p[1], path[i - 1][1]) + 2);
  const list = arrows.filter((a) => at(a.start) && !at(a.tip));
  return [...list, ...arrows.filter((a) => !list.includes(a) && !at(a.tip) && list.some((o) => on(a.start, o.path)))];
}
