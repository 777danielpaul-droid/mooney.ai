import { describe, expect, it } from "vitest";
import { staticValue } from "@mooney/types";
import { copyClipGroup, pasteClipGroup } from "../clipboard";
import { makeClip } from "./fixtures";

describe("copyClipGroup", () => {
  it("keeps the empty frames between clips as a relative offset", () => {
    const first = makeClip({ id: "a", startFrame: 10, durationFrames: 30, trackId: "v1" });
    const second = makeClip({ id: "b", startFrame: 70, durationFrames: 20, trackId: "v1" });

    const group = copyClipGroup([second, first])!;

    expect(group.spanFrames).toBe(80); // 10 → 90, gaps included
    expect(group.clips.map((item) => item.relativeStartFrame)).toEqual([0, 60]);
  });

  it("snapshots settings so later edits cannot change the clipboard", () => {
    const clip = makeClip({
      id: "a",
      effects: [
        { id: "fx", effectId: "core.blur.gaussian", enabled: true, params: { r: staticValue(4) } },
      ],
    });

    const group = copyClipGroup([clip])!;
    clip.effects.push({
      id: "fx2",
      effectId: "core.sepia",
      enabled: true,
      params: {},
    });

    expect(group.clips[0]!.template).not.toBe(clip);
    expect(group.clips[0]!.template.effects).toHaveLength(1);
  });
});

describe("pasteClipGroup", () => {
  const groupWithGap = () =>
    copyClipGroup([
      makeClip({ id: "a", startFrame: 10, durationFrames: 30, trackId: "v1" }),
      makeClip({ id: "b", startFrame: 70, durationFrames: 20, trackId: "v1" }),
    ])!;

  it("places the group at the target frame with its gap and fresh ids", () => {
    let nextId = 0;
    const pasted = pasteClipGroup(
      groupWithGap(),
      100,
      () => "v2",
      () => `new-${nextId++}`,
    )!;

    expect(pasted.clips.map((clip) => clip.startFrame)).toEqual([100, 160]);
    expect(pasted.clips.map((clip) => clip.id)).toEqual(["new-0", "new-1"]);
    expect(pasted.clips.map((clip) => clip.trackId)).toEqual(["v2", "v2"]);
    expect(pasted.clips.every((clip) => !clip.locked && clip.groupId === null)).toBe(true);
    // Later clips need room for the whole group, not just the clip durations.
    expect(pasted.insertedFramesByTrack.get("v2")).toBe(80);
  });

  it("carries animation keyframes across verbatim", () => {
    const animated = {
      type: "animated" as const,
      keyframes: [
        { frame: 10, value: 0, easing: { kind: "linear" as const } },
        { frame: 40, value: 1, easing: { kind: "linear" as const } },
      ],
    };
    const clip = makeClip({
      startFrame: 10,
      appearance: { ...makeClip().appearance, opacity: animated },
    });
    const pasted = pasteClipGroup(
      copyClipGroup([clip])!,
      200,
      () => "v1",
      () => "new",
    )!;

    expect(pasted.clips[0]!.appearance.opacity).toEqual(animated);
    expect(pasted.clips[0]!.appearance.opacity).not.toBe(animated);
  });

  it("returns nothing when every source track is dropped", () => {
    const pasted = pasteClipGroup(
      groupWithGap(),
      100,
      () => null,
      () => "new",
    );
    expect(pasted).toBeNull();
  });
});
