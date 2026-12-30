// "Report a problem": keeps everything about a step that looks wrong, or a build that stopped, in a folder of its own, so that it can be
// looked into later without asking anything. Only reads the models and the marks.
// ../reports/<set>-<date>-<time>-step-<n>/ holds report.md (read that first), the step's model and the one before it as they were, and pictures.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compare, describeMark, movedIn, readPlacements, stepFiles } from './placements.js';
import { isFirst, stepName } from './public/step-name.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const started = new Date().toISOString();
const git = (...args) => new Promise((done) => execFile('git', ['-C', ROOT, ...args], { windowsHide: true, timeout: 5000 }, (e, out) => done(e ? null : out.trimEnd())));
const read = (file) => fsp.readFile(file, 'utf8').catch(() => null);
const json = async (file) => { try { return JSON.parse(await read(file)) ?? {}; } catch { return {}; } };
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const text = (v, most) => (typeof v === 'string' ? v.trim().slice(0, most) : '');
const inBox = (p, { page, rect: [l, t, r, b] }) => {
  const x = (p.rect[0] + p.rect[2]) / 2, y = (p.rect[1] + p.rect[3]) / 2;
  return p.page === page && x > l && x < r && y > t && y < b;
};

// The version of the program, and which of its files were changed since.
export async function version() {
  const commit = await git('log', '-1', '--format=%h, %cd, %s', '--date=iso-strict');
  const changed = commit && await git('status', '--short', '--', 'viewer');
  return { commit: commit ?? 'unknown', changed: changed ? changed.split('\n').map((l) => l.slice(3)) : [] };
}
// What place-step.js printed when the "Build this set" button built a step, kept per step because a later run starts a new build.json.
export const logOf = (set, booklet, step) => path.join(ROOT, 'data', set, 'build-logs', `${path.basename(booklet, '.pdf')}-step-${String(step).padStart(3, '0')}.log`);
// Tells whether a model is still the one the button wrote.
export const stampOf = (model) => createHash('sha1').update(model).digest('hex');

// body: { set, booklet, step, note, piece, screen, errors, pictures }. nameOf(placement) gives a piece's name.
export async function saveReport(folder, body, nameOf) {
  const { set, booklet, step = null } = body;
  if (!/^[\w-]+\.pdf$/i.test(booklet ?? '')) throw bad('Unknown booklet');
  if (step !== null && !Number.isInteger(step) && typeof step !== 'string') throw bad('Unknown step');
  const pictures = Object.entries(body.pictures ?? {}).map(([name, url]) => {
    const data = /^(?:view|page-\d+)$/.test(name) && typeof url === 'string' && url.match(/^data:image\/jpeg;base64,([\w+/=]+)$/);
    if (!data) throw bad('Bad picture');
    return [`${name}.jpg`, Buffer.from(data[1], 'base64')];
  });
  const scan = await json(path.join(folder, 'scan.json')), fixed = await json(path.join(folder, 'pieces.json'));
  const parts = { ...await json(path.join(folder, 'parts.json')), ...fixed.parts };
  const own = scan.booklets?.find((b) => b.booklet === booklet), moved = (await json(path.join(folder, 'step-rectangles.json')))[`${booklet}/${step}`];
  const regions = moved?.regions ?? own?.steps.find((s) => s.step === step)?.regions ?? [];
  const build = await read(path.join(folder, 'build.json')), { stops = [] } = await json(path.join(folder, 'build.json'));
  const stopped = stops.find((s) => s.booklet === booklet && s.step === step) ?? stops[0], others = stops.filter((s) => s !== stopped);
  const name = (line) => Promise.resolve(nameOf(line)).catch(() => line);

  // ---- The models, copied as they are now ----
  const files = Number.isInteger(step) ? await stepFiles(path.join(ROOT, 'models', set, path.basename(booklet, '.pdf'))) : new Map();
  const models = [];
  for (const n of [step, step - 1]) if (files.has(n)) {
    const file = files.get(n), copy = await read(file);
    if (copy !== null) models.push({ step: n, file: path.basename(file), text: copy, saved: (await fsp.stat(file)).mtime.toISOString(), pieces: await readPlacements(file, copy) });
  }
  const now = models.find((m) => m.step === step), before = models.find((m) => m.step === step - 1);
  const moves = now ? movedIn(now.text) : null, change = now && !moves && (before || isFirst(step)) ? compare(before?.pieces ?? [], now.pieces) : null;
  const expected = await Promise.all((own?.pieces ?? []).filter((p) => regions.some((r) => inBox(p, r))).map(async (p) => {
    const element = fixed.elements?.[p.picture] ?? p.element, { part, colour } = parts[element] ?? {};
    return `${p.quantity} x ${part ? `${await name(`${colour} 0 0 0 1 0 0 0 1 0 0 0 1 ${part}.dat`)} (LEGO ID ${element}, part ${part}, color ${colour})` : `LEGO ID ${element ?? 'not recognized'}, no LDraw part`}${p.sure || fixed.elements?.[p.picture] ? '' : ', ID read from the picture, not sure'}`;
  }));
  const marks = (await json(path.join(folder, 'checks.json')))[`${booklet}/${step}`];
  const log = Number.isInteger(step) ? await read(logOf(set, booklet, step)) : null, piece = text(body.piece, 300), note = text(body.note, 2000), app = await version();

  const written = log?.match(/^Model (\w+)/m)?.[1];
  const placer = !now ? null : /^0 \/\/ Placed by hand in the viewer/m.test(now.text) ? 'Someone, with "Place by hand" in the viewer.' : !written ? 'There is no record of the "Build this set" button building it: it was placed with place-step.js, by hand, or before records were kept.'
    : written === stampOf(now.text) ? 'The "Build this set" button, and the model was not changed since.' : 'The "Build this set" button built this step, but its model was changed or written again since.';

  // ---- The summary ----
  const list = (lines, none) => (lines.length ? lines.map((l) => `- ${l}`).join('\n') : none);
  const placed = async (lines, none) => list(await Promise.all(lines.map(async (l) => `${await name(l)}: \`${l}\``)), none);
  const fence = (lines) => ['```', ...lines, '```'].join('\n');
  const where = (s, b) => `${stepName(s)} of ${b}`;
  const summary = [
    `# Set ${set}, ${step === null ? booklet : where(step, booklet)}`,
    `Reported ${new Date().toISOString()} with the "Report a problem" button.`,
    `**What Tim wrote:** ${note || '(nothing)'}`,
    piece && `**The piece clicked:** ${await name(piece)}: \`${piece}\``,
    stopped ? `**The last build stopped**${stopped.step ? ` at ${where(stopped.step, stopped.booklet)}` : ''} (${stopped.kind}): ${stopped.reason}${others.length ? ` It also stopped at ${others.map((s) => (s.step ? where(s.step, s.booklet) : s.kind)).join('; ')}.` : ''}` : build ? '**The last build** did not stop with a reason, or is still running. See build.json.' : '**No build** was run with the button for this set.',
    placer && `**Who placed this step:** ${placer}`,
    regions.length && `**On page:** ${regions.map((r) => r.page).join(', ')}`,
    `**Version:** ${app.commit}${app.changed.length ? `. Changed since: ${app.changed.join(', ')}` : ''}. The viewer's server was started ${started}.`,
    step !== null && [
      '## Pieces', `In the step's parts box:\n\n${list(expected, 'None found on the page.')}`,
      moves ? `It adds no pieces: a part of the model turned ${moves.degrees.toFixed(1)} degrees about the upright axis at ${moves.axis.join(', ')}.` : now ? change ? `Placed in this step:\n\n${await placed(change.fresh, 'None.')}` : 'The step before has no model, so what this step placed is not known.' : 'This step has no model.',
      change?.gone.length && `In the step before, but no longer there:\n\n${await placed(change.gone)}`,
      marks?.checked && `Tim marked this step as checked on ${marks.checked.at}.`,
      marks?.wrong?.length && `Marked wrong by Tim:\n\n${await placed(marks.wrong.map((m) => m.piece))}\n\n${list(marks.wrong.map((m) => describeMark(m) || 'no note'))}`,
      `The step on the page: ${JSON.stringify(regions)}${moved ? ', corrected by hand' : ''}`,
    ],
    '## Files',
    list([...models.map((m) => `${m.file}: the model of ${stepName(m.step)}, ${m.pieces.length} pieces, saved ${m.saved}`), ...pictures.map(([f]) => `${f}: ${f === 'view.jpg' ? 'the 3D view as it was on screen' : `the step on page ${f.match(/\d+/)[0]}`}`),
      build && 'build.json: how the last build went, with the last lines of its output', log && 'step.log: what the program printed when the button built this step'].filter(Boolean), 'None.'),
    text(body.screen, 4000) && `## Messages on screen\n\n${fence(text(body.screen, 4000).split('\n'))}`,
    text(body.errors, 6000) && `## Errors in the page\n\n${fence(text(body.errors, 6000).split('\n'))}`,
    stopped?.output?.length && `## Last output of the build\n\n${fence(stopped.output)}`,
  ].flat().filter(Boolean).join('\n\n');

  const at = new Date(), two = (n) => String(n).padStart(2, '0');
  const stamp = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  const id = `${set}-${stamp}${step === null ? '' : `-step-${String(step).replace(/\W+/g, '-').slice(0, 40)}`}`, target = path.join(ROOT, 'reports', id);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.mkdir(target).catch((e) => { throw e.code === 'EEXIST' ? bad('A report was saved this very second. Try again') : e; });
  for (const m of models) await fsp.writeFile(path.join(target, m.file), m.text);
  for (const [file, data] of pictures) await fsp.writeFile(path.join(target, file), data);
  if (build) await fsp.writeFile(path.join(target, 'build.json'), build);
  if (log) await fsp.writeFile(path.join(target, 'step.log'), log);
  await fsp.writeFile(path.join(target, 'report.md'), summary + '\n'); // last, so a folder with it is complete
  return { report: `reports\\${id}` };
}
