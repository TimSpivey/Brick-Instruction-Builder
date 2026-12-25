import * as pdfjs from '/pdfjs/build/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/build/pdf.worker.min.mjs';

export function createPageView(stage, sheet, canvas, onDraw) {
  let task = null, doc = null, page = null, number = 0, zoom = 1, turn = 0, drawing = null;

  async function draw() {
    if (!page) return;
    const mine = ++turn;
    drawing?.cancel();
    const base = page.getViewport({ scale: 1 });
    const room = { w: stage.clientWidth - 24, h: stage.clientHeight - 24 };
    if (room.w <= 0 || room.h <= 0) return;
    const css = Math.min(room.w / base.width, room.h / base.height) * zoom;
    // Cap the pixel count so a deep zoom cannot exhaust memory.
    const dense = Math.min(devicePixelRatio, Math.sqrt(40e6 / (base.width * base.height * css * css)));
    const viewport = page.getViewport({ scale: css * dense });
    const next = document.createElement('canvas');
    next.width = Math.floor(viewport.width);
    next.height = Math.floor(viewport.height);
    const render = drawing = page.render({ canvas: next, viewport });
    try { await render.promise; } catch (e) {
      if (e.name === 'RenderingCancelledException') return;
      throw e;
    }
    if (mine !== turn) return;
    // Swap in the finished drawing at once, so the page never flashes blank.
    canvas.width = next.width; canvas.height = next.height;
    sheet.style.width = base.width * css + 'px'; sheet.style.height = base.height * css + 'px';
    sheet.hidden = false;
    canvas.getContext('2d').drawImage(next, 0, 0);
    onDraw({ page: page.pageNumber, width: base.width, height: base.height, scale: css });
  }
  const redraw = () => draw().catch(console.error);
  let timer;
  new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(redraw, 80); }).observe(stage);

  return {
    get count() { return doc?.numPages ?? 0; },
    async open(url) {
      const mine = task = (() => { task?.destroy(); return pdfjs.getDocument({
        url, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 20,
        wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/', cMapUrl: '/pdfjs/cmaps/', standardFontDataUrl: '/pdfjs/standard_fonts/',
      }); })();
      doc = page = null;
      sheet.hidden = true;
      let opened;
      try { opened = await mine.promise; } catch (e) { if (mine !== task) return false; throw e; }
      if (mine !== task) return false;
      doc = opened;
      return true;
    },
    async show(n) {
      number = n;
      const from = doc, next = await from.getPage(n);
      if (from !== doc || number !== n) return; // the user has moved on
      page = next;
      await draw();
    },
    // Draws part of a page, [left, top, right, bottom] in points, onto another canvas.
    async picture(n, rect, scale, target) {
      const from = doc, source = await from.getPage(n);
      if (from !== doc) return;
      target.width = Math.ceil((rect[2] - rect[0]) * scale); target.height = Math.ceil((rect[3] - rect[1]) * scale);
      await source.render({ canvas: target, viewport: source.getViewport({ scale, offsetX: -rect[0] * scale, offsetY: -rect[1] * scale }) }).promise;
    },
    zoomBy(f) { zoom = Math.min(8, Math.max(0.25, zoom * f)); redraw(); },
    fit() { zoom = 1; redraw(); },
  };
}
