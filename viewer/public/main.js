import { createPageView } from './page-view.js';
import { createModelView } from './model-view.js';
import { createOverlay, contains } from './step-overlay.js';
import { createChecks } from './step-checks.js';
import { createBuildBar } from './build-bar.js';
import { createAddSet } from './add-set.js';
import { createReport } from './report.js';
import { createByHand } from './by-hand.js';
import { openPiece, closePieces } from './piece-window.js';
import { chooseBuilds } from './export-dialog.js';
import { createPaintStep } from './paint-step.js';
import { createStartStep } from './start-step.js';
import { createStepTree, mark, STATES } from './step-tree.js';
import { createChoices } from './choices.js';
import { createMovePart } from './move-part.js';
import { buildOf, numberOf, stepName } from './step-name.js';

const $ = (id) => document.getElementById(id);
const saved = new URLSearchParams(location.hash.slice(1));
const state = { booklet: null, page: 1, step: null }; // step is null while no step is open
let files = { booklets: [], models: [] };
let set = null;      // scan of the current set, with corrections
let steps = [];      // steps of the current booklet; regions are the corrected ones where they exist
let drawn = null;    // the page currently on screen

const pageView = createPageView($('page-stage'), $('sheet'), $('page-canvas'), (view) => { drawn = view; showOverlay(); });
const modelView = createModelView($('model-stage'), placePrint);
const overlay = createOverlay($('overlay'), { onStep: (n) => openStep(n, state.page), onPiece: (piece) => openPiece(piece, $('model-stage').getBoundingClientRect(), book), onChange: saveRectangles });
createAddSet(async (name, booklet) => { await refreshFiles(); await openBooklet(`${name}/${booklet}`); });
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v) || lo));
const setName = () => state.booklet.split('/')[0];
const fileName = () => state.booklet.split('/').at(-1);
const checks = createChecks({
  get booklet() { return state.booklet && fileName(); },
  // Every booklet of the set, in order: the build runs on from one into the next.
  get booklets() {
    return (set?.booklets ?? []).map((b) => ({ name: b.booklet, steps: b.steps.map((s) => s.step), address: `/api/checks?set=${encodeURIComponent(set.set)}&booklet=${encodeURIComponent(b.booklet)}` }));
  },
  get step() { return state.step; },
  save: async (body) => { await post('/api/checks', { booklet: fileName(), ...body }); done = null; showDone(); },
  open: (step, booklet = fileName()) => goTo(booklet, step),
  changed: () => showTree(),
  next: () => tree.openNext(),
  get hidden() { return choices.isOpen; },
}, modelView);
const buildBar = createBuildBar({
  get set() { return state.booklet && setName(); },
  get booklet() { return fileName(); },
  get step() { return state.step; },
  save: (body) => post('/api/build', body),
  open: (step, booklet) => goTo(booklet, step),
  changed: () => { showTree(); if (state.step && !$('model-empty').hidden && shown && !shown.includes('|') && !byHand.open && !painter.open) sayEmpty(); },
  hasOptions: (booklet, step) => !!outlook[booklet]?.[step]?.options,
  hand: async (step, booklet, options) => { if (state.step !== step || fileName() !== booklet) await goTo(booklet, step); if (state.step === step) placeByHand(options); },
  paint: async (step, booklet) => { if (state.step !== step || fileName() !== booklet) await goTo(booklet, step); if (state.step === step && !byHand.open) { choices.close(); peek = ''; showPeek(); painter.begin(); } },
  get busy() { return byHand.open || painter.open || mover.open; },
  nameOf: (booklet) => bookletName(`${setName()}/${booklet}`).toLowerCase(),
  scanned(read) { if (set?.set === setName() && !byHand.open && !pointer.open && !painter.open && read !== undefined && (set.read ?? null) !== read) reread(state.page, state.step); },
  async point({ booklet } = {}) { if (booklet && booklet !== fileName()) await openBooklet(`${setName()}/${booklet}`); pointer.begin(); },
});
const byHand = createByHand({
  get set() { return setName(); },
  get booklet() { return fileName(); },
  get step() { return state.step; },
  save: (body) => post('/api/hand', { booklet: fileName(), step: state.step, ...body }),
  check: (body) => post('/api/hand-check', body),
  mirror: (body) => post('/api/hand-mirror', body),
  changed: () => showTree(),
  async leave(saved) {
    shown = null;
    if (saved) await reload().catch(() => {});
    showTree();
    await showModel();
    if (saved) await afterLock({ booklet: fileName(), step: state.step, ...saved });
  },
}, modelView);
// A step in which a part of the model moves: how far, with a slider.
const mover = createMovePart({
  load: async () => { const response = await fetch('/api/move?' + new URLSearchParams({ set: setName(), booklet: fileName(), step: state.step })); if (!response.ok) throw new Error(await response.text()); return response.json(); },
  save: (degrees) => post('/api/move', { booklet: fileName(), step: state.step, degrees }),
  async leave(saved) { shown = null; if (saved) await reload().catch(() => {}); showTree(); await showModel(); if (saved) await buildBar.load().catch(() => {}); },
}, modelView);
$('move').onclick = () => {
  if (byHand.open || !painter.leave()) return;
  closePieces(); choices.close(); checks.show(null);
  for (const id of ['compare-tools', 'model-empty', 'hand', 'join', 'move', 'export-step', 'export-all', 'export-format']) $(id).hidden = true;
  $('view-reset').hidden = false;
  $('model-message').textContent = '';
  mover.start();
};
// What a saved step changed besides itself.
function alsoChanged(saved) {
    const list = (n) => { // [3, 4, 5, 8] is "steps 3 to 5, 8"
      const runs = [];
      for (const s of n) if (runs.at(-1)?.at(-1) === s - 1) runs.at(-1).push(s); else runs.push([s]);
      return `step${n.length > 1 ? 's' : ''} ${runs.map((r) => (r.length > 1 ? `${numberOf(r[0])} to ${numberOf(r.at(-1))}` : numberOf(r[0]))).join(', ')}`;
    };
    return [saved.changed.length ? `The same pieces were moved in ${list(saved.changed)}.` : '', saved.stale.length ? `I could not change ${list(saved.stale)}, which still show the old model.` : '',
      saved.joinedLater ? 'A later booklet holds a copy of this model, which was not changed.' : '', saved.viewed ? '' : 'I could not find how the model stands on this page, so the printed picture may not lie over it well.'].filter(Boolean).join(' ');
}
const reread = (page, step = null) => { set = null; return openBooklet(state.booklet, page, step); }; // the steps were found again
const pointer = createStartStep($('overlay'), {
  get page() { return state.page; },
  get pages() { return pageView.count; },
  get starts() { return set?.starts?.[fileName()] ?? []; },
  before: (page) => steps.filter((s) => Number.isInteger(s.step) && s.regions[0].page < page).length,
  show: showPage,
  changed() { closeStep(); showOverlay(); },
  save: (start) => post('/api/start', { booklet: fileName(), start }),
  async saved(page) { await reread(page); const first = steps.findLast((s) => numberOf(s.step) === 1 && s.regions[0].page <= page) ?? steps[0]; if (first) await openStep(first.step); await buildBar.load(); },
});
const painter = createPaintStep($('overlay'), {
  get page() { return state.page; },
  get step() { return state.step; },
  rect: () => activeStep()?.regions.find((r) => r.page === state.page)?.rect,
  load: async () => (await fetch(`/api/paint?set=${encodeURIComponent(setName())}&booklet=${encodeURIComponent(fileName())}&step=${state.step}`)).json(),
  save: (paint) => post('/api/paint', { booklet: fileName(), step: state.step, ...paint }),
  changed() { closePieces(); showOverlay(); showBefore(); buildBar.load().catch(() => {}); },
  async closed(saved) { shown = null; showOverlay(); if (saved) { buildBar.watch(); await refreshFiles().catch(() => {}); } await showModel(); await buildBar.load().catch(() => {}); },
});
// While painting, the other pane shows the model that the new pieces go on.
async function showBefore() {
  const base = `${setName()}/${fileName().replace(/\.pdf$/i, '')}/step-${String(state.step - 1).padStart(3, '0')}`, file = files.models.find((m) => m.path === base + '.ldr' || m.path === base + '.mpd');
  shown = 'before';
  choices.close();
  checks.show(null);
  $('compare-tools').hidden = $('hand').hidden = $('join').hidden = $('move').hidden = $('export-step').hidden = $('export-all').hidden = $('export-format').hidden = true;
  $('view-reset').hidden = !file; $('model-empty').hidden = !!file;
  $('model-title').textContent = `${stepName(state.step - 1).replace(/^s/, 'S')}, before the new pieces`;
  $('model-message').textContent = '';
  if (!file) { modelView.clear(); $('model-empty').textContent = 'The step before has no model.'; return; }
  try { await modelView.open('/api/model?path=' + encodeURIComponent(file.path)); } catch (e) { $('model-message').textContent = `The model could not be loaded: ${e.message}`; }
}
function placeByHand(options) {
  if (!Number.isInteger(state.step) || byHand.open || !painter.leave()) return;
  mover.close();
  closePieces();
  choices.close();
  checks.show(null);
  $('compare-tools').hidden = $('model-empty').hidden = $('view-reset').hidden = $('hand').hidden = $('join').hidden = $('move').hidden = true;
  $('export-step').hidden = $('export-all').hidden = $('export-format').hidden = true;
  $('view-reset').hidden = false;
  $('model-message').textContent = $('model-about').textContent = '';
  modelView.clear();
  byHand.start(options);
  showTree();
}
$('hand').onclick = () => placeByHand();
$('join').onclick = () => placeByHand(partReady() ? { alone: 'no' } : { join: 'yes' });
// What the small pictures of this step lead to is put together, and the step itself has no model yet: that part goes on the model of the step before.
function partReady() {
  const modelOf = (step) => files.models.some((m) => m.path.replace(/\.(ldr|mpd)$/, '') === `${setName()}/${fileName().replace(/\.pdf$/i, '')}/step-${String(step).padStart(3, '0')}`), pictures = outlook[fileName()]?.[state.step]?.pictures ?? [];
  return pictures.length > 0 && pictures.every((p) => ['built', 'hand'].includes(p)) && !modelOf(state.step) && modelOf(state.step - 1);
}
// Whether the part of this step is still built apart and may go on the rest of the model here.
async function offerJoin() {
  $('join').hidden = $('move').hidden = true;
  const { step } = state, booklet = fileName(), answer = await fetch('/api/join?' + new URLSearchParams({ set: setName(), booklet, step })).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (state.step === step && fileName() === booklet && !byHand.open && !mover.open) { $('join').hidden = !(answer?.join || partReady()) || $('hand').hidden; if (answer?.move) { $('move').hidden = false; $('hand').hidden = true; } }
}
const report = createReport({
  get booklet() { return fileName(); },
  get step() { return state.step; },
  get title() { return state.step ? `${stepName(state.step)} of ${bookletName(state.booklet).toLowerCase()}` : `${bookletName(state.booklet).toLowerCase()} (no step is open)`; },
  get regions() { return activeStep()?.regions ?? []; },
  get hasModel() { return !!state.step && $('model-empty').hidden; },
  save: (body) => post('/api/report', body),
}, checks, pageView, modelView);
// "Booklet 2": where a booklet comes in its set.
const bookletName = (path, paths = files.booklets.map((b) => b.path)) => `Booklet ${paths.filter((p) => p.split('/')[0] === path.split('/')[0]).indexOf(path) + 1}`;
const activeStep = () => steps.find((s) => s.step === state.step) ?? null;

// ---- The step tree, and the options of a pending step ----
let outlook = {};       // per booklet and step: how many options it has, and the states of its small pictures
let redo = false;       // the options of a step that has an answer already were asked for
let locking = false, keepDone = false;
let done = null;        // what was locked in last: { booklet, step, text, undo }
const goTo = (booklet, step) => (booklet === fileName() ? openStep(step) : openBooklet(`${setName()}/${booklet}`, 1, step));
async function loadOutlook() {
  const name = setName(), response = await fetch('/api/outlook?set=' + encodeURIComponent(name));
  if (response.ok && state.booklet && name === setName()) outlook = await response.json();
}
// Reads again what a change on the server may have touched.
async function reload() { await refreshFiles(); await checks.load(); }
function stateOf(booklet, step) {
  const known = checks.of(booklet, step), stop = buildBar.stopAt(booklet, step), before = buildBar.modelStep(booklet, step);
  if (before !== step) return stateOf(booklet, before) === 'checked' ? 'checked' : 'solved'; // it only shows the finished model
  if (known?.state) return known.state;
  if (known) return stop?.kind === 'guess' ? 'pending' : stop?.kind === 'ghost' ? 'again' : 'solved';
  if (outlook[booklet]?.[step]?.options) return ['clear', 'locked'].includes(outlook[booklet][step].ahead) ? 'solved' : 'pending'; // past a pending step, there is an answer before there is a model
  return stop && !['stopped', 'cut off', 'waits', 'part', 'error'].includes(stop.kind) ? 'none' : 'empty';
}
const tree = createStepTree({
  get set() { return state.booklet && setName(); },
  get booklets() { return (set?.set === setName() ? set.booklets : []).map((b) => ({ name: b.booklet, steps: b.steps.map((s) => s.step) })); },
  get booklet() { return fileName(); },
  get step() { return state.step; },
  get small() { return byHand.small; },
  stateOf,
  // Once a step has its model, its small pictures are part of that.
  pictures(booklet, step) { const whole = checks.of(booklet, step) && stateOf(booklet, step); return (outlook[booklet]?.[step]?.pictures ?? []).map((own) => (whole ? (whole === 'checked' ? 'checked' : 'solved') : own === 'missed' ? 'none' : own === 'printed' ? 'empty' : 'solved')); },
  names(booklet, step) { return outlook[booklet]?.[step]?.names ?? []; },
  async open(booklet, step, small) {
    const same = booklet === fileName() && step === state.step;
    if (same && byHand.open && (byHand.small === small || !byHand.leave())) return;
    if (!same) { await goTo(booklet, step); if (state.step !== step || fileName() !== booklet) return; }
    if (small > 0) placeByHand({ small }); // one that was not built yet is only seen on the page
  },
});
function showTree() {
  if (!state.booklet || set?.set !== setName()) return;
  tree.render();
  const own = state.step && stateOf(fileName(), state.step);
  if (!painter.open) $('model-title').textContent = state.step ? `${bookletName(state.booklet)}, ${stepName(state.step)}` : '';
  const html = own ? `${mark(own)}${STATES[own]}` : '';
  if ($('step-state').dataset.state !== (own || '')) { $('step-state').dataset.state = own || ''; $('step-state').innerHTML = html; }
}
const choices = createChoices({
  async load() {
    const response = await fetch('/api/options?' + new URLSearchParams({ set: setName(), booklet: fileName(), step: state.step }));
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  },
  lock: lockIn,
  none: () => placeByHand(),
  back() { redo = false; shown = null; showModel(); },
}, modelView);
// Shows the options of the open step if it is pending, or if they were asked for. Gives false for any other step.
function showOptions() {
  const own = outlook[fileName()]?.[state.step];
  if (!own?.options || !(redo || own.ahead || stateOf(fileName(), state.step) === 'pending')) return false;
  const key = `options|${fileName()}/${state.step}|${own.key}|${redo}`;
  if (key === shown) return true;
  shown = key;
  checks.show(null);
  for (const id of ['compare-tools', 'model-empty', 'hand', 'join', 'move', 'export-step', 'export-all', 'export-format']) $(id).hidden = true;
  $('view-reset').hidden = false;
  $('print-mix').value = 0;
  $('model-message').textContent = '';
  const first = own.ahead && stepName(own.first), later = `The build places it once ${first} has its model.`;
  $('options-text').textContent = own.ahead ? `${{ clear: 'There is one clear answer here', locked: 'You locked this in', pending: 'Which one matches the booklet?' }[own.ahead]}${own.ahead === 'pending' ? '' : '.'} The pieces of ${first} are not shown, as that step is still pending. ${later}` : redo ? 'Nothing changes unless you lock in an option.' : 'Which one matches the booklet?';
  choices.open(redo).catch((e) => { console.error(e); if (shown === key) $('model-message').textContent = `The options could not be shown: ${e.message}`; });
  return true;
}
async function lockIn(n) {
  const booklet = fileName(), { step } = state, { key } = outlook[booklet][step];
  locking = true;
  choices.busy(true);
  $('options-text').textContent = outlook[booklet][step].ahead ? 'Saving…' : 'Saving, and finding how the model stands on the page. This can take a minute…';
  try {
    const saved = await post('/api/options', { booklet, step, n, key });
    locking = false; redo = false; shown = null;
    await reload();
    await afterLock({ booklet, step, ...saved });
  } catch (e) { locking = false; if (state.step === step && fileName() === booklet) $('options-text').textContent = `Not locked in: ${e.message}.`.replace(/\.\.$/, '.'); }
  finally { locking = false; choices.busy(false); }
}
// Tells what was locked in, and opens the next pending step if that is wanted.
async function afterLock(saved) {
  const { booklet, step } = saved, more = alsoChanged(saved), rest = set.booklets.find((b) => b.booklet === booklet).steps.some((s) => buildOf(s.step) === buildOf(step) && s.step > step && !checks.of(booklet, s.step));
  done = { booklet, step, undo: saved.undo, more: rest, text: saved.ahead ? `${stepName(step).replace(/^s/, 'S')} is locked in. Carry on building, and I use it to settle ${stepName(saved.ahead)}.` : `${stepName(step).replace(/^s/, 'S')} is ${saved.checked ? 'checked' : 'saved'}.${saved.unchecked ? ` It is not marked as checked, because ${saved.unchecked}.` : ''}${more ? ` ${more}` : ''}` };
  if ((saved.checked || saved.ahead) && $('go-on-check').checked && fileName() === booklet && state.step === step) { keepDone = true; try { showTree(); tree.openPending(); } finally { keepDone = false; } }
  showDone();
}
function showDone() {
  $('done').hidden = !done;
  if (!done) return;
  $('done-text').textContent = done.text;
  $('done-undo').hidden = !done.undo;
  $('done-build').hidden = !done.more || buildBar.running;
}
$('done-undo').onclick = async () => {
  const { booklet, step, undo } = done;
  try { await post('/api/options', { booklet, step, undo }); done = null; shown = null; await reload(); await goTo(booklet, step); showDone(); }
  catch (e) { done = { ...done, undo: null, text: `That could not be undone: ${e.message}.` }; showDone(); }
};
$('done-build').onclick = async () => {
  const { booklet, step } = done;
  try { await post('/api/build', { action: 'from', booklet, step }); done = null; buildBar.watch(); if ($('go-on-check').checked) $('build-follow').checked = false; await buildBar.load(); }
  catch (e) { done = { ...done, more: false, text: `The build did not start: ${e.message}` }; }
  showDone();
};
$('options-open').onclick = () => { redo = true; showModel(); };

// ---- Another picture of the booklet in place of this step's: that of the next step, or of the last one of this build ----
let peek = '', peeked = '';
const peekStep = (which) => { const at = steps.findIndex((s) => s.step === state.step); return which === 'next' ? steps[at + 1] : steps.findLast((s) => Number.isInteger(s.step) && buildOf(s.step) === buildOf(state.step)); };
async function showPeek() {
  for (const b of $('peeks').children) { b.setAttribute('aria-pressed', b.dataset.peek === peek); b.disabled = !!b.dataset.peek && !(state.step && peekStep(b.dataset.peek)); }
  const other = peek && state.step ? peekStep(peek) : null, box = $('peek');
  box.hidden = !other;
  const key = other ? `${fileName()}/${other.step}/${$('page-stage').clientWidth}x${$('page-stage').clientHeight}` : '';
  if (key === peeked) return;
  peeked = key;
  if (!other) return;
  const { page, rect } = other.regions[0], canvas = box.querySelector('canvas'), room = [$('page-stage').clientWidth - 24, $('page-stage').clientHeight - 56], by = Math.min(room[0] / (rect[2] - rect[0]), room[1] / (rect[3] - rect[1]));
  box.querySelector('p').textContent = stepName(other.step).replace(/^s/, 'S');
  canvas.style.width = (rect[2] - rect[0]) * by + 'px';
  canvas.width = canvas.height = 0;
  await pageView.picture(page, rect, by * devicePixelRatio, canvas).catch(console.error);
}
$('peeks').onclick = (e) => { const b = e.target.closest('button'); if (b) { peek = b.dataset.peek; showPeek(); } };
new ResizeObserver(() => showPeek()).observe($('page-stage'));
// Menus close when something else is clicked.
addEventListener('pointerdown', (e) => { for (const m of document.querySelectorAll('details.menu[open]')) if (!m.contains(e.target)) m.open = false; });
try { $('go-on-check').checked = localStorage.getItem('go-on') !== 'no'; } catch { /* not kept then */ }
$('go-on-check').onchange = (e) => { try { localStorage.setItem('go-on', e.target.checked ? 'yes' : 'no'); } catch { /* not kept then */ } };

function saveState() {
  $('steps-link').href = `/steps.html?${new URLSearchParams({ set: setName(), booklet: fileName(), page: state.page })}`;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(state)) if (v) p.set(k, v);
  history.replaceState(null, '', '#' + p);
}
async function post(address, body) {
  const response = await fetch(address, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ set: setName(), ...body }) });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

// ---- Set and booklet ----
const book = {
  get set() { return set.set; },
  part: (element) => set.parts[element] ?? null,
  async saveElement(piece, element) { await post('/api/element', { picture: piece.picture, element }); piece.element = element; piece.sure = true; },
  async savePart(element, part, colour) { await post('/api/part', { element, part, colour }); set.parts[element] = { part, colour, checked: true }; },
};
async function loadSet(name) {
  if (set?.set === name) return;
  const response = await fetch('/api/set?set=' + encodeURIComponent(name));
  if (!response.ok) throw new Error(await response.text());
  set = await response.json() ?? { set: name, booklets: [], inventory: [], parts: {}, rectangles: {}, elements: {}, unscanned: true };
  for (const b of set.booklets) for (const p of b.pieces) if (set.elements[p.picture]) { p.element = set.elements[p.picture]; p.sure = true; }
  $('elements').replaceChildren(...set.inventory.map((p) => new Option(p.element, p.element)));
}
const copy = (regions) => regions.map((r) => ({ page: r.page, rect: [...r.rect] }));
async function openBooklet(path, page = 1, step = null) {
  if (!byHand.leave() || !painter.leave()) { $('set').value = setName(); return; }
  pointer.close();
  closeStep();
  state.booklet = path;
  $('parts-link').href = '/parts.html?set=' + encodeURIComponent(setName());
  steps = [];
  if (set?.set !== setName()) { checks.forget(); outlook = {}; done = null; }
  $('set').value = setName();
  $('page-message').textContent = 'Opening booklet…';
  try {
    await loadSet(setName());
    if (state.booklet !== path) return;
    const found = set.booklets.find((b) => b.booklet === fileName());
    steps = (found?.steps ?? []).map((s) => {
      const mine = set.rectangles[`${fileName()}/${s.step}`];
      return { step: s.step, detected: s.regions, corrected: !!mine, regions: copy(mine?.regions ?? s.regions) };
    });
    await Promise.all([checks.load(), loadOutlook()]);
    if (state.booklet !== path) return;
    showTree();
    if (!await pageView.open('/booklets/' + path.split('/').map(encodeURIComponent).join('/'))) return;
    if (step && steps.some((s) => s.step === step)) await openStep(step, page);
    else await showPage(page);
    if (set.unscanned) $('page-message').textContent = 'The steps show up here once "Build this set" has read the booklets.';
  } catch (e) { console.error(e); $('page-message').textContent = `The booklet could not be opened: ${e.message}`; }
}

// ---- Page ----
function showOverlay() {
  if (painter.open) return painter.draw(drawn?.page === state.page ? drawn : null);
  if (pointer.open) return pointer.draw(drawn?.page === state.page ? drawn : null);
  if (!drawn || drawn.page !== state.page) return overlay.render(null);
  const active = activeStep(), rect = active?.regions.find((r) => r.page === state.page)?.rect;
  const all = set?.booklets.find((b) => b.booklet === fileName())?.pieces ?? [];
  const pieces = rect ? all.filter((p) => p.page === state.page && contains(rect, [(p.rect[0] + p.rect[2]) / 2, (p.rect[1] + p.rect[3]) / 2])) : [];
  overlay.render(drawn, steps, active, pieces);
}
async function showPage(page) {
  if (!pageView.count) return;
  state.page = clamp(page, 1, pageView.count);
  if (state.step && !activeStep().regions.some((r) => r.page === state.page)) closeStep();
  saveState();
  showOverlay();
  showStepTools();
  try { await pageView.show(state.page); $('page-message').textContent = ''; }
  catch (e) { console.error(e); $('page-message').textContent = `Page ${state.page} could not be drawn: ${e.message}`; }
}

// ---- Step ----
function showStepTools() {
  const step = activeStep();
  report.moved();
  pointer.render(); painter.render();
  for (const id of ['step-pages', 'page-add', 'page-remove', 'rect-reset', 'step-close', 'peeks']) $(id).hidden = !step;
  showPeek();
  $('split').classList.toggle('with-step', !!step);
  if (!step) return;
  const pages = step.regions.map((r) => r.page);
  // A step over several pages gets a button for each of them.
  $('step-pages').replaceChildren(`${stepName(step.step).replace(/^s/, 'S')} on page${pages.length > 1 ? 's' : ''} `, ...(pages.length < 2 ? pages : pages.map((page) => {
    const button = Object.assign(document.createElement('button'), { textContent: page, onclick: () => showPage(page) });
    button.setAttribute('aria-pressed', page === state.page);
    return button;
  })));
  $('page-add').hidden = pages.at(-1) >= pageView.count;
  $('page-remove').hidden = pages.length < 2;
  $('rect-reset').hidden = !step.corrected;
}
async function openStep(n, page) {
  pointer.close();
  if (state.step !== n) { redo = false; peek = ''; if (!keepDone) done = null; }
  const step = steps.find((s) => s.step === n);
  if (!step || state.step !== n && !(byHand.leave() && painter.leave())) return;
  if (state.step !== n) { closePieces(); mover.close(); }
  state.step = n;
  showTree(); showDone();
  showModel();
  await showPage(step.regions.some((r) => r.page === page) ? page : step.regions[0].page);
}
function closeStep() {
  if (!state.step || !byHand.leave() || !painter.leave()) return;
  state.step = null;
  shown = null;
  mover.close();
  closePieces();
  modelView.clear();
  choices.close();
  checks.show(null);
  showTree();
  showStepTools();
  showOverlay();
  saveState();
}
async function saveRectangles(step, reset = false) {
  step.regions.sort((a, b) => a.page - b.page);
  const key = `${fileName()}/${step.step}`;
  try {
    await post('/api/rectangles', { booklet: fileName(), step: step.step, regions: reset ? null : step.regions });
    step.corrected = !reset;
    if (reset) delete set.rectangles[key]; else set.rectangles[key] = { regions: copy(step.regions) };
    $('page-message').textContent = '';
  } catch (e) { $('page-message').textContent = `The change was not saved: ${e.message}`; }
  showStepTools();
  showOverlay();
}
$('page-add').onclick = async () => {
  const step = activeStep(), page = step.regions.at(-1).page + 1;
  step.regions.push({ page, rect: [0, 0, drawn.width, drawn.height] });
  await saveRectangles(step);
  showPage(page);
};
$('page-remove').onclick = async () => {
  const step = activeStep();
  step.regions = step.regions.filter((r) => r.page !== state.page);
  await saveRectangles(step);
  showPage(step.regions[0].page);
};
$('rect-reset').onclick = async () => {
  const step = activeStep();
  step.regions = copy(step.detected);
  await saveRectangles(step, true);
  showPage(step.regions.some((r) => r.page === state.page) ? state.page : step.regions[0].page);
};

// ---- Model of the open step: models/<set>/<booklet>/step-001.ldr (or .mpd) ----
let shown = null; // "path|step|modified" of the model on screen
// Why there is no model: a step goes on the ones before it, so the first of those without a model is what it waits for.
function sayEmpty() {
  const waits = buildBar.waitsFor(fileName(), state.step), text = 'This step is not built yet.';
  if (!waits) { $('model-empty').textContent = text; return; }
  const name = stepName(waits.step), open = Object.assign(document.createElement('button'), { type: 'button', textContent: `Open ${name}` });
  open.onclick = () => goTo(fileName(), waits.step);
  $('model-empty').replaceChildren(`${text} It goes on the model of the steps before it, and ${name} has no model yet${waits.stopped ? '. The build stopped there and needs you' : ''}.`, document.createElement('br'), open);
}
async function showModel() {
  if (!state.step || byHand.open || painter.open || mover.open || locking) return;
  if (showOptions()) return;
  choices.close();
  const from = buildBar.modelStep(fileName(), state.step); // another step when this one only shows the finished model
  const base = `${setName()}/${fileName().replace(/\.pdf$/i, '')}/step-${String(from).padStart(3, '0')}`;
  const file = files.models.find((m) => m.path === base + '.ldr' || m.path === base + '.mpd');
  const key = file ? `${file.path}|${state.step}|${file.modified}` : base;
  if (key === shown) return;
  const again = !!file && !!shown?.startsWith(`${file.path}|${state.step}|`);
  shown = key;
  if (!again) checks.show(null);
  $('model-message').textContent = '';
  $('model-empty').hidden = !!file;
  $('options-open').hidden = !file || !((outlook[fileName()]?.[state.step]?.options ?? 0) > 1);
  $('hand').hidden = !Number.isInteger(state.step) || from !== state.step;
  offerJoin();
  $('view-reset').hidden = $('export-step').hidden = $('export-all').hidden = $('export-format').hidden = !file;
  if (from !== state.step) {
    $('export-step').hidden = $('export-all').hidden = $('export-format').hidden = true;
    $('model-message').textContent = `This step adds no pieces. It shows the finished model of ${stepName(from)}.`;
  }
  if (!again) { $('compare-tools').hidden = true; $('print-mix').value = 0; }
  if (!file) {
    modelView.clear();
    sayEmpty();
    return;
  }
  try {
    const answer = await modelView.open('/api/model?path=' + encodeURIComponent(file.path), again);
    if (!answer) return;
    checks.show(answer.pieces, again);
    await showCompare(again);
    const turned = answer.text.match(/^0 !MOVED \S+ \S+ (\S+)\s*$/m)?.[1];
    if (turned) $('model-message').textContent = `This step adds no pieces. A part of the model turns ${Math.abs(Math.round(turned))}° here, and you see it where it ends up. The page can show it on its way.`;
    const m = answer.missing;
    if (m.length) $('model-message').textContent = `${m.length} part file${m.length > 1 ? 's' : ''} not found: ${m.slice(0, 8).join(', ')}${m.length > 8 ? '…' : ''}`;
  } catch (e) { console.error(e); if (shown === key) $('model-message').textContent = `The model could not be loaded: ${e.message}`; }
}

// ---- Export for BrickLink Studio and other LDraw programs ----
async function exportSteps(button, all) {
  button.disabled = true;
  $('model-message').textContent = '';
  try {
    const address = `/api/export?set=${encodeURIComponent(setName())}&booklet=${encodeURIComponent(fileName())}&step=${state.step}`, base = state.booklet.replace(/\.pdf$/i, '');
    let chosen = '';
    if (all) {
      const answer = await fetch(`${address}&list`);
      if (!answer.ok) throw new Error(await answer.text());
      const list = await answer.json();
      if (list.builds?.length > 1) {
        chosen = await chooseBuilds(list, (step) => files.models.find((m) => m.path.replace(/\.(ldr|mpd)$/i, '') === `${base}/step-${String(step).padStart(3, '0')}`)?.path, $('export-format'));
        if (chosen === null) return;
      }
    }
    const response = await fetch(`${address}${all ? '&all' : ''}${chosen}${$('export-format').value}`);
    if (!response.ok) throw new Error(await response.text());
    const made = await response.json();
    for (const file of made) {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file.zip ? new Blob([Uint8Array.from(atob(file.zip), (c) => c.charCodeAt(0))], { type: 'application/zip' }) : new Blob([file.text], { type: 'text/plain' }));
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      await new Promise((done) => setTimeout(done, 300)); // some browsers drop downloads that start together
    }
    if (made.length > 1) $('model-message').textContent = `${made.length} files, one for each build: ${made.map((f) => `${f.name} (${f.pieces} pieces)`).join(', ')}. If your browser asks, allow it to download several files.`;
  } catch (e) { $('model-message').textContent = `The export did not work: ${e.message}`; }
  finally { button.disabled = false; }
}
$('export-step').onclick = (e) => exportSteps(e.target, false);
$('export-all').onclick = (e) => exportSteps(e.target, true);

// ---- Comparing the model with the printed step ----
let printRect = null; // the part of the page that lies over the model, in points
let facing = false;   // whether the model is seen from the printed angle
function placePrint(view) {
  facing = !!view;
  const print = $('print');
  print.hidden = !view || !printRect || $('print-mix').value === '0';
  if (print.hidden) return;
  const [left, top] = view.at(printRect[0], printRect[1]);
  print.style.width = (printRect[2] - printRect[0]) * view.pixels + 'px';
  print.style.height = (printRect[3] - printRect[1]) * view.pixels + 'px';
  print.style.transform = `translate(${left}px, ${top}px)`;
  print.style.opacity = $('print-mix').value / 100;
}
function showPlaced() {
  modelView.showPieces($('placed').valueAsNumber);
  $('placed-count').textContent = `${$('placed').value} of ${modelView.pieces}`;
}
async function showCompare(again) {
  const { printed, pieces } = modelView, key = shown;
  $('compare-tools').hidden = !printed;
  printRect = null;
  if (!printed) return;
  const before = $('placed').valueAsNumber, all = Number($('placed').max) === before;
  $('placed').max = pieces;
  $('placed').value = again && !all ? before : pieces;
  $('placed-label').hidden = pieces < 2;
  showPlaced();
  const rect = activeStep()?.regions.find((r) => r.page === printed.page)?.rect;
  if (!rect) return;
  await pageView.picture(printed.page, rect, 4, $('print'));
  if (key !== shown) return;
  printRect = [...rect];
  modelView.showPieces($('placed').valueAsNumber);
}
$('placed').oninput = showPlaced;
$('print-mix').oninput = () => {
  if (facing) showPlaced();
  else modelView.resetView(); // turn back to the printed angle
};

// ---- File lists. Polled so a model rewritten on disk reloads by itself. ----
let listed = '', built = '';
async function refreshFiles() {
  const response = await fetch('/api/files');
  if (!response.ok) throw new Error('the server answered ' + response.status);
  files = await response.json();
  const paths = files.booklets.map((f) => f.path), names = JSON.stringify(paths), first = !state.booklet, sets = [...new Set(paths.map((p) => p.split('/')[0]))];
  if (names !== listed) {
    $('set').replaceChildren(...sets.map((s) => new Option(`Set ${s}`, s, false, !!state.booklet && s === setName())));
    listed = names;
  }
  if (!paths.length) $('page-message').textContent = 'There is no set yet. Press "Add a set" to begin.';
  else if (first) {
    const known = paths.includes(saved.get('booklet'));
    openBooklet(known ? saved.get('booklet') : paths[0], Number(saved.get('page')) || 1, Number(saved.get('step')) || saved.get('step'));
  } else if (!paths.includes(state.booklet)) openBooklet(paths[0]);
  const models = JSON.stringify(files.models);
  if (models !== built && !first) checks.load(); // a model changed, so its check may no longer hold
  built = models;
  if (!first) await loadOutlook();
  showTree();
  showModel();
  await buildBar.load();
}
let offline = false;
async function poll() {
  if (!document.hidden) {
    try { await refreshFiles(); if (offline) { offline = false; $('page-message').textContent = ''; } }
    catch (e) { offline = true; $('page-message').textContent = `Lost contact with the viewer server (${e.message}). Start it again to continue.`; }
  }
  setTimeout(poll, 2000);
}
poll();

// ---- Controls ----
$('set').onchange = (e) => openBooklet(files.booklets.find((b) => b.path.startsWith(`${e.target.value}/`)).path);
$('zoom-in').onclick = () => pageView.zoomBy(1.25);
$('zoom-out').onclick = () => pageView.zoomBy(0.8);
$('zoom-fit').onclick = () => pageView.fit();
$('step-close').onclick = closeStep;
$('view-reset').onclick = () => modelView.resetView();

addEventListener('keydown', (e) => {
  if (painter.open && (e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); painter.undo(); return; }
  if (e.ctrlKey || e.altKey || e.metaKey || $('export-dialog').open || $('add-dialog').open || e.target.closest?.('input, select, textarea, #divider')) return;
  const action = (painter.open ? { Escape: painter.leave } : pointer.open ? { Escape: pointer.close } : { Escape: () => mover.stop() || byHand.stop() || checks.stop() })[e.key];
  if (action) { e.preventDefault(); action(); }
});

const divider = $('divider');
const setSplit = (percent) => document.documentElement.style.setProperty('--left', Math.min(80, Math.max(20, percent)) + '%');
divider.onpointerdown = (e) => divider.setPointerCapture(e.pointerId);
divider.onpointermove = (e) => { if (divider.hasPointerCapture(e.pointerId)) { const box = $('split').getBoundingClientRect(); setSplit((e.clientX - box.left) / box.width * 100); } };
divider.ondblclick = () => setSplit(50);
divider.onkeydown = (e) => {
  const move = { ArrowLeft: -2, ArrowRight: 2 }[e.key];
  if (move) { e.preventDefault(); setSplit((divider.offsetLeft - $('split').offsetLeft) / $('split').clientWidth * 100 + move); }
};
