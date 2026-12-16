import type { GeneratorWeight } from "./contract";
import { abortError } from "./net";

/**
 * Two FIFO lanes shared by every generator. "local-heavy" is one at a time
 * across music, video and anything added later; "remote" may overlap a little
 * so a rate-limited cloud API is not hammered.
 */
interface Lane {
  limit: number;
  active: number;
  waiting: Array<() => void>;
}

const lanes: Record<GeneratorWeight, Lane> = {
  "local-heavy": { limit: 1, active: 0, waiting: [] },
  remote: { limit: 3, active: 0, waiting: [] },
};

function startWaiting(lane: Lane): void {
  while (lane.active < lane.limit && lane.waiting.length > 0) {
    lane.waiting.shift()?.();
  }
}

/** Resolves with a `release` function once the lane has a free slot. Rejects if aborted while waiting. */
export function enterLane(weight: GeneratorWeight, signal: AbortSignal): Promise<() => void> {
  const lane = lanes[weight];
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const start = () => {
      signal.removeEventListener("abort", onAbort);
      lane.active += 1;
      resolve(() => {
        lane.active -= 1;
        startWaiting(lane);
      });
    };
    const onAbort = () => {
      lane.waiting = lane.waiting.filter((waiter) => waiter !== start);
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    lane.waiting.push(start);
    startWaiting(lane);
  });
}
