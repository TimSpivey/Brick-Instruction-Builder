"""A voice-over: spoken lines, one wav file each, laid at their moments over the click sounds."""
import json, os, wave
import numpy as np
RATE = 48000

def read(path):
    with wave.open(path) as w:
        rate, wide, many = w.getframerate(), w.getsampwidth(), w.getnchannels(); raw = w.readframes(w.getnframes())
    if wide != 2: raise SystemExit(f'{path}: only 16-bit wav files')
    x = np.frombuffer(raw, '<i2').reshape(-1, many).mean(axis=1) / 32768
    n = int(len(x) * RATE / rate); return np.interp(np.arange(n) * (rate / RATE), np.arange(len(x)), x)

def add(lines, folder, path):
    """lines: json with at, until and text. <folder>\\01.wav is the first line. Adds them to the wav file <path>."""
    with wave.open(path) as w: out = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, 2) / 32768
    out = out.copy(); long = 0
    for k, l in enumerate(json.load(open(lines, encoding='utf8')), 1):
        x = read(os.path.join(folder, f'{k:02}.wav')); loud = np.flatnonzero(np.abs(x) > .01 * np.abs(x).max()); x = x[max(0, loud[0] - 480):loud[-1] + 2400].copy()
        heard = x[np.abs(x) > .05 * np.abs(x).max()]; x *= .11 / np.sqrt((heard ** 2).mean()); fade = np.linspace(0, 1, 240); x[:240] *= fade; x[-240:] *= fade[::-1]
        n = int(l['at'] * RATE); x = x[:len(out) - n]; out[n:n + len(x)] += x[:, None]; end = l['at'] + len(x) / RATE; over = end - l['until']; long += over > 0
        print(f'LINE {k:2} {l["at"]:5.1f} to {end:5.1f}, room until {l["until"]:5.1f}' + (f'  TOO LONG by {over:.1f}' if over > 0 else ''))
    peak = np.abs(out).max(); out = out / max(1, peak / .97); print(f'VOICE peak {peak:.2f}, {long} too long')
    with wave.open(path, 'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(RATE); w.writeframes((out * 32767).astype('<i2').tobytes())
