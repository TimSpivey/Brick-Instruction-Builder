// Fetches everything that is too big, or not ours, to keep in the repository, then scans the booklets:
//   ldraw\             the LDraw parts library (about 140 MB to download, 600 MB unpacked)
//   ldraw-unofficial\  LDraw parts still waiting for review (about 70 MB), used only when the library lacks a part
//   ldraw-shadow\      the LDCad Shadow Library by Roland Melkert (3 MB, CC BY-SA 4.0): where parts connect
//   data\rebrickable\  Rebrickable's tables that link LEGO IDs to part numbers and colors
//   booklets\<set>\    the LEGO instruction PDFs
// Files that are already there are kept. Usage: node get-downloads.js [set]     (76467 if left out)
// With --libraries instead of a set it leaves the booklets out, and with --tables it fetches Rebrickable's tables again, as they grow with every new set.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { findBooklets, pageOf } from './add-set.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
// LEGO's own file numbers for each set's booklets. For other sets they are looked up on LEGO's website.
const BOOKLETS = {
  76467: ['6619357', '6619358', '6619359', '6619360'],
  60491: ['6617253', '6617254'],
  60447: ['6557570'],
};

const mode = process.argv[2]?.match(/^--(libraries|tables)$/)?.[1], set = mode ? null : process.argv[2] ?? '76467';
if (set && !Object.hasOwn(BOOKLETS, set)) {
  const found = await findBooklets(set).catch((e) => { console.error(e.message); process.exit(1); });
  if (found.booklets.some((b) => !/^\d+\.pdf$/.test(b.file))) { console.error(`Add set ${set} in the viewer instead, with "Add a set", and pick the booklets there (${pageOf(set)}).`); process.exit(1); }
  BOOKLETS[set] = found.booklets.map((b) => b.file.slice(0, -4));
}

// Downloads next to the target first, so a broken download never looks like a finished file.
async function download(url, target, again = false) {
  if (fs.existsSync(target) && !again) return;
  console.log(`Downloading ${url}`);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(target + '.part'));
  await fsp.rename(target + '.part', target);
}

// Windows' own tar reads zip files. Other tar programs on the PATH may not.
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'bsdtar';

async function unofficial() {
  const folder = path.join(ROOT, 'ldraw-unofficial'), zip = folder + '.zip';
  if (fs.existsSync(folder)) return;
  await download('https://library.ldraw.org/library/unofficial/ldrawunf.zip', zip);
  await fsp.mkdir(folder);
  try { await promisify(execFile)(TAR, ['-xf', zip, '-C', folder]); }
  catch (e) { await fsp.rm(folder, { recursive: true }); throw e; }
  await fsp.rm(zip);
}

// Kept to the version that was tested with this program.
const SHADOW = '9b1131fb1991f8c0bfc072325e4e12f6271aba35';
async function shadow() {
  const folder = path.join(ROOT, 'ldraw-shadow'), zip = folder + '.zip', unpacked = folder + '-unpacking';
  if (fs.existsSync(folder)) return;
  await download(`https://codeload.github.com/RolandMelkert/LDCadShadowLibrary/zip/${SHADOW}`, zip);
  await fsp.mkdir(unpacked, { recursive: true });
  await promisify(execFile)(TAR, ['-xf', zip, '-C', unpacked]);
  await fsp.rename(path.join(unpacked, `LDCadShadowLibrary-${SHADOW}`), folder);
  await fsp.rmdir(unpacked);
  await fsp.rm(zip);
}

async function library() {
  const folder = path.join(ROOT, 'ldraw');
  if (fs.existsSync(path.join(folder, 'LDConfig.ldr'))) return;
  if (fs.existsSync(folder)) throw new Error('The ldraw folder is there but not complete. Move it away and run this again.');
  const zip = path.join(ROOT, 'ldraw-download.zip'), unpacked = path.join(ROOT, 'ldraw-unpacking');
  await download('https://library.ldraw.org/library/updates/complete.zip', zip);
  console.log('Unpacking the parts library, this takes a few minutes');
  await fsp.mkdir(unpacked, { recursive: true });
  await promisify(execFile)(TAR, ['-xf', zip, '-C', unpacked]);
  await fsp.rename(path.join(unpacked, 'ldraw'), folder);
  await fsp.rm(unpacked, { recursive: true });
  await fsp.rm(zip);
}

const results = await Promise.allSettled([
  ...(mode === 'tables' ? [] : [library(), unofficial(), shadow()]),
  ...['elements', 'colors'].map((name) => download(`https://cdn.rebrickable.com/media/downloads/${name}.csv.gz`, path.join(ROOT, 'data', 'rebrickable', `${name}.csv.gz`), mode === 'tables')),
  ...(BOOKLETS[set] ?? []).map((name) => download(`https://www.lego.com/cdn/product-assets/product.bi.core.pdf/${name}.pdf`, path.join(ROOT, 'booklets', set, `${name}.pdf`))),
]);
const failed = results.filter((r) => r.status === 'rejected');
for (const f of failed) console.error(f.reason.message);
if (failed.length) process.exit(1);

// The scan cuts the piece pictures out of the booklets. They are not in the repository either.
if (set && !fs.existsSync(path.join(ROOT, 'data', set, 'pieces'))) {
  console.log('Scanning the booklets');
  process.exitCode = spawnSync(process.execPath, ['scan.js', set], { cwd: HERE, stdio: 'inherit' }).status ?? 1;
}
if (set && !process.exitCode) console.log('Everything is in place. Start the viewer with start-viewer.cmd');
