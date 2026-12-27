// Speaks the lines of a voice-over with ElevenLabs, as <folder>\01.wav, 02.wav and so on. The words of the lines are sent to ElevenLabs.
// node animate/speak-elevenlabs.mjs voices                                       lists the voices of the account (costs nothing)
// node animate/speak-elevenlabs.mjs <lines.json> <folder> <voice id> [options]
//   --lines 1-3,19   only these lines      --speed 1.05   0.7 to 1.2 (eleven_v4 ignored it; voice.py fits long lines)      --model eleven_v4      --dry   only counts, sends nothing
// The key is read from elevenlabs-key.txt in the user's own folder, or from the file that --key names. It is never printed.
// A line that is already there with the same words, voice and settings is not made again, because every character costs a credit.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const args = process.argv.slice(2), option = (name, or) => { const i = args.indexOf('--' + name); return i < 0 ? or : args.splice(i, 2)[1]; };
const flag = name => { const i = args.indexOf('--' + name); return i >= 0 && !!args.splice(i, 1); };
const dry = flag('dry'), only = option('lines'), speed = +option('speed', 1), model = option('model', 'eleven_v4'), keyFile = option('key', path.join(os.homedir(), 'elevenlabs-key.txt')), RATE = 24000;
const stop = why => { console.error(why); process.exit(1); };
async function ask(address, body) {
    if (!fs.existsSync(keyFile)) stop(`No key yet: ${keyFile} does not exist.`);
    const key = fs.readFileSync(keyFile, 'utf8').replace(/^\uFEFF/, '').trim(); if (!/^[\x21-\x7e]+$/.test(key)) stop('The key file must hold only the key.');
    const r = await fetch('https://api.elevenlabs.io' + address, { method: body ? 'POST' : 'GET', headers: { 'xi-api-key': key, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    if (!r.ok) stop(`ElevenLabs answered ${r.status}: ${(await r.text()).replaceAll(key, '***').slice(0, 400)}`);
    return r;
}
if (args[0] === 'voices') {
    const { voices } = await (await ask('/v2/voices?page_size=100')).json();
    for (const v of voices) console.log(v.voice_id, v.category.padEnd(12), v.name, '|', Object.values(v.labels ?? {}).join(', '));
    process.exit();
}
const [file, folder, voice] = args; if (!folder || !(voice || dry) || !(speed >= .7 && speed <= 1.2)) stop('Usage: <lines.json> <folder> <voice id> [--lines 1-3,19] [--speed 0.7 to 1.2] [--dry]');
const wanted = only && new Set(only.split(',').flatMap(p => { const [a, b = a] = p.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, k) => a + k); }));
const lines = JSON.parse(fs.readFileSync(file, 'utf8')); let sent = 0;
for (const [i, l] of lines.entries()) {
    if (wanted && !wanted.has(i + 1)) continue;
    let text = l.text; for (const [word, sounds] of Object.entries(l.say ?? {})) text = text.replace(word, `/${sounds}/`);   // Eleven v4 reads sounds between slashes
    const out = path.join(folder, String(i + 1).padStart(2, '0') + '.wav'), made = JSON.stringify({ text, voice, model, speed }), note = out + '.json';
    if (fs.existsSync(out) && fs.existsSync(note) && fs.readFileSync(note, 'utf8') === made) { console.log(i + 1, 'is there already'); continue; }
    sent += text.length; if (dry) { console.log(i + 1, text.length, text); continue; }
    const sound = Buffer.from(await (await ask(`/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=pcm_${RATE}`, { text, model_id: model, voice_settings: { speed } })).arrayBuffer());
    const head = Buffer.alloc(44); head.write('RIFF', 0); head.writeUInt32LE(36 + sound.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
    head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(sound.length, 40);
    fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(out, Buffer.concat([head, sound])); fs.writeFileSync(note, made);
    console.log(i + 1, (sound.length / 2 / RATE).toFixed(2), 's of', (l.until - l.at).toFixed(2));
}
console.log(sent, dry ? 'characters would be sent' : 'characters sent');
