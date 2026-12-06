# One image definition, three targets: web, orchestrator, mcp-tools.
# Built by docker-compose.yml; see the README's "Docker" section.
FROM node:22-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
# Trust any extra CA certificates from docker/certs (none needed by default).
COPY docker/certs/ /tmp/certs/
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && for f in /tmp/certs/*.pem; do [ -e "$f" ] && cp "$f" "/usr/local/share/ca-certificates/$(basename "$f" .pem).crt"; done; \
    update-ca-certificates && rm -rf /tmp/certs
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
    NEXT_TURBOPACK_EXPERIMENTAL_USE_SYSTEM_TLS_CERTIFICATES=1
RUN corepack enable
WORKDIR /app

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY apps/orchestrator/package.json apps/orchestrator/
COPY packages/contracts/package.json packages/contracts/
COPY packages/mcp-tools/package.json packages/mcp-tools/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
# NEXT_PUBLIC_* values are inlined into the web bundle at build time.
ARG NEXT_PUBLIC_USE_MOCK=false
ARG NEXT_PUBLIC_ORCHESTRATOR_URL=http://orchestrator:4000
ENV NEXT_PUBLIC_USE_MOCK=$NEXT_PUBLIC_USE_MOCK NEXT_PUBLIC_ORCHESTRATOR_URL=$NEXT_PUBLIC_ORCHESTRATOR_URL
RUN pnpm --filter @vacation/contracts build \
 && pnpm --filter @vacation/mcp-tools --filter orchestrator build \
 && pnpm --filter @vacation/web build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app /app

FROM runtime AS mcp-tools
ENV MCP_PORT=4001
EXPOSE 4001
CMD ["node", "packages/mcp-tools/dist/index.js"]

FROM runtime AS orchestrator
ENV ORCHESTRATOR_PORT=4000 MCP_SERVER_URL=http://mcp-tools:4001/mcp
EXPOSE 4000
CMD ["node", "apps/orchestrator/dist/index.js"]

FROM runtime AS web
EXPOSE 3000
WORKDIR /app/apps/web
CMD ["node_modules/.bin/next", "start", "-p", "3000"]
