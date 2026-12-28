// The "Build this set" button and the bar that shows how far it is. The work is done by build-set.js in the viewer's server,
// so it goes on when this page is closed.
import { stepName } from './step-name.js';

const $ = (id) => document.getElementById(id);
const time = (s) => (s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`);

// source: { set, booklet, step, save(body), open(step, booklet), hand(step, booklet), busy, nameOf(booklet), scanned(read) }: the set, what is open, and what to do when its steps become known or are found again.
export function createBuildBar(source) {
  let status = null, seen = null, opened = null, problem = '', turn = 0;
  const key = (s) => (s ? `${s.booklet}/${s.step}` : '');

  async function load() {
    const mine = ++turn, set = source.set;
    if (!set) return;
    const response = await fetch('/api/build?set=' + encodeURIComponent(set));
    if (response.status === 404) return; // a server from before there was a builder
    if (!response.ok) throw new Error(await response.text());
    const answer = await response.json();
    if (mine !== turn || set !== source.set) return;
    if (status?.set !== set) { seen = opened = null; problem = ''; }
    const wasRunning = status?.set === set && status.running;
    status = { set, ...answer };
    source.scanned(status.read);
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
  const named = (s) => `${stepName(s.step)}${status.booklets > 1 ? ` of ${source.nameOf(s.booklet)}` : ''}`;
  function render() {
    const { running, stopping, busy, now, stopped, built, total, next } = status, done = total > 0 && built === total;
    $('build').hidden = running;
    $('build').textContent = built && !done ? 'Carry on building' : 'Build this set';
    $('build').disabled = done || !!busy;
    $('build').title = done ? 'Every step has a model' : busy ? `Set ${busy} is being built` : next ? `Starts at ${named(next)}. Steps that have a model stay as they are.` : 'Reads the booklets first, then builds step by step';
    $('build-bar').hidden = !running && !stopped && !problem;
    $('build-stop').hidden = $('build-following').hidden = !running;
    $('build-stop').disabled = stopping;
    $('build-progress').hidden = !total;
    $('build-progress').max = total || 1;
    $('build-progress').value = built;
    $('build-text').textContent = problem || (stopping ? 'Stopping…'
      : running ? `${now.step ? `Building ${named(now)}` : now.doing ?? 'Starting'}, ${time(now.seconds)} so far. ${total ? `${built} of ${total} steps have a model.` : ''}`
        : stopped ? `${stopped.step ? `${stopped.kind === 'guess' ? 'Look at' : 'Stopped at'} ${named(stopped)}. ` : ''}${stopped.reason}${stopped.advice ? ` ${stopped.advice}` : ''}${total ? ` ${built} of ${total} steps have a model.` : ''}` : '');
    $('build-look').hidden = running || !stopped?.step;
    $('build-start').hidden = running || !(['missing', 'failed'].includes(stopped?.kind) && /Point out step 1/.test(stopped.advice));
    $('build-guess').hidden = running || stopped?.kind !== 'unsure';
    $('build-back').hidden = running || stopped?.kind !== 'guess';
    $('build-hand').hidden = running || !Number.isInteger(stopped?.step) || source.busy || ['part', 'marked'].includes(stopped.kind) || /booklets before it/.test(stopped.reason);
    $('build-guess').disabled = $('build-back').disabled = !!busy;
  }
  async function act(action) {
    problem = '';
    if (action !== 'stop') { $('build-follow').checked = true; opened = null; seen = key(status?.last); }
    try { await source.save({ action }); } catch (e) { problem = `That did not work: ${e.message}`; }
    await load().catch((e) => { problem = e.message; });
  }
  $('build').onclick = () => act('start');
  $('build-guess').onclick = () => act('guess');
  $('build-back').onclick = () => act('back');
  $('build-hand').onclick = () => source.hand(status.stopped.step, status.stopped.booklet);
  $('build-start').onclick = () => source.point(stopped());
  $('build-stop').onclick = () => act('stop');
  $('build-look').onclick = () => source.open(status.stopped.step, status.stopped.booklet);
  // The last step of a booklet can show the finished model and add nothing: then it is the step before that has the model.
  const modelStep = (booklet, step) => (status?.set === source.set && status.finished && key(status.finished) === key({ booklet, step }) ? step - 1 : step);
  return { load, modelStep };
}
