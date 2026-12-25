// node export-ldraw.js <set> <booklet.pdf> [step] [--all]
// Joins the step models of a booklet into one LDraw file, exports\<set>\<booklet>.ldr, with one "0 STEP" per printed
// step, which LDraw programs read as building steps.
// With a step number and --all it stops at that step. With only a step number it writes the model as it stands at that
// step to <booklet>-step-NNN.ldr instead, without the "0 STEP" lines of the steps before it. A small assembly that is
// new in that step keeps its own.
// Submodels are in the same file. It is still named .ldr, because that is the only LDraw extension Studio's manual lists.
//
// The last step's model decides what is in the file and where. A piece belongs to the first step from which on it stays
// where it is. Small assemblies stay submodels with their own steps. The file is read back and must hold the same
// pieces as the last step's model, or it is not kept.
// Models that wait to be joined later ("!APART" in the step's file) are not in it; the result says so in "left".
// The viewer's export buttons use the same code.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare, normalize, readPlacements, splitSections, stepFiles } from './placements.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isPiece = (line) => /^\s*1\s/.test(line);
const partOf = (line) => normalize(line.trim().split(/\s+/).slice(14).join(' '));
const cannot = (message) => Object.assign(new Error(message), { status: 400 }); // the viewer shows these

// Returns the file's text: every step up to "until" (or the last one with a model), or with "single" the model as it stands there.
export async function exportLdraw(set, booklet, until = null, single = false) {
  const name = booklet.replace(/\.pdf$/i, '');
  const files = [...await stepFiles(path.join(ROOT, 'models', set, name))].filter(([step]) => until === null || step <= until);
  // Steps at the end that build something apart from the model wait until it is joined.
  if (until === null) while (files.length > 1 && /^0 !APART /m.test(await fsp.readFile(files.at(-1)[1], 'utf8'))) files.pop();
  const last = files.at(-1)?.[0];
  if (!files.length) throw cannot('No step has a model yet');
  if (until !== null && last !== until) throw cannot(`Step ${until} has no model`);
  files.forEach(([step], i) => { if (step !== i + 1) throw cannot(`Step ${i + 1} has no model`); });

  const notes = [];
  const steps = [];
  for (const [step, file] of files) {
    const [main, ...submodels] = splitSections(await fsp.readFile(file, 'utf8'), path.basename(file));
    const apart = main.lines.flatMap((l) => l.match(/^\s*0 !APART\s+(\d[\d\s,]*)$/)?.[1].trim().split(/[\s,]+/).map(Number) ?? []);
    steps.push({ step, apart, pieces: main.lines.filter(isPiece).map((l) => l.trim()), submodels: new Map(submodels.map((s) => [s.name, s.lines.filter((l) => l.trim())])) });
  }
  const final = steps.at(-1);

  // Walk back from the last step for as long as the piece is there. Two pieces on one line of text would be a mistake.
  if (new Set(final.pieces).size !== final.pieces.length) throw cannot(`Step ${last} holds the same piece twice`);
  const starts = new Map(steps.map((s) => [s.step, []]));
  for (const piece of final.pieces) {
    let i = steps.length - 1;
    while (i > 0 && steps[i - 1].pieces.includes(piece)) i--;
    starts.get(steps[i].step).push(piece);
  }
  for (const [step, pieces] of starts) if (!pieces.length) notes.push(`Step ${step} adds nothing that stays in place, so it is an empty step`);
  for (const s of steps) {
    for (const piece of s.pieces) if (!final.pieces.includes(piece)) notes.push(`Step ${s.step}: moved or gone by step ${last}: ${piece}`);
    for (const [sub, lines] of s.submodels) {
      const now = final.submodels.get(sub);
      if (now && now.filter(isPiece).join('\n') !== lines.filter(isPiece).join('\n')) notes.push(`Step ${s.step}: ${sub} differs from step ${last}, which is used`);
    }
  }

  // Finished models that are not in this one. A model that shrinks without saying so counts too.
  const waiting = new Set(final.apart), count = async (step) => (await readPlacements(files[step - 1][1])).length;
  for (let i = 1; i < files.length; i++) if (!steps[i].apart.includes(i) && await count(i + 1) < await count(i)) waiting.add(i);
  let missing = 0;
  for (const step of waiting) missing += await count(step);
  const at = [...waiting].sort((a, b) => a - b);
  const left = !missing ? '' : `This file leaves out ${missing} pieces: ${at.length > 1
    ? `the separate models finished at steps ${at.join(' and ')}, not joined to this one yet. Open those steps to export them.`
    : `the separate model finished at step ${at[0]}, not joined to this one yet. Open that step to export it.`}`;

  const title = `${set}-${name}.ldr`;
  const out = [`0 FILE ${title}`, `0 Set ${set}, booklet ${name}, ${single ? `the model at step ${last}` : `steps 1 to ${last}`}`, `0 Name: ${title}`, '0 Author: Brick Instruction Builder'];
  if (!single) for (const [step, pieces] of starts) out.push(`0 // Step ${step}`, ...pieces, '0 STEP');
  else out.push(...final.pieces, '0 STEP');
  const older = new Set(!single ? [] : steps.slice(0, -1).flatMap((s) => [...s.submodels.keys()])); // built in earlier steps
  const used = new Set(), queue = final.pieces.map(partOf);
  while (queue.length) {
    const sub = queue.shift();
    if (used.has(sub) || !final.submodels.has(sub)) continue;
    used.add(sub);
    const lines = final.submodels.get(sub);
    out.push('', `0 FILE ${sub}`, ...lines.filter((l) => !older.has(sub) || !/^\s*0\s+STEP\b/i.test(l)));
    queue.push(...lines.filter(isPiece).map(partOf));
  }

  // The end of a model ends its last step. With a marker there too, Studio may show an empty step after it.
  for (let i = out.length - 1, open = true; i >= 0; i--) {
    if (/^0 FILE /.test(out[i])) open = true;
    else if (open && /^\s*0\s+STEP\b/i.test(out[i])) { out.splice(i, 1); open = false; }
    else if (isPiece(out[i])) open = false;
  }

  // Read the result back: it must hold the same pieces as the last step's model.
  const text = out.join('\r\n') + '\r\n';
  const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'ldraw-export-')), draft = path.join(folder, title);
  let pieces;
  try {
    await fsp.writeFile(draft, text);
    pieces = await readPlacements(draft);
  } finally { await fsp.rm(folder, { recursive: true, force: true }); }
  const { gone, fresh } = compare(await readPlacements(files.at(-1)[1]), pieces);
  if (gone.length || fresh.length) throw cannot(`The export does not match step ${last}: ${gone.length} missing, ${fresh.length} extra`);
  return { text, last, pieces: pieces.length, submodels: used.size, notes, left };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [set, booklet, step] = process.argv.slice(2).filter((a) => a !== '--all'), all = process.argv.includes('--all');
  if (!/^\w+$/.test(set ?? '') || !/^[\w-]+(\.pdf)?$/i.test(booklet ?? '') || !/^\d*$/.test(step ?? '')) {
    console.error('Usage: node export-ldraw.js <set> <booklet.pdf> [step] [--all]');
    process.exit(2);
  }
  const made = await exportLdraw(set, booklet, step ? Number(step) : null, !!step && !all);
  for (const note of made.notes) console.log(note);
  if (made.left) console.log(made.left);
  const target = path.join(ROOT, 'exports', set, booklet.replace(/\.pdf$/i, '') + (step ? `-${all ? 'to-' : ''}step-${step.padStart(3, '0')}` : '') + '.ldr');
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(target, made.text);
  console.log(`${path.relative(ROOT, target)}: ${step && !all ? `step ${step}` : `${made.last} steps`}, ${made.pieces} pieces, ${made.submodels} submodels, same as step ${made.last}`);
}
