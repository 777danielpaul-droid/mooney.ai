/**
 * Minimal PCM WAV encoder for generated audio (e.g. separated stems).
 *
 * Kept here rather than in the UI so the byte layout is testable without a
 * browser. 16-bit PCM is universally decodable by decodeAudioData and by the
 * browser's own media probing, so a generated stem becomes an ordinary asset
 * with no special playback path.
 */

/** Interleaved stereo 16-bit PCM WAV from planar float channels. */
export function encodeWav(channels: readonly Float32Array[], sampleRate: number): ArrayBuffer {
  const channelCount = Math.min(2, Math.max(1, channels.length));
  const frames = channels[0]?.length ?? 0;
  const blockAlign = channelCount * 2;
  const buffer = new ArrayBuffer(44 + frames * blockAlign);
  const view = new DataView(buffer);

  const ascii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };

  ascii(0, "RIFF");
  view.setUint32(4, 36 + frames * blockAlign, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, frames * blockAlign, true);

  let offset = 44;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      const value = Math.max(-1, Math.min(1, channels[channel]![frame] ?? 0));
      view.setInt16(offset, Math.round(value < 0 ? value * 0x8000 : value * 0x7fff), true);
      offset += 2;
    }
  }

  return buffer;
}
