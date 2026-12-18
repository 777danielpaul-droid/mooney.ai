"use client";

/**
 * Decodes any media blob (an audio file, or a video file's audio track) to a
 * single mono Float32 PCM track at `sampleRate`.
 *
 * Decodes at the source rate first, then renders through an offline context
 * fixed at the target rate, which resamples and downmixes in one step.
 */
export async function decodeToMonoPcm(media: Blob, sampleRate: number): Promise<Float32Array> {
  const AudioCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  const arrayBuffer = await media.arrayBuffer();
  const decodeCtx = new AudioCtor();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeCtx.decodeAudioData(arrayBuffer);
  } finally {
    void decodeCtx.close();
  }

  const offline = new OfflineAudioContext(
    1,
    Math.max(1, Math.ceil(decoded.duration * sampleRate)),
    sampleRate,
  );
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();

  // Copy out so the buffer is transferable to a worker.
  return rendered.getChannelData(0).slice();
}
