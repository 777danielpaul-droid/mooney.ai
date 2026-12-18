"""Tests for the local music endpoint. Stdlib only: python3 -m unittest -v (from this folder)."""

import array
import base64
import io
import json
import threading
import time
import unittest
import urllib.error
import urllib.request
import wave
from http.server import ThreadingHTTPServer

import server


def make_wav(seconds: float, rate: int = 32000, channels: int = 1, width: int = 2) -> bytes:
    frames = int(seconds * rate)
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setnchannels(channels)
        wav.setsampwidth(width)
        wav.setframerate(rate)
        wav.writeframes(bytes(frames * channels * width))
    return out.getvalue()


def wav_info(data: bytes) -> tuple[float, int]:
    with wave.open(io.BytesIO(data), "rb") as wav:
        return wav.getnframes() / wav.getframerate(), wav.getframerate()


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


class DecodePromptAudio(unittest.TestCase):
    def test_mono_roundtrip(self) -> None:
        samples, rate = server.decode_prompt_audio(b64(make_wav(2, rate=16000)))
        self.assertEqual((len(samples), rate), (32000, 16000))

    def test_data_url_prefix_is_accepted(self) -> None:
        samples, _ = server.decode_prompt_audio("data:audio/wav;base64," + b64(make_wav(1)))
        self.assertEqual(len(samples), 32000)

    def test_stereo_is_mixed_down(self) -> None:
        samples, _ = server.decode_prompt_audio(b64(make_wav(1, channels=2)))
        self.assertEqual(len(samples), 32000)

    def test_rejects_garbage_and_non_16_bit(self) -> None:
        with self.assertRaises(ValueError):
            server.decode_prompt_audio(b64(b"not a wav"))
        with self.assertRaises(ValueError):
            server.decode_prompt_audio(b64(make_wav(1, width=1)))


class Helpers(unittest.TestCase):
    def test_model_id_gets_owner_prefix(self) -> None:
        self.assertEqual(server.normalize_model_id("musicgen-small"), "facebook/musicgen-small")
        self.assertEqual(server.normalize_model_id(" facebook/musicgen-medium "), "facebook/musicgen-medium")
        self.assertEqual(server.normalize_model_id("me/custom"), "me/custom")

    def test_context_is_dropped_when_model_returns_it(self) -> None:
        pcm = list(range(30))  # 10 context + 20 new
        self.assertEqual(server.new_audio_only(pcm, 10, 20), list(range(10, 30)))

    def test_nothing_is_dropped_when_model_returns_only_new_audio(self) -> None:
        pcm = list(range(20))
        self.assertEqual(server.new_audio_only(pcm, 10, 20), pcm)


class GenerateStub(unittest.TestCase):
    def setUp(self) -> None:
        server.STUB = True

    def test_plain_request_returns_requested_duration(self) -> None:
        seconds, _ = wav_info(server.generate({"prompt": "drums", "duration": 5}))
        self.assertAlmostEqual(seconds, 5, delta=0.1)

    def test_continuation_returns_only_new_audio_shortened_to_fit_the_window(self) -> None:
        body = {"prompt": "go on", "duration": 25, "audio_prompt": b64(make_wav(10))}
        seconds, _ = wav_info(server.generate(body))
        self.assertAlmostEqual(seconds, 20, delta=0.1)  # 30 s window - 10 s context

    def test_continuation_keeps_a_shorter_request(self) -> None:
        body = {"prompt": "go on", "duration": 8, "audio_prompt": b64(make_wav(10))}
        seconds, _ = wav_info(server.generate(body))
        self.assertAlmostEqual(seconds, 8, delta=0.1)

    def test_context_that_fills_the_window_is_rejected(self) -> None:
        body = {"prompt": "go on", "duration": 10, "audio_prompt": b64(make_wav(29.5))}
        with self.assertRaises(ValueError):
            server.generate(body)

    def test_prompt_is_required(self) -> None:
        with self.assertRaises(ValueError):
            server.generate({"prompt": "  "})


class Serialization(unittest.TestCase):
    def test_generations_never_overlap(self) -> None:
        server.STUB = True
        running = peak = 0
        guard = threading.Lock()
        original = server.synth_wav

        def slow(*args):
            nonlocal running, peak
            with guard:
                running += 1
                peak = max(peak, running)
            time.sleep(0.05)
            with guard:
                running -= 1
            return original(*args)

        server.synth_wav = slow
        try:
            threads = [threading.Thread(target=server.generate, args=({"prompt": "x", "duration": 1},)) for _ in range(5)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
        finally:
            server.synth_wav = original
        self.assertEqual(peak, 1)


class Http(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        server.STUB = True
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.httpd.shutdown()

    def post(self, body: dict | bytes):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        request = urllib.request.Request(self.base + "/generate", data=data, method="POST")
        return urllib.request.urlopen(request)

    def test_generate_returns_wav(self) -> None:
        with self.post({"prompt": "pad", "duration": 2}) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers["Content-Type"], "audio/wav")
            self.assertAlmostEqual(wav_info(response.read())[0], 2, delta=0.1)

    def test_bad_input_is_a_400_with_a_message(self) -> None:
        for body in ({"prompt": ""}, {"prompt": "x", "audio_prompt": "!!!"}, b"{not json"):
            with self.assertRaises(urllib.error.HTTPError) as caught:
                self.post(body)
            self.assertEqual(caught.exception.code, 400)
            self.assertIn("error", json.loads(caught.exception.read()))

    def test_health(self) -> None:
        with urllib.request.urlopen(self.base + "/health") as response:
            self.assertTrue(json.loads(response.read())["ok"])


if __name__ == "__main__":
    unittest.main()
