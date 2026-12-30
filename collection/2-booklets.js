// Stage 2: which sets still have a booklet as PDF on LEGO's website. Writes booklets.json, and can be stopped and started again.
// LEGO offers booklets from 1996 on. Of the older sets only a sample is looked up, to see that this holds: --sample.
import { findBooklets } from '../viewer/add-set.js';
import { each, read, turn, write } from './fetch.js';

const found = read('booklets.json', {}), old = [], recent = [];
for (const s of read('sets.json')) (s.year < 1996 ? old : recent).push(s.number);
const sample = process.argv.includes('--sample');
const todo = (sample ? old.filter((_, i) => i % Math.ceil(old.length / 25) === 0) : recent).filter((n) => /^\d{3,7}-\d+$/.test(n) && !found[n]);
let done = 0, failed = 0;
const save = () => write('booklets.json', found);
await each(todo, 4, async (number) => {
  for (let attempt = 1; ; attempt++) {
    await turn('www.lego.com');
    try {
      const { name, age, pieces, booklets } = await findBooklets(number.split('-')[0]);
      found[number] = { name, age, pieces, booklets };
    } catch (e) {
      if (/lists no booklets/.test(e.message)) found[number] = { booklets: [] };
      else if (attempt < 3) { await new Promise((r) => setTimeout(r, attempt * 20_000)); continue; }
      else { failed++; console.error(number, e.message); }
    }
    break;
  }
  if (++done % 25 === 0) { save(); console.log(`${done} of ${todo.length}`); }
});
save();
console.log(`${done} looked up, ${failed} failed`);
