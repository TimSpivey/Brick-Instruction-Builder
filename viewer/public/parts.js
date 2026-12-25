// The parts list of a set: the booklet's picture next to the LDraw part it was matched to, for Tim to go through.
import { createModelView } from './model-view.js';
import { openPiece } from './piece-window.js';

const $ = (id) => document.getElementById(id);
const set = new URLSearchParams(location.search).get('set') ?? '76467';
const STATES = { missing: ['No part found', 'wrong'], guess: ['Closest shape', 'again'], again: ['Look again', 'again'], fixed: ['Corrected', 'checked'], wrong: ['Looks wrong', 'wrong'], ok: ['Looks right', 'checked'], none: ['Not looked at', ''] };
const DOUBTFUL = ['missing', 'guess', 'again', 'wrong'];
let rows = [];

function stateOf(p) {
  if (p.mark && p.mark.part === p.part && p.mark.colour === p.colour) return p.mark.state;
  if (p.corrected) return 'fixed';
  if (p.mark) return 'again'; // the part changed after it was marked
  return !p.part ? 'missing' : p.exact ? 'none' : 'guess';
}
async function post(address, body) {
  const response = await fetch(address, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ set, ...body }) });
  if (!response.ok) throw new Error(await response.text());
}
async function read() {
  const response = await fetch('/api/parts-list?set=' + encodeURIComponent(set));
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

// ---- Still pictures: one 3D view draws them all, at the parts list's angle, cut to the piece like the printed ones ----
let studio = null, busy = false;
const queue = [];
async function takePicture(p) {
  studio ??= createModelView($('studio'));
  await studio.open(`/api/piece?part=${encodeURIComponent(p.part)}&colour=${p.colour}`);
  const from = $('studio').querySelector('canvas'), { width: w, height: h } = from;
  const flat = Object.assign(document.createElement('canvas'), { width: w, height: h }), pen = flat.getContext('2d', { willReadFrequently: true });
  pen.drawImage(from, 0, 0);
  const { data } = pen.getImageData(0, 0, w, h);
  let l = w, t = h, r = 0, b = 0;
  for (let i = 0, y = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (data[i] + data[i + 1] + data[i + 2] < 755) { l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1); }
  if (l >= r) throw new Error('Nothing to show');
  const cut = Object.assign(document.createElement('canvas'), { width: r - l, height: b - t });
  cut.getContext('2d').drawImage(flat, -l, -t);
  return cut.toDataURL();
}
async function work() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    // What is on screen goes first, however far the list was scrolled.
    const area = $('rows').getBoundingClientRect(), seen = queue.findIndex((r) => { const b = r.node.getBoundingClientRect(); return b.height && b.bottom > area.top && b.top < area.bottom; });
    const [row] = queue.splice(Math.max(seen, 0), 1), { p } = row, key = `${p.part}|${p.colour}`;
    if (!p.part || row.pictured === key) continue;
    row.pictured = key;
    try { const url = await takePicture(p); if (row.pictured === key) { row.image.src = url; row.image.hidden = false; row.text.textContent = ''; } }
    catch (e) { row.image.hidden = true; row.text.textContent = `Could not be drawn: ${e.message}`; }
  }
  busy = false;
}
const near = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { near.unobserve(e.target); queue.push(rows.find((r) => r.node === e.target)); }
  work();
}, { root: $('rows'), rootMargin: '600px' });

// ---- Rows ----
const book = {
  set, fixedElement: true,
  part: (element) => { const { p } = rows.find((r) => r.p.element === element); return { number: p.number, part: p.part, colour: p.colour, exact: p.exact, why: p.why, checked: p.corrected }; },
  async saveElement() { throw new Error('The LEGO ID is printed in the booklet, so it stays as it is'); },
  async savePart(element, part, colour) {
    await post('/api/part', { element, part, colour });
    const row = rows.find((r) => r.p.element === element);
    row.p = (await read()).find((p) => p.element === element);
    show(row);
    queue.push(row);
    work();
  },
};
function tally() {
  const n = (...states) => rows.filter((r) => states.includes(stateOf(r.p))).length;
  $('count').textContent = `${rows.length} pieces: ${n('ok', 'fixed')} right or corrected, ${n('wrong')} look wrong, ${n('missing', 'guess', 'again')} doubtful, ${n('none')} not looked at.`;
}
function show(row) {
  const { p, node } = row, q = (s) => node.querySelector(s), state = stateOf(p), [label, look] = STATES[state];
  q('b').textContent = p.name.replace(/^[=~_]+/, '') || 'No LDraw part';
  q('.ids').textContent = `${p.quantity}x, LEGO ID ${p.element}${p.part ? `, LDraw ${p.part}` : ''}`;
  q('.why').textContent = p.corrected || (p.exact && !p.unofficial) ? '' : p.why || (p.part ? '' : 'Click the box to enter an LDraw number.');
  q('.state').className = 'state ' + look;
  q('.state').textContent = label;
  q('.ok').disabled = !p.part;
  for (const kind of ['ok', 'wrong']) q('.' + kind + ':is(button)').setAttribute('aria-pressed', state === kind);
  q('.note').hidden = state !== 'wrong';
  if (document.activeElement !== q('.note')) q('.note').value = p.mark?.note ?? '';
  if (!p.part) { row.image.hidden = true; row.text.textContent = 'No 3D part'; }
  tally();
}
async function mark(row, state, note = '') {
  const { p } = row, saved = row.node.querySelector('.saved');
  try {
    await post('/api/part-check', { element: p.element, state, note, part: p.part, colour: p.colour });
    p.mark = state && { state, note, part: p.part, colour: p.colour };
    saved.textContent = note ? 'Note saved' : '';
  } catch (e) { saved.textContent = `Not saved: ${e.message}`; }
  show(row);
}
function makeRow(p) {
  const node = $('row').content.firstElementChild.cloneNode(true), q = (s) => node.querySelector(s);
  const row = { p, node, image: q('.part'), text: q('.turn span') };
  q('.print').src = `/data/${encodeURIComponent(set)}/pieces/${encodeURIComponent(p.picture)}`;
  row.text.textContent = 'Drawing…';
  q('.turn').onclick = () => openPiece({ picture: p.picture, element: p.element, quantity: p.quantity, sure: true }, q('.about').getBoundingClientRect(), book);
  q('.ok').onclick = () => mark(row, stateOf(row.p) === 'ok' ? null : 'ok');
  q('.wrong:is(button)').onclick = async () => {
    const on = stateOf(row.p) !== 'wrong';
    await mark(row, on ? 'wrong' : null);
    if (on) q('.note').focus();
  };
  q('.note').onchange = (e) => mark(row, 'wrong', e.target.value.trim());
  q('.note').onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };
  return row;
}
// Marking a row does not make it jump or vanish; the filter counts when it is picked.
$('filter').onchange = (e) => {
  for (const row of rows) {
    const state = stateOf(row.p);
    row.node.hidden = !{ all: true, doubt: DOUBTFUL.includes(state), open: !['ok', 'wrong', 'fixed'].includes(state), wrong: state === 'wrong' }[e.target.value];
  }
  $('rows').scrollTop = 0;
};

try {
  $('title').textContent = `Parts list of set ${set}`;
  // The 3D window is the one the steps use.
  const page = new DOMParser().parseFromString(await (await fetch('/index.html')).text(), 'text/html');
  document.body.append(document.adoptNode(page.getElementById('piece-template')));
  const list = await read(), order = (p) => { const at = DOUBTFUL.indexOf(stateOf(p)); return at < 0 ? DOUBTFUL.length : at; };
  rows = list.map((p, i) => ({ p, i })).sort((a, b) => order(a.p) - order(b.p) || a.i - b.i).map(({ p }) => makeRow(p));
  $('rows').append(...rows.map((r) => r.node));
  for (const row of rows) { show(row); near.observe(row.node); }
  if (!rows.length) $('message').textContent = 'This set has no scanned parts list yet.';
} catch (e) { console.error(e); $('message').textContent = `The parts list could not be opened: ${e.message}`; }
