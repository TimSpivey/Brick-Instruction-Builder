// One question for the LLM: the booklet's page beside up to six numbered places for one piece, as a picture. The model behind it is drawn from the same side.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { layer, outlines, place, project, shape, DARK } from './ldraw-shape.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), SIDE = 300, GAP = 10, HEAD = 34, LOOK = 200;
let colours = null;
const colourOf = (code) => { colours ??= new Map([...fs.readFileSync(path.join(ROOT, 'ldraw', 'LDConfig.ldr'), 'latin1').matchAll(/!COLOUR\s+\S+\s+CODE\s+(\d+)\s+VALUE\s+#(\w{6})/g)].map((m) => [Number(m[1]), [0, 2, 4].map((i) => parseInt(m[2].slice(i, i + 2), 16))])); return colours.get(code) ?? [160, 160, 160]; };
const PINK = [255, 0, 200], BACK = [214, 228, 240];

function draw(pieces, big, box, side, mark) {
  const z = side / (box[2] - box[0]), camera = { ...big, scale: big.scale * z, x: (big.x - box[0]) * z, y: (big.y - box[1]) * z }, { labels, depth } = layer(pieces, camera, side, side), lines = outlines(pieces, camera, side, side, depth), canvas = createCanvas(side, side), context = canvas.getContext('2d'), image = context.createImageData(side, side);
  for (let i = 0; i < side * side; i++) {
    const v = labels[i], p = v && v !== DARK ? pieces[v - 1] : null, pink = p && mark?.has(p);
    let rgb = v === DARK ? [30, 30, 30] : pink ? PINK : p ? colourOf(p.colour) : BACK;
    if (lines[i]) rgb = p && !pink && Math.max(...rgb) < 50 ? [170, 170, 170] : [0, 0, 0]; // black pieces get pale lines, as in the booklet
    image.data.set([...rgb, 255], i * 4);
  }
  context.putImageData(image, 0, 0);
  return canvas;
}
// Where a place is on the page. A piece that hovers beside it, with an arrow, has to be in sight as well.
export function boxOnPage(o, big) {
  const box = o.c?.lift || o.lift ? [...o.box] : [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of o.pieces) for (const f of shape(p.part).triangles) for (const v of f.v) { const [u, d] = project(place(p.at, v), big), x = u * big.scale + big.x, y = d * big.scale + big.y; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
  return box;
}
const around = (o, big) => { const [l, t, r, b] = boxOnPage(o, big), w = Math.max(r - l + 60, LOOK), h = Math.max(b - t + 60, LOOK), q = Math.max(w, h), x = (l + r) / 2, y = (t + b) / 2; return [x - q / 2, y - q / 2, x + q / 2, y + q / 2].map(Math.round); };
const pixels = (canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;

// Places that look the same on the page are one choice: the first of them, which the page likes best.
export const sameLook = (a, b, { model, big }) => { const box = around(b, big), p = pixels(draw([...model, ...a.pieces], big, box, 220)), q = pixels(draw([...model, ...b.pieces], big, box, 220)); let n = 0; for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 60) n++; return n < 60; };
export function different(options, { model, big, most = 6, had = [] }) {
  const out = [], alike = (a, b) => sameLook(a, b, { model, big });
  for (const o of options) { if (out.length >= most) break; if (![...had, ...out].some((x) => alike(x, o))) out.push(o); }
  return out;
}
export function picture(options, { model, big, page }) {
  const canvas = createCanvas(2 * (3 * SIDE + 4 * GAP) + 20, HEAD + Math.ceil(options.length / 2) * (SIDE + HEAD + GAP)), c = canvas.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height); c.fillStyle = '#000'; c.font = 'bold 20px Arial';
  c.fillText('Each option:  page  |  model with the piece there  |  same, piece in pink', 10, 24);
  options.forEach((o, i) => {
    const x = (i % 2) * (3 * SIDE + 4 * GAP + 20) + GAP, y = HEAD + Math.floor(i / 2) * (SIDE + HEAD + GAP), box = around(o, big), all = [...model, ...o.pieces];
    c.fillStyle = '#000'; c.font = 'bold 24px Arial'; c.fillText(`Option ${i + 1}`, x, y + 25);
    c.drawImage(page, box[0], box[1], box[2] - box[0], box[3] - box[1], x, y + HEAD, SIDE, SIDE);
    c.drawImage(draw(all, big, box, SIDE), x + SIDE + GAP, y + HEAD);
    c.drawImage(draw(all, big, box, SIDE, new Set(o.pieces)), x + 2 * (SIDE + GAP), y + HEAD);
    c.strokeRect(x, y + HEAD, SIDE, SIDE);
  });
  return canvas.toBuffer('image/png');
}
const titleOf = (part) => { const t = shape(part).title.replace(/^0\s+/, ''), to = t.match(/^~Moved to (\S+)/)?.[1]; return to ? titleOf(to) : t; };
export const nameOfUnit = (pieces) => (pieces.length > 1 ? `a small build of ${pieces.length} pieces` : titleOf(pieces[0].part).replace(/^[~=_]+/, '').replace(/\s+/g, ' ').trim());
export const RULES = `You are checking the placement of LEGO pieces in building instructions, by eye.
The picture is one question about ONE piece (or one small build) that a building step adds. It shows up to six options, numbered in bold.
Each option has three squares of the SAME part of the page, at the same scale:
- left: the real page of the building instructions
- middle: a computer model with the piece at that option's place
- right: the same model, with the piece in pink
The crops differ between options because each is centred on its own place. An option is right when the middle square matches the page on the left: the same outlines, studs, seams between pieces, openings and height.
Good to know:
- The computer model has plain colours and no stickers or prints; ignore small colour differences.
- In some booklets a red line runs around the new pieces of a step. It is not part of the model, but the right piece lies inside it.
- Red or black arrows, frames and small boxes on the page are not part of the model. When a piece on the page hovers above the model with an arrow, the right place is where the piece ends up, so the page then shows it higher than the model does.
- Other pieces of the step may be missing or wrong elsewhere in the model; judge only the pink piece.
- It can happen that NONE of the options is right. Then answer 0. Do not pick the best of a bad lot.
- The order of the options means nothing.
Answer with the number of the right option, or 0, whether you are sure, and the reason in at most 15 words.`;
