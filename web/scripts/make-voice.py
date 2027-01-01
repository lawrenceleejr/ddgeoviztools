#!/usr/bin/env python3
"""The spoken lines of the kiosk version, with the Kokoro voice engine: the invitations of vr/?kiosk,
and the whole of vr/?kiosk=ride. What the ride says is in src/vr/ride.json, and how long each line
takes is written there.

    pip install kokoro-onnx soundfile
    python make-voice.py model.onnx af_heart.bin ../public/vr/voice

The model and the voice are from huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX
(Apache 2.0). It needs ffmpeg."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

LINES = {  # as in src/vr/kiosk.js; spelled the way it is said
    'controllers': "Now it's your turn. Pick up the controllers to explore Maya yourself.",
    'pinch': "Now it's your turn. Look at a button, and pinch your fingers to press it.",
    'touch': "Now it's your turn. Touch the screen to explore Maya yourself.",
    'mouse': "Now it's your turn. Use the mouse to explore Maya yourself.",
}

RIDE = Path(__file__).parent / '../src/vr/ride.json'

model, voice, out = sys.argv[1:4]
ride = json.loads(RIDE.read_text())
lines = [(name, line, 0.92) for name, line in LINES.items()]
lines += [(f"ride-{r['id']}", r['text'].replace('MAIA', 'Maya'), 0.88) for r in ride]
with tempfile.TemporaryDirectory() as tmp:
    np.savez(f'{tmp}/voices.npz', voice=np.fromfile(voice, dtype=np.float32).reshape(-1, 1, 256))
    kokoro = Kokoro(model, f'{tmp}/voices.npz')

    def speak(s, speed):
        # Bose-on, not boss'n.
        sounds = kokoro.tokenizer.phonemize(s, 'en-us').replace('bˈɑːsən', 'bˈoʊzˌɑːn')
        return kokoro.create(sounds, voice='voice', speed=speed, lang='en-us', is_phonemes=True)

    for name, line, speed in lines:
        # A countdown is said word by word, so that there is time between them.
        said = [speak(s, speed) for s in (line.split() if name == 'ride-count' else [line])]
        rate = said[0][1]
        beat = lambda s: np.pad(s, (0, max(0, rate - len(s))))  # a second each
        sound = np.concatenate([*(beat(s) for s, _ in said[:-1]), said[-1][0]])
        sf.write(f'{tmp}/{name}.wav', sound / np.abs(sound).max() * 0.7, rate)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f'{tmp}/{name}.wav', '-af', 'adelay=120,apad=pad_dur=0.2',
                        '-c:a', 'libmp3lame', '-b:a', '64k', '-map_metadata', '-1', f'{out}/{name}.mp3'], check=True)
        for r in ride:
            if name == f"ride-{r['id']}":
                r['seconds'] = round(len(sound) / rate + 0.12, 2)
        print(f'{name}: {len(sound) / rate:.1f} s')
RIDE.write_text('[\n' + ',\n'.join('  ' + json.dumps(r).replace('{', '{ ').replace('}', ' }') for r in ride) + '\n]\n')
