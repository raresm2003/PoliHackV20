import { setTimeout as delay } from "node:timers/promises";

export class UpstreamApiError extends Error {
  constructor(
    public readonly provider: string,
    public readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = "UpstreamApiError";
  }
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit & { timeoutMs?: number },
): Promise<T> {
  let provider: string;
  try {
    provider = new URL(url).hostname || "unknown";
  } catch {
    throw new UpstreamApiError("unknown", null, "Invalid upstream URL.");
  }

  const { signal: callerSignal, timeoutMs = 12_000, ...requestInit } = init;
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    let timeout: AbortSignal | undefined;
    let status: number | null = null;

    try {
      timeout = AbortSignal.timeout(timeoutMs);
      timeout.addEventListener("abort", abort, { once: true });
      callerSignal?.addEventListener("abort", abort, { once: true });
      if (callerSignal?.aborted) abort();

      const response = await fetch(url, { ...requestInit, signal: controller.signal });
      status = response.status;
      if (response.ok) return (await response.json()) as T;
      void response.body?.cancel().catch(() => {});
    } catch {
      // URLs, headers, response bodies, and underlying errors can contain credentials.
      if (callerSignal?.aborted) {
        throw new UpstreamApiError(provider, status, "Upstream request was aborted.");
      }
      if (timeout?.aborted) {
        throw new UpstreamApiError(provider, status, "Upstream request timed out.");
      }
      const message = status === null ? "Upstream request failed." : "Upstream returned invalid JSON.";
      throw new UpstreamApiError(provider, status, message);
    } finally {
      timeout?.removeEventListener("abort", abort);
      callerSignal?.removeEventListener("abort", abort);
    }

    if (attempt === 1 || (status !== 429 && (status < 500 || status > 599))) {
      throw new UpstreamApiError(provider, status, `Upstream request failed with HTTP ${status}.`);
    }

    try {
      await delay(400, undefined, { signal: callerSignal ?? undefined });
    } catch {
      throw new UpstreamApiError(provider, null, "Upstream request was aborted.");
    }
  }
}
