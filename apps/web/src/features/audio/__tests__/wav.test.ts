import { describe, expect, it } from "vitest";
import { encodeWav } from "../wav";

describe("encodeWav", () => {
  it("writes a valid 16-bit mono PCM header", async () => {
    const view = new DataView(await encodeWav(new Float32Array(100), 32_000).arrayBuffer());
    const text = (offset: number) =>
      String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));
    expect([text(0), text(8), text(12), text(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(32_000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(200); // 100 samples x 2 bytes
    expect(view.byteLength).toBe(244);
  });

  it("converts and clamps samples (halves round toward +infinity, one LSB either way)", async () => {
    const view = new DataView(
      await encodeWav(new Float32Array([0, 0.5, -0.5, 2, -2]), 8_000).arrayBuffer(),
    );
    const sample = (index: number) => view.getInt16(44 + index * 2, true);
    expect([sample(0), sample(1), sample(2), sample(3), sample(4)]).toEqual([
      0, 16384, -16383, 32767, -32767,
    ]);
  });
});
