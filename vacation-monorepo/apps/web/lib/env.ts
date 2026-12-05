/**
 * Runtime mode flags. `NEXT_PUBLIC_*` values are inlined at build time, so
 * these are constants for the lifetime of a bundle and safe to branch on at
 * module level (including choosing between hook implementations).
 */

/** Mock mode is the default; set NEXT_PUBLIC_USE_MOCK=false to go live. */
export const USE_MOCK = process.env.NEXT_PUBLIC_USE_MOCK !== "false";

/**
 * Base URL of the orchestrator (e.g. http://localhost:4000), used only in live
 * mode and only by the Next.js server routes, never by the browser.
 */
export const ORCHESTRATOR_URL = process.env.NEXT_PUBLIC_ORCHESTRATOR_URL;

/** The orchestrator's AG-UI endpoint (POST /ag-ui on ORCHESTRATOR_URL). */
export const ORCHESTRATOR_AGUI_URL = ORCHESTRATOR_URL
  ? new URL("/ag-ui", ORCHESTRATOR_URL).toString()
  : undefined;

/** Agent id registered with the CopilotKit runtime and used by useAgent(). */
export const AGENT_ID = "vacation";

/** Where the CopilotKit runtime route is mounted. */
export const COPILOTKIT_RUNTIME_PATH = "/api/copilotkit";

/** Live-mode route for date-changing swaps (proxied to the orchestrator). */
export const SWAP_API_PATH = "/api/swap";

/** Live-mode route that rebuilds the stay and weather after a date change. */
export const RESYNC_API_PATH = "/api/resync";
