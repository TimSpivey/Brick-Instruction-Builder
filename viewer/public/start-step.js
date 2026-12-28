// "Point out step 1": for a booklet where the program missed where building starts. The user draws a box around step 1 on its page,
// and the steps of the booklet are found again from there. The work is done by start-step.js in the viewer's server.
const NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const SMALLEST = 20; // points

// source: { page, pages, before(page): the number of steps found before that page, starts: what was pointed out before, show(page), changed(), save(start), saved(page) }
export function createStartStep(svg, source) {
  let view = null, rect = null, saving = false, problem = '';
  const isOpen = () => !$('start-form').hidden;

  function render() {
    if (!isOpen()) return;
    const before = source.before(source.page);
    $('start-page').value = source.page;
    $('start-page').max = source.pages;
    $('start-pages').textContent = `of ${source.pages}`;
    $('start-before').disabled = saving || source.page <= 1;
    $('start-next').disabled = saving || source.page >= source.pages;
    $('start-save').disabled = $('start-more').disabled = saving || !rect;
    $('start-more').hidden = !rect || !before;
    $('start-save').textContent = rect && before ? 'Building starts here, leave out what is before' : 'This is step 1';
    $('start-undo').hidden = !source.starts.length;
    $('start-undo').disabled = $('start-cancel').disabled = saving;
    $('start-text').textContent = saving ? 'Finding the steps from there…' : problem || (!rect ? 'Go to the page with step 1. Then drag a box around it on the page: its parts, its number and its picture.'
      : before ? `I found ${before} step${before === 1 ? '' : 's'} before this page. Leave ${before === 1 ? 'it' : 'them'} out, or is this a second build that starts counting at 1 again?` : 'If the box is not right, drag a new one.');
  }
  // Called when a page is drawn on screen.
  function draw(next) {
    view = next;
    svg.replaceChildren();
    if (!view) return;
    svg.setAttribute('viewBox', `0 0 ${view.width} ${view.height}`);
    if (!rect) return;
    const node = document.createElementNS(NS, 'rect'), [l, t, r, b] = rect;
    for (const [k, v] of Object.entries({ class: 'start', x: l, y: t, width: r - l, height: b - t })) node.setAttribute(k, v);
    svg.append(node);
  }
  function open() {
    rect = null; problem = '';
    $('start-form').hidden = false;
    svg.classList.add('drawing');
    source.changed();
    render();
  }
  function close() {
    if (!isOpen() || saving) return false;
    $('start-form').hidden = true;
    svg.classList.remove('drawing');
    source.changed();
    return true;
  }
  function go(page) {
    if (saving || !(page >= 1 && page <= source.pages)) return render();
    if (page !== source.page) { rect = null; problem = ''; source.show(page); }
    render();
  }
  async function save(start) {
    saving = true; problem = ''; render();
    const page = source.page;
    try { await source.save(start); saving = false; close(); await source.saved(page); }
    catch (e) { problem = `That did not work: ${e.message === 'Not allowed' ? 'the viewer has to be restarted once first' : e.message}.`; }
    saving = false;
    render();
  }

  svg.addEventListener('pointerdown', (e) => {
    if (!isOpen() || saving || !view || e.button) return;
    e.preventDefault();
    const box = svg.getBoundingClientRect(), old = rect;
    const at = (m) => [Math.min(view.width, Math.max(0, (m.clientX - box.left) / box.width * view.width)), Math.min(view.height, Math.max(0, (m.clientY - box.top) / box.height * view.height))];
    const from = at(e);
    svg.setPointerCapture(e.pointerId);
    const move = (m) => { const to = at(m); rect = [Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.max(from[0], to[0]), Math.max(from[1], to[1])]; draw(view); };
    const stop = (m) => {
      svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', stop); svg.removeEventListener('pointercancel', stop);
      if (m.type === 'pointercancel' || !rect || rect[2] - rect[0] < SMALLEST || rect[3] - rect[1] < SMALLEST) rect = old;
      problem = '';
      draw(view); render();
    };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', stop); svg.addEventListener('pointercancel', stop);
  });
  $('start').onclick = () => (isOpen() ? close() : open());
  $('start-cancel').onclick = close;
  $('start-before').onclick = () => go(source.page - 1);
  $('start-next').onclick = () => go(source.page + 1);
  $('start-page').onchange = (e) => go(Math.round(e.target.valueAsNumber));
  $('start-form').onsubmit = (e) => { e.preventDefault(); if (e.submitter !== $('start-save')) return; save({ page: source.page, rect, only: true }); };
  $('start-more').onclick = () => save({ page: source.page, rect, only: false });
  $('start-undo').onclick = () => save(null);
  return { get open() { return isOpen(); }, close, draw, render, turn: (by) => go(source.page + by), begin: open };
}
