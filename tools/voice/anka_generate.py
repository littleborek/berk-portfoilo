#!/usr/bin/env python3
"""One isolated, offline Anka request; private config is never served."""
import argparse
import json
import os
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--settings', required=True, type=Path)
parser.add_argument('--text', required=True)
parser.add_argument('--output', required=True, type=Path)
args = parser.parse_args()
os.environ['HF_HUB_OFFLINE'] = '1'
os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
os.environ['WANDB_MODE'] = 'disabled'
from anka import AnkaTTS
from speech_cleanup import clean_generated_speech
settings = json.loads(args.settings.read_text())
tts = AnkaTTS.from_pretrained(settings['model_directory'], device='mps')
audio = tts.synthesize(args.text, ref_audio=settings['reference'],
                       ref_text=settings['transcript'], speed=settings.get("speed", 0.85), seed=42)
tts.save_wav(audio, str(args.output))

clean_generated_speech(args.output, args.text)
