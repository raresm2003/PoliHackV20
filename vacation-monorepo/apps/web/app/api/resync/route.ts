import { TripWorkspaceStateSchema } from "@vacation/contracts";
import { postToOrchestrator, readJson } from "@/lib/orchestrator-proxy";

/**
 * Live-mode ripple effect after a date-changing flight swap: rebuilds the
 * stay and weather for the new dates.
 *
 * Body: `{ workspace }` (the swapped TripWorkspaceState). Forwards
 * `{ tripId, workspace }` to the orchestrator's POST /api/resync and returns
 * `{ workspace }` once it matches TripWorkspaceStateSchema.
 */
export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  const workspace = TripWorkspaceStateSchema.safeParse(body?.workspace);
  if (!workspace.success) {
    return Response.json({ error: "Invalid resync request.", issues: workspace.error.issues }, { status: 400 });
  }

  const upstream = await postToOrchestrator("/api/resync", {
    tripId: workspace.data.tripId,
    workspace: workspace.data,
  });
  if (!upstream.ok) return upstream.response;

  const data = upstream.data;
  const result = TripWorkspaceStateSchema.safeParse(
    typeof data === "object" && data !== null && "workspace" in data ? data.workspace : undefined
  );
  if (!result.success) {
    return Response.json({ error: "Orchestrator returned an invalid resync response." }, { status: 502 });
  }
  return Response.json({ workspace: result.data });
}
