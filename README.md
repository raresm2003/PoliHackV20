# PoliHackV20 — AI Vacation Planner

An AI travel agent that plans a trip end to end: it searches flights, finds the
cheapest dates, picks stays, checks the weather and suggests activities, then
puts it all together in a web app.

The code lives in [`vacation-monorepo/`](vacation-monorepo), a pnpm workspace.

## Quick start

```bash
./start.sh          # macOS / Linux
.\start.ps1         # Windows (PowerShell)
```

Open **http://localhost:3000**. Press `Ctrl+C` to stop.

The script installs dependencies if they're missing and creates
`vacation-monorepo/apps/orchestrator/.env` on first run. **No API keys needed**:
without them the app runs offline on mock data.

**Requirements:** Node.js 20+ (pnpm is set up automatically), or Docker.

## Modes and API keys

Put keys in `vacation-monorepo/apps/orchestrator/.env`. The script picks the
fullest mode your keys allow; you can also force one with `./start.sh <mode>`.

| Mode         | Needs                                         | What you get                       |
|--------------|-----------------------------------------------|------------------------------------|
| `mock`       | nothing                                       | Fully offline demo, mock AI + data |
| `mock-tools` | an LLM key (`GEMINI_API_KEY` or `GROQ_API_KEY`) | Real AI, mock travel data        |
| `live`       | LLM key + `DUFFEL_ACCESS_TOKEN`, `LITEAPI_API_KEY`, `GEOAPIFY_API_KEY` | Fully live |

Weather comes from Open-Meteo and needs no key. Upstash Redis
(`UPSTASH_REDIS_REST_URL` / `_TOKEN`) is optional.

## Architecture

```
web (Next.js, :3000)  ──►  orchestrator (:4000)  ──►  mcp-tools (MCP server, :4001)
                           LLM pipeline                Duffel · LiteAPI · Geoapify · Open-Meteo
```

| Path                       | Role                                                        |
|----------------------------|-------------------------------------------------------------|
| `apps/web`                 | Frontend                                                    |
| `apps/orchestrator`        | Runs the LLM agent pipeline and streams results to the UI   |
| `packages/mcp-tools`       | MCP server with the travel tools (see below)                |
| `packages/contracts`       | Shared types between the services                           |

MCP tools: `search_flights`, `scan_flight_price_window`, `search_stays`,
`check_stay_rate`, `get_weather_window`, `search_activities`.

Ports can be changed with `WEB_PORT`, `ORCHESTRATOR_PORT` and `MCP_PORT`.

## Run with Docker

```bash
cd vacation-monorepo
docker compose --env-file apps/orchestrator/.env up --build -d
```

Open **http://localhost:3000** (use `WEB_PORT=3100 docker compose …` for another
port). Stop with `docker compose down`.

- Three containers (`web`, `orchestrator`, `mcp-tools`); only `web` is exposed.
- No travel keys? Set `USE_MOCK_TOOLS=true`. No keys at all? Build with
  `NEXT_PUBLIC_USE_MOCK=true`.
- Behind an HTTPS-intercepting proxy (e.g. Zscaler)? Put its root CA as a `.pem`
  in `vacation-monorepo/docker/certs/` before building.

## Development

From `vacation-monorepo/`:

```bash
pnpm dev          # same as start.sh (also dev:live, dev:mock-tools, dev:mock)
pnpm build
pnpm test
pnpm typecheck
```
