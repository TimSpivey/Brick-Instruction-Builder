// "Point out step 1": keeps where the user says that building starts in ../data/<set>/starts.json, and lets scan.js find the steps of that booklet again.
// { "<booklet>": [{ page, rect, only }] }: "only" means that nothing before it counts. Without it, it is one more build that starts counting at 1.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const json = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback);
let busy = false;

// start: { page, rect, only }, or null to forget what was pointed out in this booklet.
export async function saveStart(folder, { set, booklet, start }) {
  const scan = json(path.join(folder, 'scan.json'), null), file = path.join(folder, 'starts.json');
  if (!scan) throw bad('The booklets are not read yet. Press Build this set first');
  if (!scan.booklets.some((b) => b.booklet === booklet)) throw bad('Unknown booklet');
  const { page, rect, only } = start ?? {};
  if (start !== null && !(Number.isInteger(page) && page > 0 && Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite) && rect[0] < rect[2] && rect[1] < rect[3])) throw bad('Draw a box around step 1 first');
  if (busy) throw bad('The steps are being looked for already. Try again in a moment');
  busy = true;
  const all = json(file, {}), old = JSON.stringify(all, null, 1), had = fs.existsSync(file);
  try {
    const kept = only ? [] : (all[booklet] ?? []).filter((s) => s.page !== page);
    if (start) all[booklet] = [...kept, { page, rect: rect.map((v) => Math.round(v * 10) / 10), only: !!only }].sort((a, b) => a.page - b.page);
    else delete all[booklet];
    fs.writeFileSync(file, JSON.stringify(all, null, 1));
    await new Promise((done, fail) => execFile(process.execPath, ['scan.js', set, '--steps', booklet], { cwd: HERE, windowsHide: true, timeout: 300_000 }, (e, out, errors) => {
      if (!e) return done();
      const refused = errors.match(/^REFUSED: (.*)$/m)?.[1];
      if (!refused) console.error(errors || e);
      fail(refused ? bad(`${refused}. So I left the steps as they were`) : bad('The booklet could not be read again'));
    }));
  } catch (e) {
    if (had) fs.writeFileSync(file, old); else fs.rmSync(file, { force: true });
    throw e;
  } finally { busy = false; }
}
