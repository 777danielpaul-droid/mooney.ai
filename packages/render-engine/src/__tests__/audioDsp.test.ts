import { describe, expect, it } from "vitest";
import { blendChannels, removeCenterVocals } from "../audioDsp";

describe("removeCenterVocals", () => {
  it("cancels a centred signal while keeping side content", () => {
    // Centre vocal (0.2) plus a guitar panned to the left (0.4).
    const left = Float32Array.from([0.6, -0.2, 0.5]);
    const right = Float32Array.from([0.2, -0.2, 0.5]);

    const [outLeft, outRight] = removeCenterVocals([left, right]);

    // Float32 rounding: 0.6 - 0.2 is not bit-identical to a literal 0.2.
    expect(outLeft![0]).toBeCloseTo(0.2, 6);
    expect(outLeft![1]).toBeCloseTo(0, 6);
    expect(outLeft![2]).toBeCloseTo(0, 6);
    expect(outRight![0]).toBeCloseTo(-0.2, 6);
    expect(outRight![1]).toBeCloseTo(0, 6);
    expect(outRight![2]).toBeCloseTo(0, 6);
  });

  it("keeps panned content on the correct side", () => {
    const [left, right] = removeCenterVocals([
      Float32Array.from([1, 0]),
      Float32Array.from([0, 1]),
    ]);

    expect(left).toEqual(Float32Array.from([0.5, -0.5]));
    expect(right).toEqual(Float32Array.from([-0.5, 0.5]));
  });

  it("does not mutate its input and copies extra channels through", () => {
    const left = Float32Array.from([1]);
    const right = Float32Array.from([1]);
    const surround = Float32Array.from([0.7]);

    const result = removeCenterVocals([left, right, surround]);

    expect(Array.from(left)).toEqual([1]);
    expect(Array.from(right)).toEqual([1]);
    expect(result).toHaveLength(3);
    expect(result[2]).toEqual(Float32Array.from([0.7]));
    expect(result[2]).not.toBe(surround);
  });

  it("leaves mono audio untouched", () => {
    const mono = Float32Array.from([0.3, -0.5]);
    const result = removeCenterVocals([mono]);

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual(Float32Array.from([0.3, -0.5]));
    expect(result[0]).not.toBe(mono);
  });
});

describe("blendChannels", () => {
  const original = [Float32Array.from([1, -1])];
  const processed = [Float32Array.from([0, 0])];

  it("crossfades between the original and the processed signal", () => {
    expect(blendChannels(original, processed, 1)[0]).toEqual(Float32Array.from([0, 0]));
    expect(blendChannels(original, processed, 0)[0]).toEqual(Float32Array.from([1, -1]));
    expect(blendChannels(original, processed, 0.5)[0]).toEqual(Float32Array.from([0.5, -0.5]));
  });

  it("clamps strength into range and does not mutate its inputs", () => {
    expect(blendChannels(original, processed, 2)[0]).toEqual(Float32Array.from([0, 0]));
    expect(blendChannels(original, processed, -1)[0]).toEqual(Float32Array.from([1, -1]));
    expect(Array.from(original[0]!)).toEqual([1, -1]);
  });
});
