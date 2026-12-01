#!/usr/bin/env python3
"""Generate a private local voice sample without starting a server."""
import argparse
import json
import os
import time
import wave
from pathlib import Path
from local_server import VoiceEngine, MAX_TEXT, MODEL
from speech_cleanup import clean_generated_speech

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--reference", required=True, type=Path)
parser.add_argument("--text", required=True)
parser.add_argument("--lang", choices=("tr", "en"), default="tr")
parser.add_argument("--output", required=True, type=Path)
parser.add_argument("--name-clip", type=Path)
parser.add_argument("--rate", type=float, default=1.0)
parser.add_argument("--exaggeration", type=float, default=0.1)
args = parser.parse_args()
if not 0 <= args.exaggeration <= 1:
    parser.error("Exaggeration must be between 0 and 1")
if not args.reference.is_file() or not 0 < len(args.text.strip()) <= MAX_TEXT:
    parser.error("Existing reference WAV and 1–240 characters required")
if args.output.exists():
    parser.error("Output exists; choose another filename")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
started = time.monotonic()
data = VoiceEngine(args.reference, exaggeration=args.exaggeration).generate(args.text.strip(), args.lang)
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_bytes(data)
if args.lang == "en" and (args.name_clip or args.rate != 1):
    from english_audio import refine
    refine(args.output, args.text.strip(), args.name_clip, args.rate)
clean_generated_speech(args.output, args.text)
with wave.open(str(args.output)) as wav:
    duration = wav.getnframes() / wav.getframerate()
report = {"model": MODEL, "text": args.text.strip(), "lang": args.lang,
          "seconds": round(duration, 3), "elapsed_seconds": round(time.monotonic() - started, 2)}
args.output.with_suffix(".json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
print(json.dumps(report, ensure_ascii=False, indent=2))
