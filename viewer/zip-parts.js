// Packs an exported model into a zip with every file it uses from the LDraw libraries, for programs that have no parts
// library of their own. The model is at the top, beside the folders that LDraw programs look in: parts, parts\s, p, p\48
// and parts\textures.
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { normalize, splitSections } from './placements.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OFFICIAL = path.join(ROOT, 'ldraw'), UNOFFICIAL = path.join(ROOT, 'ldraw-unofficial'), OWN = path.join(ROOT, 'ldraw-own'); // each only for what the ones before it do not have
const ALWAYS = ['LDConfig.ldr', 'CAreadme.txt', 'CAlicense.txt', 'CAlicense4.txt']; // the colors, and the license of the parts

// Finds a file in the libraries: { name: its place in the zip, data }, or null.
async function find(name, folders) {
  if (name.split('/').includes('..') || path.isAbsolute(name)) return null;
  for (const library of [OFFICIAL, UNOFFICIAL, OWN]) for (const folder of folders) {
    const data = await fsp.readFile(path.join(library, folder, name)).catch(() => null);
    if (data) return { name: `${folder}/${name}`, data };
  }
  return null;
}

// What a file needs. Lines after "0 !:" count too: they are for programs that show pictures.
function uses(text) {
  const parts = [], pictures = [];
  for (const line of text.split(/\r?\n/)) {
    const part = line.match(/^\s*(?:0\s+!:\s+)?1\s+(?:\S+\s+){13}(.+)$/);
    if (part) parts.push(normalize(part[1]));
    const picture = line.match(/^\s*0\s+!TEXMAP\s+(?:START|NEXT)\s.*?("[^"]+\.png"|\S+\.png)/i);
    if (picture) pictures.push(normalize(picture[1].replaceAll('"', '')));
  }
  return { parts, pictures };
}

// "drawn" are parts that are in no library: [{ name, data }]. "about" is the text of README.txt. Returns { data: the zip, files: how many are in it, missing }.
export async function zipWithParts(name, text, drawn, about) {
  const files = new Map([[name, Buffer.from(text)], ['README.txt', Buffer.from(about)], ...drawn.map((d) => [`parts/${normalize(d.name)}`, d.data])]);
  const own = new Set(splitSections(text, name).map((s) => s.name)), seen = new Set(), missing = [];
  for (let texts = [text, ...drawn.map((d) => d.data.toString('utf8'))]; texts.length;) {
    const next = [];
    for (const { parts, pictures: used } of texts.map(uses)) {
      for (const [wanted, folders] of [...parts.map((p) => [p, ['parts', 'p']]), ...used.map((p) => [p, ['parts/textures', 'p/textures', 'parts', 'p']])]) {
        if (seen.has(wanted) || own.has(wanted) || files.has(`parts/${wanted}`)) continue;
        seen.add(wanted);
        const found = await find(wanted, folders);
        if (!found) { missing.push(wanted); continue; }
        files.set(found.name, found.data);
        if (/\.(dat|ldr)$/.test(wanted)) next.push(found.data.toString('utf8'));
      }
    }
    texts = next;
  }
  for (const file of ALWAYS) files.set(file, await fsp.readFile(path.join(OFFICIAL, file)));
  return { data: zip(files), files: files.size, missing };
}

// A plain zip file, without the extensions for more than 65535 files or 4 GB.
export function zip(files) {
  const now = new Date(), time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, date = now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate();
  const body = [], index = [];
  let at = 0;
  for (const [name, data] of files) {
    const packed = zlib.deflateRawSync(data), label = Buffer.from(name), common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(label.length > name.length ? 0x800 : 0, 2); common.writeUInt16LE(8, 4); // version, whether the name needs UTF-8, deflate
    common.writeUInt16LE(time, 6); common.writeUInt16LE(date, 8);
    common.writeUInt32LE(zlib.crc32(data), 10); common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(label.length, 22);
    const entry = Buffer.alloc(16);
    entry.writeUInt32LE(at, 12);
    body.push(Buffer.from('PK\x03\x04'), common, label, packed);
    index.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), common, entry.subarray(2), label);
    at += 30 + label.length + packed.length;
  }
  const size = index.reduce((sum, b) => sum + b.length, 0), end = Buffer.alloc(18);
  end.writeUInt16LE(files.size, 4); end.writeUInt16LE(files.size, 6); end.writeUInt32LE(size, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...body, ...index, Buffer.from('PK\x05\x06'), end]);
}
