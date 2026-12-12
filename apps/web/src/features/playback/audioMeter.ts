/**
 * Live spectrum of whatever is currently sounding.
 *
 * The audio engine owns the `AudioContext`; the timeline owns the canvas. This
 * module is the narrow seam between them, so the timeline can draw the sound
 * without importing the engine, and the engine does not know it is being drawn.
 *
 * Module-level state is deliberate: there is exactly one audio output per tab,
 * and the value is purely visual — it never feeds back into the document.
 */

let analyser: AnalyserNode | null = null;
let bins: Uint8Array<ArrayBuffer> | null = null;
let smoothed: Float32Array | null = null;

/** Called by the engine when its context is created (or `null` when destroyed). */
export function attachAnalyser(node: AnalyserNode | null): void {
  analyser = node;
  bins = node ? new Uint8Array(node.frequencyBinCount) : null;
  smoothed = null;
}

/**
 * Reads the spectrum as `count` bands in 0..1, bass first.
 *
 * Bands are spaced logarithmically — hearing is logarithmic, and linear spacing
 * would spend nearly every bar on the treble where little of the energy is.
 * Each band rises instantly and falls gradually, which is what makes a meter
 * read as a meter instead of flickering.
 *
 * Returns `null` when nothing is attached, so the caller can draw the idle state.
 */
export function readBands(count: number): Float32Array | null {
  if (!analyser || !bins) return null;

  analyser.getByteFrequencyData(bins);

  if (!smoothed || smoothed.length !== count) smoothed = new Float32Array(count);

  const nyquist = analyser.context.sampleRate / 2;
  const hzPerBin = nyquist / bins.length;
  const lowHz = 50;
  const highHz = Math.min(14000, nyquist);

  for (let band = 0; band < count; band++) {
    const from = lowHz * Math.pow(highHz / lowHz, band / count);
    const to = lowHz * Math.pow(highHz / lowHz, (band + 1) / count);
    const first = Math.max(0, Math.floor(from / hzPerBin));
    const last = Math.min(bins.length - 1, Math.max(first, Math.ceil(to / hzPerBin)));

    let peak = 0;
    if (to - from < hzPerBin) {
      // Band narrower than one FFT bin (the low end of a dense visualizer):
      // interpolate between the neighbouring bins, or neighbouring bars would
      // all read the same bin and move in lock-step steps.
      const position = Math.sqrt(from * to) / hzPerBin;
      const lower = Math.min(bins.length - 1, Math.floor(position));
      const upper = Math.min(bins.length - 1, lower + 1);
      const fraction = position - lower;
      peak = (bins[lower] ?? 0) * (1 - fraction) + (bins[upper] ?? 0) * fraction;
    } else {
      for (let bin = first; bin <= last; bin++) peak = Math.max(peak, bins[bin] ?? 0);
    }

    // Gentle curve: quiet passages stay visible without loud ones pinning to the top.
    const level = Math.pow(peak / 255, 1.4);
    const previous = smoothed[band] ?? 0;
    smoothed[band] = level > previous ? level : previous * 0.86;
  }

  return smoothed;
}
