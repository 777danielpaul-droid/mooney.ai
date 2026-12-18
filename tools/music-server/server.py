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
   "style": "...", "duration": 15, "seconds": 15,
   "audio_prompt": "<base64 or data: URL of a 16-bit PCM WAV>"}   # optional

With `audio_prompt` the model continues that audio. The response contains only
the NEW audio, never the context, so the browser can place it right behind the
clip it came from. Context plus new audio must fit MusicGen's 30 s window; the
new part is shortened to fit.

One generation runs at a time (a lock), so two requests can never load two
models into a 16 GB machine. The model is unloaded after --idle-unload seconds
without a request.
"""

from __future__ import annotations

import argparse
import array
import base64
import binascii
import gc
import io
import json
import math
import os
import sys
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

# Operations MPS does not implement fall back to the CPU instead of crashing.
# Must be set before torch is imported (which happens lazily below).
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
}

MAX_TOTAL_SECONDS = 30  # MusicGen's window: audio context + new audio
TOKENS_PER_SECOND = 50  # MusicGen's frame rate

_model = None
_processor = None
_model_id_loaded = None
_device = "cpu"
_lock = threading.Lock()  # one generation (or unload) at a time
_unload_timer: threading.Timer | None = None


def synth_wav(prompt: str, mode: str, duration: float) -> bytes:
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


def normalize_model_id(model_id: str) -> str:
    """The UI offers short names like "musicgen-small"; Hugging Face needs the owner prefix."""
    model_id = model_id.strip()
    return model_id if "/" in model_id else f"facebook/{model_id}"


def decode_prompt_audio(value: str) -> tuple[array.array, int]:
    """Decodes a base64 (or data: URL) 16-bit PCM WAV to mono int16 samples and their rate."""
    payload = value.split(",", 1)[1] if value.startswith("data:") else value
    try:
        with wave.open(io.BytesIO(base64.b64decode(payload)), "rb") as wav:
            if wav.getsampwidth() != 2:
                raise ValueError("audio_prompt must be a 16-bit PCM WAV")
            channels, rate = wav.getnchannels(), wav.getframerate()
            samples = array.array("h")
            samples.frombytes(wav.readframes(wav.getnframes()))
    except (wave.Error, EOFError, binascii.Error) as error:
        raise ValueError(f"audio_prompt is not a valid WAV: {error}") from error
    if sys.byteorder == "big":
        samples.byteswap()
    if channels > 1:
        samples = array.array(
            "h",
            (sum(samples[i : i + channels]) // channels for i in range(0, len(samples), channels)),
        )
    if len(samples) == 0:
        raise ValueError("audio_prompt is empty")
    return samples, rate


def new_audio_only(pcm, context_samples: int, new_samples: int):
    """Drops the context from MusicGen's output.

    MusicGen returns context + continuation. The decision is made by length, so
    it also holds if a transformers version ever returns only the new audio.
    """
    with_context = context_samples + new_samples
    if abs(len(pcm) - with_context) < abs(len(pcm) - new_samples):
        return pcm[context_samples:]
    return pcm


def pick_device(torch) -> str:
    if DEVICE != "auto":
        return DEVICE
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def unload_model() -> None:
    """Frees the model's memory. Callers hold _lock."""
    global _model, _processor, _model_id_loaded
    if _model is None:
        return
    _model = _processor = _model_id_loaded = None
    gc.collect()
    try:
        import torch

        if torch.backends.mps.is_available():
            torch.mps.empty_cache()
        elif torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:  # noqa: BLE001 - freeing memory is best effort
        pass
    sys.stderr.write("model unloaded\n")


def unload_if_idle() -> None:
    if _lock.acquire(blocking=False):  # a running generation reschedules the timer itself
        try:
            unload_model()
        finally:
            _lock.release()


def schedule_unload() -> None:
    global _unload_timer
    if _unload_timer is not None:
        _unload_timer.cancel()
    if IDLE_UNLOAD_SECONDS <= 0:
        return
    _unload_timer = threading.Timer(IDLE_UNLOAD_SECONDS, unload_if_idle)
    _unload_timer.daemon = True
    _unload_timer.start()


def musicgen_wav(prompt: str, model_id: str, duration: float, context=None) -> bytes:
    """Runs MusicGen locally. Imports are lazy so --stub needs no dependencies.

    `context` is (int16 samples, sample rate) of audio to continue, or None.
    """
    global _model, _processor, _model_id_loaded, _device
    try:
        import numpy as np
        import torch
        from transformers import AutoProcessor, MusicgenForConditionalGeneration
    except ImportError as error:
        raise RuntimeError(
            f"Real generation needs: pip install -r tools/music-server/requirements.txt ({error})"
        ) from error

    model_id = normalize_model_id(model_id)
    if _model is None or _model_id_loaded != model_id:
        unload_model()  # never hold two models at once
        _device = pick_device(torch)
        _processor = AutoProcessor.from_pretrained(model_id)
        _model = MusicgenForConditionalGeneration.from_pretrained(model_id).to(_device)
        _model.eval()
        _model_id_loaded = model_id

    sample_rate = int(_model.config.audio_encoder.sampling_rate)
    request = {"text": [prompt], "padding": True, "return_tensors": "pt"}
    context_samples = 0
    if context is not None:
        raw, rate = context
        samples = np.asarray(raw, dtype=np.float32) / 32768.0
        if rate != sample_rate:
            target = max(1, round(len(samples) * sample_rate / rate))
            samples = np.interp(
                np.linspace(0, len(samples) - 1, target), np.arange(len(samples)), samples
            ).astype(np.float32)
        samples = samples[-int((MAX_TOTAL_SECONDS - 1) * sample_rate) :]
        context_samples = len(samples)
        duration = min(duration, MAX_TOTAL_SECONDS - context_samples / sample_rate)
        request.update(audio=samples, sampling_rate=sample_rate)

    inputs = _processor(**request).to(_device)
    with torch.no_grad():
        audio = _model.generate(**inputs, max_new_tokens=int(duration * TOKENS_PER_SECOND))
    pcm = audio[0, 0].detach().float().cpu().numpy()
    if context_samples:
        returned = len(pcm)
        pcm = new_audio_only(pcm, context_samples, int(duration * sample_rate))
        sys.stderr.write(
            f"continuation: model returned {returned / sample_rate:.1f}s, "
            f"context {context_samples / sample_rate:.1f}s, kept {len(pcm) / sample_rate:.1f}s\n"
        )
    pcm = (pcm * 32767).clip(-32768, 32767).astype("<i2")

    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(pcm.tobytes())
    schedule_unload()
    return out.getvalue()


def generate(body: dict) -> bytes:
    """Validates a request and returns WAV bytes. Raises ValueError for bad input."""
    prompt = str(body.get("prompt") or body.get("inputs") or "").strip()
    if not prompt:
        raise ValueError("prompt is required")
    mode = str(body.get("mode") or "beat")
    duration = max(1, min(int(body.get("duration") or body.get("seconds") or 15), MAX_TOTAL_SECONDS))
    model_id = str(body.get("model") or MODEL_ID)

    context = decode_prompt_audio(body["audio_prompt"]) if body.get("audio_prompt") else None
    if context is not None:
        # Same rule as the real path, so the stub behaves like the model.
        duration = min(duration, MAX_TOTAL_SECONDS - len(context[0]) / context[1])
        if duration < 1:
            raise ValueError("the audio context leaves no room for new audio (max 30 s in total)")

    with _lock:  # one generation at a time
        if STUB:
            return synth_wav(prompt, mode, duration)
        return musicgen_wav(prompt, model_id, duration, context)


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

    def _error(self, status: int, message: str) -> None:
        self._send(status, json.dumps({"error": message}).encode(), "application/json")

    def do_OPTIONS(self) -> None:
        self._send(204, b"", "text/plain")

    def do_GET(self) -> None:
        if urlparse(self.path).path == "/health":
            info = {"ok": True, "stub": STUB, "model": MODEL_ID, "loaded": _model_id_loaded, "device": _device}
            self._send(200, json.dumps(info).encode(), "application/json")
        else:
            self._error(404, "not found")

    def do_POST(self) -> None:
        if urlparse(self.path).path != "/generate":
            self._error(404, "not found")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length) or b"{}")
            self._send(200, generate(body), "audio/wav")
        except ValueError as error:  # bad input, including malformed JSON
            self._error(400, str(error))
        except Exception as error:  # noqa: BLE001 - surfaced to the browser
            self._error(500, str(error))


STUB = False
MODEL_ID = "facebook/musicgen-small"
DEVICE = "auto"
IDLE_UNLOAD_SECONDS = 300


def main() -> None:
    global STUB, MODEL_ID, DEVICE, IDLE_UNLOAD_SECONDS
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    parser.add_argument("--port", type=int, default=5000)
    parser.add_argument("--model", default=MODEL_ID)
    parser.add_argument("--device", default=DEVICE, help="auto (cuda, then mps, then cpu), or cpu / mps / cuda")
    parser.add_argument("--idle-unload", type=int, default=IDLE_UNLOAD_SECONDS, metavar="SECONDS",
                        help="free the model after this many idle seconds (0 = keep it loaded)")
    parser.add_argument("--stub", action="store_true", help="No model: return a test tone")
    args = parser.parse_args()
    STUB, MODEL_ID, DEVICE, IDLE_UNLOAD_SECONDS = args.stub, args.model, args.device, args.idle_unload

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Music endpoint on http://localhost:{args.port}/generate (stub={STUB})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()
