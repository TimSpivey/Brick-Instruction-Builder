// The tree at the left: booklet, step, sub step, each with its state. It is how the user gets around, so it holds the whole set.
import { buildOf, numberOf } from './step-name.js';

const $ = (id) => document.getElementById(id);
export const STATES = { checked: 'Checked', solved: 'Solved', pending: 'Pending', none: 'No answer yet', wrong: 'Marked wrong', again: 'Look again', empty: 'Not built yet' };
const SHAPES = {
  checked: '<circle cx="9" cy="9" r="8" fill="#1f7a3f"/><path d="M5 9.3l2.7 2.7L13 6.4" fill="none" stroke="#fff" stroke-width="2"/>',
  solved: '<circle cx="9" cy="9" r="7" fill="none" stroke="#3d8bea" stroke-width="2.4"/><circle cx="9" cy="9" r="3" fill="#3d8bea"/>',
  pending: '<circle cx="9" cy="9" r="8" fill="#ffcf00"/><path d="M6.6 7a2.4 2.4 0 1 1 3.5 2.1c-.8.4-1.1.8-1.1 1.6M9 12.4v1.6" fill="none" stroke="#1d1b16" stroke-width="1.7"/>',
  none: '<circle cx="9" cy="9" r="7" fill="none" stroke="#e3000b" stroke-width="2.2" stroke-dasharray="3 2.5"/>',
  wrong: '<circle cx="9" cy="9" r="8" fill="#c4000a"/><path d="M6 6l6 6M12 6l-6 6" stroke="#fff" stroke-width="2"/>',
  again: '<circle cx="9" cy="9" r="8" fill="#e8720c"/><path d="M9 4.5v5.2M9 12v1.8" stroke="#fff" stroke-width="2"/>',
  empty: '<circle cx="9" cy="9" r="6.5" fill="none" stroke="#a9a493" stroke-width="1.6"/>',
};
export const mark = (state) => `<svg class="mark" viewBox="0 0 18 18" role="img" aria-label="${STATES[state]}">${SHAPES[state]}</svg>`;
const CHEVRON = '<svg class="chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 1.5L8.5 6 4 10.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const isOpen = (state) => state === 'pending' || state === 'none';
const FILTERS = [['all', 'All steps', null], ['pending', 'Pending', isOpen], ['solved', 'Solved', (s) => s === 'solved'], ['checked', 'Checked', (s) => s === 'checked'], ['again', 'Look again', (s) => s === 'again' || s === 'wrong'], ['empty', 'Not built yet', (s) => s === 'empty']];

// source: { set, booklets: [{ name, steps }], booklet, step, small, stateOf(booklet, step), pictures(booklet, step), names(booklet, step), open(booklet, step, small) }
// "pictures" are the states of a step's small pictures (12.1, 12.2), and "small" the number of the one that is open. One that was not made yet has a number below 0.
export function createStepTree(source) {
  let filter = 'all', folded = new Set(), unfolded = new Set(), drawn = '', at = '', shownSet = null, rows = [];

  // Every line of the tree in order: { booklet, step, small, label, state }.
  function read() {
    rows = source.booklets.flatMap((b) => b.steps.flatMap((step) => {
      const state = source.stateOf(b.name, step);
      return [{ booklet: b.name, step, small: null, label: `${numberOf(step)}`, state },
        ...source.pictures(b.name, step).map((own, k) => { const { name = `${numberOf(step)}.${k + 1}`, sticker = null, small = k + 1 } = source.names(b.name, step)[k] ?? {}; return { booklet: b.name, step, small: small ?? -k - 1, label: name, sticker, state: own }; })
          .sort((a, b) => (letter(a) < letter(b) ? -1 : letter(a) > letter(b) ? 1 : 0))];
    }));
  }
  const letter = (r) => /\d([a-z])/.exec(r.label)?.[1] ?? ''; // boxes without a number come last, as they go down the page
  const isHere = (r) => r.booklet === source.booklet && r.step === source.step && r.small === (source.small ?? null);
  const parent = (r) => `${r.booklet}/${r.step}`;
  const hits = (r) => { const test = FILTERS.find(([name]) => name === filter)[2]; return !test || test(r.state); };
  const line = (r, inside = 0) => `<button class="line" data-row="${rows.indexOf(r)}"${isHere(r) ? ' aria-current="step"' : ''}>${mark(r.state)}<span>${escape(r.label)}</span>${r.sticker ? `<span class="extra">sticker ${r.sticker}</span>` : ''}${inside ? `<span class="count" title="Sub steps that need you">${inside} inside</span>` : ''}</button>`;

  function render() {
    if (shownSet !== source.set) { shownSet = source.set; folded = new Set(source.booklets.map((b) => b.name).filter((n) => n !== source.booklet)); unfolded = new Set(); filter = 'all'; at = ''; }
    read();
    const here = rows.find(isHere), now = here ? `${parent(here)}/${here.small}` : '', moved = now !== at;
    if (moved && here) { folded.delete(here.booklet); if (here.small) unfolded.add(parent(here)); }
    at = now;
    const by = Map.groupBy(rows, (r) => r.booklet);
    const html = source.booklets.map((b, i) => {
      const own = by.get(b.name) ?? [], open = !folded.has(b.name), left = own.filter((r) => isOpen(r.state)).length;
      const whole = ['checked', 'solved'].find((s, k) => own.length && own.every((r) => ['checked', 'solved'].slice(0, k + 1).includes(r.state)));
      const steps = !open ? '' : [...Map.groupBy(own, (r) => r.step).values()].filter(([step, ...subs]) => hits(step) || isHere(step) || subs.some((s) => hits(s) || isHere(s))).map(([step, ...subs], k, all) => {
        const shown = filter === 'all' ? subs : subs.filter((s) => hits(s) || isHere(s)), wide = unfolded.has(parent(step)) || filter !== 'all' && shown.length > 0;
        // Where the numbers of a booklet start over, a line shows it.
        return `${k && buildOf(all[k - 1][0].step) !== buildOf(step.step) ? '<hr>' : ''}<div class="branch">${shown.length ? `<button class="twist" data-twist="${escape(parent(step))}" aria-expanded="${wide}" aria-label="Sub steps of step ${escape(step.label)}">${CHEVRON}</button>` : '<span class="twist"></span>'}${line(step, wide ? 0 : subs.filter((s) => isOpen(s.state)).length)}</div>${wide ? shown.map((s) => `<div class="branch sub">${line(s)}</div>`).join('') : ''}`;
      }).join('') || '<p>No steps here with this filter.</p>';
      return `<div><button class="booklet" data-booklet="${escape(b.name)}" aria-expanded="${open}">${CHEVRON}<span>Booklet ${i + 1}</span>${left ? `<span class="count">${left} pending</span>` : whole ? mark(whole) : ''}</button>${steps}</div>`;
    }).join('');
    if (html !== drawn) {
      const tree = $('tree'), had = document.activeElement?.closest?.('#tree button')?.dataset, top = tree.scrollTop;
      tree.innerHTML = drawn = html;
      tree.scrollTop = top;
      if (had) { const [name, value] = Object.entries(had)[0]; [...tree.querySelectorAll('button')].find((b) => b.dataset[name] === value)?.focus({ preventScroll: true }); }
    }
    if (moved) reveal();
    $('next-pending').disabled = !next(isOpen);
    $('step-prev').disabled = !step(-1); $('step-next').disabled = !step(1);
    $('filter').classList.toggle('on', filter !== 'all');
    $('filter').title = filter === 'all' ? 'Filter and fold the steps' : `Showing: ${FILTERS.find(([name]) => name === filter)[1]}`;
    if (!$('filter-list').hidden) menu();
  }
  function reveal() {
    const tree = $('tree'), line = tree.querySelector('[aria-current]');
    if (!line) return;
    const box = tree.getBoundingClientRect(), own = line.getBoundingClientRect();
    if (own.top < box.top + 44 || own.bottom > box.bottom - 12) tree.scrollTop += own.top - box.top - box.height / 3;
  }
  const go = (r) => r && source.open(r.booklet, r.step, r.small);
  // Without an open step, the first one is next.
  // Sub steps are only stopped at where one needs the user: the others belong to what their step shows.
  function step(by) {
    let k = rows.findIndex(isHere);
    if (k < 0) return by > 0 ? rows[0] : null;
    do k += by; while (rows[k]?.small && !isOpen(rows[k].state));
    return rows[k];
  }
  function next(test) { const k = rows.findIndex(isHere); return [...rows.slice(k + 1), ...rows.slice(0, Math.max(k, 0))].find((r) => test(r.state)) ?? null; }

  function menu() {
    const button = (attributes, inner) => `<button type="button" ${attributes}>${inner}</button>`;
    $('filter-list').innerHTML = FILTERS.map(([name, text, test]) => button(`data-filter="${name}" aria-pressed="${name === filter}"`, `${test ? mark(name === 'pending' ? 'pending' : name) : '<span class="mark"></span>'}${text}<i>${test ? rows.filter((r) => test(r.state)).length : ''}</i>`)).join('')
      + `<hr>${button('data-fold="all"', '<span class="mark"></span>Fold all')}${button('data-fold="none"', '<span class="mark"></span>Unfold booklets')}`;
  }
  function fly(open) { if (open) menu(); $('filter-list').hidden = !open; $('filter').setAttribute('aria-expanded', open); }
  $('filter').onclick = () => fly($('filter-list').hidden);
  $('filter-list').onclick = (e) => {
    const { filter: chosen, fold } = e.target.closest('button')?.dataset ?? {};
    if (!chosen && !fold) return;
    if (fold) { folded = new Set(fold === 'all' ? source.booklets.map((b) => b.name) : []); if (fold === 'all') unfolded.clear(); }
    else { filter = chosen; if (filter !== 'all') folded = new Set(source.booklets.map((b) => b.name).filter((n) => !rows.some((r) => r.booklet === n && hits(r)))); }
    fly(false);
    render();
    reveal();
    $('filter').focus();
  };
  addEventListener('pointerdown', (e) => { if (!e.target.closest?.('#filter, #filter-list')) fly(false); });
  $('filter-list').parentElement.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('filter-list').hidden) { e.stopPropagation(); fly(false); $('filter').focus(); } });
  $('tree').onclick = (e) => {
    const { row, twist, booklet } = e.target.closest('button')?.dataset ?? {}, flip = (set, key) => { if (!set.delete(key)) set.add(key); };
    if (row) return go(rows[row]);
    if (twist) flip(unfolded, twist); else if (booklet) flip(folded, booklet); else return;
    render();
  };
  $('jump').onsubmit = (e) => {
    e.preventDefault();
    const wanted = $('step').value.trim(), number = source.booklets.findIndex((b) => b.name === source.booklet) + 1, found = rows.filter((r) => r.booklet === source.booklet && r.label === wanted);
    $('jump-note').textContent = !wanted ? 'Type a step number first.' : !found.length ? `Booklet ${number} has no step ${wanted}.` : found.length > 1 ? `Booklet ${number} has ${found.length} steps numbered ${wanted}. Press Go for the other.` : '';
    go(found[(found.findIndex(isHere) + 1) % found.length]);
  };
  $('step').oninput = () => { $('jump-note').textContent = ''; };
  $('step-prev').onclick = () => go(step(-1));
  $('step-next').onclick = () => go(step(1));
  $('next-pending').onclick = () => go(next(isOpen));
  return { render, openNext: () => go(step(1)), openPending() { const r = next(isOpen); go(r); return !!r; } };
}
