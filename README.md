# PoliHackV20

The app lives in [`vacation-monorepo/`](vacation-monorepo) (pnpm workspace).

## Run it

```bash
./start.sh
```

Then open http://localhost:3000. Ctrl+C stops everything.

That's all: it installs dependencies when needed and creates
`vacation-monorepo/apps/orchestrator/.env` on first run. With no API keys the
app runs offline on mock data; add keys to that file for the full version
(LLM key only → real AI with mock travel data; plus Duffel/LiteAPI/Geoapify → fully live).

Force a mode with `./start.sh live`, `./start.sh mock-tools` or `./start.sh mock`.
Ports: `WEB_PORT` (3000), `ORCHESTRATOR_PORT` (4000), `MCP_PORT` (4001).
