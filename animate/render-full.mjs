// Usage: node animate/render-full.mjs <folder with the .blend files and their .json lists>
// Renders every scene in the folder, one after the other with two Blenders at once, into <folder>\<booklet>\0001.jpg and on.
// Go on after a pause or a restart by running it again. The file PAUSE in the folder stops it after the current frames.
import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const blender = 'C:/Program Files/Blender Foundation/Blender 4.4/blender.exe', here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2]), pause = path.join(root, 'PAUSE'), lock = path.join(root, 'RUNNING'), log = path.join(root, 'progress.txt');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
if (fs.existsSync(lock) && alive(+fs.readFileSync(lock, 'utf8'))) { console.log('The render is already running.'); process.exit(); }
fs.writeFileSync(lock, String(process.pid)); fs.rmSync(pause, { force: true });
const scenes = fs.readdirSync(root).filter((f) => f.endsWith('.blend')).sort().map((f) => { const n = f.slice(0, -6); return { n, dir: path.join(root, n), frames: JSON.parse(fs.readFileSync(path.join(root, `${n}.json`), 'utf8')).frames }; });
const count = (s) => fs.existsSync(s.dir) ? fs.readdirSync(s.dir).filter((f) => /^\d+\.jpg$/.test(f)).length : 0;
const total = scenes.reduce((t, s) => t + s.frames, 0), began = Date.now(), had = scenes.reduce((t, s) => t + count(s), 0);
const report = (word) => {
  const done = scenes.reduce((t, s) => t + count(s), 0), pace = (Date.now() - began) / 1000 / Math.max(1, done - had);
  const line = `${word}: ${done} of ${total} frames (${(100 * done / total).toFixed(1)}%), ${pace.toFixed(2)} s a frame, about ${((total - done) * pace / 3600).toFixed(1)} hours left. ${new Date().toLocaleString()}`;
  fs.writeFileSync(log, line + '\r\n'); console.log(line);
};
const timer = setInterval(() => report('Rendering'), 60000);
const run = (s, part) => new Promise((ok) => {
  const out = fs.openSync(path.join(root, `${s.n}-${part}.log`), 'w');
  spawn(blender, ['-b', `${s.dir}.blend`, '-P', path.join(here, 'render-frames.py'), '--', s.dir, `${part}/2`, pause], { stdio: ['ignore', out, out], windowsHide: true }).on('exit', ok).on('error', ok);
});
for (const s of scenes) {
  fs.mkdirSync(s.dir, { recursive: true });
  for (let go = 0; go < 4 && count(s) < s.frames && !fs.existsSync(pause); go++) await Promise.all([run(s, 1), run(s, 2)]);   // again after a crash
  if (fs.existsSync(pause) || count(s) < s.frames) break;
}
clearInterval(timer); fs.rmSync(lock, { force: true });
const all = scenes.every((s) => count(s) >= s.frames);
report(all ? 'Finished' : fs.existsSync(pause) ? 'Paused' : 'Stopped by a problem, see the .log files'); process.exit(all || fs.existsSync(pause) ? 0 : 1);
