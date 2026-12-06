#!/usr/bin/env bash
# One command to run the whole app from a fresh clone:   ./start.sh
#
# Installs what's missing, then starts the fullest mode your API keys allow
# (keys go in vacation-monorepo/apps/orchestrator/.env; without them the app
# still runs on mock data). Extra args pick a mode: ./start.sh mock
set -euo pipefail

cd "$(dirname "$0")/vacation-monorepo"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ is required: https://nodejs.org" >&2
  exit 1
fi

node_platform="$(node -p 'process.platform')"
if [ "$node_platform" = win32 ] && node -e 'process.exit(process.allowedNodeEnvironmentFlags.has("--use-system-ca") ? 0 : 1)'; then
  # Include the Windows trust store when verifying npm registry certificates.
  export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--use-system-ca"
fi

pnpm_command=(pnpm)
if command -v corepack >/dev/null 2>&1 && { [ "$node_platform" = win32 ] || ! command -v pnpm >/dev/null 2>&1; }; then
  pnpm_command=(corepack pnpm)
elif ! command -v pnpm >/dev/null 2>&1; then
  echo "[start] pnpm not found, installing the version pinned in package.json..."
  npm install -g "$(node -p 'require("./package.json").packageManager')"
fi

# Install when dependencies are missing or the lockfile changed since last install.
if [ ! -d node_modules ] || [ pnpm-lock.yaml -nt node_modules/.modules.yaml ]; then
  echo "[start] installing dependencies..."
  "${pnpm_command[@]}" install --reporter=append-only
fi

# First run: create the env file from the template so there is one place to put keys.
if [ ! -f apps/orchestrator/.env ]; then
  cp .env.example apps/orchestrator/.env
  echo "[start] created apps/orchestrator/.env from .env.example (add your API keys there)."
fi

exec "${pnpm_command[@]}" dev "$@"
