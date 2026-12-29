// "Paint the new pieces": on a step that the builder could not work out, the user brushes over the new pieces on the page, with the model of the step before
// in the other pane, and the builder tries that step again with it (../paint-step.js).
import { stepName } from './step-name.js';
const NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const make = (name, of) => { const node = document.createElementNS(NS, name); for (const [k, v] of Object.entries(of)) node.setAttribute(k, v); return node; };
const round = (v) => Math.round(v * 10) / 10;

// source: { page, step, rect(): the step's place on this page, load(): what was painted before, save(paint), changed(), closed(saved) }
export function createPaintStep(svg, source) {
  let view = null, strokes = [], page = null, saving = false, dirty = false, problem = '', dot = null, turn = 0;
  const isOpen = () => !$('paint-form').hidden, size = () => $('paint-size').valueAsNumber, wiping = () => $('paint-wipe').getAttribute('aria-pressed') === 'true';

  function render() {
    if (!isOpen()) return;
    const some = strokes.some((s) => !s.erase);
    $('paint-text').textContent = saving ? 'Saving your paint…' : problem || (page && page !== source.page ? `Your paint is on page ${page}.`
      : `Brush over the new piece${some ? 's. Paint all of what you can see of them, and nothing else.' : `s of ${stepName(source.step)} on the page. The model beside it is the one of the step before.`}`);
    $('paint-try').disabled = saving || !some;
    $('paint-undo').disabled = $('paint-clear').disabled = saving || !strokes.length;
    $('paint-cancel').disabled = saving;
  }
  const line = ({ points, size: wide, erase }) => make('polyline', { points: (points.length > 1 ? points : [points[0], points[0].map((v) => v + 0.01)]).map((p) => p.join()).join(' '), fill: 'none', stroke: erase ? '#000' : '#fff', 'stroke-width': wide, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  // Called when a page is drawn on screen.
  function draw(next) {
    view = next;
    svg.replaceChildren();
    if (!view) return;
    const { width, height } = view, whole = { x: 0, y: 0, width, height }, rect = source.rect();
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    if (rect) { const [l, t, r, b] = rect; svg.append(make('path', { class: 'mask', 'fill-rule': 'evenodd', d: `M0 0H${width}V${height}H0ZM${l} ${t}V${b}H${r}V${t}Z` })); }
    const mask = make('mask', { id: 'paint-mask', maskUnits: 'userSpaceOnUse', ...whole });
    mask.append(make('rect', { ...whole, fill: '#000' }), ...(page === source.page ? strokes.map(line) : []));
    dot = make('circle', { class: 'brush', r: size() / 2, cx: -100, cy: -100 });
    svg.append(mask, make('rect', { class: 'paint', ...whole, mask: 'url(#paint-mask)' }), dot);
  }
  function wipe(on) { $('paint-wipe').setAttribute('aria-pressed', on); }
  async function open() {
    const mine = ++turn;
    strokes = []; page = null; problem = ''; dirty = false; wipe(false);
    $('paint-form').hidden = false;
    svg.classList.add('drawing');
    source.changed(); render();
    const old = await source.load().catch(() => null);
    if (mine !== turn || !isOpen() || dirty || !old) return;
    ({ strokes, page } = old);
    draw(view); render();
  }
  function shut(saved) {
    turn++;
    $('paint-form').hidden = true;
    svg.classList.remove('drawing');
    source.closed(saved);
  }
  function leave() {
    if (!isOpen()) return true;
    if (saving || dirty && !confirm('Leave without using your paint?')) return false;
    shut(false);
    return true;
  }
  async function save() {
    saving = true; problem = ''; render();
    try { await source.save({ page, strokes }); saving = false; dirty = false; shut(true); }
    catch (e) { problem = `That did not work: ${e.message === 'Not allowed' ? 'the viewer has to be restarted once first' : e.message}.`; }
    saving = false; render();
  }
  function undo() { if (!strokes.length || saving) return; strokes.pop(); dirty = true; draw(view); render(); }

  const at = (m) => { const box = svg.getBoundingClientRect(); return [round((m.clientX - box.left) / box.width * view.width), round((m.clientY - box.top) / box.height * view.height)]; };
  const follow = (m) => { const [x, y] = at(m); dot?.setAttribute('cx', x); dot?.setAttribute('cy', y); };
  svg.addEventListener('pointermove', (m) => { if (isOpen() && view) follow(m); });
  svg.addEventListener('pointerdown', (e) => {
    if (!isOpen() || saving || !view || e.button) return;
    e.preventDefault();
    if (page !== source.page) { strokes = []; page = source.page; }
    const stroke = { size: size(), points: [at(e)], ...(wiping() && { erase: true }) };
    strokes.push(stroke); dirty = true; problem = '';
    draw(view); follow(e); render();
    let shown = svg.querySelector('mask').lastChild;
    svg.setPointerCapture(e.pointerId);
    const move = (m) => {
      for (const c of m.getCoalescedEvents?.() ?? [m]) { const p = at(c), last = stroke.points.at(-1); if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 0.7) stroke.points.push(p); }
      const now = line(stroke); shown.replaceWith(now); shown = now;
    };
    const stop = () => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', stop); svg.removeEventListener('pointercancel', stop); };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', stop); svg.addEventListener('pointercancel', stop);
  });
  $('paint-size').oninput = () => dot?.setAttribute('r', size() / 2);
  $('paint-wipe').onclick = () => wipe(!wiping());
  $('paint-undo').onclick = undo;
  $('paint-clear').onclick = () => { strokes = []; page = null; dirty = true; draw(view); render(); };
  $('paint-cancel').onclick = leave;
  $('paint-form').onsubmit = (e) => { e.preventDefault(); save(); };
  return { get open() { return isOpen(); }, begin: open, leave, draw, render, undo };
}
