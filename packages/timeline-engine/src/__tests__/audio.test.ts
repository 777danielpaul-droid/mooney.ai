import { describe, expect, it } from "vitest";
import { staticValue } from "@mooney/types";
import { clipCarriesAudio, detachAudio, setClipMuted } from "../operations";
import { makeClip } from "./fixtures";

const imageClip = () => makeClip({ content: { kind: "image", mediaId: "media-2" } });

describe("clipCarriesAudio", () => {
  it("is true for video and audio clips only", () => {
    expect(clipCarriesAudio(makeClip())).toBe(true);
    expect(clipCarriesAudio(imageClip())).toBe(false);
  });
});

describe("setClipMuted", () => {
  it("mutes a video clip without touching anything else", () => {
    const clip = makeClip();
    const muted = setClipMuted(clip, true);

    expect(muted?.content).toMatchObject({ kind: "video", muted: true });
    expect(muted?.startFrame).toBe(clip.startFrame);
    expect(clip.content).toMatchObject({ muted: false });
  });

  it("returns null when nothing would change", () => {
    const clip = makeClip();
    expect(setClipMuted(clip, false)).toBeNull();
  });

  it("returns null for clips without audio", () => {
    expect(setClipMuted(imageClip(), true)).toBeNull();
  });
});

describe("detachAudio", () => {
  it("mutes the video and creates a matching audio clip", () => {
    const clip = makeClip({
      startFrame: 40,
      durationFrames: 90,
      content: {
        kind: "video",
        mediaId: "media-1",
        sourceInFrame: 12,
        speed: 2,
        volume: staticValue(0.5),
        muted: false,
      },
    });

    const result = detachAudio(clip, "audio-1", "track-a");

    expect(result?.video.content).toMatchObject({ kind: "video", muted: true });
    expect(result?.audio).toMatchObject({
      id: "audio-1",
      trackId: "track-a",
      startFrame: 40,
      durationFrames: 90,
      content: {
        kind: "audio",
        mediaId: "media-1",
        sourceInFrame: 12,
        speed: 2,
        muted: false,
      },
    });
  });

  it("does not mutate its input", () => {
    const clip = makeClip();
    detachAudio(clip, "audio-1", "track-a");
    expect(clip.content).toMatchObject({ muted: false });
  });

  it("refuses an already-muted or non-video clip", () => {
    expect(detachAudio(imageClip(), "a", "t")).toBeNull();
    const muted = setClipMuted(makeClip(), true)!;
    expect(detachAudio(muted, "a", "t")).toBeNull();
  });
});
