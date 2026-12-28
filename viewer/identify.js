// Links each LEGO ID in a set's parts list to an LDraw part and color:
// element ID -> Rebrickable part number and color -> file in the LDraw library.
// Writes data/<set>/parts.json. Usage: node identify.js 76467
// Tables: data/rebrickable/{elements,colors}.csv.gz from https://rebrickable.com/downloads/
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIBRARY = path.join(ROOT, 'ldraw'), UNOFFICIAL = path.join(ROOT, 'ldraw-unofficial'), OWN = path.join(ROOT, 'ldraw-own');

// Parts filed under another number in LDraw, each checked against the booklet picture.
const OTHER_NUMBER = {
  36752: ['36752c02', 'LDraw has several versions of these wands, and this one looks closest'],
  98560: ['3684c', 'LDraw files it under 3684c'],
  '30237b': ['30237', 'LDraw only has it with the older U-shaped clip'],
  92338: ['92338-f1', 'LDraw shows the chain pulled straight'],
};

const table = (name) => zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data', 'rebrickable', name + '.csv.gz'))).toString().trim().split(/\r?\n/).slice(1);
const simple = (name) => name.toLowerCase().replaceAll('gray', 'grey').replace(/[^a-z]/g, '');
const exists = (part, library = LIBRARY) => /^[\w-]+$/.test(part) && fs.existsSync(path.join(library, 'parts', part + '.dat'));

// Rebrickable and LDraw share most color numbers, so a number counts only when the names agree.
function colourTable() {
  const byCode = new Map(), byName = new Map();
  for (const [, name, code] of fs.readFileSync(path.join(LIBRARY, 'LDConfig.ldr'), 'utf8').matchAll(/^0 !COLOUR\s+(\S+)\s+CODE\s+(\d+)/gm)) {
    byCode.set(Number(code), simple(name));
    byName.set(simple(name), Number(code));
  }
  return new Map(table('colors').map((line) => {
    const [, id, name] = line.match(/^(-?\d+),("(?:[^"]|"")*"|[^,]*)/);
    const code = Number(id);
    if (byCode.get(code) === simple(name)) return [code, { code, sure: true }];
    if (byName.has(simple(name))) return [code, { code: byName.get(simple(name)), sure: true }];
    return [code, byCode.has(code) ? { code, sure: false, name } : { code: null, name }];
  }));
}

function findPart(number, design) {
  if (exists(number)) return { part: number };
  if (OTHER_NUMBER[number]) { const [part, why] = OTHER_NUMBER[number]; return { part, why }; }
  // Minifigure bodies and legs: Rebrickable numbers the whole assembly, LDraw has the plain shape in one color.
  if (/^973c/.test(number) && exists('76382')) return { part: '76382', why: 'Plain body in one color, without its printing or arm and hand colors' };
  if (/^970c/.test(number) && exists('73200b')) return { part: '73200b', why: 'Plain legs in one color' };
  const plain = number.match(/^(\w+?)(?:pr|pat)\d+\w*$/)?.[1];
  if (plain && exists(plain)) return { part: plain, why: 'Right shape, but without its printing' };
  if (design && exists(design)) return { part: design, why: 'Matched on the mold number only' };
  const letter = [...'abcdef'].find((l) => exists(number + l));
  if (letter) return { part: number + letter, why: 'LDraw splits this mold into lettered versions' };
  if (exists(number, UNOFFICIAL)) return { part: number, unofficial: true };
  if (exists(number, OWN)) return { part: number, why: 'Drawn in this project from the booklet, because LDraw does not have it' };
  return null;
}

export function identify(inventory) {
  const wanted = new Set(inventory.map((p) => p.element)), rows = new Map(), colours = colourTable();
  for (const line of table('elements')) {
    const [element, part, colour, design] = line.split(',');
    if (wanted.has(element)) rows.set(element, { number: part, colour: Number(colour), design });
  }
  const parts = {};
  for (const element of wanted) {
    const row = rows.get(element);
    if (!row) continue;
    const found = findPart(row.number, row.design), colour = colours.get(row.colour);
    const notes = [found?.why, colour?.sure ? null : `LDraw has no exact match for the color ${colour?.name ?? row.colour}`].filter(Boolean);
    parts[element] = { number: row.number, part: found?.part ?? null, colour: colour?.code ?? null, exact: !!found && !notes.length, why: notes.join('. ') };
    if (found?.unofficial) Object.assign(parts[element], { unofficial: true, why: ['Unofficial LDraw part, so BrickLink Studio may not have it', ...notes].join('. ') });
  }
  return parts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const set = process.argv[2];
  if (!/^\w+$/.test(set ?? '')) { console.error('Usage: node identify.js <set number>'); process.exit(1); }
  const folder = path.join(ROOT, 'data', set), { inventory } = JSON.parse(fs.readFileSync(path.join(folder, 'scan.json')));
  const parts = identify(inventory), all = Object.values(parts);
  fs.writeFileSync(path.join(folder, 'parts.json'), JSON.stringify(parts, null, 1));
  console.log(`${inventory.length} LEGO IDs: ${all.filter((p) => p.exact).length} exact, ${all.filter((p) => p.part && !p.exact).length} close, ${inventory.length - all.filter((p) => p.part).length} without an LDraw part`);
}
