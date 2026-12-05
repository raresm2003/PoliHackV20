import { type RunAgentInput } from "@ag-ui/core";
import { RunAgentInputSchema } from "@ag-ui/core/schemas";
import { serve } from "@hono/node-server";
import {
  SlotKeySchema,
  SwapRequestSchema,
  TripWorkspaceStateSchema,
  type TripWorkspaceState,
} from "@vacation/contracts";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { createAgUiStream } from "./agui/emitter.js";
import type { TravelToolProvider } from "./pipeline/intentPlanner.js";
import { handleAgentTurn } from "./pipeline/rerollEngine.js";
import {
  SwapError,
  executeInstantSwap,
  resyncForShiftedDates,
  type ResyncToolProvider,
} from "./pipeline/swapEngine.js";
import {
  defaultSessionStore,
  type SessionStore,
} from "./store/sessions.js";
import {
  DEFAULT_MCP_SERVER_URL,
  createMcpTravelTools,
} from "./tools/mcpTools.js";
import { createMockTravelTools } from "./tools/mockTools.js";

export * from "./agui/emitter.js";
export * from "./llm/client.js";
export * from "./pipeline/curatorAgent.js";
export * from "./pipeline/feasibilityEngine.js";
export * from "./pipeline/intentPlanner.js";
export * from "./pipeline/rerollEngine.js";
export * from "./pipeline/swapEngine.js";
export * from "./store/sessions.js";
export * from "./tools/mcpTools.js";
export * from "./tools/mockTools.js";

/**
 * `workspace` is the client's current copy. The web app applies same-date
 * swaps and lock toggles locally (no round trip), so when it sends its copy
 * the route works from that instead of a possibly stale session.
 */
const ClientWorkspaceSchema = TripWorkspaceStateSchema.optional();

const SwapRouteBodySchema = SwapRequestSchema.extend({
  tripId: z.string().min(1),
  replaceSelectedId: z.string().min(1).optional(),
  workspace: ClientWorkspaceSchema,
});

const LockRouteBodySchema = z.object({
  tripId: z.string().min(1),
  slot: SlotKeySchema,
  locked: z.boolean().optional(),
});

const ResyncRouteBodySchema = z.object({
  tripId: z.string().min(1),
  workspace: ClientWorkspaceSchema,
});

export type OrchestratorTools = Partial<TravelToolProvider> &
  Partial<ResyncToolProvider>;

export interface OrchestratorAppOptions {
  sessions?: SessionStore;
  tools?: OrchestratorTools;
}

const unconfiguredTools: TravelToolProvider = {
  async getPriceWindow() {
    throw new Error("TravelToolProvider.getPriceWindow is not configured");
  },
  async getWeather() {
    throw new Error("TravelToolProvider.getWeather is not configured");
  },
  async searchFlights() {
    throw new Error("TravelToolProvider.searchFlights is not configured");
  },
  async searchStays() {
    throw new Error("TravelToolProvider.searchStays is not configured");
  },
  async searchActivities() {
    throw new Error("TravelToolProvider.searchActivities is not configured");
  },
};

/**
 * Tool provider precedence: explicit options.tools, then USE_MOCK_TOOLS=true,
 * then the @vacation/mcp-tools server at MCP_SERVER_URL (default :4001/mcp).
 */
function createDefaultTools(): TravelToolProvider {
  if (process.env.USE_MOCK_TOOLS === "true") {
    return createMockTravelTools();
  }
  const url = process.env.MCP_SERVER_URL?.trim();
  return createMcpTravelTools(url ? { url } : {});
}

function mergeTools(customTools: OrchestratorTools): TravelToolProvider {
  return {
    ...unconfiguredTools,
    ...customTools,
  };
}

type WorkspaceLookup =
  | { ok: true; workspace: TripWorkspaceState }
  | { ok: false; status: 400 | 404; error: string };

function resolveRouteWorkspace(
  sessions: SessionStore,
  tripId: string,
  clientWorkspace: TripWorkspaceState | undefined
): WorkspaceLookup {
  if (clientWorkspace) {
    if (clientWorkspace.tripId !== tripId) {
      return {
        ok: false,
        status: 400,
        error: `workspace.tripId "${clientWorkspace.tripId}" does not match tripId "${tripId}"`,
      };
    }
    return { ok: true, workspace: clientWorkspace };
  }
  const workspace = sessions.get(tripId);
  return workspace
    ? { ok: true, workspace }
    : { ok: false, status: 404, error: `Trip session "${tripId}" not found` };
}

export function createOrchestratorApp(
  options: OrchestratorAppOptions = {}
): Hono {
  const sessions = options.sessions ?? defaultSessionStore;
  // One provider per app, so the MCP client connection is reused across requests.
  let defaultTools: TravelToolProvider | undefined;
  const resolveTools = (): TravelToolProvider =>
    options.tools
      ? mergeTools(options.tools)
      : (defaultTools ??= createDefaultTools());
  const app = new Hono();

  app.use(
    "*",
    cors({
      origin: "http://localhost:3000",
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Content-Type", "Accept", "Authorization"],
    })
  );

  app.get("/health", (c) => c.json({ ok: true }));

  app.post("/ag-ui", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = RunAgentInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid AG-UI RunAgentInput payload",
          issues: parsed.error.issues,
        },
        400
      );
    }

    const runInput = parsed.data as RunAgentInput;
    const tools = resolveTools();

    return createAgUiStream(c.req.header("accept"), async (emit) => {
      await handleAgentTurn({
        input: runInput,
        tools,
        emit,
        sessions,
      });
    });
  });

  app.post("/api/swap", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = SwapRouteBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid swap request",
          issues: parsed.error.issues,
        },
        400
      );
    }

    const { tripId, slot, alternativeId, replaceSelectedId } = parsed.data;
    const lookup = resolveRouteWorkspace(sessions, tripId, parsed.data.workspace);
    if (!lookup.ok) {
      return c.json({ error: lookup.error }, lookup.status);
    }

    try {
      const result = executeInstantSwap(lookup.workspace, {
        slot,
        alternativeId,
        ...(replaceSelectedId !== undefined ? { replaceSelectedId } : {}),
      });
      sessions.set(result.workspace);
      return c.json(result, 200);
    } catch (error) {
      if (error instanceof SwapError) {
        return c.json({ error: error.message }, error.statusCode);
      }
      throw error;
    }
  });

  app.post("/api/lock", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = LockRouteBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid lock request",
          issues: parsed.error.issues,
        },
        400
      );
    }

    const { tripId, slot, locked } = parsed.data;
    const workspace = sessions.get(tripId);
    if (!workspace) {
      return c.json({ error: `Trip session "${tripId}" not found` }, 404);
    }

    const nextLocked = locked ?? true;
    const updated: TripWorkspaceState = {
      ...workspace,
      slots: {
        ...workspace.slots,
        [slot]: {
          ...workspace.slots[slot],
          locked: nextLocked,
        },
      },
    };

    sessions.set(updated);
    return c.json({ workspace: updated }, 200);
  });

  app.post("/api/resync", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = ResyncRouteBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid resync request",
          issues: parsed.error.issues,
        },
        400
      );
    }

    const { tripId } = parsed.data;
    const lookup = resolveRouteWorkspace(sessions, tripId, parsed.data.workspace);
    if (!lookup.ok) {
      return c.json({ error: lookup.error }, lookup.status);
    }
    const workspace = lookup.workspace;

    const tools = resolveTools();
    if (!tools.searchStays) {
      return c.json(
        { error: "Resync tool provider is not configured" },
        503
      );
    }

    try {
      const updated = await resyncForShiftedDates({
        workspace,
        tools: {
          searchStays: tools.searchStays,
          getWeather: tools.getWeather,
        },
      });
      sessions.set(updated);
      return c.json({ workspace: updated }, 200);
    } catch (error) {
      if (error instanceof SwapError) {
        return c.json({ error: error.message }, error.statusCode);
      }
      throw error;
    }
  });

  return app;
}

export const app = createOrchestratorApp();
export default app;

const isMain =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

function loadOptionalEnvFiles(): void {
  if (typeof process.loadEnvFile !== "function") {
    return;
  }
  const envUrls = [
    new URL("../.env", import.meta.url),
    new URL("../../../.env", import.meta.url),
  ];
  for (const envUrl of envUrls) {
    try {
      if (existsSync(envUrl)) {
        process.loadEnvFile(envUrl);
      }
    } catch {
      // Optional .env file
    }
  }
}

if (isMain) {
  loadOptionalEnvFiles();

  const rawPort = process.env.ORCHESTRATOR_PORT ?? "4000";
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid ORCHESTRATOR_PORT: "${rawPort}"`);
  }

  const hasGeminiKey = Boolean(
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim()
  );
  const hasGroqKey = Boolean(process.env.GROQ_API_KEY?.trim());

  const runtimeApp = createOrchestratorApp();
  serve(
    {
      fetch: runtimeApp.fetch,
      port,
    },
    (info) => {
      console.info(
        `[orchestrator] listening on http://localhost:${info.port} (tools=${process.env.USE_MOCK_TOOLS === "true" ? "mock" : `mcp ${process.env.MCP_SERVER_URL?.trim() || DEFAULT_MCP_SERVER_URL}`}, keys: gemini=${hasGeminiKey} groq=${hasGroqKey})`
      );
    }
  );
}
