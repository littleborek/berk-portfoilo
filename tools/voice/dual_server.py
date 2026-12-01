#!/usr/bin/env python3
"""Private TR/EN model configuration for the loopback-only avatar studio."""
import argparse
import json
import os
import subprocess
import tempfile
import sys
import threading
from pathlib import Path
from local_server import make_server


class DualEngine:
    provider = 'local-voice'

    def __init__(self, config, *, chat_voice=False):
        self.config = config
        self.preview_only = not chat_voice
        self.greeting = {
            lang: sample['text']
            for lang, settings in config.items()
            if (sample := settings.get('sample')) and isinstance(sample.get('text'), str)
        } if chat_voice else {}
        self.lock = threading.Lock()
        self.model = None
        self.cache = {}

    def cached(self, text, lang):
        key = (lang, text)
        if key in self.cache:
            return self.cache[key]
        sample = self.config[lang].get('sample', {})
        if text == sample.get('text'):
            return Path(sample['path']).read_bytes()
        return None

    def generate(self, text, lang):
        key = (lang, text)
        cached = self.cached(text, lang)
        if cached is not None:
            return cached
        settings = self.config[lang]
        if lang == 'tr':
            with tempfile.TemporaryDirectory(prefix='berk-anka-') as tmp:
                output = Path(tmp) / 'voice.wav'
                settings_path = Path(tmp) / 'settings.json'
                settings_path.write_text(json.dumps(settings))
                result = subprocess.run(
                    [sys.executable, str(Path(__file__).with_name('anka_generate.py')),
                     '--settings', str(settings_path), '--text', text, '--output', str(output)],
                    env=os.environ.copy(), capture_output=True, timeout=150, check=False)
                if result.returncode or not output.is_file():
                    raise RuntimeError('Turkish synthesis failed')
                payload = output.read_bytes()
        else:
            with tempfile.TemporaryDirectory(prefix='berk-voice-') as tmp:
                output = Path(tmp) / 'voice.wav'
                env = {**os.environ, 'HF_HOME': settings['cache'], 'HF_HUB_OFFLINE': '1'}
                command = [settings['python'], str(Path(__file__).with_name('generate.py')),
                     '--reference', settings['reference'], '--text', text, '--lang', 'en',
                     '--output', str(output)]
                command.extend(['--rate', str(settings.get('rate', 1.0))])
                result = subprocess.run(command, env=env, capture_output=True, timeout=150,
                    check=False)
                if result.returncode or not output.is_file():
                    raise RuntimeError('English synthesis failed')
                payload = output.read_bytes()
        if len(self.cache) >= 32:
            self.cache.pop(next(iter(self.cache)))
        self.cache[key] = payload
        return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, required=True)
    parser.add_argument('--port', type=int, default=8791)
    parser.add_argument('--chat-voice', action='store_true', help='Enable the local model in the portfolio chat')
    args = parser.parse_args()
    public = Path(__file__).resolve().parents[2] / 'public'
    config = json.loads(args.config.read_text())
    for settings in config.values():
        for value in (settings['reference'], settings.get('sample', {}).get('path'), settings.get('name_clip')):
            if value and Path(value).resolve().is_relative_to(public.resolve()):
                parser.error('Voice recordings must stay outside public')
    os.environ['HF_HUB_OFFLINE'] = '1'
    os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
    os.environ['WANDB_MODE'] = 'disabled'
    server = make_server(public, None, args.port, engine=DualEngine(config, chat_voice=args.chat_voice))
    print(f'Local avatar studio: http://127.0.0.1:{args.port}/avatar/preview.html', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
