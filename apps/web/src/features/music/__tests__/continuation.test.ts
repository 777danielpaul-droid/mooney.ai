import { describe, expect, it } from "vitest";
import type { Clip } from "@mooney/types";
import { maxNewSeconds, planContinuation } from "../continuation";

const FPS = 30;

function audioClip(overrides: Partial<Clip> = {}, content: Record<string, unknown> = {}): Clip {
  return {
    id: "clip-1",
    name: "Intro",
    trackId: "track-1",
    startFrame: 90,
    durationFrames: 30 * 20, // 20 s
    content: { kind: "audio", mediaId: "media-1", sourceInFrame: 0, speed: 1, ...content },
    ...overrides,
  } as unknown as Clip;
}

describe("planContinuation", () => {
  it("takes the last 10 s of a long clip and places the result right behind it", () => {
    const result = planContinuation(audioClip(), FPS);
    if (!("plan" in result)) throw new Error(result.reason);
    expect(result.plan.source).toEqual({ assetId: "media-1", startSeconds: 10, endSeconds: 20 });
    expect(result.plan.placement).toEqual({ frame: 90 + 600, trackId: "track-1" });
  });

  it("respects the trim: the window comes from the part of the source the clip actually plays", () => {
    // Plays source seconds 5..25 of the file.
    const result = planContinuation(audioClip({}, { sourceInFrame: 5 * FPS }), FPS);
    if (!("plan" in result)) throw new Error(result.reason);
    expect(result.plan.source.startSeconds).toBe(15);
    expect(result.plan.source.endSeconds).toBe(25);
  });

  it("uses the whole clip when it is shorter than the context length", () => {
    const result = planContinuation(
      audioClip({ durationFrames: 4 * FPS }, { sourceInFrame: FPS }),
      FPS,
    );
    if (!("plan" in result)) throw new Error(result.reason);
    expect(result.plan.source.startSeconds).toBe(1);
    expect(result.plan.source.endSeconds).toBe(5);
  });

  it("explains why a clip cannot be continued", () => {
    expect(planContinuation(undefined, FPS)).toHaveProperty("reason");
    expect(planContinuation(audioClip({}, { kind: "video" }), FPS)).toEqual({
      reason: "Only audio clips can be continued.",
    });
    expect(planContinuation(audioClip({}, { speed: 2 }), FPS)).toHaveProperty("reason");
    expect(planContinuation(audioClip({ durationFrames: 10 }), FPS)).toHaveProperty("reason");
  });
});

describe("maxNewSeconds", () => {
  it("leaves the rest of MusicGen's 30 s window for new audio", () => {
    expect(maxNewSeconds({ assetId: "a", startSeconds: 10, endSeconds: 20 })).toBe(20);
    expect(maxNewSeconds({ assetId: "a", startSeconds: 0, endSeconds: 4.5 })).toBe(25);
  });

  it("never returns less than 1 s", () => {
    expect(maxNewSeconds({ assetId: "a", startSeconds: 0, endSeconds: 29.9 })).toBe(1);
  });
});
