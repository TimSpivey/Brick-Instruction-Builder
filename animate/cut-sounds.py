# Usage: blender -b --factory-startup -P animate/cut-sounds.py -- <recording> <folder>
# Cuts a recording into one wav per sound, as listed in <folder>\cuts.json: [{ "name", "from", "to" }] in seconds.
# Clicks are evened out in loudness; shakes and pours only as a whole.
import aud, sys, os, json, wave
import numpy as np
source, folder = map(os.path.abspath, sys.argv[-2:]); s = aud.Sound(source); rate = int(s.specs[0]); data = s.data().astype(float)
def loud(x, width): return max(np.sqrt((x[k:k + width] ** 2).mean()) for k in range(0, max(1, len(x) - width + 1), max(1, width // 8)))
for c in json.load(open(os.path.join(folder, 'cuts.json'), encoding='utf8')):
    x = data[int(c['from'] * rate):int(c['to'] * rate)].copy(); on = np.flatnonzero(np.abs(x).max(axis=1) > 10 ** (-75 / 20)); x = x[max(0, on[0] - rate // 500):on[-1] + 1]
    n = min(len(x) // 4, rate // 200); x[-n:] *= np.linspace(1, 0, n)[:, None]
    click = c['name'].startswith('click'); gain = (.11 / loud(x, rate // 25)) if click else (.1 / loud(x, min(len(x), rate // 2)))
    gain = min(gain, .9 / np.abs(x).max()); x *= gain
    with wave.open(os.path.join(folder, c['name'] + '.wav'), 'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(rate); w.writeframes((x * 32767).astype('<i2').tobytes())
    print(f"CUT {c['name']} {len(x) / rate:.2f} s, peak {20 * np.log10(np.abs(x).max()):.0f} dB, loudness {20 * np.log10(loud(x, rate // 25)):.0f} dB, raised {20 * np.log10(gain):.0f} dB")
