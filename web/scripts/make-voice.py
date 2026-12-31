#!/usr/bin/env python3
"""The spoken invitations of the exhibit version (vr/?kiosk), with the Kokoro voice engine.

    pip install kokoro-onnx soundfile
    python make-voice.py model.onnx af_heart.bin ../public/vr/voice

The model and the voice are from huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX
(Apache 2.0). It needs ffmpeg."""
import subprocess
import sys
import tempfile

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

LINES = {  # as in src/vr/kiosk.js; spelled the way it is said
    'controllers': "Now it's your turn. Pick up the controllers to explore Maya yourself.",
    'pinch': "Now it's your turn. Look at a button, and pinch your fingers to press it.",
    'touch': "Now it's your turn. Touch the screen to explore Maya yourself.",
    'mouse': "Now it's your turn. Use the mouse to explore Maya yourself.",
}

model, voice, out = sys.argv[1:4]
with tempfile.TemporaryDirectory() as tmp:
    np.savez(f'{tmp}/voices.npz', voice=np.fromfile(voice, dtype=np.float32).reshape(-1, 1, 256))
    kokoro = Kokoro(model, f'{tmp}/voices.npz')
    for name, line in LINES.items():
        sound, rate = kokoro.create(line, voice='voice', speed=0.92, lang='en-us')
        sf.write(f'{tmp}/{name}.wav', sound / np.abs(sound).max() * 0.7, rate)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f'{tmp}/{name}.wav', '-af', 'adelay=120,apad=pad_dur=0.2',
                        '-c:a', 'libmp3lame', '-b:a', '96k', '-map_metadata', '-1', f'{out}/{name}.mp3'], check=True)
        print(f'{name}: {len(sound) / rate:.1f} s')
