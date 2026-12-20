# Base image: upstream node:25-alpine (multi-arch index digest), buildable by anyone without a
# registry login. CI overrides NODE_IMAGE with the ghcr.io mirror of the SAME digest
# (build-docker.yml build-args; .github/workflows/mirror-ci-images.yml copies by digest), because
# Docker Hub rate-limits anonymous CI pulls (CHAOS-9065). Same digest on both paths.
ARG NODE_IMAGE=node:25-alpine@sha256:bdf2cca6fe3dabd014ea60163eca3f0f7015fbd5c7ee1b0e9ccb4ced6eb02ef4

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
RUN npm install -g pnpm@11.15.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
# @full-chaos/ask-dev is a private GitHub tarball. The private_deps_npmrc build secret is an npmrc
# that holds //codeload.github.com/:_authToken=<token>; package scripts run only after this step.
RUN --mount=type=secret,id=private_deps_npmrc,required=false \
    NPM_CONFIG_USERCONFIG=/run/secrets/private_deps_npmrc pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm rebuild

FROM ${NODE_IMAGE} AS dev
WORKDIR /app
RUN npm install -g pnpm@11.15.1
COPY --from=deps /app/node_modules ./node_modules
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
EXPOSE 3000
CMD ["npm", "run", "dev"]

FROM ${NODE_IMAGE} AS builder
WORKDIR /app
RUN npm install -g pnpm@11.15.1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Backend API URL (can be overridden at build time or runtime)
ARG BACKEND_URL=http://127.0.0.1:8000
ENV BACKEND_URL=${BACKEND_URL}
RUN pnpm run build

FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# Bind to all interfaces (IPv4 + IPv6) so the container port is reachable from the host
ENV HOSTNAME="::"
# Runtime API base URL (override at container start)
ENV BACKEND_URL=http://127.0.0.1:8000

# Standalone output includes only the traced files the app needs —
# no full node_modules install required in the production image.
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/scripts ./scripts

EXPOSE 3000

# Health check — polls the app's /health endpoint every 30 s.
# start-period gives Next.js time to fully initialise before checks begin.
# Container is marked unhealthy after 3 consecutive failures (90 s total).
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1

CMD ["sh", "-c", "node scripts/write-runtime-config.mjs && node --max-http-header-size=16384 server.js"]
