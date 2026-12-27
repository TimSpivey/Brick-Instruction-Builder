// The window that asks which of the separate builds to export.
import { createModelView } from './model-view.js';

const $ = (id) => document.getElementById(id);

// Asks which builds go along. `list` is what the server lists, fileOf(step) gives the model file of a step, and `format` is
// the list of formats beside the export buttons, which follows what is picked here.
// Returns the choice as part of an address, or null when it is cancelled.
export function chooseBuilds(list, fileOf, format) {
  const dialog = $('export-dialog'), kind = dialog.querySelector('#export-kind select'), views = [], most = Math.max(...list.builds.map((b) => b.pieces));
  const boxes = list.builds.map((build) => {
    const row = document.createElement('li'), label = document.createElement('label'), stage = document.createElement('div'), box = document.createElement('input'), text = document.createElement('span'), title = document.createElement('strong');
    stage.className = 'export-picture';
    box.type = 'checkbox';
    box.checked = true;
    box.value = build.number;
    title.textContent = build.pieces === most ? 'Biggest build' : 'Separate build';
    text.append(title, document.createElement('br'), `${build.title}, ${build.pieces} piece${build.pieces > 1 ? 's' : ''}`);
    label.append(box, text);
    row.append(stage, label);
    $('export-builds').append(row);
    return { box, stage, file: fileOf(build.model) };
  });
  const files = [...dialog.querySelectorAll('[name=files]')];
  for (const f of files) f.checked = (f.value === 'yes') === list.oneFile;
  kind.replaceChildren(...[...format.options].map((o) => new Option(o.text, o.value)));
  kind.value = format.value;
  const update = () => {
    const picked = boxes.filter((b) => b.box.checked).length;
    $('export-go').disabled = !picked;
    $('export-files').disabled = picked < 2;
    $('export-note').textContent = list.plain && !kind.value ? 'Prints and stickers can be missing in this format. For BrickLink Studio, pick the .io file to see them.' : '';
  };
  dialog.onchange = update;
  update();
  dialog.returnValue = '';
  dialog.showModal();
  for (const { stage, file } of boxes) {
    if (!file) continue;
    const view = createModelView(stage);
    views.push(view);
    view.open('/api/model?path=' + encodeURIComponent(file)).catch(() => { stage.textContent = 'No picture'; });
  }
  return new Promise((done) => {
    dialog.onclose = () => {
      const builds = boxes.filter((b) => b.box.checked).map((b) => b.box.value), together = files.find((f) => f.checked)?.value;
      for (const view of views) view.destroy();
      $('export-builds').replaceChildren();
      if (dialog.returnValue !== 'export') return done(null);
      format.value = kind.value;
      done(`&builds=${builds.join(',')}&together=${together}`);
    };
  });
}
