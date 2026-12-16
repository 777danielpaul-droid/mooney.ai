/** Small helpers shared by every generator provider. */

export function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function errorText(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as {
      error?: { message?: string } | string;
      message?: string;
      detail?: string;
    };
    if (typeof data.error === "string") return data.error;
    return data.error?.message ?? data.message ?? data.detail ?? "";
  } catch {
    return (await response.text().catch(() => "")).slice(0, 300);
  }
}

export function fail(status: number, detail: string): Error {
  const suffix = status === 401 || status === 403 ? " Check your API key." : "";
  return new Error(`Request failed (${status}). ${detail}${suffix}`.trim());
}

/**
 * Polls until `step` returns a value (`undefined` means "not ready yet").
 * `step` throws to fail the job; the wait is capped by `maxWaitMs`.
 */
export async function pollUntil<T>(options: {
  intervalMs: number;
  maxWaitMs: number;
  signal: AbortSignal;
  timeoutMessage: string;
  step: () => Promise<T | undefined>;
}): Promise<T> {
  const deadline = Date.now() + options.maxWaitMs;
  while (Date.now() < deadline) {
    await delay(options.intervalMs, options.signal);
    const result = await options.step();
    if (result !== undefined) return result;
  }
  throw new Error(options.timeoutMessage);
}

/** True for localhost and private-network addresses: those jobs load models on this machine or LAN. */
export function isLocalUrl(value: string): boolean {
  try {
    const host = new URL(value).hostname;
    return (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "[::1]" ||
      host.endsWith(".local") ||
      /^(10|127)\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
  } catch {
    return false;
  }
}
