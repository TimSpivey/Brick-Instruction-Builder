"""Click sounds for an animation, made from its list of landings, as a wav file of the same length.

One and the same click everywhere, as Tim wants it: a short tick when a brick touches, a sharper snap when it seats, and
the plastic ringing for a few hundredths of a second."""
import wave
import numpy as np
RATE = 48000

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

def write(landings, seconds, path):
    """landings: dicts with time and kind. The kind 'first' has nothing to click onto yet, so it is silent."""
    out = np.zeros(int(seconds * RATE) + RATE); sound = click()
    heard = [l['time'] for l in landings if l['kind'] != 'first']
    for time in heard:   # softer only where clicks run into each other
        n = int(time * RATE); out[n:n + len(sound)] += sound / sum(abs(o - time) < .06 for o in heard) ** .7
    out = np.repeat(np.tanh(out[:int(seconds * RATE)])[:, None], 2, axis=1)
    with wave.open(path, 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(RATE); w.writeframes((out * 32767).astype('<i2').tobytes())
