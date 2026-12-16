/**
 * Web Audio adapter for the pure centre-vocal cancellation in render-engine.
 *
 * Both the realtime engine and the offline export mixer decode a source buffer
 * and then call this helper, so what the user hears while scrubbing is the
 * signal that ends up in the exported file. Processing happens once per buffer
 * (the playback engine caches the result), never per frame.
 */

import { removeCenterVocals } from "@mooney/render-engine";

/**
 * Returns a processed copy of `buffer` with centre-panned vocals removed.
 *
 * Mono buffers cannot be cancelled — there is no stereo difference to subtract
 * — so they are passed through unchanged instead of being silenced.
 */
export function withoutCenterVocals(context: BaseAudioContext, buffer: AudioBuffer): AudioBuffer {
  if (buffer.numberOfChannels < 2) return buffer;

  const channels: Float32Array[] = [];
  for (let index = 0; index < buffer.numberOfChannels; index += 1) {
    channels.push(buffer.getChannelData(index));
  }

  const processed = removeCenterVocals(channels);
  const output = context.createBuffer(processed.length, buffer.length, buffer.sampleRate);
  for (let index = 0; index < processed.length; index += 1) {
    // The DSP works on Float32Array<ArrayBufferLike>; copyToChannel wants a
    // plain ArrayBuffer-backed array, so materialise one here.
    output.copyToChannel(new Float32Array(processed[index]!), index);
  }
  return output;
}
