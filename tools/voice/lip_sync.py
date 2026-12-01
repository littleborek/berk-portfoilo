"""Offline phonetic mouth cues stored in a private WAV metadata chunk."""
import json
import os
import struct
import subprocess
import tempfile
from functools import lru_cache
from pathlib import Path

SHAPES = {'A': 'mbp', 'B': 'small', 'C': 'ei', 'D': 'wide',
          'E': 'ou', 'F': 'ou', 'G': 'fv', 'H': 'small', 'X': 'rest'}


@lru_cache(maxsize=16)
def annotate(audio, binary, lang="tr", text=""):
    if audio[:4] != b'RIFF' or audio[8:12] != b'WAVE':
        raise ValueError('PCM WAV required')
    with tempfile.TemporaryDirectory(prefix='berk-lipsync-') as tmp:
        source = Path(tmp) / 'speech.wav'
        source.write_bytes(audio)
        dialog = Path(tmp) / 'dialog.txt'
        dialog.write_text(text, encoding='utf-8')
        command = [binary, '-r', 'pocketSphinx' if lang == 'en' else 'phonetic',
                   '-f', 'json', '--extendedShapes', 'GHX', '--threads', '2']
        if lang == 'en' and text:
            command.extend(['--dialogFile', str(dialog)])
        command.append(str(source))
        result = subprocess.run(command,
                                capture_output=True, timeout=30, check=True)
        data = json.loads(result.stdout)
    cues = [{'start': c['start'], 'end': c['end'], 'mouth': SHAPES[c['value']]}
            for c in data['mouthCues']]
    payload = json.dumps(cues, separators=(',', ':')).encode('ascii')
    chunk = b'bcue' + struct.pack('<I', len(payload)) + payload
    if len(payload) % 2:
        chunk += b'\0'
    output = bytearray(audio + chunk)
    struct.pack_into('<I', output, 4, len(output) - 8)
    return bytes(output)


def with_lip_sync(audio, lang="tr", text=""):
    binary = os.environ.get('BERK_RHUBARB_BIN')
    return annotate(audio, binary, lang, text) if binary else audio
