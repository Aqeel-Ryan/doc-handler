# One Dockerfile, four images (build from the repo root):
#   docker build -f deploy/Dockerfile --target api    -t marsa-api .
#   docker build -f deploy/Dockerfile --target worker -t marsa-worker .
#   docker build -f deploy/Dockerfile --target web    -t marsa-web .
#   docker build -f deploy/Dockerfile --target migrate -t marsa-migrate .
# The API, worker and migrations run TypeScript through tsx (that is how the repo runs them), so dev dependencies stay.
# Secrets are never baked in: .env and .env.local are excluded by .dockerignore; set values at deploy time.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /app

# Dependencies come from the lockfile alone: `pnpm fetch` fills the store and is cached until pnpm-lock.yaml changes, so editing source does not download everything again.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --offline --frozen-lockfile

# ---- API: Cloud Run sets PORT; it must listen on all interfaces (HOST) ----
FROM deps AS api
ENV NODE_ENV=production HOST=0.0.0.0 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Headless Chromium for the quotation PDF (Arabic and Latin on one line; docs/guides/quotes). Its system libraries come from apt, the browser goes to /ms-playwright (the same
# version playwright-core in the lockfile expects), and is readable by the unprivileged user the API runs as. Without it GET /jobs/:id/quote.pdf answers 503.
# deploy/ci proves it: tools/scripts/pdf-smoke.ts renders a bilingual quote inside this image.
RUN pnpm --filter @marsa/module-workflow exec playwright-core install --with-deps chromium \
 && chmod -R a+rX /ms-playwright \
 && rm -rf /var/lib/apt/lists/*
USER node
EXPOSE 8080
CMD ["pnpm", "--filter", "@marsa/api", "start"]

# ---- Worker: no HTTP of its own; worker-entry.mjs answers Cloud Run's port check, then starts it ----
FROM deps AS worker
ENV NODE_ENV=production
USER node
CMD ["pnpm", "--filter", "@marsa/worker", "exec", "tsx", "../../deploy/worker-entry.mjs"]

# ---- Migrations: run once per deploy as a Cloud Run job, with DATABASE_OWNER_URL ----
FROM deps AS migrate
ENV NODE_ENV=production
USER node
CMD ["pnpm", "db:migrate"]

# ---- Web: Next.js; API_URL (the API's address) is read at request time ----
FROM deps AS web-build
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @marsa/web build

# Next's standalone output holds only the files the server needs (output: 'standalone' in apps/web/next.config.mjs, traced from the repo root), so this image has no node_modules of the repo.
FROM base AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 8080
CMD ["node", "apps/web/server.js"]
