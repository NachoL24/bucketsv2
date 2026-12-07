# syntax=docker/dockerfile:1.7
# Imagen de producción (Fly) y staging (notebook). MISMA imagen en ambos (spec §7.0).
# Base Debian slim (no Alpine): argon2 es nativo y los prebuilts son para glibc.
# NOTA: artefacto SIN verificar build en esta máquina; validar en el primer `docker build`/`fly deploy`.

FROM node:20-slim AS base

# --- deps ---
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,id=buckets-docker-npm,target=/root/.npm,sharing=locked npm ci

# Only the Prisma CLI and its lockfile-managed runtime dependencies.
FROM base AS migration-deps
WORKDIR /migration
COPY scripts/staging-migration-deps/package.json scripts/staging-migration-deps/package-lock.json ./
RUN --mount=type=cache,id=buckets-migration-npm,target=/root/.npm,sharing=locked npm ci --omit=dev --no-audit --no-fund

# --- builder ---
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Valores dummy SOLO para el build: PrismaClient se construye al importar el singleton
# y NextAuth exige AUTH_SECRET. En runtime los pisa el env_file. No son secretos reales.
ENV AUTH_SECRET="build-time-placeholder-not-used-at-runtime"
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build?schema=public"
RUN npx prisma generate
# The PR workflow has already linted this exact tree. All other builds retain lint.
# Keep Next's type check even on PRs: it also checks generated route types.
ARG BUCKETS_PR_LINT_ALREADY_PASSED=0
RUN --mount=type=cache,id=buckets-next-build-cache,target=/app/.next/cache,sharing=locked \
    if [ "$BUCKETS_PR_LINT_ALREADY_PASSED" = 1 ]; then npm run build -- --no-lint; else npm run build; fi

# --- runner ---
FROM base AS runner-base
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nextjs

# Salida standalone de Next + assets estáticos
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# Prisma: schema + CLI + client para correr `prisma migrate deploy` desde la imagen
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]

# Only the opt-in canary includes a complete migration CLI. Keep app resolution separate.
FROM runner-base AS registry-canary
COPY --link --from=migration-deps /migration/node_modules /opt/buckets-migrate/node_modules

# Keep the normal runtime as the default build target.
FROM runner-base AS runner
