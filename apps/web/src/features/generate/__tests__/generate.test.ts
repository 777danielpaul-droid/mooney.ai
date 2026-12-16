import { describe, expect, it } from "vitest";
import { isAbortError, isLocalUrl, pollUntil } from "../net";
import { enterLane } from "../queue";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const never = () => new AbortController().signal;

describe("enterLane", () => {
  it("runs local-heavy jobs strictly one at a time, in submit order", async () => {
    const first = await enterLane("local-heavy", never());
    const started: string[] = [];
    const second = enterLane("local-heavy", never()).then((release) => {
      started.push("second");
      return release;
    });
    const third = enterLane("local-heavy", never()).then((release) => {
      started.push("third");
      return release;
    });

    await tick();
    expect(started).toEqual([]);

    first();
    const releaseSecond = await second;
    await tick();
    expect(started).toEqual(["second"]);

    releaseSecond();
    (await third)();
    expect(started).toEqual(["second", "third"]);
  });

  it("lets three remote jobs overlap and queues the fourth", async () => {
    const releases = [
      await enterLane("remote", never()),
      await enterLane("remote", never()),
      await enterLane("remote", never()),
    ];
    let fourthStarted = false;
    const fourth = enterLane("remote", never()).then((release) => {
      fourthStarted = true;
      return release;
    });

    await tick();
    expect(fourthStarted).toBe(false);

    releases[0]?.();
    const releaseFourth = await fourth;
    expect(fourthStarted).toBe(true);

    releases[1]?.();
    releases[2]?.();
    releaseFourth();
  });

  it("does not block the lane when a queued job is cancelled", async () => {
    const holder = await enterLane("local-heavy", never());
    const controller = new AbortController();
    const cancelled = enterLane("local-heavy", controller.signal);
    const next = enterLane("local-heavy", never());

    controller.abort();
    expect(isAbortError(await cancelled.catch((error: unknown) => error))).toBe(true);

    holder();
    (await next)();
  });

  it("rejects immediately for a signal that is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(
      isAbortError(await enterLane("remote", controller.signal).catch((e: unknown) => e)),
    ).toBe(true);
    // The slot was never taken: the lane is still fully usable.
    (await enterLane("local-heavy", never()))();
  });
});

describe("pollUntil", () => {
  it("returns the first defined step result", async () => {
    let calls = 0;
    const result = await pollUntil({
      intervalMs: 1,
      maxWaitMs: 1_000,
      signal: never(),
      timeoutMessage: "too long",
      step: async () => (++calls < 3 ? undefined : "ready"),
    });
    expect(result).toBe("ready");
    expect(calls).toBe(3);
  });

  it("fails with the given message when nothing is ready in time", async () => {
    await expect(
      pollUntil({
        intervalMs: 1,
        maxWaitMs: 20,
        signal: never(),
        timeoutMessage: "too long",
        step: async () => undefined,
      }),
    ).rejects.toThrow("too long");
  });

  it("stops polling when aborted", async () => {
    const controller = new AbortController();
    const polling = pollUntil({
      intervalMs: 5,
      maxWaitMs: 1_000,
      signal: controller.signal,
      timeoutMessage: "too long",
      step: async () => undefined,
    });
    controller.abort();
    expect(isAbortError(await polling.catch((error: unknown) => error))).toBe(true);
  });
});

describe("isLocalUrl", () => {
  it("treats localhost and private networks as local", () => {
    expect(isLocalUrl("http://localhost:5000/generate")).toBe(true);
    expect(isLocalUrl("http://127.0.0.1:5000")).toBe(true);
    expect(isLocalUrl("http://192.168.1.20:8000")).toBe(true);
    expect(isLocalUrl("http://10.0.0.5")).toBe(true);
    expect(isLocalUrl("http://172.20.0.2")).toBe(true);
    expect(isLocalUrl("http://my-mac.local:5000")).toBe(true);
  });

  it("treats public hosts and invalid values as remote", () => {
    expect(isLocalUrl("https://api.example.com")).toBe(false);
    expect(isLocalUrl("http://172.32.0.1")).toBe(false);
    expect(isLocalUrl("not a url")).toBe(false);
    expect(isLocalUrl("")).toBe(false);
  });
});
