// Asks Claude one question about a picture, through Claude Code on this PC and the user's own Claude sign-in. No API key: it counts towards the user's plan.
// The question goes out alone: no tools, no files, no settings of this PC, and nothing is kept of it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RULES } from './question.js';

export const MODEL = 'opus'; // always the newest Opus that the user's plan has
const ATONCE = 2, MINUTES = 4;
const RULE = `${RULES}\nYour whole answer is one line in this form: <option number, or 0> <sure|unsure> - <reason in at most 15 words>`;

// Where the installer puts it, for when this program started before it was installed.
const program = () => { const own = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude'); return fs.existsSync(own) ? own : 'claude'; };
// Without what another Claude program or an API key left in the surroundings, so that it is the user's own sign-in that is used.
const surroundings = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k)));

// { ready } or { ready: false, why }, for the viewer.
export function claudeReady() {
  return new Promise((done) => execFile(program(), ['auth', 'status'], { env: surroundings(), windowsHide: true, timeout: 20_000 }, (error, out) => {
    if (error?.code === 'ENOENT') return done({ ready: false, why: 'Claude Code is not installed on this PC.' });
    try { done(JSON.parse(out).loggedIn ? { ready: true } : { ready: false, why: 'Claude Code is not signed in. Open PowerShell, type claude, and sign in.' }); } catch { done({ ready: false, why: 'Claude Code did not answer.' }); }
  }));
}

// The switch in the viewer. Off until the user turns it on, as it sends pictures of the booklet's pages to Claude and counts towards their plan.
const SWITCH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'claude.json');
export const claudeOn = () => { try { return JSON.parse(fs.readFileSync(SWITCH, 'utf8')).on === true; } catch { return false; } };
export const setClaude = (on) => fs.writeFileSync(SWITCH, JSON.stringify({ on }));
// The same, but looked up once a minute at most, as the viewer asks every few seconds. Only where it is switched on.
let known = null;
export async function claudeKnown() {
  if (!claudeOn()) { known = null; return {}; }
  if (!known || Date.now() - known.at > 60_000) known = { at: Date.now(), is: claudeReady() };
  return known.is;
}

export function readAnswer(text, count) {
  const m = String(text ?? '').trim().split(/\r?\n/).filter(Boolean).at(-1)?.match(/^\W*(\d+)\W+(sure|unsure)\b\W*(.*)$/i), option = Number(m?.[1]);
  return m && option <= count ? { option, sure: m[2].toLowerCase() === 'sure', why: m[3].slice(0, 200) } : null;
}
let running = 0; const queue = [];
const turn = () => new Promise((go) => { queue.push(go); next(); }), next = () => { while (running < ATONCE && queue.length) { running++; queue.shift()(); } };

export async function askClaude({ image, text, count }) {
  await turn();
  try {
    let last = null;
    for (let tries = 0; tries < 2; tries++) {
      const r = await once(image, text), a = readAnswer(r.text, count);
      if (a) return { ...a, usage: [r.usage] };
      last = r;
    }
    throw new Error(`Claude gave no usable answer: ${String(last.text).slice(0, 200)}`);
  } finally { running--; next(); }
}
function once(image, text) {
  return new Promise((done, fail) => {
    const args = ['-p', '--model', MODEL, '--effort', 'medium', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--safe-mode', '--strict-mcp-config', '--tools', '', '--system-prompt', RULE, '--no-session-persistence'];
    const child = spawn(program(), args, { cwd: os.tmpdir(), env: surroundings(), windowsHide: true }), timer = setTimeout(() => child.kill(), MINUTES * 60_000);
    let out = '', errors = '';
    child.stdout.on('data', (b) => { out += b; }); child.stderr.on('data', (b) => { errors += b; });
    child.on('error', (e) => { clearTimeout(timer); fail(new Error(e.code === 'ENOENT' ? 'Claude Code is not installed on this PC.' : e.message)); });
    child.on('close', () => {
      clearTimeout(timer);
      const result = out.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }).find((m) => m.type === 'result');
      if (!result || result.is_error) return fail(new Error(`Claude could not be asked: ${String(result?.result ?? (errors || 'no answer')).trim().slice(0, 300)}`));
      done({ text: result.result, usage: result.usage });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: image.toString('base64') } }, { type: 'text', text }] } })}\n`);
  });
}
