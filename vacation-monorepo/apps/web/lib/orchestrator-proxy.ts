import { ORCHESTRATOR_URL, USE_MOCK } from "@/lib/env";

/**
 * Server-side helper for the live-mode REST routes: POSTs a JSON body to the
 * orchestrator and returns its parsed JSON, or a Response describing why it
 * could not (mock mode, no URL, unreachable, or an error status).
 */
export async function postToOrchestrator(
  path: string,
  body: unknown
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  if (USE_MOCK || !ORCHESTRATOR_URL) {
    const error = USE_MOCK
      ? "This runs in the browser in mock mode."
      : "NEXT_PUBLIC_ORCHESTRATOR_URL is not set.";
    return { ok: false, response: Response.json({ error }, { status: 503 }) };
  }

  let upstream: Response;
  try {
    upstream = await fetch(new URL(path, ORCHESTRATOR_URL), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    return { ok: false, response: Response.json({ error: "Orchestrator is unreachable." }, { status: 502 }) };
  }

  const data: unknown = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    const detail =
      typeof data === "object" && data !== null && "error" in data ? `: ${String(data.error)}` : "";
    return {
      ok: false,
      response: Response.json({ error: `Orchestrator answered ${upstream.status}${detail}` }, { status: 502 }),
    };
  }
  return { ok: true, data };
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
}
