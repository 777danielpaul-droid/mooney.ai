/**
 * Bridge from the live preview to features that need a still of the current
 * frame (currently the AI Video panel).
 *
 * Kept as a tiny registry instead of React context so the panel can grab a frame
 * without forcing the preview stage and its WebGL renderer to re-render.
 */

type FrameCapture = () => string | null;

let capture: FrameCapture | null = null;

export function registerPreviewCapture(next: FrameCapture | null): void {
  capture = next;
}

/** Returns a PNG data URL of the last rendered preview frame, or null if unavailable. */
export function capturePreviewFrame(): string | null {
  return capture?.() ?? null;
}
