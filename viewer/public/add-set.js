// The "Add a set" window: a set number or PDFs from this PC, the booklets in building order, and then the build starts by itself.
const $ = (id) => document.getElementById(id);
const make = (name, properties, ...children) => { const node = Object.assign(document.createElement(name), properties); node.append(...children); return node; };

// added(set, first booklet): opens the set once it is there.
export function createAddSet(added) {
  let list = [];     // the booklets in building order: { file, title, from, data }
  let found = null;  // what LEGO's website said about the number
  let busy = false, working = false; // busy: waiting for an answer; working: the server is putting the set in place
  const set = () => $('add-number').value.trim();
  const say = (text, bad = false) => { $('add-status').textContent = text; $('add-status').classList.toggle('bad', bad); };
  // Same as in the server: only plain file names.
  const tidy = (name) => `${name.replace(/\.pdf$/i, '').normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'booklet'}.pdf`;

  function render() {
    const move = (i, by) => () => { const [b] = list.splice(i, 1); list.splice(i + by, 0, b); render(); $('add-list').children[i + by].querySelector(by < 0 ? 'button' : 'button:nth-of-type(2)').focus(); };
    $('add-list').replaceChildren(...list.map((b, i) => make('li', {}, make('span', { textContent: `${i + 1}. ${b.title}` }),
      ...(list.length > 1 ? [make('button', { type: 'button', textContent: '↑', title: 'Build this one earlier', disabled: working || !i, onclick: move(i, -1) }),
        make('button', { type: 'button', textContent: '↓', title: 'Build this one later', disabled: working || i === list.length - 1, onclick: move(i, 1) })] : []),
      make('button', { type: 'button', textContent: 'Remove', disabled: working, onclick() { list.splice(i, 1); render(); } }))));
    $('add-order').hidden = list.length < 2;
    $('add-name').textContent = found ? [found.name, found.pieces && `${found.pieces} pieces`, found.age && `age ${found.age}`].filter(Boolean).join(', ') : '';
    $('add-young').hidden = !/^[1-4]\+/.test(found?.age ?? '');
    $('add-number').disabled = $('add-files').disabled = working;
    $('add-find').disabled = busy || working || !set();
    $('add-go').disabled = busy || working || !list.length || !set();
    $('add-page').href = `https://www.lego.com/en-us/service/building-instructions/${/^\d+$/.test(set()) ? set() : ''}`;
    $('add-cancel').textContent = working ? 'Stop' : 'Cancel';
  }
  async function ask(address, options) {
    const response = await fetch(address, options), text = await response.text();
    if (response.status === 404) throw new Error('The viewer has to be restarted once before this works.');
    if (!response.ok) throw new Error(text === 'Not allowed' ? 'The viewer has to be restarted once before this works.' : text);
    return JSON.parse(text);
  }
  async function find() {
    const number = set();
    busy = true; found = null; list = list.filter((b) => b.from === 'pc'); render();
    say('Looking on LEGO\'s website…');
    try {
      const answer = await ask('/api/find-set?set=' + encodeURIComponent(number));
      if (set() !== number) return;
      found = answer;
      list = answer.booklets.map((b) => ({ ...b, from: 'lego' }));
      say(answer.here ? `Set ${number} is here already. Pick it in the list of booklets.` : list.length > 1 ? `${list.length} booklets found. Remove any you do not want, for example for another model.` : '');
      if (answer.here) list = [];
    } catch (e) { if (set() === number) say(e.message, true); }
    finally { busy = false; render(); }
  }
  async function go() {
    working = true; render();
    try {
      for (const b of list) if (b.from === 'pc') {
        say(`Copying ${b.title}…`);
        await ask(`/api/booklet?set=${encodeURIComponent(set())}&file=${encodeURIComponent(b.file)}`, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: b.data });
      }
      await ask('/api/add-set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ set: set(), name: found?.name ?? '', booklets: list.map(({ file, from }) => ({ file, from })) }) });
      for (;;) {
        const state = await ask('/api/add-set');
        if (!state?.running) {
          if (!state?.done) throw new Error(state?.text ?? 'The viewer was restarted. Try again.');
          const first = list[0].file, number = set();
          working = false;
          if (state.text) say(state.text); else $('add-dialog').close();
          list = []; found = null; render();
          return await added(number, first);
        }
        say(`${state.text}…`);
        await new Promise((done) => setTimeout(done, 500));
      }
    } catch (e) { say(e.message, true); }
    working = false; render();
  }

  $('add-set').onclick = () => { if (!working) { list = []; found = null; $('add-number').value = $('add-files').value = ''; say(''); } render(); $('add-dialog').showModal(); $('add-number').focus(); };
  $('add-number').oninput = () => { found = null; list = list.filter((b) => b.from === 'pc'); say(''); render(); };
  $('add-find').onclick = find;
  // Enter looks the number up first, and only then adds it.
  $('add-form').onsubmit = (e) => { e.preventDefault(); if (busy || working || !set()) return; if (list.length) go(); else find(); };
  $('add-files').onchange = () => {
    for (const data of $('add-files').files) {
      let file = tidy(data.name);
      for (let n = 2; list.some((b) => b.file.toLowerCase() === file.toLowerCase()); n++) file = tidy(data.name).replace(/\.pdf$/, `-${n}.pdf`);
      list.push({ file, title: data.name, from: 'pc', data });
    }
    $('add-files').value = '';
    say(set() ? '' : 'Now fill in the set number.');
    render();
  };
  $('add-cancel').onclick = async () => {
    if (!working) return $('add-dialog').close();
    await ask('/api/add-set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ set: set(), stop: true }) }).catch((e) => say(e.message, true));
  };
}
