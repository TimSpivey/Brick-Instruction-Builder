// Places a step that the user painted over (see paint.js). It is tried in two ways at the same time: with the paint as the line around the new pieces, and
// as always, with the paint only to choose between the answers. The one whose new pieces cover the paint best is written.
// node paint-step.js <set> <booklet.pdf> <step>. What it prints reads like place-step.js: with a line "NOT WRITTEN", the step is written, but as a guess.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paintFile } from './paint.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const COVERS = 0.85, LEAD = 0.08; // of what is painted, and how far ahead of the next answer, to trust it by the paint alone

// tries: [as always, by the paint], each { cover, next, doubt, written }. Gives the one to take, and whether it can be trusted.
export function choose([usual, painted]) {
  const clear = (o) => o.written && o.cover >= COVERS && o.cover - (o.next ?? 0) >= LEAD && !/turned|does not show/.test(o.doubt ?? '');
  if (usual.written && !usual.doubt && (usual.cover ?? 0) > 0.5) return { take: usual, sure: true };
  if (clear(usual)) return { take: usual, sure: true };
  if (clear(painted)) return { take: painted, sure: true };
  const well = (o) => (o.written ? (o.cover ?? 0) + (o.doubt ? 0 : 0.05) : -1);
  // A lifted piece stands elsewhere than where it was painted, and then its arrows tell more.
  if (usual.written && !usual.doubt && !(painted.written && painted.cover > 0.6 && painted.cover - (painted.next ?? 0) >= 0.1)) return { take: usual, sure: false };
  const take = well(painted) > well(usual) ? painted : usual;
  return { take: take.written ? take : null, sure: false };
}
export function readOutput(output) {
  const [cover, next] = output.match(/^Covers what was painted: (.*)$/m)?.[1].split(', ').map(Number) ?? [];
  return { cover, next, doubt: output.match(/^NOT WRITTEN: (.*)$/m)?.[1] ?? null };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [set, booklet, step] = process.argv.slice(2), work = fs.mkdtempSync(path.join(os.tmpdir(), 'paint-')), name = `step-${String(step).padStart(3, '0')}.ldr`;
  const children = [], stop = () => { for (const c of children) c.kill(); };
  process.on('exit', stop);
  const run = (way, flags) => new Promise((done) => {
    const into = path.join(work, way), child = spawn(process.execPath, ['place-step.js', set, booklet, step, '--accept', '--into', into, '--paint', paintFile(ROOT, set, booklet, step), ...flags], { cwd: HERE, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let output = '', errors = '';
    child.stdout.on('data', (d) => { output += d; }); child.stderr.on('data', (d) => { errors += d; });
    child.on('close', () => done({ way, output, errors, file: path.join(into, name), written: fs.existsSync(path.join(into, name)), ...readOutput(output) }));
  });
  try {
    const tries = await Promise.all([run('as always', ['--keep-line']), run('by the paint', [])]), { take, sure } = choose(tries);
    for (const t of tries) console.log(`---- ${t.way} ----\n${t.output.replace(/^(NOT WRITTEN|Wrote)/gm, '  ($1)')}${t.errors.replace(/^(\w*Error)/gm, '  ($1)')}`);
    if (!take) { console.error(tries.find((t) => /^Error: /m.test(t.errors))?.errors ?? tries[0].errors); process.exitCode = 1; }
    else {
      const file = path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'), name);
      if (fs.existsSync(file)) throw new Error(`${file} exists`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, fs.readFileSync(take.file, 'utf8').replace(/^(0 \/\/ Placed by place-step.js: .*)$/m, `$1, painted (${take.way})`));
      console.log(`Taken: ${take.way}, covers ${take.cover ?? 'nothing'} of the paint`);
      if (!sure) console.log(`NOT WRITTEN: the best answer ${take.doubt?.replace(/^the best answer /, '') ?? 'does not match the page well enough'}`);
      console.log(`Wrote ${path.relative(ROOT, file)}`);
    }
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
