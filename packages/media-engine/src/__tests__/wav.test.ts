import { describe, expect, it } from "vitest";
import { encodeWav } from "../wav";

describe("encodeWav", () => {
  it("writes a valid stereo 16-bit PCM header and interleaved samples", () => {
    const buffer = encodeWav([Float32Array.from([1, -1]), Float32Array.from([0, 0.5])], 44100);
    const view = new DataView(buffer);
    const ascii = (offset: number, length: number) =>
      String.fromCharCode(...new Uint8Array(buffer, offset, length));

    expect(ascii(0, 4)).toBe("RIFF");
    expect(ascii(8, 4)).toBe("WAVE");
    expect(ascii(12, 4)).toBe("fmt ");
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(8);
    expect(buffer.byteLength).toBe(52);

    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(0);
    expect(view.getInt16(48, true)).toBe(-32768);
    expect(view.getInt16(50, true)).toBe(Math.round(0.5 * 32767));
  });

  it("clamps out-of-range samples", () => {
    const buffer = encodeWav([Float32Array.from([2, -2])], 8000);
    const view = new DataView(buffer);

    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32768);
  });
});
