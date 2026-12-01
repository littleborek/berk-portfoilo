"""Request-boundary checks with a fake engine; never loads a voice model."""
import http.client
import io
import json
import tempfile
import threading
import unittest
import wave
from pathlib import Path
from tools.voice.local_server import make_server


class FakeEngine:
    def __init__(self):
        self.model = None
        self.lock = threading.Lock()
        self.calls = []

    def generate(self, text, lang):
        self.calls.append((text, lang))
        out = io.BytesIO()
        with wave.open(out, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(24000)
            wav.writeframes(b"\x00\x00" * 24)
        return out.getvalue()


class VoiceServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.public = Path(self.temp.name) / "public"
        self.public.mkdir()
        (Path(self.temp.name) / "private.wav").write_bytes(b"private-reference")
        self.engine = FakeEngine()
        self.server = make_server(self.public, "private.wav", 0, engine=self.engine)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.origin = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def request(self, method="POST", route="/api/voice", payload=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        request_headers = {"Content-Type": "application/json", "Origin": self.origin}
        if headers:
            request_headers.update(headers)
        connection.request(method, route, json.dumps(payload).encode() if payload is not None else None, request_headers)
        result = connection.getresponse()
        status, body, content_type = result.status, result.read(), result.getheader("Content-Type")
        connection.close()
        return status, body, content_type

    def test_valid_request_returns_wav_without_exposing_reference(self):
        status, body, kind = self.request(payload={"text": "Merhaba", "lang": "tr"})
        self.assertEqual((status, kind), (200, "audio/wav"))
        self.assertTrue(body.startswith(b"RIFF"))
        self.assertEqual(self.engine.calls, [("Merhaba", "tr")])
        self.assertNotIn(b"private-reference", body)

    def test_origin_and_host_are_required(self):
        for headers in ({"Origin": "https://evil.example"}, {"Origin": "null"}, {"Host": "evil.example"}):
            self.assertEqual(self.request(payload={"text": "Merhaba", "lang": "tr"}, headers=headers)[0], 403)
        self.assertEqual(self.engine.calls, [])

    def test_invalid_text_and_language_never_reach_model(self):
        for payload in ({"text": "x" * 241, "lang": "tr"}, {"text": "", "lang": "tr"},
                        {"text": 4, "lang": "tr"}, {"text": "hello", "lang": "de"}, []):
            self.assertEqual(self.request(payload=payload)[0], 400)
        self.assertEqual(self.engine.calls, [])

    def test_busy_model_is_not_invoked_concurrently(self):
        self.engine.lock.acquire()
        try:
            self.assertEqual(self.request(payload={"text": "Merhaba", "lang": "tr"})[0], 429)
        finally:
            self.engine.lock.release()
        self.assertEqual(self.engine.calls, [])

    def test_ready_audio_plays_while_generation_is_busy(self):
        ready = self.engine.generate("ready", "tr")
        self.engine.calls.clear()
        self.engine.cached = lambda text, lang: ready if text == "ready" else None
        self.engine.lock.acquire()
        try:
            status, body, _ = self.request(payload={"text": "ready", "lang": "tr"})
            self.assertEqual((status, body), (200, ready))
            self.assertEqual(self.request(payload={"text": "new", "lang": "tr"})[0], 429)
        finally:
            self.engine.lock.release()
        self.assertEqual(self.engine.calls, [])

    def test_config_and_static_path_cannot_leak_reference(self):
        status, body, _ = self.request("GET", "/api/voice/config")
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(body)["enabled"])
        self.assertNotIn(b"private.wav", body)
        status, body, _ = self.request("GET", "/../private.wav")
        self.assertEqual(status, 404)
        self.assertNotIn(b"private-reference", body)


if __name__ == "__main__":
    unittest.main()
