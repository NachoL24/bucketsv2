# Plan de Hito 0 — Bootstrap

> Estado: **listo para ejecutar**
> Versión: 1.0
> Fecha: 2026-05-15
> Autor: CTO
> Hito siguiente: `03-hito-1-core.md` (cuentas, buckets, movimientos)

---

## TL;DR

Objetivo: tener el repo, el stack base, el deploy y el CI funcionando en una semana.
Al cerrar este hito, la app está deployada en `https://buckets.zaos.com`, el dev puede hacer un push y que salga a producción automáticamente, y hay una sola página: login funciona, schema migrado, health check verde.

Ninguna feature de producto todavía. Solo el esqueleto que aguanta todo lo que viene.

---

## Tiempo estimado

**1 semana part-time (~20 hs)**. Distribuidas así:

| Bloque | Días |
|---|---|
| Cuentas externas + repo + scaffolding | 1.5 |
| Configuración local: DB, env, primera migración | 1 |
| Auth.js: signup/login funcional | 1 |
| Fly.io deploy + dominio + webhook Telegram placeholder | 1 |
| CI GitHub Actions | 0.5 |
| Health check + métrica cold/warm + smoke test | 0.5 |
| Buffer (siempre hay algo que no anda) | 0.5 |

---

## Cuentas y credenciales a tener ANTES de arrancar

El dev necesita tener estas cuentas creadas y los tokens/URLs a mano antes de la primera task:

- [ ] **GitHub**: repo privado creado. Si no existe, crearlo en `github.com/{org}/bucketsv2`.
- [ ] **Neon** (neon.tech): cuenta creada, proyecto `bucketsv2` creado, connection string anotada (formato `postgresql://...`).
- [ ] **Upstash** (upstash.com): cuenta creada, database Redis creada en región `us-east-1` o `sa-east-1`, URL y token anotados.
- [ ] **Fly.io** (fly.io): cuenta creada, `flyctl` instalado y logueado (`fly auth login`). Tarjeta de crédito cargada (requieren para crear apps aunque sea free tier).
- [ ] **Telegram**: bot creado en BotFather. Token del bot anotado. El nombre del bot puede ser `@BucketsDevBot` para dev y `@BucketsBot` para prod (verificar disponibilidad).
- [ ] **Sentry** (sentry.io): cuenta creada, proyecto `bucketsv2` creado, DSN anotado.
- [ ] **Dominio**: subdominio `buckets.zaos.com` apuntando a Fly.io. Ver §Bloque 4 para instrucciones exactas.

---

## Decisiones técnicas finas del CTO

Estas decisiones las tomo yo para que el dev no pierda tiempo investigando. Ejecutás, no evaluás.

### D1 — Versiones exactas del stack

| Librería | Versión | Por qué esta y no la última |
|---|---|---|
| Node.js | 20 LTS | LTS activo, soportado por Fly.io, bindings de Prisma estables |
| Next.js | 15.x (latest stable) | App Router maduro; evitar 14 que no tiene las mejoras de caché |
| TypeScript | 5.x | Inferencia mejorada; compatible con todo el stack |
| tRPC | v11 | Integración nativa con React Query v5; v10 está en mantenimiento |
| Prisma | 6.x | Versión estable más reciente; soporte Neon serverless driver |
| Auth.js (NextAuth) | v5 (latest beta) | Si antes del arranque todavía no está GA, usar `next-auth@beta`; plan B: NextAuth v4 |
| Tailwind | v4 | Si beta, usar v3 estable. Verificar el día que arrancás |
| shadcn/ui | latest CLI | Se instala con `npx shadcn@latest init`, siempre latest |
| Zod | v3.x | v4 existe pero Prisma y tRPC v11 se integran mejor con v3 todavía |
| Vitest | 2.x | Compatible con Next.js 15 |
| Playwright | 1.x (latest) | Sin riesgos de breaking |

### D2 — Estructura de carpetas

```
bucketsv2/
├── src/
│   ├── app/                      # Next.js App Router
│   │   ├── (auth)/               # Route group: login, signup (sin layout de app)
│   │   │   ├── login/
│   │   │   └── signup/
│   │   ├── (dashboard)/          # Route group: todas las pages autenticadas
│   │   │   └── layout.tsx        # Layout con sidebar, nav, auth guard
│   │   ├── api/
│   │   │   ├── auth/[...nextauth]/ # Auth.js handler
│   │   │   ├── trpc/[trpc]/      # tRPC handler
│   │   │   ├── telegram/
│   │   │   │   └── webhook/      # Telegram webhook (placeholder en Hito 0)
│   │   │   └── health/           # GET /api/health → { ok: true, ts: ... }
│   │   └── layout.tsx            # Root layout (fonts, providers)
│   │
│   ├── server/                   # Todo lo que corre SOLO en servidor
│   │   ├── db/
│   │   │   └── index.ts          # Prisma client singleton
│   │   ├── trpc/
│   │   │   ├── router.ts         # Root router (appRouter)
│   │   │   ├── context.ts        # tRPC context (session, db)
│   │   │   └── routers/          # Un archivo por dominio: user.ts, bucket.ts, etc.
│   │   └── auth/
│   │       └── config.ts         # Auth.js config (providers, callbacks)
│   │
│   ├── trpc/                     # Client-side tRPC setup
│   │   └── react.tsx             # createTRPCReact + Provider
│   │
│   ├── lib/                      # Utilitarios puros sin side-effects
│   │   ├── money.ts              # Wrappers Decimal.js (NUNCA usar number para montos)
│   │   └── dates.ts              # Helpers date-fns-tz (siempre con zona IANA)
│   │
│   ├── components/               # Componentes UI (shadcn base + propios)
│   │   ├── ui/                   # shadcn auto-generados (no tocar a mano)
│   │   └── app/                  # Componentes propios de la app
│   │
│   └── types/                    # Tipos TS compartidos (no generados por Prisma)
│       └── index.ts
│
├── prisma/
│   ├── schema.prisma
│   └── migrations/
│
├── docs/
│   └── tech/
│
├── .github/
│   └── workflows/
│       └── ci.yml
│
├── fly.toml
├── .env.local                    # NUNCA commitear; gitignoreado
├── .env.example                  # Commitear con valores vacíos
└── package.json
```

Reglas de naming:
- Componentes: `PascalCase.tsx`
- Server files: `camelCase.ts`
- Routers tRPC: `{dominio}.ts` (e.g., `user.ts`, `movement.ts`)
- Variables de entorno: `SCREAMING_SNAKE_CASE`

### D3 — Variables de entorno

Archivo `.env.example` a commitear (valores vacíos):

```bash
# DB
DATABASE_URL=""                    # Neon connection string (pooled)
DATABASE_DIRECT_URL=""             # Neon direct connection (para migraciones)

# Auth
AUTH_SECRET=""                     # openssl rand -base64 32
NEXTAUTH_URL="https://buckets.zaos.com"

# Telegram
TELEGRAM_BOT_TOKEN=""
TELEGRAM_WEBHOOK_SECRET=""         # openssl rand -hex 32

# Redis
REDIS_URL=""                       # Upstash URL
REDIS_TOKEN=""                     # Upstash token

# Observabilidad
SENTRY_DSN=""

# App
NODE_ENV="development"
```

Neon requiere DOS connection strings: `DATABASE_URL` para el cliente Prisma en runtime (pooled, `pgbouncer=true`) y `DATABASE_DIRECT_URL` para migraciones (conexión directa). Esto va en `schema.prisma`:

```prisma
datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")
  directUrl = env("DATABASE_DIRECT_URL")
}
```

### D4 — Schema Prisma inicial (solo lo que necesita Hito 0)

Solo la tabla `users`. Las demás se agregan en Hito 1.

```prisma
// prisma/schema.prisma

generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")
  directUrl = env("DATABASE_DIRECT_URL")
}

enum SubscriptionTier {
  free
  // plus  -- futuro
}

enum Currency {
  ARS
  USD
}

model User {
  id               String           @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  email            String           @unique
  passwordHash     String           @map("password_hash")
  displayName      String?          @map("display_name")
  subscriptionTier SubscriptionTier @default(free) @map("subscription_tier")
  defaultCurrency  Currency         @default(ARS) @map("default_currency")
  timezone         String           @default("America/Argentina/Buenos_Aires")
  createdAt        DateTime         @default(now()) @map("created_at") @db.Timestamptz
  updatedAt        DateTime         @updatedAt @map("updated_at") @db.Timestamptz

  @@map("users")
}
```

---

## Checklist ordenada de tasks

Ejecutar en este orden. Cada task tiene un criterio de "done" claro.

### Bloque 1 — Repo y scaffolding

- [ ] **1.1** Crear repo privado en GitHub `bucketsv2` con `.gitignore` Node + `.gitattributes` LF.
  - Done: `git clone` funciona, repo visible en GitHub.

- [ ] **1.2** Inicializar Next.js 15 con App Router y TypeScript.
  ```bash
  npx create-next-app@latest . \
    --typescript \
    --tailwind \
    --eslint \
    --app \
    --src-dir \
    --import-alias "@/*" \
    --no-turbopack
  ```
  - Done: `npm run dev` levanta en `localhost:3000` sin errores.
  - Nota: `--no-turbopack` porque Turbopack todavía tiene incompatibilidades con algunos loaders que vamos a usar.

- [ ] **1.3** Instalar dependencias core.
  ```bash
  npm install @trpc/server @trpc/client @trpc/react-query @trpc/next \
    @tanstack/react-query zod \
    @prisma/client prisma \
    next-auth@beta @auth/prisma-adapter \
    argon2 \
    decimal.js date-fns date-fns-tz \
    pino pino-pretty \
    @sentry/nextjs
  ```
  ```bash
  npm install -D vitest @vitejs/plugin-react \
    @testing-library/react @testing-library/jest-dom \
    playwright @playwright/test \
    tsx
  ```
  - Done: `npm install` sin errores, `node_modules` presente.

- [ ] **1.4** Inicializar Prisma y crear schema inicial (solo `User`).
  ```bash
  npx prisma init
  ```
  Reemplazar `prisma/schema.prisma` con el schema del §D4 de este doc.
  - Done: `npx prisma validate` pasa sin errores.

- [ ] **1.5** Configurar paths de TypeScript.
  En `tsconfig.json`, verificar que `paths` incluya `"@/*": ["./src/*"]`.
  - Done: `tsc --noEmit` sin errores.

- [ ] **1.6** Crear estructura de carpetas según §D2.
  Crear los directorios y archivos placeholder (con export vacío o comentario `// TODO`):
  `src/server/db/index.ts`, `src/server/trpc/router.ts`, `src/server/trpc/context.ts`, `src/server/auth/config.ts`, `src/trpc/react.tsx`, `src/lib/money.ts`, `src/lib/dates.ts`.
  - Done: los archivos existen, `tsc --noEmit` pasa.

- [ ] **1.7** Commitear scaffolding inicial.
  ```bash
  git add -A && git commit -m "chore: initial Next.js 15 + tRPC + Prisma scaffold"
  ```
  - Done: commit en `main`, push exitoso.

---

### Bloque 2 — Base de datos local y primera migración

- [ ] **2.1** Copiar `.env.example` a `.env.local` y completar `DATABASE_URL` y `DATABASE_DIRECT_URL` con el connection string de Neon (proyecto `bucketsv2-dev`).
  - Done: variables seteadas, `.env.local` en `.gitignore`.

- [ ] **2.2** Crear Prisma client singleton en `src/server/db/index.ts`.
  ```typescript
  import { PrismaClient } from "@prisma/client";

  const globalForPrisma = globalThis as unknown as {
    prisma: PrismaClient | undefined;
  };

  export const db =
    globalForPrisma.prisma ??
    new PrismaClient({
      log: process.env.NODE_ENV === "development"
        ? ["query", "error", "warn"]
        : ["error"],
    });

  if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
  ```
  - Done: importar `{ db }` en un archivo de test y que no tire error de tipos.

- [ ] **2.3** Correr primera migración.
  ```bash
  npx prisma migrate dev --name init
  ```
  - Done: Neon tiene la tabla `users` creada, `prisma/migrations/` tiene la carpeta.

- [ ] **2.4** Verificar con Prisma Studio.
  ```bash
  npx prisma studio
  ```
  - Done: la tabla `users` es visible y vacía en el Studio.

---

### Bloque 3 — Auth.js: signup y login

- [ ] **3.1** Configurar Auth.js en `src/server/auth/config.ts`.
  - Provider: Credentials con email + password.
  - Adapter: `@auth/prisma-adapter` con el `db` singleton.
  - Callbacks: `session` y `jwt` que incluyan `user.id`.
  - Done: el archivo exporta `authConfig` sin errores de tipos.

- [ ] **3.2** Crear el route handler `src/app/api/auth/[...nextauth]/route.ts`.
  ```typescript
  import NextAuth from "next-auth";
  import { authConfig } from "@/server/auth/config";
  export const { handlers: { GET, POST } } = NextAuth(authConfig);
  ```
  - Done: `GET /api/auth/providers` devuelve `credentials`.

- [ ] **3.3** Crear helper `src/server/auth/index.ts` que exporte `auth()` (para Server Components) y `signIn`, `signOut`.
  - Done: importable desde Server Components sin warnings.

- [ ] **3.4** Crear mutation de signup en `src/server/trpc/routers/user.ts`.
  - Input: `{ email: string, password: string, displayName?: string }` validado con Zod.
  - Lógica: verificar email único → hashear con argon2id → crear `User`.
  - Done: test unitario con Vitest que crea un user y verifica que el hash no es el password en texto.

- [ ] **3.5** Crear página de signup `src/app/(auth)/signup/page.tsx`.
  - Form: email, password, display name.
  - Llama al procedure de signup via tRPC.
  - Done: puedo crear un usuario desde el browser y verlo en Neon.

- [ ] **3.6** Crear página de login `src/app/(auth)/login/page.tsx`.
  - Form: email, password.
  - Llama a `signIn("credentials", ...)`.
  - Done: puedo loginarme y ver la sesión con `auth()`.

- [ ] **3.7** Crear page raíz mínima `src/app/(dashboard)/page.tsx`.
  - Solo muestra: "Hola, {displayName}. Buckets está en construcción."
  - Guard: si no hay sesión, redirige a `/login`.
  - Done: visitar `/` sin sesión redirige a `/login`; con sesión muestra el mensaje.

---

### Bloque 4 — Fly.io deploy y dominio

- [ ] **4.1** Crear la app en Fly.io.
  ```bash
  fly apps create bucketsv2
  ```
  - Done: `fly status` muestra la app creada.

- [ ] **4.2** Crear `fly.toml` en la raíz del repo.
  ```toml
  app = "bucketsv2"
  primary_region = "gru"

  [build]

  [env]
    NODE_ENV = "production"
    PORT = "3000"

  [http_service]
    internal_port = 3000
    force_https = true
    auto_stop_machines = true     # beta: scale-to-zero
    auto_start_machines = true
    min_machines_running = 0      # beta: puede llegar a 0

  [[http_service.checks]]
    grace_period = "10s"
    interval = "30s"
    method = "GET"
    path = "/api/health"
    protocol = "http"
    timeout = "5s"

  [[vm]]
    memory = "512mb"
    cpu_kind = "shared"
    cpus = 1
  ```
  - Done: `fly validate` sin errores.

- [ ] **4.3** Setear secrets en Fly.io.
  ```bash
  fly secrets set \
    DATABASE_URL="..." \
    DATABASE_DIRECT_URL="..." \
    AUTH_SECRET="$(openssl rand -base64 32)" \
    NEXTAUTH_URL="https://buckets.zaos.com" \
    TELEGRAM_BOT_TOKEN="..." \
    TELEGRAM_WEBHOOK_SECRET="$(openssl rand -hex 32)" \
    REDIS_URL="..." \
    REDIS_TOKEN="..." \
    SENTRY_DSN="..."
  ```
  - Done: `fly secrets list` muestra todos los nombres (no los valores).

- [ ] **4.4** Configurar subdominio `buckets.zaos.com`.
  - En el panel DNS de `zaos.com` (Cloudflare o donde esté): agregar un CNAME `buckets` → `bucketsv2.fly.dev`.
  - En Fly: `fly certs add buckets.zaos.com`
  - Done: `fly certs show buckets.zaos.com` muestra el cert válido (puede tardar 2–5 min).

- [ ] **4.5** Primer deploy manual.
  ```bash
  fly deploy
  ```
  - Done: `fly status` muestra la machine corriendo. `curl https://buckets.zaos.com/api/health` devuelve `{ "ok": true }`.

---

### Bloque 5 — Health check y métrica cold/warm

- [ ] **5.1** Crear `src/app/api/health/route.ts`.
  ```typescript
  import { NextResponse } from "next/server";
  export async function GET() {
    return NextResponse.json({
      ok: true,
      ts: new Date().toISOString(),
      version: process.env.npm_package_version ?? "unknown",
    });
  }
  ```
  - Done: `curl /api/health` devuelve 200 con JSON correcto.

- [ ] **5.2** Crear placeholder del webhook de Telegram `src/app/api/telegram/webhook/route.ts`.
  - Por ahora: validar el header `X-Telegram-Bot-Api-Secret-Token` contra `process.env.TELEGRAM_WEBHOOK_SECRET`. Si no matchea, devolver 403. Si matchea, loggear el update y devolver 200.
  - Done: un request con header correcto devuelve 200; sin el header devuelve 403.

- [ ] **5.3** Instrumentar la métrica `time_to_user_response_after_bot_message`.

  Esta es una métrica de negocio crítica (ver spec §7.2 — CEO signoff #2). Se implementa desde Hito 0 para tener datos desde el primer mensaje real del bot.

  Implementación mínima en V1:
  - Cuando el bot manda un recordatorio, guarda en `reminders.fired_at = now()`.
  - Cuando el usuario responde (callback del bot), calcula `response_latency_ms = now() - reminder.fired_at`.
  - Determina `cold_start` leyendo el header `Fly-Machine-State` (Fly lo inyecta en cada request: `started` = cold, running = warm). Si no está disponible, inferir por latencia del health check previo.
  - Loggear con pino: `logger.info({ event: 'reminder_response', reminder_id, response_latency_ms, cold_start, user_id })`.

  En Hito 0 solo dejamos el helper de logging creado y documentado. Se conecta al flujo real del bot en Hito 3.

  ```typescript
  // src/lib/metrics.ts
  export function logReminderResponse(params: {
    reminderId: string;
    userId: string;
    firedAt: Date;
    coldStart: boolean;
  }) {
    const latencyMs = Date.now() - params.firedAt.getTime();
    logger.info({
      event: "reminder_response",
      reminder_id: params.reminderId,
      user_id: params.userId,
      response_latency_ms: latencyMs,
      cold_start: params.coldStart,
    });
  }
  ```
  - Done: el archivo existe, compila, tiene un test que verifica que el log emite los campos esperados.

---

### Bloque 6 — CI con GitHub Actions

- [ ] **6.1** Crear `.github/workflows/ci.yml`.

  ```yaml
  name: CI

  on:
    push:
      branches: [main]
    pull_request:
      branches: [main]

  jobs:
    ci:
      runs-on: ubuntu-latest
      steps:
        - uses: actions/checkout@v4

        - uses: actions/setup-node@v4
          with:
            node-version: "20"
            cache: "npm"

        - run: npm ci

        - name: Typecheck
          run: npx tsc --noEmit

        - name: Lint
          run: npm run lint

        - name: Unit tests
          run: npm run test -- --run
          env:
            DATABASE_URL: ${{ secrets.DATABASE_URL }}
            AUTH_SECRET: "test-secret-32-chars-minimum-ok"

        - name: Deploy to Fly (solo en push a main)
          if: github.ref == 'refs/heads/main' && github.event_name == 'push'
          run: flyctl deploy --remote-only
          env:
            FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}
  ```

  - Done: el workflow existe en el repo.

- [ ] **6.2** Agregar secretos en GitHub Actions.
  En `Settings > Secrets and variables > Actions`:
  - `DATABASE_URL`: el connection string de Neon (pooled).
  - `FLY_API_TOKEN`: generado con `fly tokens create deploy`.
  - Done: los secretos existen en GitHub.

- [ ] **6.3** Verificar que el CI pasa en el primer push.
  - Done: el workflow en GitHub Actions muestra check verde en todos los pasos.

---

### Bloque 7 — Smoke test y cierre

- [ ] **7.1** Crear test E2E mínimo con Playwright.
  - Visitar `https://buckets.zaos.com/login`.
  - Verificar que el form de login renderiza.
  - Done: `npx playwright test` pasa (solo ese test).

- [ ] **7.2** Verificar el flujo completo manualmente.
  1. Ir a `https://buckets.zaos.com/signup`.
  2. Crear un usuario.
  3. Loguearse.
  4. Ver la página dashboard con el mensaje de "en construcción".
  5. Cerrar sesión.
  - Done: todos los pasos funcionan sin errores en la consola del browser.

- [ ] **7.3** Commitear y pushear todo.
  - Done: CI pasa, deploy automático exitoso, `fly status` muestra machine healthy.

- [ ] **7.4** Documentar las variables de entorno de producción en un lugar seguro (1Password, Bitwarden, o similar).
  - Done: no hay secrets solo en la cabeza del dev.

---

## Criterio de "Hito 0 terminado"

**El hito cierra cuando se cumplen estos 5 puntos simultáneamente:**

1. `https://buckets.zaos.com/api/health` devuelve `{ "ok": true }`.
2. El dev puede hacer signup + login + ver dashboard en producción.
3. `prisma migrate deploy` corre en el pipeline de CI sin errores.
4. El CI pasa: typecheck + lint + tests + deploy automático en merge a `main`.
5. El archivo `src/lib/metrics.ts` con `logReminderResponse` existe, compila y tiene test.

Si alguno de los 5 no está, el hito no está cerrado. No avanzar al Hito 1.

---

## Riesgos y bloqueos potenciales

| Riesgo | Probabilidad | Mitigación |
|---|---|---|
| Neon: dos connection strings (pooled vs direct) confunden al dev | Alta | Seguir exactamente §D3: `DATABASE_URL` pooled para runtime, `DATABASE_DIRECT_URL` directo para migraciones. Si las inversás, las migraciones van a fallar con timeout silencioso. |
| Auth.js v5 todavía en beta: breaking changes posibles | Media | Pinear versión exacta en `package.json`. Si la semana de arranque v5 todavía no está GA, usar `next-auth@4` con el adapter de v4. El contrato de la sesión es el mismo. |
| Fly.io cert para `buckets.zaos.com` tarda o falla | Baja-Media | El cert puede tardar hasta 10 min. Si falla, verificar que el CNAME en DNS esté propagado (`dig buckets.zaos.com`). En último caso, usar `bucketsv2.fly.dev` como dominio temporal y seguir. |
| GitHub Actions no tiene acceso a Neon para tests | Media | Alternativa: usar un Neon branch dedicado para CI (branching es una feature de Neon). O mockear la DB en tests unitarios (pero perderíamos cobertura de SQL). Recomendación: Neon branch para CI. |
| `argon2` requiere compilación nativa en Fly | Baja | Fly usa Debian; `argon2` tiene binarios precompilados en npm. Si falla, usar `bcryptjs` como fallback temporal y anotar en backlog para volver a argon2id. |

---

## Qué NO entra en este hito

Para que sea claro qué queda afuera:

- Ninguna feature de producto (buckets, cuentas, movimientos).
- Bot de Telegram operativo (solo el placeholder del webhook).
- BullMQ / Redis (solo la variable de entorno configurada).
- Onboarding, empty states, diseño visual pulido.
- Cualquier página más allá de login, signup y dashboard placeholder.

---

*Hito siguiente: `03-hito-1-core.md` — cuentas, buckets, movimientos manuales.*
