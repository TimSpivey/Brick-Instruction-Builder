// The small pictures of a step (12.1, 12.2, 12.3): what stands there after each of them. place-step.js keeps them, whether the step works out
// or not, and "Place by hand" can change one. ../data/<set>/substeps/<booklet>-step-<n>.json, with each picture beside it as a PNG.
// { pictures: [{ image, box, pieces: [{ part, colour, element, at }] or null, by: "app" or "hand", nothing }] }
// "sticker" is the number of the sticker that the picture shows, and "where" the page and the frame of the box, or only the page.
// "left", beside the pictures, lists the pieces that the user leaves out of the model on purpose.
// "box" numbers the boxes of the page, as each has an assembly of its own. "nothing": no piece was found that the picture adds.
import fs from 'node:fs';
import path from 'node:path';

const fileOf = (root, set, booklet, step) => path.join(root, 'data', set, 'substeps', `${path.basename(booklet, '.pdf')}-step-${String(step).padStart(3, '0')}.json`);
export function readSubsteps(root, set, booklet, step) {
  try { const all = JSON.parse(fs.readFileSync(fileOf(root, set, booklet, step), 'utf8')); return Array.isArray(all.pictures) ? all : null; } catch { return null; }
}
export function writeSubsteps(root, set, booklet, step, all) {
  const file = fileOf(root, set, booklet, step);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(all));
  fs.renameSync(file + '.tmp', file);
}
export const imageName = (booklet, step, k) => `${path.basename(booklet, '.pdf')}-step-${String(step).padStart(3, '0')}-${k + 1}.png`;
export const imageFile = (root, set, name) => path.join(root, 'data', set, 'substeps', name);
// The last picture of a box that was placed by hand: { built, from }, to go on after it.
export function handStart(all, box, pieces) {
  const own = (all?.pictures ?? []).filter((p) => p.box === box), k = own.findLastIndex((p) => p.by === 'hand' && p.pieces?.length);
  if (k < 0) return null;
  const left = [...pieces], built = [];
  for (const p of own[k].pieces) { const i = left.findIndex((o) => o.element === p.element || o.part === p.part && o.colour === p.colour); if (i < 0) return null; built.push({ ...left.splice(i, 1)[0], at: p.at }); }
  return { built, from: k + 1 };
}
// The pieces of each box that is done, for putting them on the model as one.
export function finished(all) {
  return [...Map.groupBy(all?.pictures ?? [], (p) => p.box).values()].map((own) => own.at(-1)).filter((p) => p.pieces?.length > 1 && !p.nothing).map((p) => p.pieces);
}
