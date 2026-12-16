/**
 * Copying a group of clips as one unit.
 *
 * A paste is only faithful if the *space between clips* survives: two shots on
 * a track with thirty empty frames between them must come back with those
 * thirty frames, not butted together. Positions are therefore stored relative
 * to the group's first frame, and the group's full span (gaps included) is what
 * ripples later clips out of the way on paste.
 *
 * Everything else rides along automatically because a clip is deep-cloned:
 * effects, masks, colour grade, transition and every animation keyframe.
 */

import type { Clip, Frame, FrameDuration, Id } from "@mooney/types";
import { duplicateClip } from "./operations";

export interface CopiedClip {
  /** Snapshot taken at copy time — later edits must not change the clipboard. */
  template: Clip;
  /** Frames from the group's first clip to this clip's start. Gaps included. */
  relativeStartFrame: Frame;
}

export interface ClipGroupClipboard {
  clips: CopiedClip[];
  /** First start frame to last end frame, including empty space between clips. */
  spanFrames: FrameDuration;
}

/** Snapshots the given clips, preserving their timing relative to each other. */
export function copyClipGroup(clips: readonly Clip[]): ClipGroupClipboard | null {
  if (clips.length === 0) return null;

  const sorted = [...clips].sort(
    (a, b) => a.startFrame - b.startFrame || a.trackId.localeCompare(b.trackId),
  );
  const firstFrame = sorted[0]!.startFrame;
  let lastEnd = firstFrame;

  const copied = sorted.map((clip): CopiedClip => {
    lastEnd = Math.max(lastEnd, clip.startFrame + clip.durationFrames);
    return {
      template: structuredClone(clip),
      relativeStartFrame: clip.startFrame - firstFrame,
    };
  });

  return { clips: copied, spanFrames: lastEnd - firstFrame };
}

/** Result of a paste: the new clips and how far each target track must ripple. */
export interface PastedClipGroup {
  clips: Clip[];
  /** Frames of room to insert at the paste point, per target track. */
  insertedFramesByTrack: Map<Id, FrameDuration>;
}

/**
 * Materialises a copied group at `atFrame`.
 *
 * `assignTrack` maps each source track id to a target track id; returning null
 * drops that clip. `newId` supplies a fresh id per pasted clip, so a group can
 * be pasted any number of times without id collisions.
 */
export function pasteClipGroup(
  group: ClipGroupClipboard,
  atFrame: Frame,
  assignTrack: (sourceTrackId: Id) => Id | null,
  newId: () => Id,
): PastedClipGroup | null {
  const clips: Clip[] = [];

  for (const item of group.clips) {
    const trackId = assignTrack(item.template.trackId);
    if (!trackId) continue;

    const copy = duplicateClip(item.template, newId(), atFrame + item.relativeStartFrame);
    clips.push({ ...copy, trackId });
  }

  if (clips.length === 0) return null;

  // Each track only needs room for the clips actually landing on it. The
  // relative offsets already hold the internal gaps; rippling by the whole
  // group's span would add empty frames to tracks with a single short clip.
  const insertedFramesByTrack = new Map<Id, FrameDuration>();
  for (const clip of clips) {
    const through = clip.startFrame - atFrame + clip.durationFrames;
    insertedFramesByTrack.set(
      clip.trackId,
      Math.max(insertedFramesByTrack.get(clip.trackId) ?? 0, through),
    );
  }

  return { clips, insertedFramesByTrack };
}
