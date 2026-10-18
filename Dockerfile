# syntax=docker/dockerfile:1.7
# Imagen de producción (Fly) y staging (notebook). MISMA imagen en ambos (spec §7.0).
# Base Debian slim (no Alpine): argon2 es nativo y los prebuilts son para glibc.
# NOTA: artefacto SIN verificar build en esta máquina; validar en el primer `docker build`/`fly deploy`.

FROM node:20-slim AS base

# --- deps ---
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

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
RUN --mount=type=cache,id=buckets-next-build-cache,target=/app/.next/cache,sharing=locked npm run build

# --- runner ---
FROM base AS runner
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
