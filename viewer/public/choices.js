// The options of a pending step, most likely first. Pointing at one shows it large in the model view, a click keeps it there, and Lock in takes it.
// The model holds the pieces of every option at once, and only those of one are shown, so that changing is instant.
const $ = (id) => document.getElementById(id);
const make = (name, properties, ...children) => { const node = Object.assign(document.createElement(name), properties); node.append(...children); return node; };
const NAMES = ['Most likely', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];

// source: { load(), lock(n), none(), back() }; view: the big model view.
export function createChoices(source, view) {
  let options = null, base = 0, current = -1, chosen = 0, shown = -1, turn = 0, saving = false;

  function show(n) {
    if (!options || n === shown) return;
    shown = n;
    const [from, count] = options[n];
    view.showOnly((i) => i < base || i >= from && i < from + count, (i) => i >= from && i < from + count);
    $('model-about').textContent = `Showing option ${n + 1}`;
    [...$('option-list').querySelectorAll('.option:not(.other)')].forEach((o, k) => o.classList.toggle('on', k === n));
  }
  // The small pictures all show the same part of the model: that where the options are, as the pieces would be too small to tell apart otherwise.
  function thumb(canvas, [left, top, right, bottom]) {
    view.picture((from) => {
      const shape = canvas.width / canvas.height, wide = Math.min(Math.max((right - left) * from.width * 1.5, (bottom - top) * from.height * 1.5 * shape, from.width * 0.25), from.width, from.height * shape), high = wide / shape;
      const x = Math.min(from.width - wide, Math.max(0, (left + right) / 2 * from.width - wide / 2)), y = Math.min(from.height - high, Math.max(0, (top + bottom) / 2 * from.height - high / 2));
      canvas.getContext('2d').drawImage(from, x, y, wide, high, 0, 0, canvas.width, canvas.height);
    });
  }
  // again: whether the step has an answer already, which then stays unless another one is locked in.
  async function open(again) {
    close();
    const mine = turn;
    $('options').hidden = false;
    $('options-back').hidden = !again;
    $('option-list').replaceChildren(make('p', { textContent: 'Opening the options…' }));
    const answer = await source.load();
    if (mine !== turn || !await view.open(answer) || mine !== turn) return;
    ({ options, base, current } = answer);
    if (!options.length) { options = null; $('option-list').replaceChildren(make('p', { textContent: 'None of the likely places uses all the pieces of this step.' }), other()); view.showOnly((i) => i < base); return; }
    chosen = Math.max(0, current);
    $('option-list').replaceChildren(...options.map((_, n) => {
      const picture = make('canvas', { width: 300, height: 190 }), look = make('button', { type: 'button', className: 'look', onclick: () => { chosen = n; show(n); } }, picture, make('span', { textContent: `${NAMES[n] ?? `Option ${n + 1}`}${n === current ? ' (now)' : ''}` }));
      const card = make('div', { className: 'option' }, look, make('button', { type: 'button', className: 'main', textContent: 'Lock in', disabled: saving, onclick: () => source.lock(n) }));
      card.dataset.n = n;
      look.setAttribute('aria-label', `Show option ${n + 1}`);
      return card;
    }), ...(answer.ahead ? [] : [other()])); // by hand it needs a model to stand on
    const area = view.whereabouts((i) => i >= base);
    options.forEach((_, n) => { show(n); thumb($('option-list').children[n].querySelector('canvas'), area); });
    show(chosen);
  }
  const other = () => make('button', { type: 'button', className: 'option other', onclick: () => source.none(), disabled: saving }, make('b', { textContent: 'None of these' }), make('span', { textContent: 'Place it by hand' }));
  function close() { turn++; options = null; shown = -1; $('options').hidden = true; $('option-list').replaceChildren(); $('model-about').textContent = ''; }
  $('option-list').onmouseover = (e) => { if (e.target === $('option-list')) return; const n = e.target.closest('.option:not(.other)')?.dataset.n; show(n === undefined ? chosen : Number(n)); };
  $('options').onmouseleave = () => show(chosen);
  $('options-back').onclick = () => source.back();
  return {
    open, close,
    get isOpen() { return !$('options').hidden; },
    get chosen() { return chosen; },
    busy(on) { saving = on; for (const b of $('option-list').querySelectorAll('.main, .other')) b.disabled = on; $('options-back').disabled = on; },
  };
}
