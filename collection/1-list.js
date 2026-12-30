// Stage 1: every set with a fan-built model in the LDraw Official Model Repository. Writes sets.json.
import { fetchOnce, plain, write } from './fetch.js';

const sets = new Map();
for (let page = 1; ; page++) {
  const html = String(await fetchOnce(`https://library.ldraw.org/omr/sets?page=${page}`, `pages/list/${page}.html`));
  const cells = [...html.matchAll(/record\.(\d+)\.column\.(number|name|theme\.name|year|models_count)"([\s\S]*?)<\/td>/g)];
  if (!cells.length) break;
  for (const [, id, column, cell] of cells) {
    if (!sets.has(id)) sets.set(id, { omr: Number(id) });
    const text = plain(cell.slice(cell.indexOf('>') + 1));
    sets.get(id)[{ 'theme.name': 'theme', models_count: 'models' }[column] ?? column] = /^(year|models_count)$/.test(column) ? Number(text) : text;
  }
}
write('sets.json', [...sets.values()]);
console.log(`${sets.size} sets`);
