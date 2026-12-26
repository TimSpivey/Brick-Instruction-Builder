"""Click sounds for an animation, made from its list of landings, as a wav file of the same length.

A click is what a brick makes: a short tick when it touches, a sharper snap when it seats, and the plastic ringing for a
few hundredths of a second. Every click is a little different. A finished sub-build gets a deeper, longer one."""
import wave
import numpy as np
RATE = 48000

def ring(t, tones, rnd):
    return sum(a * np.sin(2 * np.pi * f * rnd.uniform(.93, 1.07) * t + rnd.uniform(0, 6)) * np.exp(-t / d) for f, d, a in tones)
def click(rnd, deep):
    t = np.arange(int(RATE * .25)) / RATE
    tones = [(210, .035, .9), (640, .022, .7), (1450, .012, .5), (2900, .006, .3)] if deep else [(950, .010, .35), (2300, .007, .6), (3900, .005, .5), (6400, .003, .3)]
    def hit(at, loud, sharp):
        s = np.zeros_like(t); n = int(at * RATE); u = t[:len(t) - n]
        s[n:] = loud * (ring(u, tones, rnd) + sharp * rnd.normal(size=len(u)) * np.exp(-u / (.0022 if deep else .0012)))
        return s
    return hit(0, .3, .5) + hit(rnd.uniform(.011, .019) * (1.5 if deep else 1), 1, .8)

def write(landings, seconds, path):
    """landings: dicts with time and kind: 'piece', 'sub-build', or 'first' (nothing to click onto yet, so silent)."""
    out = np.zeros((int(seconds * RATE) + RATE, 2)); rnd = np.random.default_rng(76467)
    heard = [l for l in landings if l['kind'] != 'first']
    for l in heard:
        near = sum(abs(o['time'] - l['time']) < .12 for o in heard); deep = l['kind'] == 'sub-build'
        s = click(rnd, deep); s *= (.62 if deep else .42) * rnd.uniform(.8, 1) / np.abs(s).max() / near ** .7
        pan = rnd.uniform(-.2, .2); n = int(l['time'] * RATE)
        for late, loud in ((0, 1), (.013, .16), (.023, .11), (.037, .07), (.058, .04)):  # a small room
            k = n + int(late * RATE); e = min(len(out), k + len(s))
            out[k:e, 0] += s[:e - k] * loud * (1 - pan); out[k:e, 1] += s[:e - k] * loud * (1 + pan)
    out = np.tanh(out[:int(seconds * RATE)])
    with wave.open(path, 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(RATE); w.writeframes((out * 32767).astype('<i2').tobytes())
