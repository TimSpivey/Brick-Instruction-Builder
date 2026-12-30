// The steps list of a set: every booklet page with the steps and sub steps that were found on it, for the user to go through and put right.
// What it saves is described in step-list.js, in the viewer's server.
import * as pdfjs from '/pdfjs/build/pdf.min.mjs';
import { RUN, buildOf, numberOf, smallName, stepName } from './step-name.js';
pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/build/pdf.worker.min.mjs';

const $ = (id) => document.getElementById(id), NS = 'http://www.w3.org/2000/svg';
const query = new URLSearchParams(location.search), set = query.get('set') ?? '76467';
const STATES = { doubt: ['Doubtful', 'again'], again: ['Look again', 'again'], wrong: ['Looks wrong', 'wrong'], ok: ['Looks right', 'checked'], none: ['Not looked at', ''], empty: ['No steps', ''] };
const HANDLES = { nw: [0, 1], n: [1], ne: [2, 1], e: [2], se: [2, 3], s: [3], sw: [0, 3], w: [0] };
let booklets = [], rows = [], editing = null; // editing: { row, chosen: { step, small }, drawing: 'step' | 'small', rect, busy }

const Name = (step) => stepName(step).replace(/^s/, 'S');
const isFixed = (p) => p.removed.length > 0 || p.steps.some((s) => s.corrected || s.added || s.smallCorrected);
function stateOf(p) {
  if (p.mark) return p.mark.seen === p.seen ? p.mark.state : 'again'; // the steps changed after it was marked
  return p.doubts.length ? 'doubt' : p.steps.length || p.removed.length ? 'none' : 'empty';
}
async function post(address, body) {
  const response = await fetch(address, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ set, booklet: $('booklet').value, ...body }) });
  if (!response.ok) throw new Error((await response.text()).replace(/^Not allowed$/, 'the viewer has to be restarted once first'));
}
async function read() {
  const response = await fetch('/api/steps-list?set=' + encodeURIComponent(set));
  if (response.status === 404) throw new Error('close the viewer window and start it again, so that it knows this list');
  if (!response.ok) throw new Error(await response.text());
  booklets = (await response.json()).booklets;
}
const own = () => booklets.find((b) => b.booklet === $('booklet').value);

// ---- The pages, drawn while they are near the screen ----
const docs = new Map(); // booklet -> its PDF
const open = (booklet) => { if (!docs.has(booklet)) docs.set(booklet, pdfjs.getDocument({ url: `/booklets/${encodeURIComponent(set)}/${encodeURIComponent(booklet)}`, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 20, wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/', cMapUrl: '/pdfjs/cmaps/', standardFontDataUrl: '/pdfjs/standard_fonts/' }).promise); return docs.get(booklet); };
async function drawPage(row) {
  if (row.drawn) return;
  row.drawn = true;
  const canvas = row.q('canvas'), wide = row.q('.sheet').clientWidth;
  try {
    const page = await (await open(row.booklet)).getPage(row.p.page);
    if (!row.drawn) return;
    const viewport = page.getViewport({ scale: wide / row.p.width * Math.min(2, devicePixelRatio) }), next = document.createElement('canvas');
    next.width = Math.ceil(viewport.width); next.height = Math.ceil(viewport.height);
    row.task = page.render({ canvas: next, viewport });
    await row.task.promise;
    if (!row.drawn) return;
    canvas.width = next.width; canvas.height = next.height;
    canvas.getContext('2d').drawImage(next, 0, 0);
  } catch (e) { if (e.name !== 'RenderingCancelledException') { console.error(e); row.q('.saved').textContent = `The page could not be drawn: ${e.message}`; } }
}
function dropPage(row) { row.drawn = false; row.task?.cancel(); row.q('canvas').width = row.q('canvas').height = 0; }
const near = new IntersectionObserver((entries) => { for (const e of entries) { const row = rows.find((r) => r.node === e.target); if (row) (e.isIntersecting ? drawPage : dropPage)(row); } }, { root: $('rows'), rootMargin: '900px' });

// ---- A page's row ----
const make = (name, attributes, parent) => { const node = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v); parent?.append(node); return node; };
const box = (parent, look, [l, t, r, b]) => make('rect', { class: look, x: l, y: t, width: Math.max(0, r - l), height: Math.max(0, b - t) }, parent);
function tag(svg, look, text, [l, t, r], right) {
  const wide = 9 + text.length * 6.3, x = right ? r - wide : l;
  make('rect', { class: `tag ${look}`, x, y: t, width: wide, height: 15 }, svg);
  make('text', { x: x + 4.5, y: t + 11.5 }, svg).textContent = text;
}
const sameItem = (a, b) => a && b && a.step === b.step && a.small === b.small;
function drawFrames(row) {
  const svg = row.q('svg'), { p } = row, mine = editing?.row === row ? editing : null;
  svg.replaceChildren();
  svg.setAttribute('viewBox', `0 0 ${p.width} ${p.height}`);
  svg.classList.toggle('drawing', !!mine?.drawing);
  const items = [...p.steps.map((s) => ({ step: s.step, small: null, rect: s.rect })), ...p.steps.flatMap((s) => s.small.map((o, i) => ({ step: s.step, small: i, rect: o.rect, n: o.n })))].filter((i) => i.rect);
  const chosen = items.find((i) => sameItem(i, mine?.chosen));
  for (const i of [...items.filter((o) => o !== chosen || o.small === null), ...(chosen && chosen.small !== null ? [chosen] : [])]) {
    const sub = i.small !== null, inset = sub ? 0 : 1.5, node = box(svg, `${sub ? 'small' : 'step'}${i === chosen ? ' chosen' : ''}`, [i.rect[0] + inset, i.rect[1] + inset, i.rect[2] - inset, i.rect[3] - inset]);
    tag(svg, sub ? 'sub' : '', sub ? smallName(i.step, i.n) : `${numberOf(i.step)}`, i.rect, !sub);
    if (mine) node.addEventListener('pointerdown', (e) => { if (mine.drawing || e.button) return; e.preventDefault(); if (i !== chosen) { mine.chosen = { step: i.step, small: i.small }; show(row); } else drag(row, i, e, null); });
  }
  if (chosen && !mine.drawing) for (const [name, sides] of Object.entries(HANDLES)) {
    const [l, t, r, b] = chosen.rect, size = 10 * p.width / svg.clientWidth, x = name.includes('w') ? l : name.includes('e') ? r : (l + r) / 2, y = name.includes('n') ? t : name.includes('s') ? b : (t + b) / 2;
    const node = make('rect', { class: 'handle', x: Math.min(p.width - size, Math.max(0, x - size / 2)), y: Math.min(p.height - size, Math.max(0, y - size / 2)), width: size, height: size, style: `cursor: ${name}-resize` }, svg);
    node.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); e.stopPropagation(); drag(row, chosen, e, sides); });
  }
  if (mine?.rect) box(svg, 'new', mine.rect);
}
const at = (row, e) => { const b = row.q('svg').getBoundingClientRect(), { width, height } = row.p; return [Math.min(width, Math.max(0, (e.clientX - b.left) / b.width * width)), Math.min(height, Math.max(0, (e.clientY - b.top) / b.height * height))]; };
function follow(e, move, stop) {
  const end = (last) => { removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); stop(last.type === 'pointercancel'); };
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
}
// Moves a frame, or with "sides" those sides of it. It is saved when the mouse is let go.
function drag(row, item, e, sides) {
  if (editing.busy) return;
  const from = at(row, e), start = [...item.rect], { width, height } = row.p, least = item.small === null ? 20 : 8, step = row.p.steps.find((s) => s.step === item.step), target = item.small === null ? step : step.small[item.small];
  follow(e, (m) => {
    const to = at(row, m), dx = Math.min(width - start[2], Math.max(-start[0], to[0] - from[0])), dy = Math.min(height - start[3], Math.max(-start[1], to[1] - from[1]));
    let rect = [start[0] + dx, start[1] + dy, start[2] + dx, start[3] + dy];
    if (sides) { rect = [...start]; for (const k of sides) rect[k] = k < 2 ? Math.min(rect[k + 2] - least, start[k] + to[k % 2] - from[k % 2]) : Math.max(rect[k - 2] + least, start[k] + to[k % 2] - from[k % 2]); rect = rect.map((v, k) => Math.min(k % 2 ? height : width, Math.max(0, v))); }
    target.rect = rect.map((v) => Math.round(v * 10) / 10);
    drawFrames(row);
  }, (cancelled) => {
    if (cancelled) target.rect = start;
    const dot = row.p.width / row.q('svg').clientWidth;
    if (target.rect.every((v, k) => Math.abs(v - start[k]) < 3 * dot)) { target.rect = start; return drawFrames(row); } // a click with an unsteady hand
    if (item.small === null) save(row, '/api/rectangles', { step: item.step, regions: step.pages.map((page) => ({ page, rect: page === row.p.page ? target.rect : rectOf(item.step, page) })) }, 'Frame saved.');
    else saveSmall(row, item.step, step.small, 'Frame saved.');
  });
}
const rectOf = (step, page) => own().pages[page - 1].steps.find((s) => s.step === step).rect;
// The small pictures of a step are saved together, those on its other pages with them.
function saveSmall(row, step, list, text) {
  const all = own().pages.flatMap((p) => (p.steps.find((s) => s.step === step) ? (p.page === row.p.page ? list : p.steps.find((s) => s.step === step).small).map(({ n, rect, box: b }) => ({ n, page: p.page, rect, box: b ?? null })) : [])).filter((o) => o.rect);
  return save(row, '/api/steps', { action: 'small', step, list: all }, text);
}
async function save(row, address, body, text) {
  editing.busy = true;
  let told = text;
  try { await post(address, body); } catch (e) { told = `Not saved: ${e.message}.`.replace(/\.\.$/, '.'); }
  try { await read(); } catch (e) { told = `The steps could not be read again: ${e.message}`; }
  const pages = own()?.pages ?? [];
  for (const r of rows) if (pages[r.p.page - 1]) { const changed = pages[r.p.page - 1].seen !== r.p.seen || r === row; r.p = pages[r.p.page - 1]; if (changed) show(r); }
  if (editing) editing.busy = false;
  row.q('.saved').textContent = told;
  show(row);
  return told === text;
}

function show(row) {
  const { p, q } = row, state = stateOf(p), [label, look] = STATES[state], mine = editing?.row === row ? editing : null;
  row.node.classList.toggle('editing', !!mine);
  q('h2').textContent = `Page ${p.page}`;
  q('.state').className = `state ${look}`;
  q('.state').textContent = isFixed(p) ? `${label}, corrected` : label;
  q('.doubts').replaceChildren(...(state === 'ok' ? [] : p.doubts).map((text) => Object.assign(document.createElement('li'), { textContent: text })));
  q('.found').replaceChildren(...p.steps.map((s) => {
    const line = document.createElement('li'), link = Object.assign(document.createElement('a'), { textContent: Name(s.step), href: `/#${new URLSearchParams({ booklet: `${set}/${row.booklet}`, page: p.page, step: s.step })}`, title: 'Open this step' });
    const more = [s.small.length ? `sub step${s.small.length > 1 ? 's' : ''} ${s.small.map((o) => `${smallName(s.step, o.n)}${[o.sticker && `sticker ${o.sticker}`, o.turned && 'seen from another side'].filter(Boolean).map((v, i) => `${i ? ', ' : ' ('}${v}`).join('')}${o.sticker || o.turned ? ')' : ''}`).join(', ')}` : '', s.pages.length > 1 ? `on pages ${s.pages.join(', ')}` : ''].filter(Boolean).join(', ');
    line.append(link, Object.assign(document.createElement('span'), { textContent: more ? `: ${more}` : '' }));
    return line;
  }), ...p.removed.map((step) => {
    const line = document.createElement('li'), back = Object.assign(document.createElement('button'), { textContent: 'Put it back', onclick: () => { begin(row); save(row, '/api/steps', { action: 'back', step }, `${Name(step)} is back.`); } });
    line.append(`${Name(step)} was taken out. `, back);
    return line;
  }));
  for (const kind of ['ok', 'wrong']) q(`.${kind}:is(button)`).setAttribute('aria-pressed', state === kind);
  q('.fix').hidden = !!mine;
  q('.note').hidden = state !== 'wrong';
  if (document.activeElement !== q('.note')) q('.note').value = p.mark?.note ?? '';
  q('.editor').hidden = !mine;
  if (mine) showEditor(row);
  drawFrames(row);
  tally();
}
function showEditor(row) {
  const { p, q } = row, m = editing, step = p.steps.find((s) => s.step === m.chosen?.step), small = step && m.chosen.small !== null ? step.small[m.chosen.small] : null;
  if (m.chosen && !(step && (m.chosen.small === null || small))) { m.chosen = null; return showEditor(row); }
  const adding = !!m.rect, sub = adding ? m.drawing === 'small' : !!small, name = small ? `sub step ${smallName(step.step, small.n)}` : step ? stepName(step.step) : '';
  q('.hint').textContent = adding ? (sub ? 'Which sub step is this? Type the small number beside it, or a letter if it is a box without a number.' : 'Which step is this? Type its number. If the step began on another page, type the same number.')
    : m.drawing ? `Drag a box around the ${m.drawing === 'small' ? 'small picture' : 'step: its parts, its number and its picture'}.`
    : step ? `${name.replace(/^s/, 'S')} is chosen. Drag its frame or its corners.` : 'Click a frame to change it, or draw what is missing.';
  const key = JSON.stringify([m.chosen, m.drawing, adding]);
  q('.number').hidden = !(adding || !m.drawing && step);
  if (m.key !== key) { // what is being typed stays
    m.key = key;
    q('.to').inputMode = sub ? 'text' : 'numeric';
    q('.to').value = adding ? guess(row, sub) : small ? small.n : step && Number.isInteger(step.step) ? numberOf(step.step) : '';
    q('.of').value = step ? buildOf(step.step) : buildHere(row);
  }
  q('.build').hidden = sub || own().builds < 2;
  q('.set').textContent = adding ? `Add this ${sub ? 'sub step' : 'step'}` : 'Change the number';
  q('.take').hidden = q('.reset').hidden = m.drawing || !step;
  q('.take').textContent = small ? 'This is no sub step' : step?.pages.length > 1 ? `This page is no part of ${name}` : 'This is no step';
  q('.reset').textContent = small ? 'Undo my changes to the sub steps' : 'Undo my changes to the frame';
  if (!(small ? step.smallCorrected : step?.corrected)) q('.reset').hidden = true;
  q('.add-step').setAttribute('aria-pressed', m.drawing === 'step');
  q('.add-small').setAttribute('aria-pressed', m.drawing === 'small');
  q('.add-small').disabled = !p.steps.length;
  for (const b of row.node.querySelectorAll('.editor button')) if (b !== q('.add-small')) b.disabled = m.busy;
}
const stepAt = (row, [l, t, r, b]) => row.p.steps.find((s) => (l + r) / 2 > s.rect[0] && (l + r) / 2 < s.rect[2] && (t + b) / 2 > s.rect[1] && (t + b) / 2 < s.rect[3]);
// The last step on this page or before it, and the build that it is of.
const lastBefore = (row) => own().pages.slice(0, row.p.page).flatMap((p) => p.steps).filter((s) => Number.isInteger(s.step)).reduce((a, s) => Math.max(a, s.step), 0);
const buildHere = (row) => { const last = lastBefore(row); return last ? buildOf(last) : 1; };
function guess(row, sub) {
  if (sub) { const s = stepAt(row, editing.rect); const last = s?.small.map((o) => o.n).filter((n) => typeof n === 'string').sort().at(-1); return s?.small.some((o) => Number.isInteger(o.n)) && !last ? Math.max(0, ...s.small.map((o) => o.n)) + 1 : String.fromCharCode(last ? last.charCodeAt(0) + 1 : 97); }
  const all = new Set(booklets.find((b) => b.booklet === row.booklet).pages.flatMap((p) => p.steps.map((s) => s.step))), last = lastBefore(row);
  for (let n = Math.max(1, last - 3); n <= last + 1; n++) if (!all.has(n) && buildOf(n) === buildOf(Math.max(1, last))) return numberOf(n);
  return '';
}
function begin(row) {
  if (editing?.row === row) return;
  const old = editing?.row;
  editing = { row, chosen: null, drawing: null, rect: null, busy: false };
  if (old) show(old);
  show(row);
}
function finish() { const { row } = editing; editing = null; row.q('.saved').textContent = ''; show(row); }

async function mark(row, state, note = '') {
  const { p } = row, saved = row.q('.saved');
  try {
    await post('/api/step-check', { page: p.page, state, note, seen: p.seen });
    p.mark = state && { state, note, seen: p.seen };
    saved.textContent = note ? 'Note saved.' : '';
  } catch (e) { saved.textContent = `Not saved: ${e.message}.`; }
  show(row);
}
function makeRow(p, booklet) {
  const node = $('row').content.firstElementChild.cloneNode(true), q = (s) => node.querySelector(s), row = { p, booklet, node, q, drawn: false };
  q('.sheet').style.aspectRatio = `${p.width} / ${p.height}`;
  q('.ok').onclick = () => mark(row, stateOf(row.p) === 'ok' ? null : 'ok');
  q('.wrong:is(button)').onclick = async () => { const on = stateOf(row.p) !== 'wrong'; await mark(row, on ? 'wrong' : null); if (on) q('.note').focus(); };
  q('.note').onchange = (e) => mark(row, 'wrong', e.target.value.trim());
  q('.fix').onclick = () => begin(row);
  q('.done').onclick = finish;
  for (const [button, kind] of [['.add-step', 'step'], ['.add-small', 'small']]) q(button).onclick = () => { editing.drawing = editing.drawing === kind ? null : kind; editing.rect = null; editing.chosen = null; q('.saved').textContent = ''; show(row); };
  q('svg').addEventListener('pointerdown', (e) => {
    const m = editing;
    if (m?.row !== row || !m.drawing || m.busy || e.button) return;
    e.preventDefault();
    const from = at(row, e), old = m.rect;
    follow(e, (v) => { const to = at(row, v); m.rect = [Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.max(from[0], to[0]), Math.max(from[1], to[1])]; drawFrames(row); },
      (cancelled) => { if (cancelled || !m.rect || m.rect[2] - m.rect[0] < 8 || m.rect[3] - m.rect[1] < 8) m.rect = old; show(row); if (m.rect) { q('.to').focus(); q('.to').select(); } });
  });
  q('.number').onsubmit = async (e) => {
    e.preventDefault();
    const m = editing, small = m.rect ? m.drawing === 'small' : m.chosen?.small != null, typed = q('.to').value.trim().toLowerCase(), n = small && /^[a-z]$/.test(typed) ? typed : Number(typed), tell = (text) => { q('.saved').textContent = text; }, page = row.p.page;
    if (m.busy) return;
    if (typeof n !== 'string' && (!Number.isInteger(n) || n < 1)) return tell(small ? 'Type its number or letter first.' : 'Type the number first.');
    const id = ((own().builds > 1 ? Number(q('.of').value) || 1 : 1) - 1) * RUN + n;
    if (m.rect && m.drawing === 'small') {
      const step = stepAt(row, m.rect);
      if (!step) return tell('That box is in no step. Draw the step first.');
      const [x, y] = [(m.rect[0] + m.rect[2]) / 2, (m.rect[1] + m.rect[3]) / 2], around = step.small.map((o) => o.box).find((b) => b && x > b[0] && x < b[2] && y > b[1] && y < b[3]) ?? null, { rect } = m;
      m.rect = m.drawing = null;
      await saveSmall(row, step.step, [...step.small, { n, rect, box: around }], `Sub step ${smallName(step.step, n)} is added.`);
    } else if (m.rect) {
      const { rect } = m;
      if (await save(row, '/api/steps', { action: 'add', step: id, page, rect }, `${Name(id)} is added.`)) { m.rect = m.drawing = null; m.chosen = { step: id, small: null }; show(row); }
    } else if (m.chosen?.small != null) {
      const step = row.p.steps.find((s) => s.step === m.chosen.step), list = step.small.map((o, i) => (i === m.chosen.small ? { ...o, n } : o));
      m.chosen = null;
      await saveSmall(row, step.step, list, `It is sub step ${smallName(step.step, n)} now.`);
    } else if (m.chosen && id !== m.chosen.step) {
      const { step } = m.chosen;
      if (await save(row, '/api/steps', { action: 'number', step, to: id }, `${Name(step)} is ${stepName(id)} now.`)) { m.chosen = { step: id, small: null }; show(row); }
    }
  };
  q('.take').onclick = () => {
    const { step, small } = editing.chosen, s = row.p.steps.find((o) => o.step === step);
    if (small !== null) { editing.chosen = null; return saveSmall(row, step, s.small.filter((o, i) => i !== small), `Sub step ${smallName(step, s.small[small].n)} is taken out.`); }
    return save(row, '/api/steps', { action: 'remove', step, page: row.p.page }, s.pages.length > 1 ? `This page is no part of ${stepName(step)} any more.` : `${Name(step)} is taken out.`);
  };
  q('.reset').onclick = () => { const { step, small } = editing.chosen; return small !== null ? save(row, '/api/steps', { action: 'small', step, list: null }, 'Your changes to the sub steps are undone.') : save(row, '/api/rectangles', { step, regions: null }, 'Your changes to the frame are undone.'); };
  return row;
}

// ---- The list ----
function tally() {
  const { pages } = own(), n = (...states) => pages.filter((p) => states.includes(stateOf(p))).length, steps = new Set(pages.flatMap((p) => p.steps.map((s) => s.step))).size, small = pages.reduce((sum, p) => sum + p.steps.reduce((k, s) => k + s.small.length, 0), 0);
  $('count').textContent = `${steps} steps and ${small} sub steps on ${pages.length} pages. Pages: ${n('ok')} right, ${n('wrong')} wrong, ${n('doubt', 'again')} doubtful, ${n('none')} not looked at.`;
}
// Marking a page does not make it jump or vanish; the filter counts when it is picked.
function filter() {
  for (const row of rows) { const state = stateOf(row.p); row.node.hidden = !{ all: true, doubt: ['doubt', 'again', 'wrong'].includes(state), open: ['none', 'doubt', 'again'].includes(state), wrong: state === 'wrong', fixed: isFixed(row.p) }[$('filter').value]; }
  $('message').textContent = rows.every((r) => r.node.hidden) ? 'No pages of this booklet are in that list.' : '';
  $('rows').scrollTop = 0;
}
function list() {
  editing = null;
  near.disconnect();
  rows = own().pages.map((p) => makeRow(p, own().booklet));
  $('rows').replaceChildren(...rows.map((r) => r.node));
  for (const row of rows) { show(row); near.observe(row.node); }
  $('home').href = `/#${new URLSearchParams({ booklet: `${set}/${own().booklet}` })}`;
  filter();
}
$('filter').onchange = filter;
$('booklet').onchange = list;

try {
  $('title').textContent = `Steps list of set ${set}`;
  await read();
  if (!booklets.length) { $('count').textContent = ''; $('message').textContent = 'The booklets of this set were not read yet. Press "Build this set" first.'; }
  else {
    $('booklet').replaceChildren(...booklets.map((b, i) => { const n = b.pages.filter((p) => ['doubt', 'again', 'wrong'].includes(stateOf(p))).length; return new Option(`${i + 1}${n ? ` (${n} doubtful)` : ''}`, b.booklet); }));
    if (booklets.some((b) => b.booklet === query.get('booklet'))) $('booklet').value = query.get('booklet');
    list();
    rows.find((r) => r.p.page === Number(query.get('page')))?.node.scrollIntoView({ block: 'start' });
  }
} catch (e) { console.error(e); $('count').textContent = ''; $('message').textContent = `The steps list could not be opened: ${e.message}`; }
