// "Report a problem": a short note about the step on screen, saved by the server with everything needed to look into it later.
const $ = (id) => document.getElementById(id);
const WIDE = 1400; // pixels; larger pictures only make the report heavier

// What went wrong in this page since it was opened.
const errors = [];
const keep = (what) => { errors.push(`${new Date().toISOString()} ${what?.stack ?? what?.message ?? what}`); if (errors.length > 10) errors.shift(); };
addEventListener('error', (e) => keep(e.error ?? e.message));
addEventListener('unhandledrejection', (e) => keep(e.reason));
const log = console.error;
console.error = (...args) => { keep(args.map((a) => a?.stack ?? a).join(' ')); log(...args); };

function jpeg(source) {
  const by = Math.min(1, WIDE / Math.max(source.width, source.height)), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * by)); canvas.height = Math.max(1, Math.round(source.height * by));
  const paint = canvas.getContext('2d');
  paint.fillStyle = '#fff';
  paint.fillRect(0, 0, canvas.width, canvas.height);
  paint.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

// source: { booklet, step, title, regions, hasModel, save(body) }: what is open. checks lends the clicking of a piece, views draw the pictures.
export function createReport(source, checks, pageView, modelView) {
  let piece = null, about = null;
  const key = () => `${source.booklet}/${source.step}`;
  function render() {
    $('report-about').textContent = `About ${source.title}.`;
    $('report-piece').textContent = piece ? `Piece: ${piece.name}` : source.hasModel ? 'Click a piece in the model if it is about one.' : '';
  }
  function close() {
    $('report-form').hidden = true;
    piece = null;
    checks.lend(null);
  }
  function open() {
    $('report-form').hidden = false;
    $('report-done').textContent = '';
    about = key();
    piece = null;
    checks.lend((p) => { piece = p; render(); });
    render();
    $('report-note').focus();
  }
  async function pictures() {
    const made = {};
    if (source.hasModel) made.view = modelView.picture(jpeg);
    for (const { page, rect } of source.regions.slice(0, 4)) {
      const canvas = document.createElement('canvas');
      await pageView.picture(page, rect, Math.min(3, WIDE / Math.max(rect[2] - rect[0], rect[3] - rect[1])), canvas);
      made[`page-${page}`] = jpeg(canvas);
    }
    return made;
  }
  $('report').onclick = () => ($('report-form').hidden ? open() : close());
  $('report-cancel').onclick = close;
  $('report-form').onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); $('report').focus(); } };
  $('report-form').onsubmit = async (e) => {
    e.preventDefault();
    $('report-save').disabled = true;
    $('report-done').textContent = 'Saving…';
    const body = { booklet: source.booklet, step: source.step, note: $('report-note').value, piece: piece?.piece ?? '', errors: errors.join('\n'),
      screen: ['page-message', 'model-message', 'model-empty', 'build-text', 'check-text'].map((id) => ($(id).closest('[hidden]') ? '' : $(id).textContent)).filter(Boolean).join('\n') };
    try {
      // A picture that cannot be made must not hold up the report.
      body.pictures = await Promise.race([pictures(), new Promise((_, no) => setTimeout(() => no(new Error('the pictures took too long')), 15000))])
        .catch((problem) => { body.errors += `\nNo pictures: ${problem.message}`; return {}; });
      const { report } = await source.save(body);
      $('report-note').value = '';
      close();
      $('report-done').textContent = `Saved in ${report}. Tell Claude there is a new report.`;
    } catch (problem) { $('report-done').textContent = `The report was not saved: ${problem.message === 'Not allowed' ? 'the viewer has to be restarted once before this works. Your note is still here.' : problem.message}`; }
    $('report-save').disabled = false;
  };
  return {
    open,
    // Another step was opened: the report is about that one from now on, and so is the piece.
    moved() { if ($('report-form').hidden) return; if (about !== key()) { about = key(); piece = null; } render(); },
  };
}
