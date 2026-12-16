/**
 * On-device vocal separation with HT-Demucs (ONNX).
 *
 * The model is downloaded once from Hugging Face and cached by the browser; the
 * audio itself never leaves the device. Inputs are 44.1 kHz stereo PCM, sent
 * from the main thread, and the worker returns two 16-bit WAVs: the instrumental
 * (drums + bass + other, optionally blended with the original) and the isolated
 * vocals.
 */

import * as ort from "onnxruntime-web";
import { encodeWav } from "@mooney/media-engine";
import { blendChannels } from "@mooney/render-engine";

const MODEL_URL =
  "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx";
const ORT_VERSION = "1.26.0-dev.20260416-b7804b056c";
const SAMPLE_RATE = 44_100;
const SEGMENT = 343_980; // 7.8 s at 44.1 kHz, fixed by the exported graph
const OVERLAP = Math.floor(SEGMENT / 4);
const STRIDE = SEGMENT - OVERLAP;
const CHANNELS = 2;
const STEM_COUNT = 4; // output order: drums, bass, other, vocals
const VOCALS_ROW = 3;

ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
// Multithreaded WASM needs SharedArrayBuffer / cross-origin isolation, which a
// static export does not have. Single thread is slower but always works.
ort.env.wasm.numThreads = 1;

type Inbound = {
  type: "separate";
  id: number;
  channels: Float32Array[];
  /** 1 = pure separated stems, 0 = untouched original. */
  strength: number;
};
type Outbound =
  | { type: "model"; id: number; fraction: number }
  | { type: "inference"; id: number; fraction: number }
  | { type: "done"; id: number; instrumental: ArrayBuffer; vocals: ArrayBuffer }
  | { type: "error"; id: number; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Inbound>) => void) | null;
  postMessage: (message: Outbound, transfer?: Transferable[]) => void;
};

let session: ort.InferenceSession | null = null;

/** Downloads the model with progress, then caches an ORT session forever. */
async function loadSession(id: number): Promise<ort.InferenceSession> {
  if (session) return session;

  const response = await fetch(MODEL_URL);
  if (!response.ok) throw new Error(`Model download failed (HTTP ${response.status}).`);

  const total = Number(response.headers.get("content-length") ?? 0);
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      if (total > 0) {
        scope.postMessage({ type: "model", id, fraction: received / total });
      }
    }
  } else {
    const bytes = new Uint8Array(await response.arrayBuffer());
    chunks.push(bytes);
    received = bytes.byteLength;
  }

  const model = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    model.set(chunk, offset);
    offset += chunk.byteLength;
  }
  // Release the streamed pieces before ORT copies the model: holding both the
  // chunk list and the joined buffer is enough to fail on small-device memory.
  chunks.length = 0;

  // WebGPU is much faster when available, but some browsers advertise it and
  // then fail to allocate a session. Fall back to WASM explicitly so a failed
  // GPU attempt never blocks separation altogether.
  const attempts: ort.InferenceSession.SessionOptions["executionProviders"][] = [["wasm"]];
  if (typeof navigator !== "undefined" && "gpu" in navigator) {
    attempts.unshift(["webgpu", "wasm"]);
  }

  let lastError: unknown = null;
  for (const executionProviders of attempts) {
    try {
      // Hand ORT the ArrayBuffer rather than a view: a 166 MB Uint8Array copy
      // into the WASM heap is what triggers bad_alloc on tighter browsers.
      session = await ort.InferenceSession.create(model.buffer as ArrayBuffer, {
        executionProviders,
        graphOptimizationLevel: "disabled",
      });
      return session;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("The separation model could not load.");
}

/** Fades the seam of each chunk so overlap-add has no hard edges. */
function transitionWindow(): Float32Array {
  const window = new Float32Array(SEGMENT).fill(1);
  for (let index = 0; index < OVERLAP; index += 1) {
    const value = index / OVERLAP;
    window[index] = value;
    window[SEGMENT - 1 - index] = value;
  }
  return window;
}

async function separate(
  channels: Float32Array[],
  strength: number,
  id: number,
  model: ort.InferenceSession,
): Promise<{ instrumental: Float32Array[]; vocals: Float32Array[] }> {
  const length = channels[0]?.length ?? 0;
  const chunkCount = Math.max(1, Math.ceil(length / STRIDE));
  const window = transitionWindow();
  const accumulated = Array.from({ length: STEM_COUNT }, () => [
    new Float32Array(length),
    new Float32Array(length),
  ]);
  const weights = new Float32Array(length);
  const chunk = new Float32Array(CHANNELS * SEGMENT);

  for (let index = 0; index < chunkCount; index += 1) {
    const start = index * STRIDE;
    const end = Math.min(start + SEGMENT, length);
    chunk.fill(0);
    for (let channel = 0; channel < CHANNELS; channel += 1) {
      chunk.set(
        (channels[channel] ?? channels[0] ?? new Float32Array(0)).subarray(start, end),
        channel * SEGMENT,
      );
    }

    const result = await model.run({
      mix: new ort.Tensor("float32", chunk, [1, CHANNELS, SEGMENT]),
    });
    const output = Object.values(result).find((tensor) => tensor.dims.length === 4);
    if (!output) throw new Error("The model returned no stems.");
    const data = output.data as Float32Array;

    for (let stem = 0; stem < STEM_COUNT; stem += 1) {
      for (let channel = 0; channel < CHANNELS; channel += 1) {
        const row = stem * CHANNELS * SEGMENT + channel * SEGMENT;
        const target = accumulated[stem]![channel]!;
        for (let sample = 0; sample < end - start; sample += 1) {
          target[start + sample] += data[row + sample]! * window[sample]!;
        }
      }
    }
    for (let sample = 0; sample < end - start; sample += 1) {
      weights[start + sample] += window[sample]!;
    }

    scope.postMessage({ type: "inference", id, fraction: (index + 1) / chunkCount });
  }

  // Normalise the overlap-add and split the four stems.
  const stems = accumulated.map((pair) =>
    pair.map((channel) => {
      const result = new Float32Array(length);
      for (let sample = 0; sample < length; sample += 1) {
        result[sample] = channel[sample]! / Math.max(weights[sample]!, 1e-8);
      }
      return result;
    }),
  );
  const vocals = stems[VOCALS_ROW]!;
  // Summing the model's own non-vocal stems reconstructs the accompaniment
  // more faithfully than subtracting an imperfect vocal estimate from the mix.
  const accompaniment = [0, 1, 2].map((stem) => stems[stem]!);
  const pureInstrumental = [0, 1].map((channel) => {
    const result = new Float32Array(length);
    for (let sample = 0; sample < length; sample += 1) {
      for (const stem of accompaniment) result[sample] += stem[channel]![sample]!;
    }
    return result;
  });
  const instrumental = blendChannels(channels, pureInstrumental, strength);

  return { instrumental, vocals };
}

scope.onmessage = async (event) => {
  const { id, channels, strength } = event.data;
  try {
    const model = await loadSession(id);
    const stems = await separate(channels, strength, id, model);
    const instrumental = encodeWav(stems.instrumental, SAMPLE_RATE);
    const vocals = encodeWav(stems.vocals, SAMPLE_RATE);
    scope.postMessage({ type: "done", id, instrumental, vocals }, [instrumental, vocals]);
  } catch (error) {
    scope.postMessage({
      type: "error",
      id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
