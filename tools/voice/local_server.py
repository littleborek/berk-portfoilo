#!/usr/bin/env python3
"""Loopback-only portfolio preview + local voice synthesis. Never serves reference audio."""
import argparse
import io
import json
import os
import threading
import wave
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
try:
    from .lip_sync import with_lip_sync
    from .pronunciation import synthesis_text
except ImportError:
    from lip_sync import with_lip_sync
    from pronunciation import synthesis_text

MODEL = "mlx-community/chatterbox-multilingual-v3"
MAX_TEXT = 240


class VoiceEngine:
    def __init__(self, reference, *, exaggeration=0.1):
        self.reference = Path(reference)
        self.exaggeration = exaggeration
        self.model = None
        self.conditionals = None
        self.lock = threading.Lock()

    def generate(self, text, lang):
        # Imports and model allocation happen only after explicit synthesis request.
        import mlx.core as mx
        import numpy as np
        from mlx_audio.tts.models.chatterbox import Model

        if self.model is None:
            print("Loading local voice model (first request)...", flush=True)
            self.model = Model.from_pretrained(MODEL)
            self.conditionals = self.model.prepare_conditionals(
                str(self.reference), ref_sr=24000, exaggeration=self.exaggeration
            )
        mx.random.seed(42)
        for result in self.model.generate(
            text=synthesis_text(text, lang), lang_code=lang, conds=self.conditionals,
            exaggeration=self.exaggeration, cfg_weight=0.5, temperature=0.65,
            max_new_tokens=500, verbose=False
        ):
            mx.eval(result.audio)
            audio = np.array(result.audio, dtype=np.float32).reshape(-1)
            if not len(audio) or not np.isfinite(audio).all():
                raise RuntimeError("Invalid waveform")
            peak = float(np.max(np.abs(audio)))
            if peak > 0.98:
                audio *= 0.98 / peak
            payload = io.BytesIO()
            with wave.open(payload, "wb") as out:
                out.setnchannels(1)
                out.setsampwidth(2)
                out.setframerate(result.sample_rate)
                out.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
            return payload.getvalue()
        raise RuntimeError("No audio generated")


def make_server(public, reference, port=8791, engine=None):
    engine = engine or VoiceEngine(reference)

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(public), **kwargs)

        def log_message(self, fmt, *args):
            # Do not log visitor texts, audio or reference paths.
            if self.path.startswith("/api/voice"):
                return
            super().log_message(fmt, *args)

        def valid_host(self):
            return self.headers.get("Host") in {
                f"localhost:{self.server.server_port}",
                f"127.0.0.1:{self.server.server_port}"
            }

        def send_payload(self, status, payload, content_type="application/json"):
            body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass  # Visitor cancelled; generation is bounded and has already completed.

        def do_GET(self):
            if not self.valid_host():
                self.send_payload(403, {"error": "Invalid host"})
                return
            route = urlsplit(self.path).path
            if route == "/api/voice/config":
                self.send_payload(200, {
                    "enabled": True, "provider": getattr(engine, "provider", "chatterbox-local"),
                    "previewOnly": getattr(engine, "preview_only", True),
                    "greeting": getattr(engine, "greeting", {}),
                    "endpoint": "/api/voice", "maxCharacters": MAX_TEXT
                })
            elif route == "/api/voice/health":
                self.send_payload(200, {"ready": engine.model is not None, "local": True})
            elif route.startswith("/api/"):
                self.send_payload(404, {"error": "This preview only provides the local voice API"})
            else:
                super().do_GET()

        def do_OPTIONS(self):
            # No cross-origin callers, including other localhost applications.
            self.send_payload(403, {"error": "Cross-origin voice requests are disabled"})

        def do_POST(self):
            if not self.valid_host():
                self.send_payload(403, {"error": "Invalid host"})
                return
            expected_origin = f"http://{self.headers.get('Host')}"
            if self.headers.get("Origin") != expected_origin:
                self.send_payload(403, {"error": "Same-origin request required"})
                return
            if urlsplit(self.path).path != "/api/voice":
                self.send_payload(404, {"error": "Unknown local endpoint"})
                return
            if self.headers.get("Content-Type", "").split(";")[0].strip() != "application/json":
                self.send_payload(415, {"error": "JSON required"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 4096:
                    self.send_payload(413, {"error": "Invalid request size"})
                    return
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    raise ValueError("Object required")
                text, lang = body.get("text"), body.get("lang")
                if not isinstance(text, str) or not 0 < len(text.strip()) <= MAX_TEXT or lang not in ("tr", "en"):
                    raise ValueError("Use 1–240 characters and tr/en language")
            except (ValueError, TypeError, UnicodeError):
                self.send_payload(400, {"error": "Invalid text or language"})
                return
            # Ready audio must remain playable while a different text is synthesizing.
            try:
                cached = engine.cached(text.strip(), lang) if hasattr(engine, 'cached') else None
                if cached is not None:
                    self.send_payload(200, with_lip_sync(cached, lang, text.strip()), "audio/wav")
                    return
            except Exception:
                self.send_payload(503, {"error": "Local audio analysis failed"})
                return
            if not engine.lock.acquire(blocking=False):
                self.send_payload(429, {"error": "Local model is busy; try again shortly"})
                return
            try:
                audio = engine.generate(text.strip(), lang)
                audio = with_lip_sync(audio, lang, text.strip())
                self.send_payload(200, audio, "audio/wav")
            except Exception as error:
                print(f"Local voice failed: {type(error).__name__}", flush=True)
                self.send_payload(503, {"error": "Local synthesis failed"})
            finally:
                engine.lock.release()

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference", default=os.environ.get("BERK_VOICE_REFERENCE"))
    parser.add_argument("--port", type=int, default=8791)
    parser.add_argument("--public", type=Path, default=Path(__file__).resolve().parents[2] / "public")
    args = parser.parse_args()
    if not args.reference or not Path(args.reference).is_file():
        parser.error("Provide an existing private WAV with --reference or BERK_VOICE_REFERENCE")
    if Path(args.reference).resolve().is_relative_to(args.public.resolve()):
        parser.error("Reference audio must stay outside the public directory")
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    server = make_server(args.public.resolve(), args.reference, args.port)
    print(f"Local voice preview: http://127.0.0.1:{server.server_port}/avatar/preview.html", flush=True)
    print("Loopback only; reference audio stays outside the public directory.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
