"""Local English speed adjustment and explicit Turkish Berk audio replacement."""
import re
import subprocess
import tempfile
import wave
from pathlib import Path


def replace_name(audio_path, name_clip, words, text):
    import numpy as np
    expected = len(re.findall(r'(?<!\w)Berk(?!\w)', text, re.IGNORECASE))
    if not expected:
        return
    names = [word for word in words if word['word'].strip(' .,!?;:').lower()
             in ('berk', 'berg', 'berck', 'burke', 'berc')]
    if len(names) != expected:
        raise ValueError('Could not reliably locate the name in synthesized audio')
    def read(path):
        with wave.open(str(path)) as wav:
            if wav.getnchannels() != 1 or wav.getsampwidth() != 2:
                raise ValueError('Mono PCM16 required')
            return np.frombuffer(wav.readframes(wav.getnframes()), dtype='<i2').astype(float), wav.getframerate()
    audio, sr = read(audio_path)
    clip, clip_sr = read(name_clip)
    if clip_sr != sr:
        raise ValueError('Reference sample rate mismatch')
    for word in reversed(names):
        start, end = int(word['start'] * sr), int(word['end'] * sr)
        if not 0 <= start < end <= len(audio):
            raise ValueError('Invalid name alignment')
        level = np.sqrt(np.mean(audio[start:end] ** 2))
        replacement = clip.copy()
        reference_level = max(1, np.sqrt(np.mean(replacement ** 2)))
        replacement *= min(2.0, max(0.5, level / reference_level))
        fade = min(int(.008 * sr), len(replacement) // 4, start, len(audio) - end)
        if fade:
            ramp = np.linspace(0, 1, fade)
            left = audio[start - fade:start] * (1 - ramp) + replacement[:fade] * ramp
            right = replacement[-fade:] * (1 - ramp) + audio[end:end + fade] * ramp
            audio = np.concatenate((audio[:start - fade], left, replacement[fade:-fade], right, audio[end + fade:]))
        else:
            audio = np.concatenate((audio[:start], replacement, audio[end:]))
    with wave.open(str(audio_path), 'wb') as wav:
        wav.setnchannels(1); wav.setsampwidth(2); wav.setframerate(sr)
        wav.writeframes(np.clip(audio, -32767, 32767).astype('<i2').tobytes())


def refine(audio_path, text, name_clip=None, rate=1.12):
    if name_clip and re.search(r'(?<!\w)Berk(?!\w)', text, re.IGNORECASE):
        from mlx_audio.stt.utils import load_model
        model = load_model('mlx-community/whisper-small-asr-fp16')
        result = model.generate(str(audio_path), language='en', word_timestamps=True, temperature=0.0)
        words = [w for segment in result.segments for w in segment.get('words', [])]
        replace_name(audio_path, name_clip, words, text)
    if rate != 1:
        with tempfile.TemporaryDirectory(prefix='berk-speed-') as tmp:
            output = Path(tmp) / 'voice.wav'
            subprocess.run(['swift', str(Path(__file__).with_name('time_stretch.swift')),
                            str(audio_path), str(output), str(rate)],
                           capture_output=True, timeout=30, check=True)
            Path(audio_path).write_bytes(output.read_bytes())
