// Draws the steps of a page on top of it: clickable outlines while no step is open,
// otherwise the mask, the adjustable rectangle and the clickable pieces.
const NS = 'http://www.w3.org/2000/svg';
const make = (name, attributes, parent) => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
  parent?.append(node);
  return node;
};
const place = (node, [l, t, r, b]) => { node.setAttribute('x', l); node.setAttribute('y', t); node.setAttribute('width', r - l); node.setAttribute('height', b - t); };
const HANDLES = { nw: [0, 1], n: [1], ne: [2, 1], e: [2], se: [2, 3], s: [3], sw: [0, 3], w: [0] };
const SMALLEST = 20; // points

export const contains = ([l, t, r, b], [x, y]) => x >= l && x <= r && y >= t && y <= b;

export function createOverlay(svg, { onStep, onPiece, onChange }) {
  function render(view, steps, active, pieces) {
    svg.replaceChildren();
    if (!view) return;
    const { width, height, scale } = view;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const outline = (step) => {
      for (const region of step.regions) {
        if (region.page !== view.page) continue;
        const node = make('rect', { class: 'step' }, svg);
        place(node, region.rect);
        make('title', {}, node).textContent = Number.isInteger(step.step) ? `Open step ${step.step}` : `Open ${step.step}`;
        node.addEventListener('click', () => onStep(step.step));
      }
    };
    if (!active) { steps.forEach(outline); return; }

    const region = active.regions.find((r) => r.page === view.page);
    if (!region) return;
    const mask = make('path', { class: 'mask', 'fill-rule': 'evenodd' }, svg);
    steps.filter((s) => s !== active).forEach(outline);
    const frame = make('rect', { class: 'frame' }, svg);
    for (const piece of pieces) {
      const node = make('rect', { class: 'item', tabindex: 0, role: 'button', 'aria-label': `Open piece ${piece.element ?? ''}` }, svg);
      place(node, [piece.rect[0] - 2, piece.rect[1] - 2, piece.rect[2] + 2, piece.rect[3] + 2]);
      const open = () => onPiece(piece);
      node.addEventListener('click', open);
      node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    }
    const size = 10 / scale;
    const handles = Object.entries(HANDLES).map(([name, sides]) => {
      const node = make('rect', { class: 'handle', width: size, height: size }, svg);
      node.style.cursor = name + '-resize';
      return { node, sides, name };
    });
    const update = () => {
      const [l, t, r, b] = region.rect;
      mask.setAttribute('d', `M0 0H${width}V${height}H0ZM${l} ${t}V${b}H${r}V${t}Z`);
      place(frame, region.rect);
      for (const { node, name } of handles) {
        // Keep handles on the page when the rectangle touches its edge.
        const x = name.includes('w') ? l : name.includes('e') ? r : (l + r) / 2, y = name.includes('n') ? t : name.includes('s') ? b : (t + b) / 2;
        node.setAttribute('x', Math.min(width - size, Math.max(0, x - size / 2)));
        node.setAttribute('y', Math.min(height - size, Math.max(0, y - size / 2)));
      }
    };
    const drag = (node, move) => {
      node.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        e.preventDefault();
        node.setPointerCapture(e.pointerId);
        const from = [e.clientX, e.clientY], start = [...region.rect];
        const step = (m) => { region.rect = move(start, (m.clientX - from[0]) / scale, (m.clientY - from[1]) / scale).map((v) => Math.round(v * 10) / 10); update(); };
        const stop = (last) => {
          node.removeEventListener('pointermove', step);
          node.removeEventListener('pointerup', stop);
          node.removeEventListener('pointercancel', stop);
          if (last.type === 'pointercancel') { region.rect = start; update(); }
          else if (region.rect.some((v, i) => v !== start[i])) onChange(active);
        };
        node.addEventListener('pointermove', step);
        node.addEventListener('pointerup', stop);
        node.addEventListener('pointercancel', stop);
      });
    };
    drag(frame, ([l, t, r, b], dx, dy) => {
      dx = Math.min(width - r, Math.max(-l, dx)); dy = Math.min(height - b, Math.max(-t, dy));
      return [l + dx, t + dy, r + dx, b + dy];
    });
    for (const { node, sides } of handles) drag(node, (start, dx, dy) => {
      const rect = [...start];
      for (const side of sides) {
        const vertical = side % 2, value = start[side] + (vertical ? dy : dx);
        rect[side] = side < 2 ? Math.min(rect[side + 2] - SMALLEST, Math.max(0, value)) : Math.max(rect[side - 2] + SMALLEST, Math.min(vertical ? height : width, value));
      }
      return rect;
    });
    update();
  }
  return { render };
}
