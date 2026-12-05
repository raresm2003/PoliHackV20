/**
 * Runtime mode flags. `NEXT_PUBLIC_*` values are inlined at build time, so
 * these are constants for the lifetime of a bundle and safe to branch on at
 * module level (including choosing between hook implementations).
 */

/** Mock mode is the default; set NEXT_PUBLIC_USE_MOCK=false to go live. */
export const USE_MOCK = process.env.NEXT_PUBLIC_USE_MOCK !== "false";

/** AG-UI endpoint of the orchestrator, used only in live mode. */
export const ORCHESTRATOR_URL = process.env.NEXT_PUBLIC_ORCHESTRATOR_URL;

/** Agent id registered with the CopilotKit runtime and used by useAgent(). */
export const AGENT_ID = "vacation";

/** Where the CopilotKit runtime route is mounted. */
export const COPILOTKIT_RUNTIME_PATH = "/api/copilotkit";

/** Live-mode route for date-changing swaps (proxied to the orchestrator). */
export const SWAP_API_PATH = "/api/swap";

/** Header that tells the orchestrator which trip's workspace to swap in. */
export const TRIP_ID_HEADER = "x-trip-id";
