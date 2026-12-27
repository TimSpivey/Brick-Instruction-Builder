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

def shorten_pauses(x, over, keep=.22):
    """Takes up to <over> seconds out of the silences inside a line, leaving <keep> seconds of each."""
    step = RATE // 100; loud = np.abs(x[:len(x) // step * step]).reshape(-1, step).max(axis=1) > .02 * np.abs(x).max(); cuts = []; k = 0
    while k < len(loud):
        e = k
        while e < len(loud) and not loud[e]: e += 1
        if e < len(loud) and k > 0 and (e - k) / 100 > keep: cuts.append((k * step, e * step))
        k = e + 1
    room = sum((b - a) / RATE - keep for a, b in cuts); share = min(1, over / room) if room > 0 else 0; soft = RATE // 200; fade = np.linspace(0, 1, soft)
    for a, b in reversed(cuts):
        n = int(((b - a) / RATE - keep) * share * RATE)
        if n < soft: continue
        m = (a + b - n) // 2; left, right = x[:m].copy(), x[m + n:].copy(); left[-soft:] = left[-soft:] * (1 - fade) + right[:soft] * fade; x = np.concatenate([left, right[soft:]])
    return x

def quicken(x, rate):
    """Speaks faster at the same pitch: overlapping pieces of 40 ms, each laid where it continues the last one best."""
    size = int(.04 * RATE); hop = size // 2; reach = int(.012 * RATE); window = np.hanning(size + 1)[:size]; pad = np.concatenate([x, np.zeros(2 * size + reach)])
    count = int(len(x) / rate / hop) + 1; out = np.zeros(count * hop + size); weight = np.zeros_like(out); at = 0
    for k in range(count):
        if k:
            goal = int(k * hop * rate); follow = pad[at + hop:at + hop + size]; low = max(0, goal - reach); area = pad[low:goal + reach + size]
            if len(follow) < size or len(area) <= size: break
            energy = np.convolve(area ** 2, np.ones(size), 'valid'); at = low + int(np.argmax(np.correlate(area, follow, 'valid') / np.sqrt(energy + 1e-6)))
        out[k * hop:k * hop + size] += pad[at:at + size] * window; weight[k * hop:k * hop + size] += window
    return (out / np.maximum(weight, .1))[:int(len(x) / rate)]

def add(lines, folder, path):
    """lines: json with at, until and text. <folder>\\01.wav is the first line. Adds them to the wav file <path>."""
    with wave.open(path) as w: out = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, 2) / 32768
    out = out.copy(); long = 0
    for k, l in enumerate(json.load(open(lines, encoding='utf8')), 1):
        x = read(os.path.join(folder, f'{k:02}.wav')); loud = np.flatnonzero(np.abs(x) > .01 * np.abs(x).max()); x = x[max(0, loud[0] - 480):loud[-1] + 2400].copy()
        room = l['until'] - l['at']; was = len(x) / RATE; rate = 1
        if was > room: x = shorten_pauses(x, was - room)
        if len(x) / RATE > room: rate = len(x) / RATE / room; x = quicken(x, min(rate, 1.15))
        heard = x[np.abs(x) > .05 * np.abs(x).max()]; x *= .11 / np.sqrt((heard ** 2).mean()); fade = np.linspace(0, 1, 240); x[:240] *= fade; x[-240:] *= fade[::-1]
        n = int(l['at'] * RATE); x = x[:len(out) - n]; out[n:n + len(x)] += x[:, None]; end = l['at'] + len(x) / RATE; over = end - l['until']; long += over > .02
        print(f'LINE {k:2} {l["at"]:5.1f} to {end:5.1f}, room until {l["until"]:5.1f}' + (f'  TOO LONG by {over:.1f}' if over > .02 else '') + (f'  was {was:.1f} s, then {rate:.2f} times faster' if was > room else ''))
    peak = np.abs(out).max(); out = out / max(1, peak / .97); print(f'VOICE peak {peak:.2f}, {long} too long')
    with wave.open(path, 'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(RATE); w.writeframes((out * 32767).astype('<i2').tobytes())
