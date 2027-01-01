// The "Build this set" button and the bar that shows how far it is. The work is done by build-set.js in the viewer's server,
// so it goes on when this page is closed.
import { isFirst, stepName } from './step-name.js';

const $ = (id) => document.getElementById(id);
const capital = (text) => text[0].toUpperCase() + text.slice(1);
const time = (s) => (s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`);

// source: { set, booklet, step, save(body), open(step, booklet), hand(step, booklet), paint(step, booklet), busy, nameOf(booklet), scanned(read), changed(), hasOptions(booklet, step) }: the set, what is open, and what to do when its steps become known or are found again.
export function createBuildBar(source) {
  let status = null, shown = '', seen = null, opened = null, problem = '', turn = 0, looked = null;
  const key = (s) => (s ? `${s.booklet}/${s.step}` : '');

  async function load() {
    const mine = ++turn, { set, booklet, step } = source, open = Number.isInteger(step) ? { booklet, step } : null;
    if (!set) return;
    const response = await fetch('/api/build?set=' + encodeURIComponent(set) + (open ? `&booklet=${encodeURIComponent(booklet)}&step=${step}` : ''));
    if (response.status === 404) return; // a server from before there was a builder
    if (!response.ok) throw new Error(await response.text());
    const answer = await response.json();
    if (mine !== turn || set !== source.set) return;
    if (status?.set !== set) { seen = opened = null; problem = ''; }
    const wasRunning = status?.set === set && status.running;
    status = { set, ...answer, stops: answer.stops ?? (answer.stopped ? [answer.stopped] : []) }; // an older server tells only one
    status.stopped = status.stops.find((s) => key(s) === shown) ?? status.stops[0] ?? null;
    // Opening a step where a build stopped shows why it stopped there.
    if (!open || key(open) !== looked) { looked = open && key(open); status.stopped = status.stops.find((s) => key(s) === looked) ?? status.stopped; }
    if (!status.running) shown = key(status.stopped); // a guess is a run of its own, and comes back as the same stop
    source.scanned(status.read);
    source.changed();
    follow(wasRunning);
    render();
  }
  // Opens each step as it is built, until another one is opened by hand.
  function follow(wasRunning) {
    const last = status.running || wasRunning ? status.last : null;
    if (!last || key(last) === seen) return;
    seen = key(last);
    if (opened && key(source) !== opened) $('build-follow').checked = false;
    if (!$('build-follow').checked || !$('wrong-form').hidden || !$('report-form').hidden || source.busy) return;
    opened = seen;
    source.open(last.step, last.booklet);
  }
  const stopped = () => status.stopped;
  // The small parts beside the steps that are left, after the one that is open.
  const smallNext = () => { const { open = [] } = status.small ?? {}; return open[(open.findIndex((s) => key(s) === key(source)) + 1) % open.length] ?? null; };
  const named = (s) => `${stepName(s.step)}${status.booklets > 1 ? ` of ${source.nameOf(s.booklet)}` : ''}`;
  function render() {
    const { running, stopping, busy, now, stopped, stops, built, total, next } = status, many = stops.length > 1, done = total > 0 && built === total;
    $('build').hidden = running;
    $('build').textContent = built && !done ? 'Carry on building' : 'Build this set';
    $('build').disabled = done || !!busy;
    $('build').title = done ? 'Every step has a model' : busy ? `Set ${busy} is being built` : next ? `Starts at ${named(next)}. Steps that have a model stay as they are.` : 'Reads the booklets first, then builds step by step';
    $('build-bar').hidden = !running && !stopped && !problem;
    const claude = status.claude; // an older server does not know it
    $('build-claude').hidden = !claude || done;
    if (claude) {
      $('build-ask').checked = claude.on;
      $('build-claude').title = `Sends pictures of the page and of the likely places to Claude, through your own Claude sign-in. Counts towards your Claude plan.${claude.ready ? '' : ` Not ready: ${claude.why}`}`;
    }
    $('build-stop').hidden = $('build-following').hidden = !running;
    $('build-stop').disabled = stopping;
    // The open step's own build. Where an earlier step of it has no model, that one comes first.
    const from = status.from, here = from && Number.isInteger(source.step) && from.booklet === source.booklet;
    $('build-from').hidden = !here || source.busy || stopping || running && key(now) === key(from);
    $('build-from').textContent = here && from.step !== source.step ? `Build from ${stepName(from.step)}` : 'Build from this step';
    $('build-from').title = !here ? '' : `${from.step < source.step ? `${capital(stepName(source.step))} stands on ${stepName(from.step)}, which has no model yet. ` : ''}Builds this part first, and stops when a step of it needs you${running ? '. What is being built now is stopped' : ''}`;
    $('build-from').disabled = !!busy;
    const why = running && stops.find((s) => key(s) === key(source));
    $('build-progress').hidden = !total;
    $('build-progress').max = total || 1;
    $('build-progress').value = built;
    $('build-text').textContent = problem || (stopping ? 'Stopping…'
      : running ? `${now.step ? now.doing ?? `Building ${named(now)}` : now.doing ?? 'Starting'}, ${time(now.seconds)} so far. ${total ? `${built} of ${total} steps have a model.` : ''}${stops.length ? ` ${many ? `${stops.length} builds` : 'One build'} stopped at a step that needs you; I go on with the rest first.` : ''}${why ? ` I tried ${stepName(why.step)}, and it stopped: ${why.reason}` : ''}`
        : stopped ? `${many ? `${stops.length} builds stopped. This is number ${stops.indexOf(stopped) + 1}. ` : ''}${stopped.step ? `${['guess', 'ghost'].includes(stopped.kind) ? 'Look at' : 'Stopped at'} ${named(stopped)}. ` : ''}${stopped.reason}${stopped.advice ? ` ${stopped.advice}` : ''}${total ? ` ${built} of ${total} steps have a model.` : ''}` : '');
    const small = !running && !done && status.small, left = small ? smallNext() : null;
    $('build-small').hidden = !left || source.busy;
    if (left) { $('build-bar').hidden = false; $('build-text').textContent += `${$('build-text').textContent ? ' ' : ''}${small.ready} of ${small.total} small parts are ready to go on.`; }
    $('build-next').hidden = running || !many;
    $('build-look').hidden = running || !stopped?.step || key(stopped) === key(source);
    $('build-start').hidden = running || !(['missing', 'failed'].includes(stopped?.kind) && /Point out step 1/.test(stopped.advice));
    $('build-guess').hidden = running || source.busy || !!stopped?.step && source.hasOptions(stopped.booklet, stopped.step) || stopped?.kind !== 'unsure';
    $('build-back').hidden = running || source.busy || stopped?.kind !== 'guess';
    $('build-hand').hidden = running || !Number.isInteger(stopped?.step) || source.busy || ['part', 'marked', 'ghost', 'moves'].includes(stopped.kind) || /booklets before it/.test(stopped.reason);
    $('build-paint').hidden = $('build-hand').hidden || isFirst(stopped.step) || !['unsure', 'failed', 'late', 'guess', 'refused'].includes(stopped.kind);
    $('build-paint').disabled = $('build-guess').disabled = $('build-back').disabled = !!busy;
  }
  async function act(action) {
    problem = '';
    if (action !== 'stop') { $('build-follow').checked = true; opened = null; seen = key(status?.last); }
    if (action === 'from') shown = '';
    const at = action === 'from' ? source : status?.stopped;
    try { await source.save({ action, ...(at?.step && { booklet: at.booklet, step: at.step }) }); } catch (e) { problem = `That did not work: ${e.message}`; }
    await load().catch((e) => { problem = e.message; });
  }
  $('build').onclick = () => act('start');
  $('build-from').onclick = () => act('from');
  $('build-guess').onclick = () => act('guess');
  $('build-back').onclick = () => act('back');
  $('build-hand').onclick = () => source.hand(status.stopped.step, status.stopped.booklet);
  $('build-paint').onclick = () => source.paint(status.stopped.step, status.stopped.booklet);
  $('build-start').onclick = () => source.point(stopped());
  $('build-stop').onclick = () => act('stop');
  $('build-ask').onchange = async () => {
    problem = '';
    try { await source.save({ action: 'claude', on: $('build-ask').checked }); } catch (e) { problem = `That did not work: ${e.message}`; }
    await load().catch((e) => { problem = e.message; });
    if (!problem && status?.claude?.on && !status.claude.ready) { problem = `Claude cannot be asked yet. ${status.claude.why}`; render(); }
  };
  $('build-next').onclick = () => {
    status.stopped = status.stops[(status.stops.indexOf(status.stopped) + 1) % status.stops.length];
    shown = key(status.stopped);
    render();
    if (status.stopped.step && !source.busy) source.open(status.stopped.step, status.stopped.booklet);
  };
  $('build-small').onclick = () => { const s = smallNext(); if (s) source.hand(s.step, s.booklet, { small: s.small }); };
  $('build-look').onclick = () => source.open(status.stopped.step, status.stopped.booklet);
  // The last step of a booklet can show the finished model and add nothing: then it is the step before that has the model.
  const modelStep = (booklet, step) => (status?.set === source.set && status.finished && key(status.finished) === key({ booklet, step }) ? step - 1 : step);
  return { load, modelStep,
    // The step that the open one is waiting for: the first of its build without a model. "stopped": the build needs the user there.
    waitsFor(booklet, step) {
      const from = status?.set === source.set && looked === key({ booklet, step }) ? status.from : null;
      return from && from.booklet === booklet && from.step < step ? { step: from.step, stopped: status.stops.some((s) => key(s) === key(from)) } : null;
    },
    // Where a build of this set stopped at a step, or null. Not while it is only looked at once more.
    stopAt: (booklet, step) => (status?.set === source.set ? status.stops.find((s) => key(s) === key({ booklet, step })) ?? null : null),
    get running() { return !!status?.running; },
    from: () => act('from'),
    watch() { problem = ''; opened = null; seen = key(status?.last); $('build-follow').checked = true; } };
}
