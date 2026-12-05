import { type RunAgentInput } from "@ag-ui/core";
import { RunAgentInputSchema } from "@ag-ui/core/schemas";
import {
  SlotKeySchema,
  SwapRequestSchema,
  type TripWorkspaceState,
} from "@vacation/contracts";
import { Hono } from "hono";
import { cors } from "hono/cors";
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

export * from "./agui/emitter.js";
export * from "./llm/client.js";
export * from "./pipeline/curatorAgent.js";
export * from "./pipeline/feasibilityEngine.js";
export * from "./pipeline/intentPlanner.js";
export * from "./pipeline/rerollEngine.js";
export * from "./pipeline/swapEngine.js";
export * from "./store/sessions.js";

const SwapRouteBodySchema = SwapRequestSchema.extend({
  tripId: z.string().min(1),
  replaceSelectedId: z.string().min(1).optional(),
});

const LockRouteBodySchema = z.object({
  tripId: z.string().min(1),
  slot: SlotKeySchema,
  locked: z.boolean().optional(),
});

const ResyncRouteBodySchema = z.object({
  tripId: z.string().min(1),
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

export function createOrchestratorApp(
  options: OrchestratorAppOptions = {}
): Hono {
  const sessions = options.sessions ?? defaultSessionStore;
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
    const tools: TravelToolProvider = {
      ...unconfiguredTools,
      ...options.tools,
    };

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
    const workspace = sessions.get(tripId);
    if (!workspace) {
      return c.json({ error: `Trip session "${tripId}" not found` }, 404);
    }

    try {
      const result = executeInstantSwap(workspace, {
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
    const workspace = sessions.get(tripId);
    if (!workspace) {
      return c.json({ error: `Trip session "${tripId}" not found` }, 404);
    }

    if (!options.tools?.searchStays) {
      return c.json(
        { error: "Resync tool provider is not configured" },
        503
      );
    }

    try {
      const updated = await resyncForShiftedDates({
        workspace,
        tools: {
          searchStays: options.tools.searchStays,
          getWeather: options.tools.getWeather ?? unconfiguredTools.getWeather,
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
