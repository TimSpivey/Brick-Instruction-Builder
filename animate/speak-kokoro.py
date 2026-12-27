# Usage: <kokoro folder>/env/Scripts/python animate/speak-kokoro.py <lines.json> <folder> [voice] [speed]
# Speaks every line with Kokoro, a free voice that runs on the PC, as <folder>\01.wav, 02.wav and so on, and prints how it says them.
# exports\animation\kokoro holds kokoro-v1.0.onnx and voices-v1.0.bin (github.com/thewh1teagle/kokoro-onnx, release model-files-v1.0).
# "say" in a line: words that it would say wrong, with their sounds, such as {"Thestral": "θˈɛstɹəl"}.
import json, os, sys, wave
import numpy as np
from kokoro_onnx import Kokoro
HOME = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'exports', 'animation', 'kokoro')
sys.stdout.reconfigure(encoding='utf8'); lines, folder = sys.argv[1:3]; name = sys.argv[3] if len(sys.argv) > 3 else 'af_heart'; speed = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
k = Kokoro(os.path.join(HOME, 'kokoro-v1.0.onnx'), os.path.join(HOME, 'voices-v1.0.bin')); language = 'en-gb' if name[0] == 'b' else 'en-us'; os.makedirs(folder, exist_ok=True)
for n, l in enumerate(json.load(open(lines, encoding='utf8')), 1):
    sounds = k.tokenizer.phonemize(l['text'], language)
    for word, right in l.get('say', {}).items():
        wrong = k.tokenizer.phonemize(word, language).strip()
        if wrong not in sounds: print(f'  {word}: {wrong} is not in the line')
        sounds = sounds.replace(wrong, right)
    x, rate = k.create(sounds, voice=name, speed=speed, lang=language, is_phonemes=True); x = np.clip(x, -1, 1)
    with wave.open(os.path.join(folder, f'{n:02}.wav'), 'wb') as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes((x * 32767).astype('<i2').tobytes())
    print(f'{n:2} {len(x) / rate:5.2f} s of {l["until"] - l["at"]:.2f}  {sounds}')
