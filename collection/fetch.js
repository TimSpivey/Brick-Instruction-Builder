// Fetches a web page or file once, slowly, and keeps it, so that no server is asked twice for the same thing.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const ALLOWED = ['www.lego.com', 'library.ldraw.org', 'cdn.rebrickable.com']; // the sites Tim agreed to
const PAUSE = 1200, next = new Map(); // host -> when it may be asked again
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Gives the content as a Buffer, or null if the server says it does not have it (that is kept too, as an empty .none file).
export async function fetchOnce(url, name) {
  const target = path.join(HERE, name), none = `${target}.none`, { hostname, protocol } = new URL(url);
  if (fs.existsSync(target)) return fsp.readFile(target);
  if (fs.existsSync(none)) return null;
  if (protocol !== 'https:' || !ALLOWED.includes(hostname)) throw new Error(`${hostname} is not a site to download from`);
  for (let attempt = 1; ; attempt++) {
    await turn(hostname);
    let answer, body;
    try {
      answer = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!ALLOWED.includes(new URL(answer.url).hostname)) throw Object.assign(new Error(`${url} leads to another site`), { final: true });
      body = Buffer.from(await answer.arrayBuffer());
    } catch (e) { if (e.final || attempt === 4) throw e; await sleep(attempt * 10_000); continue; }
    await fsp.mkdir(path.dirname(target), { recursive: true });
    if (answer.status === 404 || answer.status === 410) { await fsp.writeFile(none, ''); return null; }
    if (!answer.ok) {
      if (attempt === 4) throw new Error(`${url} answered ${answer.status}`);
      await sleep(Math.max(Number(answer.headers.get('retry-after')) * 1000 || 0, attempt * 20_000));
      continue;
    }
    await fsp.writeFile(`${target}.part`, body);
    await fsp.rename(`${target}.part`, target);
    return body;
  }
}
// Does the same work for each item, a few at a time. Each server is still only asked once every PAUSE.
export async function each(items, atOnce, work) {
  const left = [...items];
  await Promise.all(Array.from({ length: atOnce }, async () => { while (left.length) await work(left.shift()); }));
}
export const turn = async (hostname) => { const at = Math.max(Date.now(), next.get(hostname) ?? 0); next.set(hostname, at + PAUSE); await sleep(at - Date.now()); };
export const plain = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim();
export const read = (name, fallback) => (fs.existsSync(path.join(HERE, name)) ? JSON.parse(fs.readFileSync(path.join(HERE, name), 'utf8')) : fallback);
export const write = (name, value) => fs.writeFileSync(path.join(HERE, name), JSON.stringify(value, null, 1) + '\n');
