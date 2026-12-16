/**
 * Small, DOM-free audio DSP shared by preview and export.
 *
 * Centre-channel cancellation ("karaoke mode") subtracts the stereo channels:
 * a sound that is equally present in both — typically the lead vocal — cancels
 * out, while sounds panned to either side survive. It is no substitute for a
 * model-based stem split, but it is instant, fully local, and often enough to
 * make a singalong bed. Mono material has no stereo difference to exploit and
 * is returned unchanged.
 */

/**
 * Returns processed channel data with centre-panned content removed.
 *
 * Inputs are never mutated. Output channels are new arrays; any channels beyond
 * the first two are copied through untouched. Halving keeps the result inside
 * the normal audio range when the two channels happen to be anti-phase.
 */
export function removeCenterVocals(channels: readonly Float32Array[]): Float32Array[] {
  if (channels.length < 2) return channels.map((channel) => channel.slice());

  const left = channels[0]!;
  const right = channels[1]!;
  const length = Math.min(left.length, right.length);
  const withoutLeft = new Float32Array(length);
  const withoutRight = new Float32Array(length);

  for (let index = 0; index < length; index += 1) {
    const l = left[index]!;
    const r = right[index]!;
    const difference = (l - r) * 0.5;
    withoutLeft[index] = difference;
    withoutRight[index] = -difference;
  }

  return [withoutLeft, withoutRight, ...channels.slice(2).map((channel) => channel.slice())];
}

/**
 * Crossfades the original mix with a processed version.
 *
 * A strength of 1 is the fully processed signal; 0 is untouched audio. Values
 * in between tame separation artefacts by keeping some of the original — the
 * useful range for a stem split is usually 0.7–1.
 */
export function blendChannels(
  original: readonly Float32Array[],
  processed: readonly Float32Array[],
  strength: number,
): Float32Array[] {
  const amount = Math.min(1, Math.max(0, strength));
  return original.map((channel, index) => {
    const target = processed[index] ?? channel;
    const output = new Float32Array(channel.length);
    for (let sample = 0; sample < channel.length; sample += 1) {
      output[sample] = channel[sample]! * (1 - amount) + target[sample]! * amount;
    }
    return output;
  });
}
