// The buttons to check the open step or mark a piece in it wrong, and what is known about every step.
import { stepName } from './step-name.js';

const $ = (id) => document.getElementById(id);
const make = (name, properties, ...children) => { const node = Object.assign(document.createElement(name), properties); node.append(...children); return node; };
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const BUTTONS = { 'check-wrong': 'wrong', 'check-turn': 'orientation' };
const stateOf = (c) => c.state ?? (c.worth.length ? 'worth' : 'none');

// source: { booklets: [{ name, steps, address }], booklet, step, save(body), open(step, booklet), changed(), next(), hidden }: the set, and what is open; view: the model view.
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
    $('check-tools').hidden = !c || source.hidden;
    source.changed();
    view.pick(c && picking ? choose : lent && pieces ? point : null);
    view.mark(c ? { wrong: [...c.wrong, ...c.earlier].map((m) => m.now ?? m.piece), changed: c.changed, picked: [picked, pointed].filter(Boolean).map((p) => p.piece) } : {});
    if (!c) return;
    const state = stateOf(c);
    const elsewhere = c.earlier.length ? ` The model still has ${count(c.earlier.length, 'piece')} marked wrong in an earlier step.` : '';
    const worked = c.claude ? 'Claude helped the app with this step' : 'The app worked this out';
    $('check-text').textContent = problem || (picking ? `Click the piece that is ${kind === 'orientation' ? 'turned the wrong way' : 'wrong'}. Esc cancels.` : {
      wrong: '',
      again: c.changed.length || c.gone ? `${count(Math.max(c.changed.length, c.gone), 'piece')} changed since you last looked.` : 'The model changed since you last looked.',
      checked: 'You checked this step.',
      worth: `${worked}, and you have not checked it. It has ${c.worth.join(', ').replace(/, ([^,]*)$/, ' and $1')}.`,
      none: `${worked}, and you have not checked it.`,
    }[state] + elsewhere);
    $('claude-said').hidden = !c.claude?.length || picking || !!picked;
    $('claude-list').replaceChildren(...(c.claude ?? []).map((o) => make('li', { textContent: `${o.name}: ${o.why || 'no reason given'}` })));
    $('check-yes').textContent = state === 'checked' ? 'Take the check back' : 'Mark as checked';
    $('check-yes').classList.toggle('main', state !== 'checked');
    $('check-next').hidden = state === 'checked';
    $('check-next').disabled = c.wrong.length > 0;
    $('check-yes').disabled = c.wrong.length > 0;
    $('check-yes').title = c.wrong.length ? 'Remove the wrong marks first' : state === 'checked' ? '' : 'Every piece shown is placed correctly';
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
    let done = false;
    try { await source.save({ step, seen: pieces.map((p) => p.piece), ...body }); done = true; if (step === source.step) cancel(); }
    catch (e) { problem = `Not saved: ${e.message}.`; }
    await load();
    return done;
  }

  $('check-yes').onclick = () => save({ action: here().state === 'checked' ? 'uncheck' : 'check' });
  $('check-next').onclick = async () => { const { step, booklet } = source; if (await save({ action: 'check' }) && step === source.step && booklet === source.booklet) source.next(); };
  for (const [id, own] of Object.entries(BUTTONS)) $(id).onclick = () => {
    const on = kind !== own || (!picking && !picked);
    cancel(); kind = own; picking = on; problem = ''; render();
  };
  $('wrong-form').onsubmit = (e) => { e.preventDefault(); save({ action: kind, piece: picked.piece, note: $('wrong-note').value, ...(kind === 'orientation' && { hint: $('wrong-hint').value }) }); };
  $('wrong-cancel').onclick = () => { cancel(); render(); };
  $('wrong-form').onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); render(); $(kind === 'orientation' ? 'check-turn' : 'check-wrong').focus(); } };
  return {
    load,
    forget() { turn++; all = {}; source.changed(); },
    render,
    // What is known about a step that has a model, or null.
    of: (booklet, step) => all[booklet]?.[step] ?? null,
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
