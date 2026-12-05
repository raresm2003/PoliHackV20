import { SwapRequestSchema, SwapResponseSchema } from "@vacation/contracts";
import { ORCHESTRATOR_URL, TRIP_ID_HEADER, USE_MOCK } from "@/lib/env";

/**
 * Live-mode swap for flights on different dates. Validates the request
 * against the contracts, forwards it to the orchestrator's /api/swap, and
 * only returns a response that matches SwapResponseSchema.
 */
export async function POST(request: Request): Promise<Response> {
  if (USE_MOCK || !ORCHESTRATOR_URL) {
    return Response.json(
      { error: USE_MOCK ? "Swaps run in the browser in mock mode." : "NEXT_PUBLIC_ORCHESTRATOR_URL is not set." },
      { status: 503 }
    );
  }

  const swap = SwapRequestSchema.safeParse(await request.json().catch(() => null));
  if (!swap.success) {
    return Response.json({ error: "Invalid swap request.", issues: swap.error.issues }, { status: 400 });
  }

  const tripId = request.headers.get(TRIP_ID_HEADER);
  let upstream: Response;
  try {
    upstream = await fetch(new URL("/api/swap", ORCHESTRATOR_URL), {
      method: "POST",
      headers: { "content-type": "application/json", ...(tripId ? { [TRIP_ID_HEADER]: tripId } : {}) },
      body: JSON.stringify(swap.data),
      cache: "no-store",
    });
  } catch {
    return Response.json({ error: "Orchestrator is unreachable." }, { status: 502 });
  }

  if (!upstream.ok) {
    return Response.json({ error: `Orchestrator answered ${upstream.status}.` }, { status: 502 });
  }

  const result = SwapResponseSchema.safeParse(await upstream.json().catch(() => null));
  if (!result.success) {
    return Response.json({ error: "Orchestrator returned an invalid swap response." }, { status: 502 });
  }
  return Response.json(result.data);
}
