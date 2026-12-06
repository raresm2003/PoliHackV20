import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

const DuffelValidationResponse = z.object({
  errors: z.array(z.object({
    code: z.string(),
    source: z.object({ pointer: z.string().optional() }).optional(),
  })),
});

async function logDuffelValidation(response: Response): Promise<void> {
  const parsed = DuffelValidationResponse.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) return;

  const errors = parsed.data.errors.slice(0, 3).flatMap(({ code, source }) => {
    if (code.length > 64 || !/^[a-z]+(?:_[a-z]+)+$/.test(code)) return [];
    const pointer = source?.pointer;
    const safePointer = pointer && /^\/(?:data\/)?(?:slices(?:\/\d{1,2}(?:\/(?:origin|destination|departure_date))?)?|passengers(?:\/\d{1,2}(?:\/(?:age|type))?)?|cabin_class)$/.test(pointer);
    return [safePointer ? `${code} field=${pointer}` : code];
  });
  if (errors.length > 0) console.warn(`[Duffel] HTTP 422 ${errors.join(", ")}`);
}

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
      if (provider === "api.duffel.com" && status === 422) {
        await logDuffelValidation(response);
      } else {
        void response.body?.cancel().catch(() => {});
      }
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
