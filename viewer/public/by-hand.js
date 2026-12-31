// "Place by hand": puts a step's pieces on the model by clicking a stud and the recess it goes into, by picking one of the likely places
// the builder found, or by moving and turning. The server side is in ../by-hand.js.
import { createModelView } from './model-view.js';
import { EYE, about, atSlot, combine, dot, freeSlots, fromCorners, fromMany, fromOne, inverse, joined, less, meet, moveConnector, openOnly, place, sharesHole, slots } from './hand-math.js';

const $ = (id) => document.getElementById(id);
const make = (name, properties, ...children) => { const node = Object.assign(document.createElement(name), properties); node.append(...children); return node; };
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const isStud = (d) => d.kind === 'stud' || d.kind === 'hollow', nameOf = (d) => (d.kind === 'corner' ? 'corner' : isStud(d) ? 'stud' : d.kind === 'recess' || d.kind === 'tube' ? 'recess' : d.kind === 'peg' ? 'pin or bar' : d.kind === 'clip' ? 'clip' : 'hole');
const inClip = (p) => p.met.some((c) => c.kind === 'clip'), round = (p) => p.met.some((c) => c.kind === 'peg'); // held so that it can turn to any angle
// How far a bar can go on from where it was clicked: through a clip up to its other end, into a hole until its foot or the bottom is reached. An axle is 10 in already when it is clicked, a bar 4.
const roomOf = ({ met }) => { const [bar, other] = met[0].kind === 'peg' ? met : met.toReversed(); return bar.reach === undefined ? 0 : other.kind === 'clip' ? bar.reach : other.kind === 'hole' ? Math.min(bar.reach + 4, Math.max(0, (other.reach ?? 0) - (bar.axle && other.reach < 1000 ? 6 : 0))) : 0; };

// source: { set, booklet, step, title, save(body), check(body), mirror(body), changed(), leave(saved) }; view: the big model view.
export function createByHand(source, view) {
  let session = null, small = null, turn = 0, told = ''; // told: said when the next picture opens

  let wanted = null; // the small picture that is open, or null for the whole step
  async function start(options = {}) {
    wanted = Number(options.small) || null;
    const mine = ++turn, { set, booklet, step } = source;
    say('Opening…');
    $('hand-tools').hidden = false;
    session = null;
    render();
    try {
      const query = new URLSearchParams({ set, booklet, step, ...options }), response = await fetch('/api/hand?' + query);
      if (response.status === 404) throw new Error('the viewer has to be restarted once before this works');
      if (!response.ok) throw new Error(await response.text());
      const answer = await response.json();
      if (mine !== turn) return;
      const read = (all) => new Map(Object.entries(all ?? {}).map(([part, list]) => [part, list.map(([kind, ...n]) => ({ kind, at: n.slice(0, 3), way: n.slice(3, 6), show: n.slice(6, 9), reach: n[9] ?? undefined, ...(n[10] && { axle: true }), ...(n[11] && { free: true }) }))])), cut = read(answer.connectors), edges = read(answer.corners);
      const dotsOf = (pieces) => openOnly(pieces.flatMap((p) => cut.get(p.part).map((c) => ({ ...moveConnector(p.at, c), host: p.at }))));
      const cornersOf = (pieces) => pieces.flatMap((p) => (edges.get(p.part) ?? []).map((c) => ({ ...moveConnector(p.at, c), host: p.at })));
      const items = answer.items.map((i) => ({ ...i, omit: !i.at && (!!i.left || !!answer.exists && !answer.joining), /* a part that is about to be joined has no place yet */ was: i.at, pairs: [], dots: dotsOf(i.pieces), corners: cornersOf(i.pieces), byCorner: false }));
      view.clearUnits(); // loose pieces of what was open before have the same numbers
      await view.open(answer.base);
      if (mine !== turn) return;
      small ??= createModelView($('hand-stage'));
      session = { ...answer, options, items, baseDots: dotsOf(answer.base.pieces), baseCorners: cornersOf(answer.base.pieces), current: items.find(toDo) ?? items[0], chosen: null, showing: -1, dirty: false, into: null, saving: false };
      // A new model starts with its largest piece, as the others mostly go on that. Another one can be put first instead.
      // The first of several small pictures shows only some of the pieces, so there the user takes one.
      if (!answer.base.pieces.length && items.length && !items.some((i) => i.at || i.omit) && !(answer.small && answer.pictures.length > 1)) { session.current = items.reduce((a, b) => (spread(b) > spread(a) ? b : a)); session.current.at = EYE; session.dirty = true; session.current = items.find(toDo) ?? session.current; }
      await Promise.all(items.map((i) => view.setUnit(i.id, i.text, i.at, i === session.current)));
      if (!answer.base.pieces.length) view.resetView();
      say('');
      await hold(session.current);
      if (told) { $('hand-text').textContent = `${told} ${$('hand-text').textContent}`; told = ''; }
    } catch (e) { if (mine !== turn) return; say(`This step cannot be placed by hand: ${e.message}.`.replace(/\.\.$/, '.')); render(); }
  }
  // A piece can be left out on purpose, such as loose food that nothing holds. The step is complete without it.
  const toDo = (i) => !i.at && !i.omit;
  const spread = (item) => [0, 2].reduce((area, k) => { const v = item.dots.map((d) => d.at[k]); return v.length ? area * (Math.max(...v) - Math.min(...v) + 20) : 0; }, 1);
  // With nothing on the canvas there is no stud to click, so the first piece just goes there.
  const nothingYet = () => !session.base.pieces.length && !session.items.some((i) => i.at);
  function begin() {
    move(EYE);
    view.resetView();
    const next = session.items.find(toDo);
    say('');
    if (next) hold(next); else redo();
  }
  let message = '';
  function say(text) { message = text; $('hand-text').textContent = text; }

  // ---- The piece in hand ----
  async function hold(item) {
    const s = session;
    s.current = item;
    s.chosen = null;
    for (const i of s.items) view.setUnit(i.id, i.text, i.at, i === item);
    render();
    dots();
    if (item) {
      await small.open({ text: item.text });
      if (session !== s || s.current !== item) return;
      belowSmall = !item.byCorner && (s.joins && item.pieces.length > 1 || !item.dots.some((d) => isStud(d) && d.way[1] < -0.9)); // without studs on top, its recesses are what matters, and a finished part mostly goes on with its underside
      small.lookFrom(belowSmall);
      render();
    }
    if (session === s) { dots(); check(); offer(); }
  }
  const standing = (i, which = 'dots') => i[which].map((d) => ({ ...moveConnector(i.at, d), host: combine(i.at, d.host) }));
  const others = (which = 'dots') => [...(which === 'dots' ? session.baseDots : session.baseCorners), ...session.items.filter((i) => i !== session.current && i.at).flatMap((i) => standing(i, which))];
  const same = (a, b) => a.kind === b.kind && Math.hypot(...less(a.show, b.show)) < 0.1;
  // The lower end of a hole can be in the same spot as a recess. One dot then stands for both, and what it is joined with decides.
  const twins = (one, all) => [one, ...all.filter((d) => d !== one && ['hole', 'recess', 'tube'].includes(d.kind) && ['hole', 'recess', 'tube'].includes(one.kind) && Math.hypot(...less(d.at, one.at)) < 1 && dot(d.way, one.way) > 0.99)];
  const mate = (chosen, d) => chosen.all.find((c) => meet(c, d));
  // Once a stud is chosen on one side, only what it can go with is shown on the other.
  function dots() {
    const { current, chosen, saving } = session;
    if (!current || saving) { view.hideDots(); small.hideDots(); return; }
    const used = (side, d) => current.pairs.some((p) => same(p[side], d));
    const which = current.byCorner ? 'corners' : 'dots', shown = (d, all) => d.kind !== 'hole' || twins(d, all).length < 2; // the recess is drawn for both
    const own = current[which].filter((d) => (chosen?.side === 'model' ? mate(chosen, d) : shown(d, current[which]))).map((d) => ({ ...d, chosen: chosen?.side === 'piece' && same(chosen.dot, d) || used('mine', d) }));
    const all = others(which), there = all.filter((d) => (chosen?.side === 'piece' ? mate(chosen, d) : shown(d, all.filter((o) => current[which].some((c) => meet(c, o)))) && current[which].some((o) => meet(o, d)))).map((d) => ({ ...d, chosen: chosen?.side === 'model' && same(chosen.dot, d) || used('theirs', d) }));
    small.showDots(own, (d) => choose('piece', d));
    view.showDots(there, (d) => choose('model', d));
  }
  function choose(side, dot) {
    const s = session, { chosen } = s;
    say('');
    if (nothingYet()) return begin();
    if (chosen?.side === side && same(chosen.dot, dot)) s.chosen = null; // clicked again: let go of it
    else if (!chosen || chosen.side === side) s.chosen = { side, dot, all: twins(dot, side === 'piece' ? s.current[s.current.byCorner ? 'corners' : 'dots'] : others(s.current.byCorner ? 'corners' : 'dots')) };
    else pair(side === 'piece' ? dot : mate(chosen, dot), side === 'piece' ? mate(chosen, dot) : dot);
    render();
    dots();
  }
  function pair(mine, theirs, by) {
    const { current } = session, plain = meet(mine, theirs);
    session.chosen = null;
    if (!plain) return;
    // On a long pin: the place nearest its collar that is still free, or the one that was asked for.
    const peg = plain.find((c) => c.kind === 'peg'), ways = peg ? slots(peg) : [0], slot = by ?? freeSlots(peg ?? plain[0], peg === plain[0] ? standing({ ...current, at: EYE }) : others())[0] ?? 0;
    let met = atSlot(plain, slot);
    const kept = current.pairs.filter((p) => !same(p.mine, mine) && !same(p.theirs, theirs)), pairs = [...kept, { mine, theirs, met, plain, slot }];
    if (pairs.some((p) => p.mine.kind === 'corner')) {
      // At first it lies over the piece that was clicked: of the four quarter turns, the one in which both corners point the same way.
      const flat = (m) => { const way = moveConnector(m, mine).way, up = moveConnector(theirs.host, { ...theirs, at: [0, 0, 0], way: [0, 1, 0], show: [0, 0, 0] }).way, over = (v) => { const by = dot(v, up); return v.map((n, k) => n - by * up[k]); }; return dot(over(way), over(theirs.way)); };
      const from = current.at ?? [0, 90, 180, 270].map((by) => combine([0, 0, 0, ...theirs.host.slice(3)], about([0, 0, 0], [0, 1, 0], by))).map((m) => ({ m, n: flat(m) })).sort((a, b) => b.n - a.n)[0].m;
      const { at, off } = fromCorners(pairs.map((p) => p.met), from, theirs.host);
      if (off > 1) { say(`That pair does not go with ${kept.length === 1 ? 'the one' : 'the ones'} before it: the piece would be ${off.toFixed(0)} units off (a stud is 20 apart from the next). I left it out.`); return; }
      move(at, pairs);
    }
    else if (pairs.length === 1) {
      let at = fromOne(met, current.at ?? EYE, theirs.host);
      // Of the four quarter turns, first the one in which the most studs meet.
      if (!current.at) {
        const there = others(), on = (m) => joined(current.dots.map((d) => moveConnector(m, d)), there);
        at = [0, 90, 180, 270].map((by) => combine(about(met[1].at, met[1].way, by), at)).map((m) => ({ m, n: on(m) })).sort((a, b) => b.n - a.n)[0].m;
      }
      move(at, pairs);
      if (inClip(pairs[0])) slide(through(met));
      // A short pin goes in all the way, and so does any bar in a hole with a bottom.
      else if (met.some((c) => c.kind === 'hole' && c.reach < 1000) || met.some((c) => c.kind === 'peg' && c.reach <= 4)) slide(Math.min(roomOf(pairs[0]), untilTouch(met)));
      else if (met[1].axle && untilTouch(met) <= 14) slide(untilTouch(met)); // the hole goes right through, and the part before it is close by
    }
    else {
      // The other pairs say how far a long pin goes in.
      if (ways.length > 1) { met = ways.map((w) => ({ w: atSlot(plain, w), off: fromMany([...kept.map((p) => p.met), atSlot(plain, w)]).off })).sort((a, b) => a.off - b.off)[0].w; pairs.at(-1).met = met; }
      const { at, off, tilt } = fromMany(pairs.map((p) => p.met));
      if (off > 1 || tilt > 3) { say(`That pair does not go with ${kept.length === 1 ? 'the one' : 'the ones'} before it: the piece would be ${off > 1 ? `${off.toFixed(0)} units off (a stud is 20 apart from the next)` : `${tilt.toFixed(0)} degrees off`}. I left it out.`); return; }
      move(at, pairs);
    }
  }
  // A joiner that goes over an axle stops against the part that the axle already sits in: there the two mouths meet.
  function untilTouch([hole, bar]) {
    if (hole.kind !== 'hole' || bar.kind !== 'peg') return Infinity;
    return Math.min(Infinity, ...others().filter((c) => c.kind === 'hole' && dot(c.way, bar.way) < -0.999).map((c) => { const d = less(bar.at, c.at), t = dot(d, bar.way); return t > -1 && Math.hypot(...less(d, bar.way.map((v) => v * t))) < 0.6 ? Math.max(0, t) : Infinity; }));
  }
  // How far a bar goes on so that it is held by a second clip in the same line as well, and sits in the middle of the two.
  function through([bar, clip]) {
    if (bar.kind !== 'peg' || !bar.reach) return 0;
    const ways = others().filter((c) => c.kind === 'clip' && Math.abs(dot(c.way, clip.way)) > 0.999).map((c) => { const d = less(c.at, clip.at), t = dot(d, clip.way); return Math.hypot(...less(d, clip.way.map((v) => v * t))) < 0.6 ? t : 0; }).filter((t) => Math.abs(t) > 1 && Math.abs(t) <= bar.reach);
    return ways.length ? (bar.reach + ways.sort((a, b) => Math.abs(b) - Math.abs(a))[0]) / 2 : 0;
  }
  function move(at, pairs = []) {
    const { current } = session;
    Object.assign(current, { at, pairs, omit: false });
    session.dirty = true;
    view.setUnit(current.id, current.text, at, true);
    check();
    offer();
  }
  // Tells what it is on, and asks the server whether it goes into another piece.
  let asked = 0, timer = 0;
  function check() {
    const { current } = session, mine = ++asked;
    session.into = null;
    clearTimeout(timer);
    if (!current?.at) return;
    timer = setTimeout(async () => {
      const s = session;
      try {
        const { into } = await source.check({ mine: put(current), others: [...s.base.pieces, ...s.items.filter((i) => i !== current && i.at).flatMap(put)].map(({ part, colour, at }) => ({ part, colour, at })) });
        if (mine === asked && s === session) { s.into = into; render(); }
      } catch { /* it is only a hint */ }
    }, 250);
  }

  // ---- The other side ----
  // What was built on one side often comes back on the other, such as wheels. The server says where this piece would mirror one that stands there
  // already. It is only offered: nothing goes there until the button is pressed.
  let sought = 0;
  const put = (i) => i.pieces.map((p) => ({ part: p.part, colour: p.colour, at: combine(i.at, p.at) }));
  async function offer() {
    const mine = ++sought, s = session, item = s?.current;
    if (!item || item.at || item.omit || item.mirror === null || s.joins) return render();
    item.mirror = [];
    render();
    const others = [...s.base.pieces.map(({ part, colour, at }) => ({ part, colour, at })), ...s.items.filter((i) => i !== item && i.at).flatMap(put)];
    if (!others.length) return;
    try {
      const { places } = await source.mirror({ mine: item.pieces.map(({ part, colour, at }) => ({ part, colour, at })), others });
      if (mine !== sought || s !== session || item.at || item.mirror === null) return;
      item.mirror = places;
      render();
    } catch { /* it is only an offer */ }
  }
  // The place that is offered now. Once the piece stands in one of them, the next one.
  const opposite = () => { const { at, mirror } = session.current, n = mirror?.length ? mirror.findIndex((m) => at && m.every((v, k) => Math.abs(v - at[k]) < 0.01)) : -1; return !mirror?.length || at && (n < 0 || mirror.length < 2) ? null : mirror[(n + 1) % mirror.length]; };
  const preview = (on) => { if (!session || session.saving) return; const { current } = session, at = on && opposite(); view.setUnit(current.id, current.text, at || current.at, true); };
  $('hand-mirror-put').onpointerenter = $('hand-mirror-put').onfocus = () => preview(true);
  $('hand-mirror-put').onpointerleave = $('hand-mirror-put').onblur = () => preview(false);
  $('hand-mirror-put').onclick = () => { const at = opposite(); if (!at) return; session.chosen = null; move(at); redo(); };
  $('hand-mirror-no').onclick = () => { session.current.mirror = null; preview(false); redo(); };

  // ---- Buttons ----
  const redo = () => { say(''); render(); dots(); };
  // Turns about the stud it is on, else about its own middle.
  function rotate(axis, degrees) {
    const { current } = session;
    if (!current?.at) return;
    const [first] = current.pairs, through = first ? first.met[1].at : heart(current);
    const at = combine(about(through, axis, degrees), current.at);
    move(at, first && (first.mine.kind === 'corner' || Math.abs(axis[0] * first.met[1].way[0] + axis[1] * first.met[1].way[1] + axis[2] * first.met[1].way[2]) > 0.999) ? [first] : []);
    redo();
  }
  // The same pair, with the hole's other end.
  function otherEnd({ mine, theirs }) {
    const over = (hole, all) => all.find((c) => { const d = less(c.at, hole.at), t = dot(d, hole.way); return c.kind === 'hole' && dot(c.way, hole.way) < -0.999 && t > 1 && Math.hypot(...less(d, hole.way.map((v) => v * t))) < 0.6; });
    const own = mine.kind === 'hole' && over(mine, session.current.dots), other = theirs.kind === 'hole' && over(theirs, others());
    return own ? { mine: own, theirs } : other ? { mine, theirs: other } : null;
  }
  // End for end. In a clip the bar then goes in from the other side.
  $('hand-over').onclick = () => {
    const { current } = session, [first] = current.pairs;
    if (!first || first.mine.kind === 'corner') return rotate(view.directions.right, 180);
    const end = otherEnd(first);
    if (end) { say(''); pair(end.mine, end.theirs); return redo(); }
    const way = first.met[1].way, side = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((v) => moveConnector([0, 0, 0, ...first.theirs.host.slice(3)], { at: v, way: v, show: v }).way).find((v) => Math.abs(dot(v, way)) < 0.1) ?? view.directions.right;
    const other = (c) => (c.kind === 'clip' ? { ...c, way: c.way.map((v) => -v), show: c.show.map((v, k) => 2 * c.at[k] - v) } : c), mine = other(first.mine), theirs = other(first.theirs), met = first.met.map(other);
    move(fromOne(met, combine(about(first.met[1].at, side, 180), current.at), theirs.host), [{ ...first, mine, theirs, met }]);
    const far = inClip(first) && through(met);
    if (far) slide(far - (first.slid ?? 0));
    redo();
  };
  $('hand-slot').onclick = () => { const [{ mine, theirs, plain, slot }] = session.current.pairs, all = slots(plain.find((c) => c.kind === 'peg')); say(''); pair(mine, theirs, all[(all.indexOf(slot) + 1) % all.length]); redo(); };
  $('hand-little').onclick = () => rotate(session.current.pairs[0].met[1].way, 15);
  // Moves a bar on through the clip that holds it, or a clip along its bar.
  function slide(by) {
    const { current } = session, [first] = current.pairs, peg = first.met.find((c) => c.kind === 'peg'), now = first.slid ?? 0, slid = Math.max(0, Math.min(roomOf(first), now + by));
    if (slid === now) return;
    const mine = first.met[0] === peg, way = first.met[1].way, back = (c) => (c === peg ? { ...c, at: c.at.map((v, k) => v - (slid - now) * c.way[k]) } : c);
    move([...current.at.slice(0, 3).map((v, k) => v + (mine ? 1 : -1) * (slid - now) * way[k]), ...current.at.slice(3)], [{ ...first, met: first.met.map(back), slid }]);
    redo();
  }
  $('hand-slide-back').onclick = () => slide(-2);
  $('hand-slide-on').onclick = () => slide(2);
  $('hand-slide-at').oninput = () => slide(Number($('hand-slide-at').value) - (session.current.pairs[0].slid ?? 0));
  const heart = (item) => { const p = item.dots.map((d) => d.at), mid = p.length ? [0, 1, 2].map((k) => (Math.min(...p.map((v) => v[k])) + Math.max(...p.map((v) => v[k]))) / 2) : [0, 0, 0]; return place(item.at, mid); };
  $('hand-begin').onclick = begin;
  $('hand-turn').onclick = () => rotate(session.current.pairs.find((p) => p.mine.kind !== 'corner')?.met[1].way ?? [0, 1, 0], 90);
  $('hand-back').onclick = () => {
    const { current } = session, pairs = current.pairs.slice(0, -1);
    if (!pairs.length) { current.pairs = []; current.at = null; view.setUnit(current.id, current.text, null, true); session.dirty = true; session.into = null; asked++; }
    else move(pairs.some((p) => p.mine.kind === 'corner') ? fromCorners(pairs.map((p) => p.met), current.at, pairs[0].theirs.host).at : pairs.length === 1 ? fromOne(pairs[0].met, current.at, pairs[0].theirs.host) : fromMany(pairs.map((p) => p.met)).at, pairs);
    redo();
    if (!current.at) offer();
  };
  $('hand-omit').onclick = () => {
    const { current } = session, omit = !current.omit;
    Object.assign(current, { at: null, pairs: [], omit });
    view.setUnit(current.id, current.text, null, true);
    Object.assign(session, { dirty: true, into: null, chosen: null });
    asked++;
    say('');
    const next = omit && session.items.find(toDo);
    if (next) hold(next); else redo();
  };
  $('hand-off').onclick = () => { const { current } = session; Object.assign(current, { at: null, pairs: [] }); view.setUnit(current.id, current.text, null, true); session.dirty = true; session.into = null; session.chosen = null; asked++; redo(); offer(); };
  for (const [id, by] of [['hand-place-before', -1], ['hand-place-next', 1]]) $(id).onclick = () => show((session.showing + by + session.places.length) % session.places.length);
  // One of the likely places: it says where every piece of the step goes.
  function show(n) {
    const s = session, left = [...s.places[n].pieces];
    s.showing = n;
    for (const item of s.items) {
      const [first] = item.pieces, k = left.findIndex((p) => p.part === first.part && p.colour === first.colour);
      if (k < 0) continue;
      const at = combine(left.splice(k, 1)[0].at, inverse(first.at));
      for (const p of item.pieces.slice(1)) { const m = left.findIndex((o) => o.part === p.part && o.colour === p.colour); if (m >= 0) left.splice(m, 1); }
      Object.assign(item, { at, pairs: [] });
      view.setUnit(item.id, item.text, at, item === s.current);
    }
    s.dirty = true;
    s.chosen = null;
    check();
    redo();
  }
  function start0() { // a piece without studs starts just above the model
    const { current } = session, box = view.box, top = view.directions.up;
    const at = box ? [(box.min.x + box.max.x) / 2, top[1] < 0 ? box.min.y - 40 : box.max.y + 40, (box.min.z + box.max.z) / 2] : [0, 0, 0];
    move([...at.map((v) => Math.round(v / 10) * 10), ...EYE.slice(3)]);
  }
  for (const button of document.querySelectorAll('#hand-move [data-move]')) button.onclick = () => {
    const { current } = session, [name, sign] = button.dataset.move.split(' ');
    if (!current.at) start0();
    else { const d = view.directions[name], by = Number($('hand-step').value) * Number(sign); move([...current.at.slice(0, 3).map((v, k) => v + d[k] * by), ...current.at.slice(3)]); }
    redo();
  };
  for (const button of document.querySelectorAll('#hand-move [data-turn]')) button.onclick = () => {
    if (!session.current.at) start0();
    const [name, sign] = button.dataset.turn.split(' ');
    rotate(view.directions[name], Number($('hand-angle').value) * Number(sign));
  };
  // Any piece has corners, so this works where studs do not. The pairs made so far stay.
  $('hand-corners').onclick = () => { session.current.byCorner = !session.current.byCorner; session.chosen = null; redo(); };
  let below = false, belowSmall = false;
  $('hand-below').onclick = () => { below = !below; view.lookFrom(below); render(); };
  $('view-reset').addEventListener('click', () => { below = false; if (session) render(); }); // which main.js turns back to the booklet's view
  $('hand-stage-reset').onclick = () => { belowSmall = false; small.resetView(); render(); };
  $('hand-stage-below').onclick = () => { belowSmall = !belowSmall; small.lookFrom(belowSmall); render(); };
  $('hand-alone').onchange = () => { if (session.dirty && session.items.some((i) => i.at) && !sureToDrop()) { $('hand-alone').checked = session.alone; return; } start({ alone: $('hand-alone').checked ? 'yes' : 'no' }); };
  $('hand-join').onclick = () => { if (session.dirty && session.items.some((i) => i.at) && !sureToDrop()) return; start(session.joining ? {} : { join: 'yes' }); };
  $('hand-split').onclick = async () => {
    const omitted = session.items.flatMap((i) => i.pieces.map(() => i.omit)), at = session.items.flatMap((i) => i.pieces.map((p) => i.at && combine(i.at, p.at))), { options } = session, { dirty } = session;
    await start({ ...options, split: '' });
    if (session?.items.length !== at.length) return;
    session.items.forEach((i, k) => { i.at = at[k]; i.omit = omitted[k]; view.setUnit(i.id, i.text, i.at, i === session.current); });
    session.dirty = dirty;
    redo();
  };
  // The small pictures of this step, each to be opened, checked and placed by itself, and the step as a whole.
  const STATE = { built: 'Built', hand: 'Placed by hand', missed: 'Piece not found', none: 'Not built' };
  function pictures() {
    const s = session, list = s?.pictures ?? [], src = (p) => `/data/${encodeURIComponent(source.set)}/substeps/${encodeURIComponent(p.image)}`;
    $('hand-small').hidden = !list.some((p) => !p.hidden);
    if (!list.some((p) => !p.hidden)) return;
    const chip = (name, n, state, ok, image) => {
      const button = make('button', { type: 'button', disabled: s.saving, onclick: () => { if ((s.small ?? null) !== n && sureToDrop()) start(n ? { small: n } : {}); } }, ...(image ? [make('img', { src: image, alt: '' })] : []), make('span', { textContent: name }), ...(state ? [make('span', { className: ok ? 'state checked' : 'state', textContent: state })] : []));
      button.setAttribute('aria-pressed', (s.small ?? null) === n);
      return button;
    };
    $('hand-small').replaceChildren(...list.flatMap((p, k) => (p.hidden && s.small !== k + 1 ? [] : [chip(p.name, k + 1, STATE[p.state], p.state === 'built' || p.state === 'hand', src(p))])), chip('Whole step', null, '', false), ...(s.small ? [make('img', { src: src(list[s.small - 1]), alt: `Small picture ${list[s.small - 1].name}` })] : []));
  }
  const sureToDrop = () => !session?.dirty || confirm('The pieces you placed in this step are not saved. Leave them?');
  function close(saved = null) {
    turn++; asked++;
    clearTimeout(timer);
    session = null;
    below = belowSmall = false;
    small?.destroy();
    small = null;
    $('hand-tools').hidden = $('hand-piece').hidden = true;
    view.clearUnits();
    source.leave(saved);
  }
  $('hand-cancel').onclick = () => { if (sureToDrop()) close(); };
  $('hand-save').onclick = async () => {
    const s = session, body = { ...(s.small && { small: s.small }), ...(s.options.alone || s.alone ? { alone: s.alone } : {}), ...('split' in s.options && { split: true }), ...('join' in s.options && { join: true }), stamp: s.stamp, places: s.items.map((i) => i.at), leave: s.items.map((i) => !!i.omit), ...(!s.items.some(toDo) && { check: true }) };
    s.saving = true;
    say(s.small ? 'Saving…' : 'Saving, and finding how the model stands on the page. This can take a minute…');
    render();
    dots();
    try {
      const done = await source.save(body);
      if (session !== s) return;
      if (!s.small) return close(done);
      s.dirty = false;
      if (!done.next && done.waits) return close();
      told = done.next ? `${s.pictures[s.small - 1].name} is saved. Now ${s.pictures[done.next - 1].name}, or press Cancel and let the app build on from here.` : `${s.pictures[s.small - 1].name} is saved. Now the finished part goes on the model, or press Cancel and let the app place it.`;
      await start(done.next ? { small: done.next } : {});
    } catch (e) { if (session !== s) return; s.saving = false; say(`Not saved: ${e.message}.`.replace(/\.\.$/, '.')); render(); dots(); }
  };

  // ---- What is on screen ----
  function render() {
    source.changed();
    const s = session, item = s?.current;
    for (const id of ['hand-begin', 'hand-items', 'hand-place', 'hand-mirror', 'hand-turn', 'hand-over', 'hand-little', 'hand-slot', 'hand-slide', 'hand-back', 'hand-off', 'hand-omit', 'hand-corners', 'hand-below', 'hand-move', 'hand-save']) $(id).hidden = !item;
    pictures();
    $('hand-piece').hidden = !item;
    $('hand-piece').classList.toggle('wide', item?.pieces.length > 6); // a whole part of the model needs room for its studs
    $('hand-starts').hidden = !s?.canStart;
    $('hand-joins').hidden = !s?.canJoin || !!s.small;
    $('hand-split').hidden = !s || s.joins || !s.items.some((i) => i.pieces.length > 1);
    if (!item) return;
    $('hand-alone').checked = s.alone;
    $('hand-join-text').textContent = s.joining ? 'The part that was built apart goes on the rest of the model.' : 'This part is still built apart. Does the page show it on the rest of the model in this step?';
    $('hand-join').textContent = s.joining ? 'Keep them apart' : 'Join the parts';
    $('hand-join').hidden = s.joining && !('join' in s.options);
    $('hand-join').disabled = s.saving;
    $('hand-items').hidden = false;
    $('hand-items').replaceChildren(...s.items.map((i, n) => {
      const button = make('button', { type: 'button', disabled: s.saving, title: i.name, onclick: () => { say(''); hold(i); } },
        i.picture ? make('img', { src: `/data/${encodeURIComponent(source.set)}/pieces/${encodeURIComponent(i.picture)}`, alt: '' }) : '', make('span', { textContent: s.items.length > 1 ? `${n + 1}. ${i.name}` : i.name }), make('span', { className: i.at ? 'state checked' : 'state', textContent: i.at ? 'Placed' : i.omit ? 'Left out' : 'Not placed' }));
      button.classList.toggle('omitted', !!i.omit);
      button.setAttribute('aria-pressed', i === item);
      return button;
    }));
    const { chosen } = s, sits = item.at ? joined(standing(item), others()) : 0, last = !s.items.some(toDo);
    const same = !!item.at && sharesHole(standing(item), others()), overlaps = !!item.at && (!!s.into || same);
    if (overlaps && s.warned !== item) { s.warned = item; $('hand-move').open = true; } // opened once for a piece, it can be closed again
    if (!overlaps && s.warned === item) s.warned = null;
    const where = item.at ? `${sits ? ` It is joined in ${count(sits, 'place')}.` : item.pairs.some((p) => p.mine.kind === 'corner') ? '' : ' It is not joined to anything yet.'}${s.into ? ` It goes ${s.into.depth.toFixed(0)} units into another piece (${s.into.name}).` : same ? ' It is in the same spot as another piece.' : ''}${overlaps ? ' Move and turn can shift it.' : ''}${item.pairs.length === 1 && item.pairs[0].plain && slots(item.pairs[0].plain.find((c) => c.kind === 'peg') ?? item.pairs[0].plain[0]).length > 1 ? ' This pin is long: press Other position on pin to move it along.' : ''}` : '';
    const only = item.at && item.pairs.length === 1 ? item.pairs[0] : null, clip = only && inClip(only), reach = only && round(only) ? roomOf(only) : 0, over = only && !clip && !!otherEnd(only);
    if (!message) $('hand-text').textContent = chosen ? `Now click the ${chosen.dot.kind === 'corner' ? 'corner' : isStud(chosen.dot) ? 'recess' : nameOf(chosen.dot) === 'recess' ? 'stud' : ['hole', 'clip'].includes(nameOf(chosen.dot)) ? 'pin or bar' : 'clip or hole'} it goes with on the ${chosen.side === 'piece' ? 'model' : 'piece at the left'}.`
      : item.omit ? 'This piece is left out, and the step is complete without it. Changed your mind? Press Put it back.'
      : nothingYet() ? 'Nothing stands here yet. Choose the piece to begin with, then press Start with this piece. The others go on that one.'
      : item.byCorner && item.corners.length ? !item.at || !item.pairs.length ? `Click a corner on the piece at the left, then the corner of the model it should touch.${where}` : `${item.pairs.length === 1 ? 'Is it turned the wrong way? Press Turn a quarter, or click a second pair of corners to set the turn.' : `${item.pairs.length} pairs agree.`}${where}`
      : !item.dots.length ? `This piece has no studs or recesses. Press Use corners, or use Move and turn.${where}`
        : !item.at ? `Click a stud or a recess on the piece at the left, then the one it goes with on the model. Or the other way round.${item.dots.some((d) => ['peg', 'hole', 'clip'].includes(d.kind)) ? ' Pins, bars, clips and holes are purple. A bar can go into a clip from either end.' : ''}${item.mirror?.length ? ' Does it go opposite the same piece on the other side? Press Mirror the other side.' : ''}`
          : item.pairs.length === 1 && inClip(item.pairs[0]) ? `The clip holds it. Is it upside down? Press Turn over. ${reach ? 'Slide moves it along. ' : ''}Turn a quarter and Turn 15° turn it round.${where}`
          : item.pairs.length === 1 ? `${over ? 'Is it upside down? Press Turn over. ' : ''}Is it turned the wrong way? Press Turn a quarter, or click a second pair to set the turn.${where}`
            : item.pairs.length > 1 ? `${item.pairs.length} pairs agree.${where}` : `Click a new pair to put it elsewhere, or use the buttons.${where}`;
    if (s.unknown.length && !message) $('hand-text').textContent += ` There is no LDraw part for ${s.unknown.join(', ')}, so that one is not listed.`;
    $('hand-corners').hidden = !item.corners.length || nothingYet();
    $('hand-corners').textContent = item.byCorner ? 'Use studs' : 'Use corners';
    $('hand-corners').disabled = s.saving;
    const across = !nothingYet() && opposite();
    $('hand-mirror').hidden = !across;
    $('hand-mirror-put').textContent = item.at ? 'Another mirrored place' : 'Mirror the other side';
    $('hand-mirror-no').hidden = !!item.at;
    $('hand-mirror-put').disabled = $('hand-mirror-no').disabled = s.saving;
    $('hand-begin').hidden = !nothingYet();
    $('hand-begin').disabled = s.saving;
    $('hand-turn').disabled = $('hand-off').disabled = !item.at || s.saving;
    $('hand-over').hidden = !(item.at && !item.pairs.length || clip || over || only?.mine.kind === 'corner');
    const places = only?.plain ? slots(only.plain.find((c) => c.kind === 'peg') ?? only.plain[0]) : [0];
    $('hand-slot').hidden = places.length < 2;
    $('hand-slot').disabled = s.saving;
    $('hand-little').hidden = !(only && round(only));
    $('hand-slide').hidden = !reach;
    $('hand-slide-at').max = reach;
    $('hand-slide-at').value = only?.slid ?? 0;
    $('hand-slide-at').disabled = s.saving;
    $('hand-over').disabled = $('hand-little').disabled = s.saving;
    $('hand-slide-back').disabled = s.saving || !(only?.slid > 0);
    $('hand-slide-on').disabled = s.saving || (only?.slid ?? 0) >= reach;
    $('hand-back').disabled = !item.pairs.length || s.saving;
    $('hand-place').hidden = !s.places.length;
    $('hand-place-text').textContent = s.showing < 0 ? `${count(s.places.length, 'likely place')} found` : `Likely place ${s.showing + 1} of ${s.places.length}`;
    $('hand-place-before').hidden = s.places.length < 2 || s.showing < 0;
    $('hand-place-next').textContent = s.showing < 0 ? 'Show' : 'Next';
    $('hand-place-next').hidden = s.places.length < 2 && s.showing >= 0;
    $('hand-place-before').disabled = $('hand-place-next').disabled = s.saving;
    $('hand-stage-below').textContent = belowSmall ? 'From above' : 'From below';
    $('hand-below').textContent = below ? 'From above' : 'From below';
    const missing = s.items.filter(toDo).length, placed = s.items.some((i) => i.at);
    $('hand-omit').hidden = item.pieces.length > 1 || !!s.small && !s.canLeave;
    $('hand-omit').textContent = item.omit ? 'Put it back' : 'Leave out';
    $('hand-omit').disabled = s.saving;
    $('hand-save').textContent = last || !placed ? (s.small ? `Save ${s.pictures[s.small - 1].name}` : 'Lock in this position') : `Save ${s.small ? `${s.pictures[s.small - 1].name} ` : ''}without ${count(missing, 'piece')}`;
    $('hand-save').disabled = s.saving || (s.small ? s.stepExists : !placed) || !s.dirty;
    $('hand-cancel').disabled = s.saving;
    $('hand-note').textContent = s.small ? s.stepExists ? 'This step has its model already. Here you can only look. Whole step changes the model.' : missing ? 'Place only what this picture adds. The other pieces come in the next ones.' : '' : s.exists && s.later && s.dirty ? `${count(s.later, 'later step')} ${s.later === 1 ? 'has' : 'have'} a model already. A piece that you move here moves there too, but what was built on it stays where it is.` : '';
  }
  return {
    start,
    get open() { return !$('hand-tools').hidden; },
    get small() { return $('hand-tools').hidden ? null : wanted; },
    get saving() { return !!session?.saving; },
    // Before another step is opened: gives false if the person wants to stay.
    leave() { if ($('hand-tools').hidden) return true; if (session?.saving || !sureToDrop()) return false; close(); return true; },
    // Esc: lets go of the stud that was chosen first.
    stop() { if (!session?.chosen) return false; session.chosen = null; redo(); return true; },
  };
}
