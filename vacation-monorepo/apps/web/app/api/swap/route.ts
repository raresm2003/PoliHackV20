import { SwapRequestSchema, SwapResponseSchema, TripWorkspaceStateSchema } from "@vacation/contracts";
import { postToOrchestrator, readJson } from "@/lib/orchestrator-proxy";

/**
 * Live-mode swap for flights on different dates.
 *
 * Body: `{ slot, alternativeId, workspace }`, where `workspace` is the
 * client's current TripWorkspaceState (it carries local swaps and locks the
 * orchestrator's session has not seen). Forwards
 * `{ tripId, slot, alternativeId, workspace }` to the orchestrator's
 * POST /api/swap and only returns a response that matches SwapResponseSchema.
 */
export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  const swap = SwapRequestSchema.safeParse(body);
  const workspace = TripWorkspaceStateSchema.safeParse(body?.workspace);
  if (!swap.success || !workspace.success) {
    const issues = [...(swap.error?.issues ?? []), ...(workspace.error?.issues ?? [])];
    return Response.json({ error: "Invalid swap request.", issues }, { status: 400 });
  }

  const upstream = await postToOrchestrator("/api/swap", {
    tripId: workspace.data.tripId,
    ...swap.data,
    workspace: workspace.data,
  });
  if (!upstream.ok) return upstream.response;

  const result = SwapResponseSchema.safeParse(upstream.data);
  if (!result.success) {
    return Response.json({ error: "Orchestrator returned an invalid swap response." }, { status: 502 });
  }
  return Response.json(result.data);
}
