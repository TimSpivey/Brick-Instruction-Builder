// "Add a set": finds a set's booklets on LEGO's website, or takes PDFs from this PC, and puts them in ../booklets/<set> in building order.
// They wait in ../adding/<set> until all are there, so that a broken download never looks like a set.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { bookletsOf, orderFile } from './booklets.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const waiting = (set) => path.join(ROOT, 'adding', set);
const plain = (html) => html.replace(/<!--.*?-->/g, '').replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replaceAll('&quot;', '"').replaceAll('&amp;', '&').trim();
export const pageOf = (set) => `https://www.lego.com/en-us/service/building-instructions/${set}`;
// The other programs only take plain names.
export const tidyName = (name) => `${name.replace(/\.pdf$/i, '').normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'booklet'}.pdf`;

const known = new Map(); // set -> what LEGO's page listed, so that only addresses from there are fetched
// What LEGO's page says about a set: { name, age, pieces, booklets: [{ file, title }] }.
export async function findBooklets(set) {
  if (!/^\d{3,7}$/.test(set)) throw bad('A LEGO set number has 3 to 7 digits.');
  let response, html;
  try { response = await fetch(pageOf(set), { signal: AbortSignal.timeout(30_000) }); html = await response.text(); } catch { throw bad('I could not reach LEGO\'s website. Check the internet connection and try again, or choose the PDFs from this PC.'); }
  if (!response.ok) throw bad(`LEGO's website did not answer as it should (${response.status}). Try again later, or choose the PDFs from this PC.`);
  const booklets = [], urls = new Map();
  for (const card of html.split('data-test="bi-card"').slice(1)) {
    const url = plain(card.match(/href="([^"]+\.pdf)"/i)?.[1] ?? ''), title = plain(card.match(/<h3[^>]*>([^<]*)/)?.[1] ?? '');
    if (!URL.canParse(url) || !/(^|\.)lego\.com$/.test(new URL(url).hostname) || new URL(url).protocol !== 'https:') continue;
    const own = path.posix.basename(decodeURIComponent(new URL(url).pathname)), file = tidyName(own);
    if (urls.has(file)) continue;
    urls.set(file, url);
    booklets.push({ file, title: title || own, place: Number(title.match(/\((\d+)\/\d+\)\s*$/)?.[1] ?? booklets.length + 1) });
  }
  if (!booklets.length) throw bad(`LEGO's website lists no booklets for set ${set}. Check the number, or choose the PDFs from this PC.`);
  known.set(set, urls);
  const head = plain((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? '').replace(/<[^>]+>/g, '')), details = plain((html.slice(html.indexOf('</h1>')).match(/__productDetails__[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '').replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' '));
  return { set, name: head, age: details.match(/^\d+(?:\+|-\d+)/)?.[0] ?? '', pieces: Number(details.match(/([\d,]+) pieces/)?.[1].replaceAll(',', '') ?? 0), booklets: booklets.sort((a, b) => a.place - b.place).map(({ file, title }) => ({ file, title })) };
}

const isPdf = async (file) => { const f = await fsp.open(file); try { const { buffer } = await f.read(Buffer.alloc(1024), 0, 1024, 0); return buffer.includes('%PDF-'); } finally { await f.close(); } };
const check = (set) => {
  if (!/^\w{1,20}$/.test(set ?? '')) throw bad('Fill in the set number first. Letters and digits only.');
  if (bookletsOf(ROOT, set).length) throw bad(`Set ${set} is here already. Pick it in the list of booklets.`);
};
// Takes one PDF sent by the page.
export async function takeBooklet(set, file, stream) {
  check(set);
  if (job) throw bad(`Set ${job.set} is being added. Wait for that first.`);
  if (file !== tidyName(file ?? '')) throw bad('Bad file name');
  const target = path.join(waiting(set), file);
  await fsp.mkdir(waiting(set), { recursive: true });
  await pipeline(stream, fs.createWriteStream(target));
  if (!await isPdf(target)) { await fsp.rm(target); throw bad(`${file} is not a PDF.`); }
}

let job = null, last = null; // the set being added, and how the last one ended
export const addStatus = () => (job ? { set: job.set, running: true, text: job.text } : last);
export function cancelAdd() { job?.stop.abort(); }
// booklets: [{ file, from: 'lego' | 'pc' }] in building order. ready(set) is called once they are all in place.
export function startAdd({ set, name = '', booklets }, ready) {
  check(set);
  if (job) throw bad(`Set ${job.set} is being added. Wait for that first.`);
  if (!Array.isArray(booklets) || !booklets.length || booklets.length > 40) throw bad('Choose the booklets first.');
  if (booklets.some((b) => b?.file !== tidyName(b?.file ?? '')) || new Set(booklets.map((b) => b.file.toLowerCase())).size < booklets.length) throw bad('Two booklets have the same name.');
  for (const b of booklets) if (b.from === 'lego' ? !known.get(set)?.has(b.file) : !fs.existsSync(path.join(waiting(set), b.file))) throw bad(`${b.file} is not there any more. Choose the booklets again.`);
  const mine = job = { set, text: 'Starting', stop: new AbortController() };
  (async () => {
    const folder = waiting(set);
    await fsp.mkdir(folder, { recursive: true });
    for (const [i, { file, from }] of booklets.entries()) if (from === 'lego') await download(known.get(set).get(file), path.join(folder, file), (part) => { mine.text = `Downloading booklet ${i + 1} of ${booklets.length}${part}`; }, mine.stop.signal);
    for (const other of await fsp.readdir(folder)) if (!booklets.some((b) => b.file === other)) await fsp.rm(path.join(folder, other)); // chosen first, then taken off the list
    await fsp.mkdir(path.dirname(orderFile(ROOT, set)), { recursive: true });
    await fsp.writeFile(orderFile(ROOT, set), JSON.stringify({ name: String(name).slice(0, 100), order: booklets.map((b) => b.file) }, null, 1));
    const target = path.join(ROOT, 'booklets', set);
    await fsp.mkdir(target, { recursive: true });
    for (const { file } of booklets) await fsp.rename(path.join(folder, file), path.join(target, file));
    await fsp.rm(folder, { recursive: true });
  })().then(() => {
    job = null;
    let note = '';
    try { ready(set); } catch (e) { note = `The set is added, but not being built yet. ${e.message}, then press Build this set.`; }
    last = { set, done: true, text: note };
  }).catch(async (e) => {
    await fsp.rm(waiting(set), { recursive: true, force: true }).catch(() => {});
    job = null;
    if (!mine.stop.signal.aborted) console.error(e);
    last = { set, failed: true, text: mine.stop.signal.aborted ? 'You stopped it. Nothing was added.' : e.status ? e.message : e.code === 'ENOSPC' ? 'This PC\'s disk is full.' : `The booklets could not be added: ${e.message}. Check the internet connection and try again.` };
  });
}
async function download(url, target, tell, signal) {
  tell('');
  const response = await fetch(url, { signal });
  if (!response.ok) throw bad(`LEGO's website did not give ${path.basename(target)} (${response.status}). Try again later.`);
  const size = Number(response.headers.get('content-length'));
  let got = 0;
  await pipeline(Readable.fromWeb(response.body), new Transform({ transform(chunk, _, done) { got += chunk.length; tell(size ? `, ${Math.floor(got / size * 100)}% of ${Math.max(1, Math.round(size / 1e6))} MB` : ''); done(null, chunk); } }), fs.createWriteStream(target), { signal });
  if (!await isPdf(target)) { await fsp.rm(target); throw bad(`${path.basename(target)} from LEGO's website is not a PDF. Try again later.`); }
}
