// Local server for the instruction + LDraw viewer. No dependencies beyond Node.
// Reads ../booklets/<set>/*.pdf, ../models/<set>/<booklet>/step-NNN.ldr, the parts library in
// ../ldraw and the results of scan.js and identify.js in ../data/<set>.
// Writes only corrections made in the viewer: ../data/<set>/step-rectangles.json and pieces.json.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const BOOKLETS = path.join(ROOT, 'booklets');
const MODELS = path.join(ROOT, 'models');
const LIBRARY = path.join(ROOT, 'ldraw');
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT) || 5178;

const STATIC = [
  ['/booklets/', BOOKLETS],
  ['/data/', DATA],
  ['/three/', path.join(HERE, 'node_modules/three')],
  ['/pdfjs/', path.join(HERE, 'node_modules/pdfjs-dist')],
  ['/', path.join(HERE, 'public')],
];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png',
};

// Joins a relative path to a base folder, or returns null if it would leave that folder.
function inside(base, relative) {
  const full = path.resolve(base, relative);
  return full.startsWith(base + path.sep) ? full : null;
}

async function listFiles(base, extensions) {
  let entries;
  try { entries = await fsp.readdir(base, { recursive: true, withFileTypes: true }); } catch { return []; }
  const files = [];
  for (const e of entries) {
    if (!e.isFile() || !extensions.includes(path.extname(e.name).toLowerCase())) continue;
    const full = path.join(e.parentPath, e.name);
    const { mtimeMs } = await fsp.stat(full);
    files.push({ path: path.relative(base, full).replaceAll('\\', '/'), modified: mtimeMs });
  }
  return files.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
}

const libraryCache = new Map();
async function readLibraryFile(name) {
  if (libraryCache.has(name)) return libraryCache.get(name);
  for (const folder of ['parts', 'p', 'models']) {
    const full = inside(path.join(LIBRARY, folder), name);
    if (!full) return null;
    try {
      const text = await fsp.readFile(full, 'utf8');
      libraryCache.set(name, text);
      return text;
    } catch { /* try the next folder */ }
  }
  return null; // not cached, so a library added later is picked up
}

const normalize = (name) => name.trim().replaceAll('\\', '/').toLowerCase();

// Splits an MPD into its "0 FILE" sections. A plain LDR becomes one section.
function splitSections(text, fallbackName) {
  const sections = [];
  let current = null;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const file = line.match(/^\s*0\s+FILE\s+(.+)$/i);
    if (file) sections.push(current = { name: normalize(file[1]), lines: [] });
    else if (/^\s*0\s+NOFILE\b/i.test(line)) current = null;
    else if (current) current.lines.push(line);
    else if (!sections.length && line.trim()) sections.push(current = { name: normalize(fallbackName), lines: [line] });
  }
  return sections;
}

function references(lines) {
  const names = [];
  for (const line of lines) {
    const m = line.match(/^\s*1\s+(?:\S+\s+){13}(.+)$/);
    if (m) names.push(normalize(m[1]));
  }
  return names;
}

// Returns the model with every part it uses embedded, so the browser needs one request.
async function packModel(source, full) {
  const sections = splitSections(source, path.basename(full));
  const known = new Set(sections.map((s) => s.name));
  const missing = [];
  for (let i = 0; i < sections.length; i++) {
    for (const name of references(sections[i].lines)) {
      if (known.has(name)) continue;
      known.add(name);
      let text = null;
      const local = inside(MODELS, path.join(path.relative(MODELS, path.dirname(full)), name));
      if (local) text = await fsp.readFile(local, 'utf8').catch(() => null);
      text ??= await readLibraryFile(name);
      if (text === null) missing.push(name);
      // A referenced file can itself be an MPD: its first section is the file, the rest are its own submodels.
      const [first, ...rest] = text === null ? [] : splitSections(text, name);
      sections.push({ name, lines: first?.lines ?? ['0 Empty'] });
      for (const extra of rest) {
        if (known.has(extra.name)) continue;
        known.add(extra.name);
        sections.push(extra);
      }
    }
  }
  // The browser's loader looks for these two folders under their library paths.
  const libraryName = (name) => (name.startsWith('s/') ? 'parts/' : name.startsWith('48/') ? 'p/' : '') + name;
  return { text: sections.map((s) => `0 FILE ${libraryName(s.name)}\n${s.lines.join('\n')}`).join('\n'), missing };
}

// ---- Scan results and the corrections made in the viewer ----
const readJson = async (file, fallback) => {
  let text;
  try { text = await fsp.readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  return JSON.parse(text);
};
let writing = Promise.resolve();
// Changes one JSON file at a time, through a temporary file so a crash cannot leave half of one.
function changeJson(file, change) {
  const job = writing.then(async () => {
    const value = await readJson(file, {});
    change(value);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file + '.tmp', JSON.stringify(value, null, 1));
    await fsp.rename(file + '.tmp', file);
  });
  writing = job.catch(() => {});
  return job;
}

const partFile = (part) => path.join(LIBRARY, 'parts', part + '.dat');
const isPart = (part) => /^[\w-]+$/.test(part ?? '') && fs.existsSync(partFile(part));

async function readSet(set) {
  const folder = path.join(DATA, set);
  const scan = await readJson(path.join(folder, 'scan.json'), null);
  if (!scan) return null;
  const saved = await readJson(path.join(folder, 'pieces.json'), {});
  const parts = await readJson(path.join(folder, 'parts.json'), {}); // made by identify.js
  Object.assign(parts, saved.parts);
  return { ...scan, rectangles: await readJson(path.join(folder, 'step-rectangles.json'), {}), parts, elements: saved.elements ?? {} };
}

const bad = (message) => Object.assign(new Error(message), { status: 400 });

async function saveRectangles(folder, { booklet, step, regions }) {
  const scan = await readJson(path.join(folder, 'scan.json'), null);
  const found = scan?.booklets.find((b) => b.booklet === booklet)?.steps.find((s) => s.step === step);
  if (!found) throw bad('Unknown step');
  const valid = regions === null || (Array.isArray(regions) && regions.length && regions.length < 20 && regions.every((r) =>
    Number.isInteger(r?.page) && Array.isArray(r.rect) && r.rect.length === 4 && r.rect.every(Number.isFinite) && r.rect[0] < r.rect[2] && r.rect[1] < r.rect[3]));
  if (!valid) throw bad('Bad rectangle');
  await changeJson(path.join(folder, 'step-rectangles.json'), (all) => {
    const key = `${booklet}/${step}`;
    if (regions === null) delete all[key];
    // The detected rectangle is kept next to the correction so the two can be compared later.
    else all[key] = { regions: regions.map(({ page, rect }) => ({ page, rect })), detected: found.regions, changed: new Date().toISOString() };
  });
}
async function savePart(folder, { element, part, colour }) {
  if (!/^\d{4,8}$/.test(element ?? '')) throw bad('Unknown LEGO ID');
  if (!isPart(part)) throw bad(`There is no part ${part} in the LDraw library`);
  if (!Number.isInteger(colour)) throw bad('Pick a color');
  await changeJson(path.join(folder, 'pieces.json'), (all) => { (all.parts ??= {})[element] = { part, colour, checked: true }; });
}
async function saveElement(folder, { picture, element }) {
  const scan = await readJson(path.join(folder, 'scan.json'), null);
  if (!scan?.inventory.some((p) => p.element === element)) throw bad(`${element} is not in the parts list`);
  if (!scan.booklets.some((b) => b.pieces.some((p) => p.picture === picture))) throw bad('Unknown piece');
  await changeJson(path.join(folder, 'pieces.json'), (all) => { (all.elements ??= {})[picture] = element; });
}
const SAVE = { '/api/rectangles': saveRectangles, '/api/part': savePart, '/api/element': saveElement };

async function handleSave(req, res, pathname) {
  // Only this page may save: other websites cannot send JSON here without failing these checks.
  const origin = req.headers.origin;
  if (!SAVE[pathname] || !req.headers['content-type']?.startsWith('application/json')
    || ![`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`].includes(origin)) return send(res, 403, 'text/plain', 'Not allowed');
  let text = '';
  for await (const chunk of req) if ((text += chunk).length > 1e5) throw bad('Too much data');
  let body;
  try { body = JSON.parse(text); } catch { throw bad('Bad JSON'); }
  if (!body || !/^\w+$/.test(body.set ?? '')) throw bad('Unknown set');
  await SAVE[pathname](path.join(DATA, body.set), body);
  sendJson(res, { ok: true });
}

async function sendFile(req, res, full) {
  const stat = await fsp.stat(full).catch(() => null);
  if (!stat?.isFile()) return send(res, 404, 'text/plain', 'Not found');
  const headers = {
    'Content-Type': TYPES[path.extname(full).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache',
  };
  let start = 0, end = stat.size - 1, status = 200;
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  if (range) {
    start = Number(range[1]);
    if (range[2]) end = Math.min(Number(range[2]), end);
    if (start > end) return send(res, 416, 'text/plain', 'Bad range');
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
  }
  headers['Content-Length'] = stat.size ? end - start + 1 : 0;
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || !stat.size) return res.end();
  const stream = fs.createReadStream(full, { start, end });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
const sendJson = (res, value) => send(res, 200, 'application/json', JSON.stringify(value));

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);
  if (req.method === 'POST') return handleSave(req, res, pathname);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', 'Method not allowed');

  if (pathname === '/api/files') {
    return sendJson(res, {
      booklets: await listFiles(BOOKLETS, ['.pdf']),
      models: await listFiles(MODELS, ['.ldr', '.mpd', '.dat']),
    });
  }
  if (pathname === '/api/set') {
    const set = url.searchParams.get('set') ?? '';
    return sendJson(res, /^\w+$/.test(set) ? await readSet(set) : null);
  }
  if (pathname === '/api/model') {
    const full = inside(MODELS, url.searchParams.get('path') ?? '');
    if (!full || !fs.existsSync(full)) return send(res, 404, 'text/plain', 'Model not found');
    return sendJson(res, await packModel(await fsp.readFile(full, 'utf8'), full));
  }
  if (pathname === '/api/piece') {
    const part = url.searchParams.get('part'), colour = Number(url.searchParams.get('colour'));
    if (!isPart(part) || !Number.isInteger(colour)) return send(res, 404, 'text/plain', 'Part not found');
    const packed = await packModel(`0 Piece\n1 ${colour} 0 0 0 1 0 0 0 1 0 0 0 1 ${part}.dat`, path.join(MODELS, 'piece.ldr'));
    const titleOf = async (name) => ((await readLibraryFile(name)) ?? '').split(/\r?\n/)[0].replace(/^0\s+/, '').replace(/\s+/g, ' ');
    let title = await titleOf(`${part}.dat`);
    const moved = title.match(/^~Moved to (\S+)/);
    if (moved) title = await titleOf(normalize(moved[1]) + '.dat') || title;
    return sendJson(res, { ...packed, title });
  }
  if (pathname === '/api/colours') return sendFile(req, res, path.join(LIBRARY, 'LDConfig.ldr'));
  for (const [prefix, base] of STATIC) {
    if (!pathname.startsWith(prefix)) continue;
    const full = inside(base, pathname === '/' ? 'index.html' : pathname.slice(prefix.length));
    return full ? sendFile(req, res, full) : send(res, 404, 'text/plain', 'Not found');
  }
}

// With --open, show the viewer in the default browser (Windows).
function openBrowser() {
  if (!process.argv.includes('--open')) return;
  const explorer = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe');
  spawn(explorer, [`http://localhost:${PORT}`], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    if (error.status) return send(res, error.status, 'text/plain', error.message);
    console.error(req.url, error.message);
    if (!res.headersSent) send(res, 500, 'text/plain', 'Server error');
    else res.destroy();
  });
});
server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${PORT} is already in use. The viewer may already be running at http://localhost:${PORT}`);
  openBrowser();
  process.exitCode = 1;
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Viewer running at http://localhost:${PORT}  (close this window to stop)`);
  openBrowser();
});
