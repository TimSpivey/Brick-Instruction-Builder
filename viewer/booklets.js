// The booklets of a set, in building order. ../data/<set>/booklets.json holds { name, order: [files] } for a set added in the viewer.
// Without it, or for a file it does not list, the order is that of the file names, as LEGO usually numbers them that way.
import fs from 'node:fs';
import path from 'node:path';

const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
export const orderFile = (root, set) => path.join(root, 'data', set, 'booklets.json');
export function inOrder(root, set, files) {
  const { order = [] } = read(orderFile(root, set)), at = (f) => { const i = order.indexOf(f); return i < 0 ? order.length : i; };
  return [...files].sort().sort((a, b) => at(a) - at(b));
}
export function bookletsOf(root, set) {
  let files = [];
  try { files = fs.readdirSync(path.join(root, 'booklets', set)).filter((f) => /\.pdf$/i.test(f)); } catch { /* not added yet */ }
  return inOrder(root, set, files);
}
