#!/usr/bin/env node
/**
 * Runs the whole app from one command.
 *
 *   pnpm dev              auto: the fullest mode your keys allow
 *   pnpm dev:live         tools server + orchestrator + web
 *   pnpm dev:mock-tools   orchestrator with built-in mock travel data + web
 *   pnpm dev:mock         web only, fully offline (local fixtures, no LLM)
 *
 * Ports: WEB_PORT (3000), ORCHESTRATOR_PORT (4000), MCP_PORT (4001).
 * Env: reads vacation-monorepo/.env, then apps/orchestrator/.env (wins), and
 * passes the result to every process. Ctrl+C stops everything.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const requested = process.argv[2] ?? "auto"; // auto | live | mock-tools | mock
if (!["auto", "live", "mock-tools", "mock"].includes(requested)) {
  console.error(`Unknown mode "${requested}". Use auto, live, mock-tools or mock.`);
  process.exit(1);
}

// --- environment -----------------------------------------------------------
// Precedence: shell > apps/orchestrator/.env > root .env.
const fileEnv = {};
for (const file of [".env", "apps/orchestrator/.env"]) {
  const full = path.join(root, file);
  if (existsSync(full)) Object.assign(fileEnv, parseEnv(readFileSync(full, "utf8")));
}
const env = { ...fileEnv, ...process.env };

// Reuse the CLI that ran this script. Windows package-manager shims are .cmd files.
const pnpmPath = process.env.npm_config_user_agent?.startsWith("pnpm/") ? process.env.npm_execpath : undefined;
const pnpmIsScript = pnpmPath && /\.[cm]?js$/i.test(pnpmPath);
const pnpm = pnpmIsScript ? process.execPath : (pnpmPath || "pnpm");
const pnpmArgs = pnpmIsScript ? [pnpmPath] : [];

/** Set and not the .env.example placeholder. */
const has = (...keys) => keys.some((k) => env[k]?.trim() && !env[k].includes("your_"));
const hasLlm = has("GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GROQ_API_KEY");
const hasTravel = has("DUFFEL_ACCESS_TOKEN") && has("LITEAPI_API_KEY") && has("GEOAPIFY_API_KEY");

// auto: use whatever the keys allow, so the app always starts.
const mode = requested !== "auto" ? requested : !hasLlm ? "mock" : !hasTravel ? "mock-tools" : "live";
if (requested === "auto" && mode !== "live") {
  console.warn(
    `\x1b[33m[dev] ${!hasLlm ? "No LLM key (GEMINI_API_KEY / GROQ_API_KEY)" : "Missing travel API keys"} in apps/orchestrator/.env, ` +
      `so running in ${mode === "mock" ? "offline mock mode" : "mock travel data mode"}. Add the keys for the full app.\x1b[0m`
  );
}
if (mode !== "mock" && !hasLlm) {
  console.warn("\x1b[33m[dev] No LLM key found: searches will fail.\x1b[0m");
}

const orchestratorPort = env.ORCHESTRATOR_PORT ?? "4000";
const mcpPort = env.MCP_PORT ?? "4001";
const webPort = env.WEB_PORT ?? "3000";
env.ORCHESTRATOR_PORT = orchestratorPort;
env.MCP_PORT = mcpPort;
env.MCP_SERVER_URL ??= `http://localhost:${mcpPort}/mcp`;
env.USE_MOCK_TOOLS = mode === "mock-tools" ? "true" : (env.USE_MOCK_TOOLS ?? "false");
// These override apps/web/.env.local, so the mode chosen here always wins.
env.NEXT_PUBLIC_USE_MOCK = mode === "mock" ? "true" : "false";
env.NEXT_PUBLIC_ORCHESTRATOR_URL = `http://localhost:${orchestratorPort}`;

// --- build what the dev servers import from dist/ --------------------------
const toBuild = mode === "live" ? ["@vacation/contracts", "@vacation/mcp-tools"] : ["@vacation/contracts"];
console.log(`[dev] building ${toBuild.join(", ")}...`);
const build = spawnSync(pnpm, [...pnpmArgs, ...toBuild.flatMap((p) => ["--filter", p]), "build"], {
  cwd: root,
  env,
  stdio: "inherit",
});
if (build.error) console.error(`[dev] could not start pnpm: ${build.error.message}`);
if (build.status !== 0) process.exit(build.status ?? 1);

// --- processes -------------------------------------------------------------
const procs = [];
if (mode === "live") {
  procs.push({ name: "tools", color: 35, args: ["--filter", "@vacation/mcp-tools", "start"] });
}
if (mode !== "mock") {
  procs.push({ name: "orch ", color: 36, args: ["--filter", "orchestrator", "dev"] });
}
procs.push({ name: "web  ", color: 32, args: ["--filter", "@vacation/web", "exec", "next", "dev", "-p", webPort] });

const children = [];
let shuttingDown = false;

function prefixLines(name, color, stream, out) {
  let buffer = "";
  stream.on("data", (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) out.write(`\x1b[${color}m[${name}]\x1b[0m ${line}\n`);
  });
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null) {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
    }
  }
  setTimeout(() => process.exit(code), 500);
}

for (const { name, color, args } of procs) {
  const child = spawn(pnpm, [...pnpmArgs, ...args], {
    cwd: root,
    env,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  prefixLines(name, color, child.stdout, process.stdout);
  prefixLines(name, color, child.stderr, process.stderr);
  child.on("error", (error) => {
    console.error(`[dev] could not start ${name.trim()}: ${error.message}`);
    shutdown(1);
  });
  child.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(`\x1b[31m[dev] ${name.trim()} exited (code ${code}); stopping everything.\x1b[0m`);
      shutdown(code ?? 1);
    }
  });
  children.push(child);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const label = { live: "LIVE (real tools)", "mock-tools": "LIVE (mock travel data)", mock: "MOCK (offline)" }[mode];
console.log(`[dev] ${label} → open http://localhost:${webPort}   (Ctrl+C to stop)`);
