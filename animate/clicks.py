"""Click sounds for an animation, made from its list of landings, as a wav file of the same length.

A mix of recorded clicks, as Tim wants it. Without recordings, one made click: a short tick when a brick touches, a sharper snap when it seats, and
the plastic ringing for a few hundredths of a second."""
import json, os, random, wave
import numpy as np
RATE = 48000
SOUNDS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'exports', 'animation', 'sounds')   # recorded clicks, see cut-sounds.py

def click():
    rnd = np.random.default_rng(76467); t = np.arange(int(RATE * .25)) / RATE
    def hit(at, loud, sharp):
        s = np.zeros_like(t); n = int(at * RATE); u = t[:len(t) - n]
        tones = sum(a * np.sin(2 * np.pi * f * u + k) * np.exp(-u / d) for k, (f, d, a) in enumerate([(950, .010, .35), (2300, .007, .6), (3900, .005, .5), (6400, .003, .3)]))
        s[n:] = loud * (tones + sharp * rnd.normal(size=len(u)) * np.exp(-u / .0012))
        return s
    s = hit(0, .3, .5) + hit(.014, 1, .8); room = np.zeros(len(s) + int(.06 * RATE))
    for late, loud in ((0, 1), (.013, .16), (.023, .11), (.037, .07), (.058, .04)):   # a small room
        n = int(late * RATE); room[n:n + len(s)] += s * loud
    return room / np.abs(room).max() * .45

def recorded(folder):
    """The recorded clicks that <folder>\\mix.json names, each with the moment of its snap: some for pieces, and deeper ones
    for whole builds that join."""
    out = []; mix = json.load(open(os.path.join(folder, 'mix.json'), encoding='utf8'))
    for name in mix['pieces'] + mix['builds']:
        with wave.open(os.path.join(folder, name + '.wav')) as w: x = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, w.getnchannels()) / 32768
        out.append((name, x, int(np.abs(x).max(axis=1).argmax()), name in mix['builds']))
    return out

def write(landings, seconds, path, folder=SOUNDS):
    """landings: dicts with time and kind. The kind 'first' has nothing to click onto yet, so it is silent. Recorded clicks
    are mixed, never one of the last three again; without them it is the made click everywhere."""
    out = np.zeros((int(seconds * RATE) + RATE, 2)); rnd = random.Random(76467); last = []; used = []
    sounds = recorded(folder) if os.path.exists(os.path.join(folder, 'mix.json')) else [('made', np.repeat(click()[:, None], 2, axis=1), int(.014 * RATE), False)]
    heard = sorted((l['time'], l['kind'] == 'sub-build') for l in landings if l['kind'] != 'first')
    for time, build in heard:   # softer only where clicks run into each other
        fresh = [s for s in sounds if s[0] not in last] or sounds; name, x, snap, _ = rnd.choice([s for s in fresh if s[3] == build] or fresh); last = (last + [name])[-min(3, len(sounds) - 1):] if len(sounds) > 1 else []; used.append(name)
        n = int(time * RATE) - snap; x = x[max(0, -n):]; n = max(0, n); out[n:n + len(x)] += .6 * x / sum(abs(o - time) < .06 for o, _ in heard) ** .7
    out = np.tanh(out[:int(seconds * RATE)])
    with wave.open(path, 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(RATE); w.writeframes((out * 32767).astype('<i2').tobytes())
    return used
