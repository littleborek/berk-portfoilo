"""Private sample playback must stay language-specific and avoid model startup."""
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

VOICE = Path(__file__).resolve().parents[1] / 'tools' / 'voice'
sys.path.insert(0, str(VOICE))
spec = importlib.util.spec_from_file_location('dual_server', VOICE / 'dual_server.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class DualVoiceTests(unittest.TestCase):
    def test_samples_are_language_specific_and_do_not_load_models(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = {}
            for lang in ('tr', 'en'):
                file = root / (lang + '.wav')
                file.write_bytes(lang.encode())
                config[lang] = {'sample': {'text': 'same', 'path': str(file)}}
            engine = module.DualEngine(config)
            self.assertEqual(engine.generate('same', 'tr'), b'tr')
            self.assertEqual(engine.generate('same', 'en'), b'en')
            self.assertIsNone(engine.model)

    def test_missing_sample_does_not_silently_use_another_voice(self):
        engine = module.DualEngine({'tr': {'sample': {'text': 'hello', 'path': '/missing/voice.wav'}}})
        with self.assertRaises(FileNotFoundError):
            engine.generate('hello', 'tr')


if __name__ == '__main__':
    unittest.main()
