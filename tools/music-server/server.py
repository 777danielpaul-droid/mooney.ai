#!/usr/bin/env python3
"""Local music endpoint for Mooney AI Studios' AI Music panel.

Zero-dependency test mode (--stub) returns a short synthesized WAV so the whole
browser pipeline can be verified without downloading a model. Without --stub it
runs facebook/musicgen-small locally via transformers/torch.

Endpoints:
  POST /generate  -> audio/wav
  GET  /health    -> {"ok": true, ...}
  OPTIONS *       -> CORS preflight

Request body (Generic JSON format in the UI):
  {"model": "musicgen-small", "prompt": "...", "mode": "song|beat|sfx",
   "style": "...", "duration": 15, "seconds": 15}
"""

from __future__ import annotations

import argparse
import array
import io
import json
import math
import sys
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse


CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
}

_model = None
_processor = None
_model_id_loaded = None


def synth_wav(prompt: str, mode: str, duration: int) -> bytes:
    """Deterministic placeholder audio: a soft chord plus a pulse for beats."""
    sample_rate = 22050
    frames = array.array("h")
    base = {"song": 220.0, "beat": 110.0, "sfx": 660.0}.get(mode, 220.0)
    shift = (sum(ord(char) for char in prompt) % 7) * 8.0
    base += shift
    for index in range(int(sample_rate * duration)):
        t = index / sample_rate
        envelope = min(1.0, t * 4.0) * min(1.0, (duration - t) * 2.0)
        sample = math.sin(2 * math.pi * base * t) * 0.35
        sample += math.sin(2 * math.pi * base * 1.5 * t) * 0.18
        sample += math.sin(2 * math.pi * base * 2.0 * t) * 0.10
        if mode == "beat":
            beat_phase = t % 0.5
            sample += math.sin(2 * math.pi * 55 * beat_phase) * math.exp(-beat_phase * 22) * 0.45
        elif mode == "sfx":
            sample *= math.exp(-t * 1.5) + 0.05
        frames.append(int(max(-1.0, min(1.0, sample * envelope * 0.6)) * 32767))

    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(frames.tobytes())
    return out.getvalue()


def musicgen_wav(prompt: str, model_id: str, duration: int) -> bytes:
    """Runs MusicGen locally. Imports are lazy so --stub needs no dependencies."""
    global _model, _processor, _model_id_loaded
    try:
        import torch
        from transformers import AutoProcessor, MusicgenForConditionalGeneration
    except ImportError as error:
        raise RuntimeError(
            f"Real generation needs: pip install -r tools/music-server/requirements.txt ({error})"
        ) from error

    if _model is None or _model_id_loaded != model_id:
        _processor = AutoProcessor.from_pretrained(model_id)
        _model = MusicgenForConditionalGeneration.from_pretrained(model_id)
        _model.eval()
        _model_id_loaded = model_id

    inputs = _processor(text=[prompt], padding=True, return_tensors="pt")
    with torch.no_grad():
        audio = _model.generate(**inputs, max_new_tokens=int(duration * 50))
    pcm = audio[0, 0].detach().cpu().numpy()
    pcm = (pcm * 32767).clip(-32768, 32767).astype("<i2")

    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(int(_model.generation_config.sample_rate))
        wav.writeframes(pcm.tobytes())
    return out.getvalue()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _send(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        for key, value in CORS_HEADERS.items():
            self.send_header(key, value)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self._send(204, b"", "text/plain")

    def do_GET(self) -> None:
        if urlparse(self.path).path == "/health":
            self._send(
                200,
                json.dumps({"ok": True, "stub": STUB, "model": MODEL_ID}).encode(),
                "application/json",
            )
        else:
            self._send(404, b'{"error":"not found"}', "application/json")

    def do_POST(self) -> None:
        if urlparse(self.path).path != "/generate":
            self._send(404, b'{"error":"not found"}', "application/json")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length) or b"{}")
            prompt = str(body.get("prompt") or body.get("inputs") or "").strip()
            if not prompt:
                self._send(400, b'{"error":"prompt is required"}', "application/json")
                return
            mode = str(body.get("mode") or "beat")
            duration = max(1, min(int(body.get("duration") or body.get("seconds") or 15), 30))
            model_id = str(body.get("model") or MODEL_ID)
            audio = (
                synth_wav(prompt, mode, duration)
                if STUB
                else musicgen_wav(prompt, model_id, duration)
            )
            self._send(200, audio, "audio/wav")
        except Exception as error:  # noqa: BLE001 - surfaced to the browser
            message = json.dumps({"error": str(error)}).encode()
            self._send(500, message, "application/json")


STUB = False
MODEL_ID = "facebook/musicgen-small"


def main() -> None:
    global STUB, MODEL_ID
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5000)
    parser.add_argument("--model", default=MODEL_ID)
    parser.add_argument("--stub", action="store_true", help="No model: return a test tone")
    args = parser.parse_args()
    STUB = args.stub
    MODEL_ID = args.model

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Music endpoint on http://localhost:{args.port}/generate (stub={STUB})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()
