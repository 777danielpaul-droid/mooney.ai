import { framesToSeconds } from "@mooney/timeline-engine";
import type { Clip, Id } from "@mooney/types";
import type { Placement } from "@/features/generate/generationStore";

/**
 * Continuing a clip: the tail of an audio clip goes to the model as context and
 * the model's new audio is placed right behind the clip on the same track.
 *
 * MusicGen sees at most ~30 s in total, so context plus new audio must fit.
 */

export const CONTEXT_SECONDS = 10;
export const MAX_TOTAL_SECONDS = 30;
export const MIN_CONTEXT_SECONDS = 1;
/** MusicGen's native rate; sending it directly saves the server a resample. */
export const CONTEXT_SAMPLE_RATE = 32_000;

/** The slice of an audio asset that is sent as context. */
export interface ContinuationSource {
  assetId: Id;
  startSeconds: number;
  endSeconds: number;
}

export interface ContinuationPlan {
  source: ContinuationSource;
  placement: Placement;
}

/** Either a plan, or the reason this clip cannot be continued. */
export type ContinuationResult = { plan: ContinuationPlan } | { reason: string };

/** Snapshots the clip's tail and the spot right behind it, so later edits don't move a queued job. */
export function planContinuation(clip: Clip | undefined, frameRate: number): ContinuationResult {
  if (!clip) return { reason: "Select the audio clip you want to continue." };
  const content = clip.content;
  if (content.kind !== "audio") return { reason: "Only audio clips can be continued." };
  if (content.speed !== 1) return { reason: "Set the clip's speed to 1× to continue it." };

  const inSeconds = framesToSeconds(content.sourceInFrame, frameRate);
  const endSeconds = framesToSeconds(content.sourceInFrame + clip.durationFrames, frameRate);
  const startSeconds = Math.max(inSeconds, endSeconds - CONTEXT_SECONDS);
  if (endSeconds - startSeconds < MIN_CONTEXT_SECONDS) {
    return { reason: "The clip is shorter than 1 s, so there is nothing to continue from." };
  }

  return {
    plan: {
      source: { assetId: content.mediaId, startSeconds, endSeconds },
      placement: { frame: clip.startFrame + clip.durationFrames, trackId: clip.trackId },
    },
  };
}

/** How long the new audio may be once the context is subtracted from the model's window. */
export function maxNewSeconds(source: ContinuationSource): number {
  return Math.max(1, Math.floor(MAX_TOTAL_SECONDS - (source.endSeconds - source.startSeconds)));
}
