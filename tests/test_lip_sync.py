import io
import json
import struct
import subprocess
import unittest
import wave
from unittest.mock import patch
from tools.voice.lip_sync import annotate


class LipSyncTests(unittest.TestCase):
    def setUp(self):
        annotate.cache_clear()
        out = io.BytesIO()
        with wave.open(out, 'wb') as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000)
            w.writeframes(b'\0\0' * 2400)
        self.audio = out.getvalue()

    def test_preserves_pcm_and_embeds_timed_mouth_shapes(self):
        data = {'mouthCues': [{'start': 0, 'end': .04, 'value': 'A'},
                              {'start': .04, 'end': .1, 'value': 'X'}]}
        result = subprocess.CompletedProcess([], 0, json.dumps(data).encode())
        with patch('tools.voice.lip_sync.subprocess.run', return_value=result) as run:
            output = annotate(self.audio, '/local/rhubarb')
            self.assertEqual(annotate(self.audio, '/local/rhubarb'), output)
            self.assertEqual(run.call_count, 1)
        self.assertEqual(output[8:len(self.audio)], self.audio[8:])
        self.assertEqual(struct.unpack_from('<I', output, 4)[0], len(output) - 8)
        with wave.open(io.BytesIO(output)) as w:
            self.assertEqual(w.readframes(2400), b'\0\0' * 2400)
        offset = len(self.audio)
        self.assertEqual(output[offset:offset + 4], b'bcue')
        size = struct.unpack_from('<I', output, offset + 4)[0]
        cues = json.loads(output[offset + 8:offset + 8 + size])
        self.assertEqual([c['mouth'] for c in cues], ['mbp', 'rest'])

    def test_english_uses_word_recognition_and_dialog(self):
        result = subprocess.CompletedProcess([], 0, b'{"mouthCues": []}')
        with patch('tools.voice.lip_sync.subprocess.run', return_value=result) as run:
            annotate(self.audio, '/local/rhubarb', 'en', 'Hello Berk')
            command = run.call_args.args[0]
            self.assertIn('pocketSphinx', command)
            self.assertIn('--dialogFile', command)

    def test_analysis_failure_is_not_silently_replaced_with_random_motion(self):
        with patch('tools.voice.lip_sync.subprocess.run', side_effect=subprocess.TimeoutExpired('rhubarb', 30)):
            with self.assertRaises(subprocess.TimeoutExpired):
                annotate(self.audio, '/local/rhubarb')
