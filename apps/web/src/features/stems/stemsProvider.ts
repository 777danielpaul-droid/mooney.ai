"use client";

/**
 * Main-thread half of on-device stem separation.
 *
 * Decodes/resamples media to the shape the ONNX graph expects (44.1 kHz stereo)
 * and hands the PCM to a worker so a 166 MB model and several minutes of audio
 * never block the UI. The worker returns two WAV blobs; importing them as
 * ordinary media assets is the caller's job.
 */

const SAMPLE_RATE = 44_100;

export interface StemProgress {
  phase: "model" | "separate";
  fraction: number;
}

export interface StemSeparation {
  instrumental: Blob;
  vocals: Blob;
}

type WorkerOutbound =
  | { type: "model"; id: number; fraction: number }
  | { type: "inference"; id: number; fraction: number }
  | { type: "done"; id: number; instrumental: ArrayBuffer; vocals: ArrayBuffer }
  | { type: "error"; id: number; message: string };

interface PendingJob {
  resolve: (result: StemSeparation) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: StemProgress) => void;
}

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, PendingJob>();

export function isStemSeparationAvailable(): boolean {
  return typeof Worker !== "undefined" && typeof OfflineAudioContext !== "undefined";
}

/** Terminates a running separation (e.g. when the user navigates away). */
export function cancelStemSeparation(): void {
  for (const job of pending.values())
    job.reject(new DOMException("Separation cancelled", "AbortError"));
  pending.clear();
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./stems.worker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", (event: MessageEvent<WorkerOutbound>) => {
      const message = event.data;
      const job = pending.get(message.id);
      if (!job) return;

      if (message.type === "model" || message.type === "inference") {
        job.onProgress?.({
          phase: message.type === "model" ? "model" : "separate",
          fraction: message.fraction,
        });
        return;
      }

      pending.delete(message.id);
      if (message.type === "error") {
        job.reject(new Error(message.message));
        return;
      }
      job.resolve({
        instrumental: new Blob([message.instrumental], { type: "audio/wav" }),
        vocals: new Blob([message.vocals], { type: "audio/wav" }),
      });
    });
    worker.addEventListener("error", (event) => {
      for (const job of pending.values())
        job.reject(new Error(event.message || "Separation failed."));
      pending.clear();
      worker?.terminate();
      worker = null;
    });
  }
  return worker;
}

/** Separates one media blob into an instrumental and a vocal stem. */
export function separateStems(
  media: Blob,
  strength: number,
  onProgress?: (progress: StemProgress) => void,
): Promise<StemSeparation> {
  if (!isStemSeparationAvailable()) {
    return Promise.reject(new Error("Stem separation is not supported in this browser."));
  }

  const id = nextId++;
  return decodeStereo44k(media).then(
    (channels) =>
      new Promise<StemSeparation>((resolve, reject) => {
        pending.set(id, { resolve, reject, onProgress });
        getWorker().postMessage(
          { type: "separate", id, channels, strength },
          channels.map((channel) => channel.buffer as ArrayBuffer),
        );
      }),
  );
}

/** Decodes any media blob to two 44.1 kHz Float32 tracks, like Demucs expects. */
async function decodeStereo44k(media: Blob): Promise<Float32Array[]> {
  const AudioCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  const bytes = await media.arrayBuffer();
  const decodeContext = new AudioCtor();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeContext.decodeAudioData(bytes);
  } finally {
    void decodeContext.close();
  }

  const offline = new OfflineAudioContext(
    2,
    Math.ceil(decoded.duration * SAMPLE_RATE),
    SAMPLE_RATE,
  );
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();

  const left = rendered.getChannelData(0).slice();
  const right = (rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left).slice();
  return [left, right];
}
