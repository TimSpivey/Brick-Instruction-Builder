// The Checked, Wrong piece and Wrong orientation buttons of the open step, and the list of steps with what is known about them.
import { buildOf, numberOf, stepName } from './step-name.js';

const $ = (id) => document.getElementById(id);
const make = (name, properties, ...children) => { const node = Object.assign(document.createElement(name), properties); node.append(...children); return node; };
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const STATES = { wrong: 'Wrong piece', again: 'Look again', checked: 'Checked', worth: 'Worth checking', none: 'Not checked', empty: 'No model yet' };
const BUTTONS = { 'check-wrong': 'wrong', 'check-turn': 'orientation' };
const stateOf = (c) => c.state ?? (c.worth.length ? 'worth' : 'none');

const turnedOnly = (c) => c.state === 'wrong' && c.wrong.every((m) => m.kind === 'orientation');
const labelOf = (c) => (turnedOnly(c) ? 'Wrong orientation' : STATES[stateOf(c)]);

// source: { booklets: [{ name, steps, address }], booklet, step, save(body), open(step, booklet) }: the set, and what is open; view: the model view.
export function createChecks(source, view) {
  let all = {};          // what the server knows, per booklet and step
  let pieces = null;     // [{ piece, name }] of the model on screen, or null
  let picking = false;   // waiting for a click on a piece
  let kind = 'wrong';    // what the click marks: 'wrong' piece or wrong 'orientation'
  let picked = null;     // the piece the note is about
  let lent = null, pointed = null; // a report can ask for a piece too: what to call with it, and the piece
  let turn = 0, problem = '';

  async function load() {
    const mine = ++turn, booklets = source.booklets;
    if (!booklets.length) return;
    try {
      const answer = Object.fromEntries(await Promise.all(booklets.map(async ({ name, address }) => {
        const response = await fetch(address);
        if (!response.ok) throw new Error(await response.text());
        return [name, await response.json()];
      })));
      if (mine !== turn) return;
      all = answer;
    } catch (e) { if (mine !== turn) return; problem = `The checks could not be read: ${e.message}`; }
    render();
  }
  const here = () => all[source.booklet]?.[source.step];
  function cancel() { picking = false; picked = null; $('wrong-note').value = $('wrong-hint').value = ''; }
  function render() {
    const c = pieces && here();
    $('check-tools').hidden = !c;
    renderList();
    view.pick(c && picking ? choose : lent && pieces ? point : null);
    view.mark(c ? { wrong: [...c.wrong, ...c.earlier].map((m) => m.now ?? m.piece), changed: c.changed, picked: [picked, pointed].filter(Boolean).map((p) => p.piece) } : {});
    if (!c) return;
    const state = stateOf(c);
    const elsewhere = c.earlier.length ? ` The model still has ${count(c.earlier.length, 'piece')} marked wrong in an earlier step.` : '';
    $('check-state').className = 'state ' + state;
    $('check-state').textContent = labelOf(c);
    $('check-text').textContent = problem || (picking ? `Click the piece that is ${kind === 'orientation' ? 'turned the wrong way' : 'wrong'}. Esc cancels.` : {
      wrong: '',
      again: c.changed.length || c.gone ? `${count(Math.max(c.changed.length, c.gone), 'piece')} changed since you last looked.` : 'The model changed since you last looked.',
      checked: '',
      worth: `This step has ${c.worth.join(', ').replace(/, ([^,]*)$/, ' and $1')}.`,
      none: '',
    }[state] + elsewhere);
    $('check-yes').setAttribute('aria-pressed', state === 'checked');
    $('check-yes').disabled = c.wrong.length > 0;
    $('check-yes').title = c.wrong.length ? 'Remove the wrong marks first' : state === 'checked' ? 'Click to take the check back' : 'Every piece shown is placed correctly';
    for (const [id, own] of Object.entries(BUTTONS)) $(id).setAttribute('aria-pressed', (picking || !!picked) && kind === own);
    $('wrong-hint').hidden = kind !== 'orientation';
    $('wrong-save').textContent = kind === 'orientation' ? 'Save as wrong orientation' : 'Save as wrong';
    $('wrong-form').hidden = !picked;
    if (picked) $('wrong-name').textContent = picked.name;
    $('wrong-list').replaceChildren(...[...c.wrong, ...c.earlier].map((m) => {
      const line = make('li', {}, make('span', { textContent: `${m.step ? `S${stepName(m.step).slice(1)}: ` : ''}${m.name}${m.kind === 'orientation' ? `, wrong orientation${m.hint ? ` (${m.hint})` : ''}` : ''}${m.note ? `: “${m.note}”` : ''}` }));
      line.append(m.step ? make('button', { textContent: `Open ${stepName(m.step)}`, onclick: () => source.open(m.step) })
        : make('button', { textContent: 'Remove mark', onclick: () => save({ action: 'unmark', piece: m.piece }) }));
      return line;
    }));
  }
  function point(index) {
    pointed = pieces[index] ?? null;
    render();
    if (pointed) lent(pointed);
  }
  function choose(index) {
    picking = false;
    picked = pieces[index] ?? null;
    render();
    if (picked) $(kind === 'orientation' ? 'wrong-hint' : 'wrong-note').focus();
  }
  async function save(body) {
    const step = source.step;
    problem = '';
    try { await source.save({ step, seen: pieces.map((p) => p.piece), ...body }); if (step === source.step) cancel(); }
    catch (e) { problem = `Not saved: ${e.message}.`; }
    await load();
  }

  function renderList() {
    const rows = source.booklets.flatMap((b, i) => b.steps.map((step) => ({ step, booklet: b.name, number: i + 1, c: all[b.name]?.[step] })));
    const known = rows.filter((r) => r.c), missing = rows.length - known.length;
    const turned = known.filter((r) => turnedOnly(r.c)).length;
    const tally = (state) => known.filter((r) => stateOf(r.c) === state).length;
    $('list-count').textContent = `${tally('checked')} checked, ${tally('wrong') - turned} with a wrong piece, ${turned ? `${turned} with a wrong orientation, ` : ''}${tally('again')} to look at again, ${tally('worth')} worth checking.`
      + (missing ? ` ${count(missing, 'step')} ${missing === 1 ? 'has' : 'have'} no model yet.` : '');
    const had = document.activeElement?.closest?.('#list-steps button')?.dataset.step;
    $('list-steps').replaceChildren(...rows.flatMap(({ step, booklet, number, c }, i) => {
      const state = c ? stateOf(c) : 'empty';
      const button = make('button', { onclick: () => source.open(step, booklet) }, make('b', { textContent: numberOf(step) }), make('span', { className: 'state ' + state, textContent: c ? labelOf(c) : STATES.empty }),
        make('span', { className: 'why', textContent: !c || state === 'checked' ? '' : c.worth.join(', ') }));
      button.dataset.step = `${booklet}/${step}`;
      if (step === source.step && booklet === source.booklet) button.setAttribute('aria-current', 'step');
      const row = make('li', {}, button);
      const before = rows[i - 1]?.booklet === booklet ? rows[i - 1].step : null, builds = rows.some((r) => r.booklet === booklet && buildOf(r.step) > 1);
      return before !== null && buildOf(before) === buildOf(step) ? [row] : [make('li', {}, make('h3', { textContent: `Booklet ${number} (${booklet.replace(/\.pdf$/i, '')})${builds ? `, build ${buildOf(step)}` : ''}` })), row];
    }));
    if (had) $('list-steps').querySelector(`[data-step="${had}"]`)?.focus({ preventScroll: true });
  }

  $('check-yes').onclick = () => save({ action: here().state === 'checked' ? 'uncheck' : 'check' });
  for (const [id, own] of Object.entries(BUTTONS)) $(id).onclick = () => {
    const on = kind !== own || (!picking && !picked);
    cancel(); kind = own; picking = on; problem = ''; render();
  };
  $('wrong-form').onsubmit = (e) => { e.preventDefault(); save({ action: kind, piece: picked.piece, note: $('wrong-note').value, ...(kind === 'orientation' && { hint: $('wrong-hint').value }) }); };
  $('wrong-cancel').onclick = () => { cancel(); render(); };
  $('wrong-form').onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); render(); $(kind === 'orientation' ? 'check-turn' : 'check-wrong').focus(); } };
  $('step-list').ontoggle = (e) => {
    if (e.newState !== 'open') return;
    const top = $('list-open').getBoundingClientRect().bottom + 6;
    Object.assign($('step-list').style, { top: top + 'px', maxHeight: `calc(100vh - ${top + 12}px)` });
    $('list-steps').querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
  };

  return {
    load,
    forget() { turn++; all = {}; renderList(); },
    // Tells which pieces are on screen: after a model is loaded, or null when there is none.
    show(next, again = false) {
      pieces = next;
      if (!again || !pieces?.some((p) => p.piece === pointed?.piece)) pointed = null;
      problem = '';
      if (!again || (picked && !pieces?.some((p) => p.piece === picked.piece))) cancel();
      render();
    },
    // Lets a report get the piece that is clicked, until called again with null.
    lend(callback) { lent = callback; pointed = null; render(); },
    // Esc: gives true if there was something to stop.
    stop() { if (!picking && !picked) return false; cancel(); render(); return true; },
  };
}
