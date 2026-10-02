# Buckets — Architecture & Tech Spec V1

> Estado: **firmado por CEO — decisiones incorporadas**
> Versión: 0.3
> Fecha spec original: 2026-05-23 | Última actualización: 2026-06-07
> Autor: CTO
> Documento hermano: `docs/product/01-product-brief-v1.md`

---

**Changelog v0.3 (Modelo completo de tarjeta de crédito — CEO 2026-06-07)**
- §2.3: `goal_target` pasa a nullable; CHECK constraint actualizado (target OPCIONAL en goals).
- §2.2: campo `payment_bucket_id` en `accounts` para vincular `credit_card` → bucket `reserve` de pago.
- §2.5: `movement_type` enum pasa de 5 a 7 tipos: se agregan `credit_expense` y `credit_payment`. Invariantes documentadas.
- §2.10: diagrama lógico actualizado con la relación nueva.
- §10: riesgo #6 — modelo de crédito: atomicidad transaccional, integridad del par tarjeta/bucket, caso multi-moneda.

**Changelog v0.2 (CEO signoff aplicado)**
- §1.1–1.2: nota explícita sobre evaluación y descarte de Java/Quarkus (decisión CEO #1)
- §7.2: cold start en beta, always-on en V1 oficial; métrica `time_to_user_response_after_bot_message` como deliverable obligatorio (CEO #2)
- §4 header y §11: dominio actualizado a `buckets.zaos.com` (CEO #3)
- §8 Hito 4: beta ajustada a 10–20 usuarios family & friends (CEO #4)
- §11: las 4 preguntas marcadas como RESUELTAS

---

## 0. TL;DR

**Stack**: Next.js 15 (App Router, TS) + tRPC + Prisma + PostgreSQL (Neon) + Telegraf + BullMQ + Upstash Redis, todo deployado en una sola app Node en **Fly.io** (región `gru` — São Paulo). Hosting de imágenes/static: Vercel u Fly mismo. Costo arranque: **~10–25 USD/mes**. Tiempo estimado de V1 con un dev fullstack part-time (≈20 hs/sem): **10–14 semanas**.

La premisa que ordena todo lo demás: **un solo dev tiene que poder construir, deployar y operar esto**. Por eso elegimos monolito modular, no microservicios; un solo lenguaje (TypeScript) end-to-end; un solo runtime (Node); una sola DB relacional; y un solo proveedor de hosting (Fly) que ya trae secret management, cron y observabilidad.

---

## 1. Stack tecnológico

### 1.1 Frontend / Web

**Elección: Next.js 15 (App Router, TypeScript)**

Rationale:
- App Router con Server Components reduce JS al cliente. Para un dashboard de finanzas (mucha lectura, poco interactivo) es la herramienta correcta.
- Mismo runtime que el backend (Node + TS) → un solo lenguaje, un solo package.json, un solo deploy. Para un dev solo esto es **dramático** en velocidad.
- Auth, route handlers, server actions, middleware: viene todo en la caja. No hay que pegar 5 librerías.
- Componente UI: **shadcn/ui + Tailwind**. No es framework, es código que copiás. Customizable sin pelear con el theme system.

Alternativas consideradas y descartadas:
- **Remix**: técnicamente sólido pero comunidad y momentum menores. shadcn / ecosistema de finanzas (charts, tables) están más maduros en Next.
- **Astro + island arch**: excelente para sitio mayormente estático; mal fit para una app autenticada con mucho estado.
- **SvelteKit**: lenguaje extra a mantener; menor stack de tipos compartidos con backend.
- **SPA pura (Vite + React)**: nos forzaría a un backend separado. Doble repo, doble deploy, doble auth. Para un dev solo es peor.

### 1.2 API / Backend

**Elección: tRPC sobre route handlers de Next.js**

Rationale:
- Tipos end-to-end **sin code generation** ni schema files duplicados. Cambiás un campo de `Bucket` en el backend, el frontend rompe en compile-time. Para un dev solo, esto vale oro.
- No hay REST/OpenAPI que mantener. El bot de Telegram (server-side) consume los mismos procedures directamente.
- Sigue siendo HTTP/JSON debajo; si en V2 hace falta exponer una API pública para terceros, se agrega un layer REST encima.

Alternativas:
- **REST + Zod + ts-rest**: cubre lo mismo con más boilerplate. tRPC gana en DX.
- **GraphQL (Apollo / Yoga)**: over-engineering para V1. Sin clientes terceros, sin necesidad de queries declarativas, agregaría complejidad sin retorno.
- **Server Actions puras**: para mutations de la web sirve, pero no nos da el contrato server-to-server que necesitamos para el bot. Conviven: usaremos Server Actions para formularios simples y tRPC para todo lo que toque el bot.

> **[CEO SIGNOFF #1 — APLICADO]** Java/Quarkus fue evaluado durante el debate previo al signoff y descartado por dos razones concretas: (a) el cuello de botella real de la app no es el runtime de cómputo sino la DB (queries + transacciones) y la Telegram API (latencia de red); Node/TS y Java/Quarkus son equivalentes ahí. (b) El constraint de 1 dev fullstack hace que TypeScript end-to-end gane por velocidad de iteración: mismo lenguaje en front, back y bot, un solo package.json, toolchain unificado. Agregar Java significaría stack separado para frontend más fricción cognitiva para una sola persona. Decisión irreversible para V1; se reevalúa en V2 si el equipo crece.

### 1.3 ORM y validación

- **Prisma**: schema declarativo, migraciones, tipos generados, buen DX. Alternativa Drizzle es más cercana a SQL pero la curva de migraciones y la falta de un Studio comparable nos cuestan tiempo. Para V1: Prisma. Si en algún momento sentimos límites (raw SQL, performance), Drizzle queda como migration path.
- **Zod**: validación de inputs en tRPC y de payloads del bot. Estándar de facto en el ecosistema TS.

### 1.4 Base de datos

**Elección: PostgreSQL gestionado en Neon (plan free / pro mínimo)**

Rationale:
- Postgres es **boring & proven**. Para finanzas necesitamos transacciones reales y constraints serios — SQLite no aplica una vez que hay múltiples writers (web + bot + scheduler).
- Neon: serverless, branching por entorno (preview = branch DB), free tier real, escala vertical sin migrar.
- Tipos numéricos `NUMERIC(18,4)` para montos (ver §5).

Alternativas:
- **Supabase**: viene con auth, RLS, storage y realtime. Tentador, pero su modelo de RLS no encaja bien con un bot que necesita acceso server-side a todo. Y nos ataría a su auth en vez de algo más liviano. Se evalúa para V2 si hace falta realtime.
- **PlanetScale (MySQL)**: no soporta foreign keys (sí ahora con Vitess pero costo y complejidad). Postgres es mejor fit.
- **SQLite (Turso/libSQL)**: barato y rápido, pero migraciones y concurrencia con varios writers son un dolor para una app de finanzas. No vale el riesgo.

### 1.5 Hosting

**Elección: Fly.io, región `gru` (São Paulo)**

Rationale:
- Latencia a Argentina: ~25–40 ms desde `gru`. Aceptable.
- Soporta apps long-running con Node y conexiones persistentes (webhook de Telegram, BullMQ workers en el mismo proceso si hace falta).
- Cron jobs nativos (`fly machines run --schedule`).
- Secret management built-in.
- Free allowance: 3 shared-cpu-1x machines × 256 MB. Para V1 con poco tráfico alcanza.

Alternativas:
- **Vercel**: ideal para frontend pero serverless functions no son fit para webhook persistente del bot ni para BullMQ workers. Ir Vercel+Render/Railway nos duplica deploys e infraestructura.
- **Render**: comparable, un poco más caro al escalar.
- **Railway**: bueno, pero pricing menos predecible y región más lejos.
- **VPS (Hetzner)**: más barato y más control, pero **ops debt** para un dev solo (TLS, backups, monitoring, parches). No vale el ahorro de 10 USD/mes.

### 1.6 Cola de jobs y caché

**Elección: BullMQ + Upstash Redis (plan free)**

Rationale:
- Necesitamos scheduling con idempotencia para los recordatorios recurrentes (§6).
- BullMQ es el estándar Node, con delayed jobs, repeatable jobs y dead-letter queue.
- Upstash: Redis serverless con free tier de 10k commands/día, pay-per-request después. Sin server que mantener.

Alternativa: **pg-boss** (cola sobre Postgres). Quita Redis de la ecuación. Plan B sólido si Upstash falla; lo dejamos como fallback documentado, no como elección por ahora porque BullMQ tiene mejor tooling y observabilidad para schedules.

### 1.7 Bot de Telegram

**Elección: Telegraf (TS)**

Rationale: librería madura, type-safe, scene/session middleware listo para manejar flujos conversacionales cortos. Alternativa `grammy` es comparable; Telegraf gana por ecosistema más grande en proyectos pequeños.

### 1.8 Auth

**Elección: Auth.js (NextAuth v5) con Credentials provider + Argon2id**

Rationale:
- El brief manda email + password en V1 (sin OAuth). Auth.js cubre eso con cookies httpOnly seguras y un flujo de sesión limpio sobre Next.
- Argon2id sobre bcrypt: ganador OWASP actual para password hashing.
- Cuando entren OAuth providers en V2, ya está la arquitectura.

### 1.9 Observabilidad

- **Logs estructurados**: `pino` → stdout → Fly log shipping.
- **Errores**: Sentry (free tier hasta 5k eventos/mes).
- **Métricas básicas**: Fly dashboard + logs. Posthog o Plausible para producto en V1.1 cuando haya tráfico.

### 1.10 Testing

- **Vitest** para unit/integration (mismo runner para front y back).
- **Playwright** para los 3–5 flujos críticos E2E (signup, crear bucket, cargar gasto, vincular Telegram, confirmar recurrente).
- **Testcontainers** o un Postgres docker local para tests de integración con DB real (no mocks).

### 1.11 CI/CD

- GitHub Actions → lint + typecheck + test + `fly deploy` en merge a `main`.
- Preview deploys: Fly preview apps o Vercel para preview del front. Decisión final cuando arme el repo.

---

## 2. Modelo de dominio (schema concreto)

Convenciones:
- Toda tabla tiene `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `created_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`.
- Toda tabla con datos del usuario tiene `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`.
- Montos: `NUMERIC(18,4)`. Ver §5.
- Monedas: enum `currency` = `'ARS' | 'USD'`. En código TS como `Currency`.
- Timestamps: siempre `TIMESTAMPTZ` UTC. La conversión a `America/Argentina/Buenos_Aires` se hace en la capa de presentación (§6.3).

### 2.1 `users`

```sql
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,             -- argon2id
  display_name TEXT,
  subscription_tier TEXT NOT NULL DEFAULT 'free',  -- 'free' | (futuro) 'plus'
  default_currency currency NOT NULL DEFAULT 'ARS',
  timezone TEXT NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Nota: `subscription_tier` existe desde día uno por la decisión de monetización (memoria #12). `enforce_quota(user, entity_type)` vive como helper en el servidor y por ahora retorna `ok`.

### 2.2 `accounts`

```sql
CREATE TYPE account_type AS ENUM ('bank', 'wallet', 'cash', 'credit_card');

CREATE TABLE accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type account_type NOT NULL,
  currency currency NOT NULL,           -- inmutable post-create
  archived_at TIMESTAMPTZ,
  -- Para futura agrupación de cuentas hermanas (ej: Visa ARS + Visa USD).
  -- Nullable en V1; sin tabla aparte para no complicar.
  group_key TEXT,
  -- Solo aplica cuando type = 'credit_card'.
  -- FK al bucket reserve que respalda el pago de esta tarjeta (ej: "Pago Galicia Visa ARS").
  -- Se crea/vincula automáticamente al crear la cuenta credit_card.
  -- DEFERRABLE para permitir insert simultáneo de account + bucket en una sola tx.
  payment_bucket_id UUID REFERENCES buckets(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT credit_card_has_payment_bucket CHECK (
    type != 'credit_card' OR payment_bucket_id IS NOT NULL
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX accounts_user_idx ON accounts(user_id) WHERE archived_at IS NULL;
```

Balance: derivado de `movements`, no almacenado. Si el cálculo se vuelve caro, materializamos vista (`account_balances`) en V1.1.

### 2.3 `buckets`

```sql
CREATE TYPE bucket_type AS ENUM ('monthly', 'goal', 'reserve');
CREATE TYPE rollover_mode AS ENUM ('rollover', 'reset');

CREATE TABLE buckets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type bucket_type NOT NULL,
  currency currency NOT NULL,
  -- monthly
  monthly_budget NUMERIC(18,4),         -- presupuesto mensual (solo type='monthly')
  rollover rollover_mode NOT NULL DEFAULT 'rollover',  -- override por bucket
  -- goal
  -- goal_target y goal_deadline son OPCIONALES:
  --   con target  → barra de progreso hacia un monto definido (ej: vacaciones $500k).
  --   sin target  → fondo abierto que solo acumula (fondo de emergencia, ahorro sin techo).
  goal_target NUMERIC(18,4),            -- monto objetivo; nullable = fondo abierto
  goal_deadline DATE,                   -- opcional
  -- general
  icon TEXT,
  color TEXT,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT bucket_type_fields CHECK (
    (type = 'monthly' AND monthly_budget IS NOT NULL) OR
    (type = 'goal') OR                  -- goal_target nullable; validación semántica en servicio
    (type = 'reserve')
  )
);
```

### 2.4 `bucket_periods` (saldo por mes para `monthly`)

Necesitamos historial mes-a-mes para calcular rollover. No reconstruimos desde cero cada vez.

```sql
CREATE TABLE bucket_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id UUID NOT NULL REFERENCES buckets(id) ON DELETE CASCADE,
  period_start DATE NOT NULL,           -- primer día del mes en TZ usuario
  allocated NUMERIC(18,4) NOT NULL,     -- monto asignado al mes
  carried_in NUMERIC(18,4) NOT NULL DEFAULT 0,  -- saldo arrastrado del mes anterior
  closed_at TIMESTAMPTZ,                -- se marca al rotar al mes siguiente
  UNIQUE (bucket_id, period_start)
);
```

Gastado del mes = `SUM(movements.bucket_delta)` para ese `bucket_id` y rango. No se duplica en `bucket_periods`.

### 2.5 `movements`

Esta es la tabla central. Diseño "ledger-like": cada movimiento tiene una o dos patas (cuenta origen / destino) y opcionalmente impacta un bucket.

```sql
CREATE TYPE movement_type AS ENUM (
  'income',
  'expense',
  'transfer',
  'exchange',
  'bucket_exchange',
  'bucket_transfer',
  'credit_expense',   -- gasto pagado con tarjeta de crédito (ver §2.5.1)
  'credit_payment'    -- pago del resumen de la tarjeta (ver §2.5.2)
);

CREATE TABLE movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type movement_type NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,        -- cuándo pasó en el mundo real
  description TEXT,

  -- Pata de cuenta(s).
  -- income         : account_to + amount_to (positivo en account_to)
  -- expense        : account_from + amount_from (negativo en account_from)
  -- transfer       : account_from + account_to + amount_from (= amount_to, misma moneda)
  -- exchange       : account_from + account_to + amount_from + amount_to + fx_rate (distinta moneda)
  -- bucket_transfer: ambos accounts NULL
  -- credit_expense : account_to = credit_card account (sube deuda); account_from NULL
  -- credit_payment : account_from = cuenta real que paga; account_to = credit_card account (baja deuda)
  account_from_id UUID REFERENCES accounts(id) ON DELETE RESTRICT,
  account_to_id UUID REFERENCES accounts(id) ON DELETE RESTRICT,
  amount_from NUMERIC(18,4),
  amount_to NUMERIC(18,4),
  currency_from currency,
  currency_to currency,
  fx_rate NUMERIC(18,8),                   -- amount_to / amount_from para exchange

  -- Pata de bucket.
  -- expense        : bucket_id descontado (bucket_delta negativo)
  -- income         : bucket_id asignado (bucket_delta positivo) — opcional
  -- bucket_transfer: bucket_from_id + bucket_to_id + bucket_delta
  -- credit_expense : bucket_id = bucket categoría (delta negativo) + bucket_to_id = bucket reserve de pago (delta positivo)
  -- credit_payment : bucket_from_id = bucket reserve de pago (delta negativo, parcial o total)
  bucket_id UUID REFERENCES buckets(id) ON DELETE RESTRICT,
  bucket_from_id UUID REFERENCES buckets(id) ON DELETE RESTRICT,
  bucket_to_id UUID REFERENCES buckets(id) ON DELETE RESTRICT,
  bucket_delta NUMERIC(18,4),

  -- Trazabilidad
  source TEXT NOT NULL DEFAULT 'web',      -- 'web' | 'telegram' | 'recurrent'
  recurrent_rule_id UUID REFERENCES recurrent_rules(id) ON DELETE SET NULL,
  reminder_id UUID,                        -- FK a reminders (definida más abajo)
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX movements_user_occurred_idx ON movements(user_id, occurred_at DESC);
CREATE INDEX movements_bucket_idx ON movements(bucket_id) WHERE bucket_id IS NOT NULL;
CREATE INDEX movements_account_from_idx ON movements(account_from_id);
CREATE INDEX movements_account_to_idx ON movements(account_to_id);
```

Invariantes (validadas en capa de servicio + CHECK constraints donde se pueda):
- `expense`: `account_from_id IS NOT NULL`, `amount_from > 0`, `account_to_id IS NULL`. Si tiene `bucket_id`, `bucket_delta = -amount_from`.
- `income`: `account_to_id IS NOT NULL`, `amount_to > 0`, `account_from_id IS NULL`. Si tiene `bucket_id`, `bucket_delta = +amount_to`.
- `transfer`: ambas cuentas, misma moneda, `amount_from = amount_to`, sin bucket.
- `exchange`: ambas cuentas, distinta moneda, `amount_from`, `amount_to`, `fx_rate`, sin bucket.
- `bucket_exchange`: sin cuentas; `bucket_from_id`, `bucket_to_id`, montos y monedas de ambas patas, `fx_rate`; solo para la conversión de sobres emparejados por nombre, asociado al exchange original mediante `parent_movement_id` (el borrado del exchange revierte sus patas de sobres por cascada).
- `bucket_transfer`: sin cuentas, `bucket_from_id` y `bucket_to_id` no nulos, ambos de **misma moneda** (V1).

#### §2.5.1 Invariantes de `credit_expense`

`credit_expense` es el tipo con más efectos simultáneos. Los tres deben ocurrir en **una sola transacción de base de datos**. Si cualquiera falla, la transacción se revierte en su totalidad. No existe estado intermedio válido.

Efectos (sea `X` el monto del gasto):
1. **Bucket categoría** (`bucket_id`): `bucket_delta = -X`. El gasto ocurrió → el bucket de la categoría (ej: "Salidas") se descuenta.
2. **Cuenta credit_card** (`account_to_id`): balance de la tarjeta sube `X` (representa más deuda al banco).
3. **Bucket reserve de pago** (`bucket_to_id = account.payment_bucket_id`): `bucket_delta = +X`. La plata queda apartada esperando el cierre.

Invariante semántica: tras cualquier `credit_expense`, la suma de todos los `credit_expense.amount_to` menos la suma de todos los `credit_payment.amount_from` para una tarjeta dada debe igualar `accounts.balance` (deuda) de esa tarjeta, y ese mismo saldo debe igualar el balance del bucket `reserve` de pago. Si estos tres valores divergen, hay inconsistencia de datos.

Validaciones de servicio:
- `account_to_id` debe existir y tener `type = 'credit_card'`.
- `bucket_id` (categoría) debe ser de `type = 'monthly'` o `'goal'`; nunca un bucket `reserve`.
- `bucket_to_id` debe ser igual a `accounts.payment_bucket_id` de la tarjeta destino; no aceptamos otro bucket.
- `currency_from IS NULL`; `currency_to` debe coincidir con la moneda de la tarjeta.
- `amount_from IS NULL`; `amount_to > 0`.

#### §2.5.2 Invariantes de `credit_payment`

`credit_payment` también opera en una sola transacción DB.

Efectos (sea `P` el monto pagado):
1. **Cuenta real** (`account_from_id`): descuenta `P` (sale plata de la caja de ahorro / banco).
2. **Cuenta credit_card** (`account_to_id`): baja deuda en `P`.
3. **Bucket reserve de pago** (`bucket_from_id = account.payment_bucket_id`): `bucket_delta = -P` (vacía parcial o totalmente el reserve).

Validaciones de servicio:
- `account_from_id` debe tener `type IN ('bank', 'wallet', 'cash')`.
- `account_to_id` debe tener `type = 'credit_card'`.
- `bucket_from_id` debe ser igual a `accounts.payment_bucket_id` de la tarjeta.
- Misma moneda en ambas cuentas (pago en la moneda de la tarjeta). Si el usuario paga el resumen USD con pesos, eso NO es un `credit_payment` directo — se modela como `exchange` + `credit_payment` en dos movimientos de la misma tx (ver §5.3 caso multi-moneda).
- `amount_from = amount_to = P > 0`; `fx_rate IS NULL`.
- `P <= balance_actual_del_bucket_reserve` — no se puede pagar más de lo que hay en el reserve (validación en servicio, no CHECK en DB).

### 2.6 `recurrent_rules`

```sql
CREATE TYPE frequency AS ENUM ('monthly', 'weekly', 'custom');

CREATE TABLE recurrent_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                         -- "Psicóloga", "Alquiler"
  frequency frequency NOT NULL,
  day_of_month SMALLINT,                      -- 1..31 (monthly)
  day_of_week SMALLINT,                       -- 0..6 (weekly)
  interval_days SMALLINT,                     -- custom
  amount_expected NUMERIC(18,4),              -- null si es rango
  amount_min NUMERIC(18,4),
  amount_max NUMERIC(18,4),
  currency currency NOT NULL,
  account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  bucket_id UUID REFERENCES buckets(id) ON DELETE SET NULL,
  recipient TEXT,                             -- texto libre en V1
  remind_days_before SMALLINT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  next_run_at TIMESTAMPTZ,                    -- precomputado por el scheduler
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX recurrent_active_next_idx ON recurrent_rules(next_run_at) WHERE active = true;
```

### 2.7 `reminders` (instancias disparadas)

Una `recurrent_rule` genera N `reminders`. Esta tabla nos da **idempotencia** y permite responder al recordatorio incluso días después.

```sql
CREATE TYPE reminder_status AS ENUM (
  'pending', 'confirmed', 'postponed', 'skipped', 'expired'
);

CREATE TABLE reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recurrent_rule_id UUID NOT NULL REFERENCES recurrent_rules(id) ON DELETE CASCADE,
  scheduled_for DATE NOT NULL,                -- el día en TZ usuario
  fired_at TIMESTAMPTZ,                       -- cuándo se mandó el mensaje
  message_id BIGINT,                          -- id del mensaje en Telegram
  chat_id BIGINT,
  status reminder_status NOT NULL DEFAULT 'pending',
  responded_at TIMESTAMPTZ,
  movement_id UUID REFERENCES movements(id) ON DELETE SET NULL,
  UNIQUE (recurrent_rule_id, scheduled_for)   -- idempotencia (ver §6)
);

CREATE INDEX reminders_user_status_idx ON reminders(user_id, status);
```

### 2.8 `telegram_links`

```sql
CREATE TABLE telegram_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  telegram_user_id BIGINT UNIQUE NOT NULL,
  chat_id BIGINT NOT NULL,
  username TEXT,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- preferencias del bot
  confirm_web_movements BOOLEAN NOT NULL DEFAULT false,
  quiet_hours_start TIME,                     -- ej: 23:00
  quiet_hours_end TIME                        -- ej: 09:00
);

CREATE TABLE telegram_link_tokens (
  token TEXT PRIMARY KEY,                     -- 8 chars URL-safe
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);

CREATE INDEX telegram_link_tokens_user_idx ON telegram_link_tokens(user_id);
```

### 2.9 `telegram_sessions` (estado conversacional efímero)

```sql
CREATE TABLE telegram_sessions (
  chat_id BIGINT PRIMARY KEY,
  state JSONB NOT NULL DEFAULT '{}',          -- ej: { step: 'awaiting_bucket', amount: 3500, ... }
  expires_at TIMESTAMPTZ NOT NULL             -- TTL 15 min
);
```

Alternativa: usar Redis para esto. Lo dejamos en Postgres por simplicidad — el volumen de sesiones es bajo y nos ahorra una dependencia más para el dev solo. Si crece, migrar a Redis es trivial.

### 2.10 Diagrama lógico (simplificado)

```
users 1───* accounts
              │ (type=credit_card)
              └──payment_bucket_id──────────────────┐
users 1───* buckets 1───* bucket_periods             │
              ▲                                      │
              └─────────────────────────────────────-┘
users 1───* movements *───1 accounts (from/to)
                      *───1 buckets (id / from / to)
users 1───* recurrent_rules 1───* reminders *───0..1 movements
users 1───0..1 telegram_links
users 1───* telegram_link_tokens
```

Nota sobre el ciclo FK `accounts → buckets → accounts` (via `payment_bucket_id`): es un ciclo referencial intencional. Se resuelve con `DEFERRABLE INITIALLY DEFERRED` en la FK de `payment_bucket_id`, lo que permite insertar el par (account + bucket) en una sola transacción sin violar constraints. Prisma no soporta `DEFERRABLE` nativamente — la FK debe añadirse como raw SQL en la migración (`prisma migrate dev` + edición manual del SQL generado).

---

## 3. Arquitectura del bot de Telegram

### 3.1 Webhook vs long-polling

**Decisión: Webhook**, atendido por la misma app Next.js en `/api/telegram/webhook`.

Rationale:
- Long-polling implica un proceso siempre vivo manteniendo conexión a `api.telegram.org`. Encima de Fly, eso requiere health checks y una máquina dedicada. Más infra.
- Webhook entra por HTTPS al mismo proceso que ya está sirviendo la web. Cero proceso extra.
- Fly nos da TLS terminado gratis. Telegram exige HTTPS válido — chequea.
- Validación: header `X-Telegram-Bot-Api-Secret-Token` con un secret rotable. Sin ese header válido, el handler responde 403.

Pega menor: si tu app está dormida (Fly scale-to-zero), el primer mensaje despierta la machine y demora 200–800 ms. Para V1 con volumen bajo es aceptable. Si molesta, pinear una machine warm cuesta ~3 USD/mes.

### 3.2 Mensajes proactivos (recordatorios recurrentes)

Flujo:

1. **Scheduler tick** (cada 1 min, Fly cron o BullMQ repeatable): selecciona `recurrent_rules` activas con `next_run_at <= now()`.
2. Por cada regla, calcula la fecha `scheduled_for` (en TZ usuario). Hace `INSERT ... ON CONFLICT DO NOTHING` en `reminders` con `UNIQUE(recurrent_rule_id, scheduled_for)`. Esto es la idempotencia (§6).
3. Si el insert tuvo éxito → encola un job `send-reminder` en BullMQ con `reminderId`.
4. Worker `send-reminder` arma el mensaje y llama `bot.telegram.sendMessage` con un inline keyboard:
   - `✅ Sí` → callback `rem:{id}:yes`
   - `⏰ Mañana` → callback `rem:{id}:later`
   - `❌ No este mes` → callback `rem:{id}:skip`
   - `✏️ Editar monto` → callback `rem:{id}:edit`
5. Guarda `message_id`, `chat_id`, `fired_at` y `status='pending'`.
6. Calcula y persiste `next_run_at` de la regla.

### 3.3 Respuestas del usuario

`bot.action(/^rem:(.+):(yes|later|skip|edit)$/, ...)` resuelve el callback:

- `yes` → crear `movement` (`type=expense`, `source=telegram`, `recurrent_rule_id`, `reminder_id`), descontar bucket, marcar reminder `confirmed`, editar mensaje original con "✓ Cargado: $X en {bucket}".
- `later` → reprograma un job `send-reminder` para mañana misma hora, marca reminder `postponed`.
- `skip` → `status='skipped'`, edita mensaje.
- `edit` → entra en una conversación corta (scene de Telegraf) que pide el monto. Estado se guarda en `telegram_sessions` (TTL 15 min).

Comandos del bot:
- `/start <token>` → consume `telegram_link_tokens`, crea `telegram_links`.
- `/saldo` → suma balances por moneda y top 3 buckets.
- `/gasto <monto> <descripción>` → flujo: si `description` matchea un bucket por nombre/keyword previa → confirma con un tap; si no → muestra inline keyboard con los 3 buckets más usados + "otro".
- `/ayuda` → texto fijo.

### 3.4 Estado conversacional

Telegraf scenes (wizard) sobre store en `telegram_sessions`. Reglas:
- Una scene activa por chat. Nueva interacción mata la anterior.
- TTL 15 min: si pasaron 15 min sin avanzar, se descarta y el bot dice "¿seguís ahí? ya te perdiste, mandame de nuevo".
- Cleanup: cron diario que borra `telegram_sessions WHERE expires_at < now()`.

### 3.5 Quiet hours y throttling

- Si la hora local del usuario está dentro de `quiet_hours`, el job `send-reminder` se reprograma para el próximo despertar.
- Nunca más de un recordatorio por minuto por usuario (anti-spam si una migración crea jobs duplicados).

---

## 4. Auth, sesiones, vinculación de Telegram

> **[CEO SIGNOFF #3 — APLICADO]** Dominio V1: `buckets.zaos.com` (subdominio del dominio personal del CEO). Todas las callback URLs de Auth.js y el webhook de Telegram apuntan a este dominio. Para V1 oficial, evaluar migración a dominio propio (e.g., `getbuckets.app`): los usuarios de fintech a veces desconfían de subdominios de marca personal, y la propiedad del dominio da independencia de la marca personal del CEO si el producto escala.

### 4.1 Auth web

- **Auth.js v5** con Credentials provider.
- Password: validación con Zod (mínimo 10 chars, sin lista de blacklist en V1; agregar en V1.1).
- Hash: `argon2id` (`m=19456, t=2, p=1` perfil OWASP).
- Sesión: JWT firmada con secret rotable, cookie httpOnly + Secure + SameSite=Lax, expira en 30 días sliding.
- Rate limit en `/api/auth/*`: 10 req/min/IP con Upstash Ratelimit.
- **Dominio de callbacks**: `https://buckets.zaos.com/api/auth/callback/credentials`.

### 4.2 Vinculación de Telegram (flujo del token)

1. Usuario logueado en web entra a "Conectar Telegram".
2. Server genera token: `nanoid(8)` URL-safe. Inserta en `telegram_link_tokens` con `expires_at = now() + 10 min`. Retorna `https://t.me/BucketsBot?start={token}`.
3. UI muestra el botón "Abrir Telegram" + el código por si el usuario está en mobile y prefiere copiar/pegar.
4. Usuario abre el link. Telegram lanza al bot con `/start {token}`.
5. Bot handler:
   - Busca el token. Si no existe, expiró o `consumed_at` no es null → "Token inválido o vencido. Generá uno nuevo desde la web."
   - Si OK → crea `telegram_links` con `telegram_user_id`, `chat_id`, `username`. Marca `consumed_at`.
   - Responde "¡Listo Nacho! Quedaste vinculado. Te voy a empezar a avisar de tus gastos recurrentes."
6. Web hace polling cada 3 seg en el último paso del wizard ("/api/telegram/link/status") y al detectar `linked_at` salta a "Conectado ✓".

Edge cases:
- Mismo `telegram_user_id` ya vinculado a OTRO usuario → bot responde "Esta cuenta de Telegram ya está vinculada a otro Buckets. Desvinculá primero desde la web". No reescribimos silenciosamente.
- Mismo Buckets ya tiene Telegram → reemplaza (un solo Telegram por user).

### 4.3 Sesiones del bot

El bot no necesita "sesión" en sentido de auth: cada update trae `chat_id` y resolvemos `user_id` por `telegram_links`. Si no hay link, único comando aceptado es `/start <token>`.

---

## 5. Manejo de monedas y exchange

### 5.1 Representación interna

**Decisión: `NUMERIC(18,4)` en Postgres, `Decimal.js` (o `decimal.js-light`) en TS.**

Rationale:
- Enteros en centavos (multiplicar por 100): cómodo para ARS y USD, pero asumir 2 decimales falla con cotizaciones (USD/ARS hoy ~1200; necesitás 4–6 decimales en el `fx_rate` y en montos derivados).
- Floats: descartado, errores de redondeo son inaceptables en una app de plata.
- `NUMERIC(18,4)`: 4 decimales cubre `0.0001` de centavo. 18 dígitos totales soportan hasta 99 billones, sobra.

`Decimal.js` en TS para toda aritmética. Prisma serializa `Decimal` nativo. **Nunca hacer aritmética con `number` para montos.** Lint rule custom o regla cultural.

### 5.2 Redondeos

- Persistimos con la precisión que ingresa el usuario (max 4 decimales).
- Mostramos: 2 decimales por convención (ARS y USD).
- Cualquier conversión derivada redondea con `ROUND_HALF_EVEN` (banker's rounding) para evitar bias.

### 5.3 Ejecución de `exchange`

El usuario carga: `account_from`, `amount_from`, `account_to`, `amount_to`. El sistema calcula `fx_rate = amount_to / amount_from` y lo persiste. No hay cotización automática (decisión del brief).

Form en web:
- Selecciona cuenta origen (ej: Galicia USD).
- Selecciona cuenta destino (ej: Galicia ARS).
- Ingresa monto USD y monto ARS recibido.
- El sistema muestra "Cotización implícita: 1 USD = 1.187,50 ARS" como confirmación.
- Botón "Guardar".

Movement creado:
```
type='exchange'
account_from_id=galicia_usd, currency_from='USD', amount_from=100.0000
account_to_id=galicia_ars,   currency_to='ARS',   amount_to=118750.0000
fx_rate=1187.5000
bucket_id=NULL
```

Caso "pago resumen Visa USD con pesos" (memoria #10): se modela como dos movements en la misma transacción DB:
1. `exchange` Galicia ARS → Wallet USD virtual (cuenta especial del usuario o la misma origen).
2. `transfer` Wallet USD → Visa USD (paga deuda).

En V1 entregamos esto como dos botones del formulario "Pago de tarjeta". En V1.1 lo encapsulamos en una sola UI action que crea ambos movements atomically.

### 5.4 Balances multi-moneda

Reglas:
- **Nunca** mostramos un "balance total" sumando ARS+USD. Mostramos dos totales separados.
- Los buckets son por moneda. No hay agregación cross-currency en V1.
- Para reportes (V1.1), si el usuario quiere ver un total estimado, le pedimos una cotización de referencia que vive en su perfil y avisamos que es estimación.

---

## 6. Recurrent rules engine

### 6.1 Componentes

- **Scheduler**: un `BullMQ` repeatable job que corre cada 60 segundos.
- **Trigger**: lee `recurrent_rules WHERE active AND next_run_at <= now()`.
- **Materializer**: crea filas en `reminders` con `INSERT ... ON CONFLICT (recurrent_rule_id, scheduled_for) DO NOTHING`.
- **Sender**: worker que toma cada nuevo reminder y dispara `bot.telegram.sendMessage`.
- **Recalculator**: después de materializar, recalcula `next_run_at` de la regla.

Separar materialización del envío es lo que nos da **idempotencia** (§6.4) e **independencia del downtime** (si el worker se cae 2 horas, al volver manda lo que faltaba sin duplicar).

### 6.2 Cálculo de `next_run_at`

Función `computeNextRun(rule, fromUtc, userTz)`:
- Calcula la próxima ocurrencia en TZ del usuario (`America/Argentina/Buenos_Aires`).
- Aplica `remind_days_before`.
- Convierte a UTC y devuelve `TIMESTAMPTZ`.

Para `monthly` con `day_of_month=31` y meses cortos: cae el último día del mes. Documentado.

### 6.3 Zona horaria Argentina (UTC-3, sin DST)

Argentina no aplica DST. Esto simplifica las cosas, **pero no asumimos eso en el código**: usamos siempre `Intl.DateTimeFormat` / `date-fns-tz` con la zona `America/Argentina/Buenos_Aires`. Si en algún momento se restablece DST o el usuario viaja, no rompemos nada.

Razón para no hardcodear UTC-3: el día siguiente del 31/10/2026 no es necesariamente 24 hs después en zonas con DST, y la disciplina de pensar siempre en zonas IANA evita bugs sutiles.

### 6.4 Idempotencia

Defensa en profundidad:

1. **DB**: `UNIQUE (recurrent_rule_id, scheduled_for)` en `reminders`. Imposible insertar dos reminders para la misma regla el mismo día.
2. **Cola**: BullMQ con `jobId` determinístico = `reminder:{reminderId}`. Mismo job no se encola dos veces.
3. **Worker**: antes de enviar, relee el reminder. Si `status != 'pending'`, no envía.
4. **Reconciliación diaria** (3 AM ART): cron busca reminders `pending` con `fired_at IS NULL` y `scheduled_for < today - 2 días` → marca `expired`. Evita reenvíos pendientes acumulados.

### 6.5 Caso "regla nueva con fecha pasada"

Si un usuario crea una regla a las 18:00 con `day_of_month=15` y hoy es 15: por convención no disparamos el mismo día. `next_run_at` es el 15 del mes siguiente. UI lo dice claro ("Próximo aviso: 15 de junio").

---

## 7. Despliegue e infra

### 7.0 Estrategia de entornos (leer primero)

Buckets tiene **tres entornos**. Este documento (§7) describe **producción**. No hay contradicción con el deploy self-hosted: son capas distintas.

| Entorno | Dónde corre | DB | Para qué | Documento |
|---|---|---|---|---|
| **dev** | Notebook de trabajo del dev (localhost) | Postgres local en Docker (rápido para TDD) o branch Neon dev | Escribir código, correr tests | — |
| **staging** | Notebook vieja 24/7 + Cloudflare Tunnel; imágenes buildeadas en CI | Neon (branch `staging`) | Pre-producción, dogfooding del CEO desde el celu | `03-deploy-staging-selfhosted.md` |
| **prod** | **Fly.io** (región `gru`) | Neon (branch `prod`) | Usuarios reales (beta → V1 oficial) | **este doc, §7** |

Los tres comparten el mismo código, la misma imagen Docker y el mismo motor de DB (Neon). Cuando esta sección dice "Fly.io", se refiere **exclusivamente a producción**. El camino de promoción es: dev local → push a `staging` (deploy a la notebook) → merge a `main` (deploy a Fly).

### 7.1 Topología (producción)

Una sola app Node corriendo en Fly.io (región `gru`):
- Proceso web: Next.js (frontend + tRPC + webhook Telegram + workers BullMQ embebidos en el mismo proceso).
- Para V1 simplificamos al máximo: workers no van separados. Si el throughput obliga, separamos a otra `fly machine` con el mismo código pero `WORKER_ONLY=true`.

Servicios externos:
- **Neon** — Postgres gestionado.
- **Upstash Redis** — cola BullMQ.
- **Sentry** — errores.
- **Telegram Bot API** — ya.
- **Cloudflare** (opcional, free) — DNS y proxy si queremos cacheo de assets estáticos.

### 7.2 Configuración Fly

> **[CEO SIGNOFF #2 — APLICADO]** Política de cold start acordada:
> - **Beta**: `auto_stop_machines = true` (scale-to-zero para no gastar en máquina idle con 10–20 usuarios). Cold start de 200–800 ms es aceptable durante beta.
> - **V1 oficial**: `auto_stop_machines = false` (always-on). Se activa **antes del lanzamiento**.
> - **Gatillo anticipado**: si durante la beta los datos de la métrica `time_to_user_response_after_bot_message` (cold vs warm) muestran degradación de hábito (e.g., tasa de respuesta a recordatorios cold < 60% de la tasa warm), pasamos a always-on antes del lanzamiento oficial sin esperar.
> - **Deliverable obligatorio del Hito 0 (Bootstrap)**: implementar y conectar la métrica `time_to_user_response_after_bot_message` con segmentación `cold` / `warm`. Sin esta métrica, no se cierra Hito 0.

- `fly.toml`:
  - `primary_region = "gru"`
  - 1 machine `shared-cpu-1x` 512 MB (con headroom para BullMQ embebido).
  - Health check en `/api/health`.
  - **Beta**: `auto_stop_machines = true` (scale-to-zero).
  - **V1 oficial**: `auto_stop_machines = false`. Costo adicional: ~5–7 USD/mes. Justificado por UX del bot.
- Secrets via `fly secrets set` (DATABASE_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, AUTH_SECRET, REDIS_URL, SENTRY_DSN).

### 7.3 Migraciones de DB

- Prisma Migrate.
- Pipeline CI: `prisma migrate deploy` antes del `fly deploy` (en el mismo job de GitHub Actions).
- Branching Neon para preview deploys.

### 7.4 Backups

- Neon: snapshots automáticos diarios (incluido en plan free).
- Adicional: cron semanal que hace `pg_dump` y sube a S3 (Backblaze B2 — 5 USD/mes hasta 10TB, igualmente free tier suficiente).

### 7.5 Costo estimado mensual (V1, <100 usuarios)

| Servicio | Plan | Costo USD/mes |
|---|---|---:|
| Fly.io | 1 machine 512MB always-on + proxy | 5–7 |
| Neon Postgres | Free (hasta 3GB, 1 branch) | 0 |
| Upstash Redis | Free (10k cmds/día, suficiente) | 0 |
| Sentry | Free (5k events/mes) | 0 |
| Backblaze B2 | <1 GB de backups | 0 |
| Dominio `.com` | amortizado | ~1 |
| Telegram | — | 0 |
| **Total** | | **~10 USD/mes** |

A medida que crezca (a 1000 usuarios activos):
- Neon pasa a Pro: ~19 USD/mes.
- Fly: 2 machines + scaling: ~15–25 USD/mes.
- Upstash: probablemente todavía free, sino ~10 USD/mes.
- Total: **~50–60 USD/mes a 1k usuarios**.

### 7.6 Cómo escala

- Vertical primero: Fly machines más grandes, Neon Pro.
- Cuando el throughput del bot/scheduler sea cuello: separamos worker a otra machine (mismo código, distinto entrypoint).
- Lecturas pesadas (reports V2): Neon read replica.
- Postgres tiene partitioning si `movements` crece a millones — no en V1.

---

## 8. Plan de implementación por hitos

Asumo CEO solo, ~20 hs/sem, ritmo realista incluyendo polish y bugs.

### Hito 0 — Bootstrap (semana 1)
- Repo, Next + TS + tRPC + Prisma + Auth.js scaffolded.
- Fly app + Neon DB + Upstash creados, deploy "hello world" funcional.
- CI con lint + test + typecheck + deploy.

**Demo**: web vacía deployada en `buckets.app`, login funciona, schema vacío migrado.

### Hito 1 — Cuentas, buckets, movimientos manuales (semanas 2–4)
- Schema: users, accounts, buckets, movements, bucket_periods. Incluye los 7 tipos de movement y la relación `credit_card ↔ payment_bucket_id`.
- UI: signup/login, dashboard (balances por cuenta, gastado vs presupuestado por bucket), CRUD de accounts y buckets, alta manual de movements (income/expense/transfer/exchange/bucket_transfer/credit_expense/credit_payment). Al crear una cuenta `credit_card`, el sistema crea automáticamente el bucket reserve de pago y lo vincula.
- Servicio core: cálculo de balances (deuda de tarjeta y balance de bucket reserve de pago), validación de invariantes de movements (§2.5.1/2.5.2), transacciones DB atómicas para los tres efectos de `credit_expense` y `credit_payment`.

**Demo**: el CEO usa la web durante una semana cargando sus gastos a mano. Sin bot todavía.

### Hito 2 — Recurrent rules + reminders + scheduler web (semanas 5–6)
- Schema: `recurrent_rules`, `reminders` (con snapshots inmutables de cuenta, bucket y monto esperado).
- UI: CRUD de reglas recurrentes y confirmación de recordatorios pendientes en `/recurrentes` (con ajuste opcional de importe real y opción de omitir).
- Scheduler: endpoint protegido `POST /api/internal/materialize-reminders` accionado por cron externo (usando `CRON_SECRET`) + materializador transaccional con idempotencia garantizada por `UNIQUE(recurrent_rule_id, scheduled_for)`.
- Alcance web-only: BullMQ y Redis quedan diferidos a Hito 3 al integrarse el delivery proactivo de Telegram.

**Demo**: las reglas generan reminders puntualmente vía cron, confirmación con ajuste de monto o skip desde la web, idempotencia probada ante ticks repetidos o concurrentes.

### Hito 3 — Telegram bot (semanas 7–9)
- Bot con Telegraf, webhook en `/api/telegram/webhook`.
- Vinculación con token.
- Mensajes proactivos de reminders.
- Comandos `/saldo`, `/gasto`, `/ayuda`.
- Quiet hours.

**Demo**: el CEO usa Buckets de verdad por una semana, confirmando recurrentes desde el celular. La métrica clave del brief (≥70% por Telegram) ya se puede medir.

### Hito 4 — Polish, instrumentación, beta cerrada (semanas 10–11)

> **[CEO SIGNOFF #4 — APLICADO]** Beta: 10–20 usuarios family & friends puros. Sin amigos de amigos ni canales externos en esta fase.

- Onboarding (primera carga de cuentas y buckets guiada).
- Empty states, errores, loading states.
- Posthog/Plausible para retención y eventos clave.
- Disclaimer de privacidad para Telegram (ver §9.6).
- Beta cerrada con **10–20 usuarios family & friends** (invitación manual, sin enlace público).
- Revisar métrica `time_to_user_response_after_bot_message` con datos reales para decidir activación de always-on (ver §7.2).

**Demo**: 10–20 usuarios beta activos, dashboard de métricas de éxito del brief funcionando, decisión cold/warm documentada con datos.

### Hito 5 — Aprender y arreglar (semanas 12–14)
- Iteración sobre feedback real: bugs, UX, copy del bot.
- Si el indicador #2 del brief (carga vía Telegram) falla → iterar acá antes de seguir.
- Decisión go/no-go V1.1.

**Total: ~13 semanas (~3 meses).** Realista con un dev part-time, incluyendo el inevitable 30% de overhead que un solo dev tiene (no hay nadie a quien preguntarle nada).

---

## 9. Resolución de las 4 preguntas abiertas del brief

### 9.1 Pregunta 1 — Webhook vs long-polling

**Resuelto: Webhook.** Ver §3.1 para rationale completo. No requiere decisión del CEO.

### 9.2 Pregunta 2 — Cotización USD/ARS sugerida

**Resuelto: NO en V1. Sí en V1.1 como conveniencia opcional.**

Rationale:
- En V1 la promesa de "cotización manual, sin asumir nada" es parte del valor diferencial vs YNAB. Romperla con cotización "oficial" no fuerza al usuario a usarla pero contamina la promesa.
- En V1.1 agregamos un campo opcional `suggested_rate` que toma de una API gratuita (DolarApi, BluelyticsAPI) y solo aparece en el form como sugerencia clickeable, nunca como default.

Esta decisión NO necesita aprobación del CEO — es coherente con la línea del brief. Si discrepa, lo discutimos.

### 9.3 Pregunta 5 — Sugerencia de bucket sin historial

**Resuelto: heurística de keywords + cuenta por defecto.**

Fases:
1. **Sin historial**: el bot sugiere el bucket marcado como `default` para `expense` (uno por usuario, configurable, ej: "Varios"). Botón secundario "Elegir bucket" muestra los 3 más usados o el listado completo.
2. **Con historial (después de ~10 expenses confirmados)**: lookup en una tabla in-memory de keywords → bucket más frecuente. Ejemplo: "café", "starbucks", "havanna" → bucket donde el usuario haya cargado el 60%+ de gastos con esa keyword.
3. **V1.1**: agregar embeddings simples de descripciones (modelo `text-embedding-3-small` de OpenAI, costo despreciable a este volumen) para clasificación más robusta.

No necesita decisión del CEO. Es una elección técnica de fallback simple en V1 y mejora gradual.

### 9.4 Pregunta 6 — Privacidad de mensajes Telegram

**Propuesta + decisión requerida del CEO.**

Lo que sí hago sin preguntar:
- **Disclosure explícito** en el flujo de vinculación de Telegram: una pantalla previa al token dice algo como "Buckets te va a mandar montos y descripciones de tus gastos por Telegram. Telegram puede ver esos mensajes. Si esto te incomoda, esperá a V1.1 (WhatsApp E2E)". El usuario tiene que tildar "Entiendo y acepto".
- **Minimización**: el bot manda lo mínimo necesario. No manda balances totales en cada recordatorio, no manda nombres de cuentas innecesariamente, no manda emails ni datos personales.
- **No PII** en logs.

Lo que sí necesita decisión del CEO:

**Opción A — Disclosure y nada más** (mi recomendación).
- Pro: 0 fricción técnica, alineado con la promesa "tap rápido".
- Contra: cualquiera con acceso al chat (familiar que agarra el celular) ve los gastos.

**Opción B — Disclosure + redacción de montos por default**.
- En vez de "¿Pagaste la academia ($25.000)?" mandar "¿Pagaste la academia?" y mostrar el monto solo al expandir.
- Pro: privacidad más decente.
- Contra: la persona target abre el celular un segundo, ve el preview, confirma con un tap. Si tiene que abrir el chat completo, perdemos la promesa de "<10 seg".

**Opción C — Cifrado client-side de algunos campos en DB**.
- Sobre-engineering para V1. Telegram sigue siendo el canal de leak. Lo descarto.

**Mi recomendación: A**, anotando en backlog que si los primeros 20 betas se quejan de privacidad, pasamos a B.

### 9.5 Las preguntas 3, 4, 7 ya están resueltas en el brief.

---

## 10. Riesgos técnicos (top 5)

| # | Riesgo | Impacto | Probabilidad | Mitigación |
|---|---|---|---|---|
| 1 | **Idempotencia de recordatorios falla** y un usuario recibe la pregunta del alquiler 3 veces el mismo día | Alto (rompe confianza inmediata) | Media si no diseñamos bien | Defensa en profundidad §6.4: UNIQUE en DB, jobId determinístico en cola, doble check del status antes de enviar, reconciliación diaria. Test específico que simula caída del worker + reinicio. |
| 2 | **Telegram cambia API o bloquea el bot** | Alto (canal único de V1) | Baja en V1, pero existe | La capa 1 (web) sigue funcionando standalone. V1.1 (WhatsApp) reduce el blast radius. Abstracción `MessageChannel` desde día uno: el código de la app no llama a Telegram directo, sino a una interfaz. Si tengo que swapear a otro canal, es una implementación nueva, no rediseño. |
| 3 | **Precisión decimal en cotizaciones** genera centavos descuadrados que el usuario nota | Medio (pérdida de credibilidad para una app de plata) | Media si no se discipline | `NUMERIC(18,4)` + `Decimal.js` en TODA aritmética. Lint rule que prohíbe `*`, `/`, `+`, `-` sobre tipos `number` en archivos de servicios. Tests con casos canónicos (cotización 1187.5 sobre 99.99). |
| 4 | **Leak de datos por Telegram** y reclamación del usuario | Alto si pasa | Baja (no manejamos PII, montos son del usuario) | Disclosure explícito (§9.4), minimización, log redaction. Política de privacidad escrita antes del beta. Plan B en V1.1: pasar a WhatsApp con E2E. |
| 5 | **Cold start del webhook** hace que algunos updates de Telegram lleguen tarde o se pierdan | Medio (degradación, no falla) | Media si dejamos auto-stop | Empezamos con `auto_stop = false`. Si el costo aprieta, evaluamos pinning de 1 machine o aceptamos latencia inicial documentada. Telegram reintenta el webhook hasta 24 hs ante 5xx — no perdemos mensajes, solo demoran. |
| 6 | **Modelo de crédito: invariantes rotas por atomicidad incompleta** — ver §2.5.1/2.5.2 | Alto (datos corruptos en app financiera) | Media si no se disciplina | Ver §10.6 para desglose completo. |

#### §10.6 Riesgos del modelo de tarjeta de crédito

**R6-A — Atomicidad de `credit_expense`**
El tipo requiere tres efectos simultáneos (bucket categoría, deuda tarjeta, bucket reserve de pago). Si se implementan como tres operaciones separadas sin una transacción DB explícita, cualquier falla entre ellas deja el estado inconsistente.
- Mitigación: envolver toda la lógica de `credit_expense` en una sola transacción Prisma (`prisma.$transaction`). Test específico que simula falla después del primer y segundo efecto y valida rollback.

**R6-B — Borrado de una tarjeta con bucket de pago no vacío**
Si el usuario borra o archiva un `Account credit_card` que tiene deuda pendiente, el bucket reserve asociado quedaría huérfano con plata "congelada".
- Mitigación: no permitir `DELETE` ni `archived_at` en una `credit_card` si su `payment_bucket_id.balance > 0`. Devolver error explicativo: "Primero pagá el saldo pendiente ($X) antes de archivar la tarjeta."
- La FK `payment_bucket_id` con `ON DELETE RESTRICT` en la dirección inversa (`buckets`) ya bloquea borrar el bucket mientras la cuenta lo referencia.

**R6-C — Divergencia entre deuda de tarjeta y balance del bucket reserve**
El invariante "bucket reserve ≈ deuda tarjeta" puede romperse si alguien hace un `bucket_transfer` sacando plata del bucket de pago (o llenándolo incorrectamente con un `income`).
- Mitigación: en la capa de servicio, validar que el `bucket_from_id` de un `bucket_transfer` no sea el `payment_bucket_id` de ninguna tarjeta. El bucket reserve de pago solo puede ser modificado por `credit_expense` y `credit_payment`. Considerar una alerta en la UI si la divergencia supera un umbral (ej: > $1, para tolerar centavos de redondeo).

**R6-D — `credit_payment` multi-moneda (pago de resumen USD con pesos)**
El modelo requiere que ambas cuentas del `credit_payment` (la que paga y la tarjeta) sean de la misma moneda. Si el usuario tiene pesos pero quiere pagar el resumen USD, no puede usar `credit_payment` directamente.
- Solución documentada (§5.3): `exchange` (ARS → USD) + `credit_payment` (USD). Dos movimientos, una sola transacción DB.
- Riesgo de UX: el formulario tiene que guiar esto claramente. En V1 son dos pasos; en V1.1 se puede encapsular como una acción "pago en otra moneda".

**R6-E — Ciclo FK `accounts.payment_bucket_id → buckets` y `buckets.user_id → users`**
La FK circular requiere `DEFERRABLE INITIALLY DEFERRED` (ver §2.10). Prisma Migrate no genera esa cláusula — hay que editar el SQL generado de la migración manualmente.
- Mitigación: documentar esto en las instrucciones de setup y en el PR que introduce la migración. Agregar test de integración que crea un par cuenta+bucket en una sola transacción y verifica que la constraint no explota.

Riesgos NO en el top 5 pero monitoreados:
- Migraciones Prisma con datos productivos (mitigado por shadow DB y branching Neon).
- Auth.js v5 todavía en beta avanzada (estable cuando arranquemos; plan B: NextAuth v4 si v5 todavía no está GA).
- Free tier de Upstash insuficiente con tráfico real (plan B: pg-boss).

---

## 11. Decisiones que necesitaban al CEO — TODAS RESUELTAS

1. **[RESUELTO] Privacidad Telegram (§9.4)**: opción A confirmada. Disclosure explícito en flujo de vinculación, minimización de datos en mensajes, sin redacción de montos. Si beta muestra quejas, pasamos a opción B en V1.1.

2. **[RESUELTO] Dominio**: `buckets.zaos.com`. Subdominio del dominio personal del CEO (`zaos.com`). Para V1 oficial evaluar dominio propio. Ver §4 para implicancias en callbacks. (CEO signoff #3)

3. **[RESUELTO] Cold start vs always-on**: beta con scale-to-zero, V1 oficial always-on. Gatillo anticipado si datos de `time_to_user_response_after_bot_message` muestran degradación de hábito. Ver §7.2. (CEO signoff #2)

4. **[RESUELTO] Beta cerrada**: 10–20 usuarios, family & friends puros, invitación manual. Sin amigos de amigos ni canales externos en beta. Ver §8 Hito 4. (CEO signoff #4)

---

## 12. Cosas que conscientemente NO hago en V1

Para que conste y nadie venga después diciendo "¿por qué no...?":

- **App mobile nativa**: brief lo posterga a V3. La web es responsive y PWA-instalable.
- **OAuth (Google/Apple)**: brief lo posterga.
- **Importación de CSV / extractos bancarios**: brief lo posterga.
- **Reportes avanzados / proyecciones**: brief lo posterga.
- **Multi-idioma**: brief lo posterga.
- **Más monedas que ARS/USD**: brief lo posterga.
- **Split de gastos / contactos**: V2.
- **Microservicios, Kubernetes, event sourcing, CQRS, GraphQL**: no aplica al tamaño del problema. Reintroducirlos cuando el dolor lo justifique, no antes.

---

*Fin del Architecture & Tech Spec V1.*
