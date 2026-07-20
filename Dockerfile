# ─────────────────────────────────────────────────────────────────────────────
# Coterie — multi-stage production Dockerfile.
#
# Produces a minimal image that runs the Next.js standalone server. The image
# is provider-agnostic: the same image works against SQLite (dev) or Postgres
# (prod) by setting DATABASE_URL at runtime.
#
# Build:  docker build -t coterie:latest .
# Run:    docker run -p 3000:3000 --env-file .env coterie:latest
# ─────────────────────────────────────────────────────────────────────────────

# ─── Stage 1: deps ──────────────────────────────────────────────────────────
FROM node:20-alpine AS deps
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

# Install bun (used by Prisma seed + dev tooling; not required at runtime but
# convenient in the builder stage). npm remains the primary package manager.
RUN npm install -g bun

COPY package.json package-lock.json* bun.lock* ./
# Prefer npm ci (lockfile-driven, reproducible). Fall back to npm install if
# no lockfile is present (e.g. when only bun.lock exists).
RUN if [ -f package-lock.json ]; then npm ci; else npm install --no-audit --no-fund; fi

# ─── Stage 2: builder ───────────────────────────────────────────────────────
FROM node:20-alpine AS builder
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Prisma client must be generated before `next build` (server code imports it).
RUN npx prisma generate

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

RUN npm run build

# ─── Stage 3: runner ────────────────────────────────────────────────────────
FROM node:20-alpine AS runner
RUN apk add --no-cache libc6-compat openssl tini dumb-init curl

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Non-root user for the runtime process.
RUN addgroup --system --gid 1001 nodejs \
 && adduser  --system --uid 1001 nextjs

# Standalone server bundle (produced by `output: "standalone"`).
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# Prisma: schema + migrations + engine. The runtime needs the schema to apply
# `prisma migrate deploy` on boot and the query engine to talk to the DB.
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nextjs:nodejs /app/seed ./seed
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/prisma ./node_modules/prisma
COPY --chown=nextjs:nodejs package.json ./package.json

USER nextjs

EXPOSE 3000

# tini reaps zombies and forwards signals (graceful SIGTERM from `docker stop`).
ENTRYPOINT ["/sbin/tini", "--"]

# Apply pending migrations (against the Postgres schema — the runtime
# DATABASE_URL must be postgresql://...), then start the standalone server.
# For SQLite dev, use docker-compose.dev.yml which overrides this CMD with
# `prisma db push` (SQLite has no migration history).
CMD ["sh", "-c", "npx prisma migrate deploy --schema prisma/schema.postgres.prisma && node server.js"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-3000}/api/health" || exit 1
