"""Shorten extended quiet gaps and lift quiet generated mono PCM speech."""
import re
import wave
from pathlib import Path


def clean_generated_speech(path, text):
    import numpy as np

    with wave.open(str(path), 'rb') as source:
        params = source.getparams()
        if params.nchannels != 1 or params.sampwidth != 2:
            return
        samples = np.frombuffer(source.readframes(params.nframes), dtype='<i2')
    frame = max(1, params.framerate // 100)
    frame_count = len(samples) // frame
    if not frame_count:
        return
    frames = samples[:frame_count * frame].reshape(-1, frame).astype(float)
    rms = np.sqrt(np.mean(frames ** 2, axis=1))
    threshold = max(12, min(48, float(rms.max()) * 0.025))
    voiced = np.flatnonzero(rms > threshold)
    if not voiced.size:
        raise ValueError('Speech model returned no audible audio')

    first = max(0, (int(voiced[0]) - 10) * frame)
    last = min(len(samples), (int(voiced[-1]) + 17) * frame)
    # Preserve punctuation pauses, and avoid touching quiet speech inside short gaps.
    pauses = len(re.findall(r'[.!?…:;]', text.rstrip().rstrip('.!?…:;')))
    gaps = sorted(
        ((int(before), int(after)) for before, after in zip(voiced, voiced[1:])
         if after - before > 65),
        key=lambda gap: gap[1] - gap[0],
        reverse=True,
    )
    if pauses:
        gaps = gaps[:pauses]
    else:
        gaps = []
    clips = []
    # Blend only the low-energy samples on either side of a shortened pause.
    fade_length = min(frame, max(1, round(params.framerate * 0.006)))
    blend = np.linspace(0, 1, fade_length)
    cursor = first
    for before, after in sorted(gaps):
        left = (before + 24) * frame
        right = (after - 24) * frame
        clips.append(samples[cursor:left - fade_length])
        tail = samples[left - fade_length:left].astype(float)
        head = samples[right:right + fade_length].astype(float)
        clips.append(np.rint(tail * (1 - blend) + head * blend).astype("<i2"))
        cursor = right + fade_length
    clips.append(samples[cursor:last])
    cleaned = np.concatenate(clips)
    peak = float(np.max(np.abs(cleaned.astype(float))))
    if 0 < peak < 8192:
        gain = min(4.0, 8192 / peak)
        cleaned = np.rint(cleaned.astype(float) * gain).astype("<i2")
    elif first == 0 and last == len(samples) and not gaps:
        return
    output = Path(path).with_suffix('.clean.wav')
    with wave.open(str(output), 'wb') as target:
        target.setparams(params)
        target.writeframes(cleaned.tobytes())
    output.replace(path)
