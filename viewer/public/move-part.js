// "Set the angle": in a step where a part of the model moves, how far it goes, with a slider. The part turns in the model view as the slider moves.
const $ = (id) => document.getElementById(id);
const around = (degrees) => ((Math.round(degrees * 100) / 100 % 360) + 540) % 360 - 180;

// source: { load(), save(degrees), leave(saved) }; view: the big model view.
export function createMovePart(source, view) {
  let part = null, degrees = 0, turn = 0, open = false, saving = false;

  function show() {
    $('move-angle').value = Math.round(degrees);
    $('move-now').textContent = `${Math.round(degrees)}°`;
    if (part) view.turnPieces(part.swings, part.axis, degrees);
    $('move-angle').disabled = $('move-square').disabled = $('move-cancel').disabled = !part || saving;
    $('move-save').disabled = !part || saving || !Math.round(degrees);
  }
  function close() { turn++; part = null; open = saving = false; $('move-tools').hidden = true; }
  async function start() {
    close();
    const mine = turn;
    open = true; degrees = 0;
    $('move-tools').hidden = false;
    $('move-text').textContent = 'Opening the model…';
    show();
    try {
      const answer = await source.load();
      if (mine !== turn || !await view.open(answer) || mine !== turn) return;
      part = answer; degrees = around(answer.degrees);
      $('move-text').textContent = 'Turn the part until it stands as the next pages show it. 0° is where it was.';
    } catch (e) { if (mine !== turn) return; $('move-text').textContent = `The model could not be opened: ${e.message}`; $('move-cancel').disabled = false; return; }
    show();
  }
  // The slider goes by whole degrees; next to a square angle it means that angle exactly.
  $('move-angle').oninput = () => { const at = $('move-angle').valueAsNumber; degrees = part?.square.map(around).find((d) => Math.abs(d - at) < 1) ?? at; show(); };
  $('move-square').onclick = () => { const list = part.square.map(around).sort((a, b) => a - b); degrees = list.find((d) => d > degrees + 0.5) ?? list[0]; show(); };
  $('move-cancel').onclick = () => { close(); source.leave(false); };
  $('move-save').onclick = async () => {
    const mine = turn;
    saving = true;
    $('move-text').textContent = 'Saving, and finding how the model stands on the page. This can take a minute…';
    show();
    try { await source.save(degrees); if (mine === turn) { close(); await source.leave(true); } }
    catch (e) { if (mine !== turn) return; saving = false; $('move-text').textContent = `Not saved: ${e.message}.`; show(); }
  };
  return { start, close, get open() { return open; }, stop() { if (!open || saving) return false; close(); source.leave(false); return true; } };
}
