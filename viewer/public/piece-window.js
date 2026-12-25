// Small windows that show one piece from a step in 3D.
import { createModelView } from './model-view.js';

const MOST = 6; // browsers limit how many 3D views can be open at once
const windows = new Map();
let colours = null, front = 5;

async function colourList() {
  if (colours) return colours;
  const text = await (await fetch('/api/colours')).text();
  return colours = [...text.matchAll(/^0 !COLOUR\s+(\S+)\s+CODE\s+(\d+)/gm)]
    .map(([, name, code]) => ({ name: name.replaceAll('_', ' '), code })).filter((c) => c.code !== '16' && c.code !== '24')
    .sort((a, b) => a.name.localeCompare(b.name));
}

// `book` knows the set: book.part(element), book.saveElement(piece, element), book.savePart(element, part, colour)
export function openPiece(piece, area, book) {
  const open = windows.get(piece.picture);
  if (open) { open.root.style.zIndex = ++front; return; }
  if (windows.size >= MOST) windows.values().next().value.close();

  const root = document.getElementById('piece-template').content.firstElementChild.cloneNode(true);
  const $ = (s) => root.querySelector(s), form = $('form'), stage = $('.piece-stage');
  root.style.zIndex = ++front;
  document.body.append(root);
  const move = (x, y) => {
    root.style.left = Math.max(0, Math.min(innerWidth - root.offsetWidth, x)) + 'px';
    root.style.top = Math.max(0, Math.min(innerHeight - 40, y)) + 'px';
  };
  // Start over the model side, so the page stays visible; later windows step down a little.
  const shift = 12 + windows.size * 28;
  move(area.left + shift, Math.min(area.top + shift, innerHeight - root.offsetHeight - 8));
  const view = createModelView(stage);
  const close = () => { windows.delete(piece.picture); view.destroy(); root.remove(); };
  windows.set(piece.picture, { root, close });
  $('.close').onclick = close;
  root.addEventListener('pointerdown', () => { root.style.zIndex = ++front; });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });

  const header = $('header');
  header.onpointerdown = (e) => {
    if (e.target.closest('button')) return;
    header.setPointerCapture(e.pointerId);
    const from = [e.clientX - root.offsetLeft, e.clientY - root.offsetTop];
    header.onpointermove = (m) => move(m.clientX - from[0], m.clientY - from[1]);
    header.onpointerup = header.onpointercancel = () => { header.onpointermove = null; };
  };
  $('img').src = `/data/${encodeURIComponent(book.set)}/pieces/${encodeURIComponent(piece.picture)}`;

  async function show() {
    const part = book.part(piece.element);
    $('h2').textContent = piece.element ? `${piece.quantity}x piece ${piece.element}` : `${piece.quantity}x unidentified piece`;
    root.setAttribute('aria-label', $('h2').textContent);
    $('.piece-note').textContent = piece.sure ? '' : 'The LEGO ID is a guess. Check it against the picture.';
    form.element.value = piece.element ?? '';
    form.element.readOnly = !!book.fixedElement;
    form.part.value = part?.part ?? '';
    form.colour.value = String(part?.colour ?? '');
    const empty = $('.piece-empty');
    if (!part?.part) {
      view.clear();
      empty.textContent = `The LDraw library has no part ${part?.number ? `numbered ${part.number}` : 'linked to this LEGO ID'}. If you know the LDraw number, enter it below.`;
      return;
    }
    empty.textContent = '';
    try {
      const answer = await view.open(`/api/piece?part=${encodeURIComponent(part.part)}&colour=${part.colour ?? 16}`);
      if (answer) $('.piece-status').textContent = answer.title;
      if (answer && !part.checked && !part.exact) $('.piece-note').textContent = [$('.piece-note').textContent, `Closest LDraw part, not exact. ${part.why}.`].filter(Boolean).join(' ');
    } catch (e) { empty.textContent = `The part could not be shown: ${e.message}`; }
  }

  form.onsubmit = async (e) => {
    e.preventDefault();
    const status = $('.piece-status'), element = form.element.value.trim(), part = form.part.value.trim().toLowerCase().replace(/\.dat$/, '');
    // A new LEGO ID brings its own part, so the part fields only count if they were changed too.
    const old = book.part(piece.element), changed = part !== (old?.part ?? '') || form.colour.value !== String(old?.colour ?? '');
    const confirm = element === piece.element && part;
    try {
      if (element !== piece.element || !piece.sure) await book.saveElement(piece, element);
      if (part && (changed || confirm)) {
        if (!form.colour.value) throw new Error('Pick a color');
        await book.savePart(element, part, Number(form.colour.value));
      }
      status.textContent = 'Saved';
      await show();
    } catch (error) { status.textContent = error.message; }
  };
  colourList().then((list) => {
    form.colour.append(new Option('', ''), ...list.map((c) => new Option(c.name, c.code)));
    return show();
  }).catch((e) => { $('.piece-empty').textContent = e.message; });
}

export function closePieces() { for (const w of [...windows.values()]) w.close(); }
