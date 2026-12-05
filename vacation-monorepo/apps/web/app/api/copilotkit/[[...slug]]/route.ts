import { HttpAgent } from "@ag-ui/client";
import {
  CopilotRuntime,
  InMemoryAgentRunner,
  createCopilotRuntimeHandler,
} from "@copilotkit/runtime/v2";
import {
  AGENT_ID,
  COPILOTKIT_RUNTIME_PATH,
  ORCHESTRATOR_AGUI_URL,
  USE_MOCK,
} from "@/lib/env";

/**
 * CopilotKit v2 runtime. In live mode it proxies the `vacation` agent to the
 * orchestrator's AG-UI endpoint (POST {NEXT_PUBLIC_ORCHESTRATOR_URL}/ag-ui); in mock mode the UI never calls this route,
 * so it answers with 503 to make an accidental call obvious.
 */
const liveUrl = !USE_MOCK ? ORCHESTRATOR_AGUI_URL : undefined;

const handler = liveUrl
  ? createCopilotRuntimeHandler({
      runtime: new CopilotRuntime({
        agents: { [AGENT_ID]: new HttpAgent({ url: liveUrl }) },
        runner: new InMemoryAgentRunner(),
        // Lets the agent stream A2UI surfaces (ACTIVITY_SNAPSHOT,
        // activityType "a2ui-surface"); the client then registers the
        // built-in renderer that the copilot rail uses inside assistant turns.
        a2ui: {},
      }),
      basePath: COPILOTKIT_RUNTIME_PATH,
    })
  : null;

async function handle(request: Request): Promise<Response> {
  if (!handler) {
    const reason = USE_MOCK
      ? "Mock mode is on (NEXT_PUBLIC_USE_MOCK is not \"false\")."
      : "NEXT_PUBLIC_ORCHESTRATOR_URL is not set.";
    return Response.json(
      { error: `CopilotKit runtime is disabled. ${reason}` },
      { status: 503 }
    );
  }
  return handler(request);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
