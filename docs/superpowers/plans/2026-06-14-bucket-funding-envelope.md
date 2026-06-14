# Bucket Funding (Envelope) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convertir los buckets de "presupuesto = número de plan" a **presupuesto por sobres**: fondeás buckets con plata real, "Para asignar" derivado, histórico mensual por bucket. Resuelve issues #5, #7 y #1 (editar buckets).

**Architecture:** Balances DERIVADOS (no almacenados). El único dato nuevo persistido es `bucket_periods.allocated` (lo asignado por mes). `disponible(bucket) = Σ allocated + efecto de movimientos`. `Para asignar(moneda) = Σ(cuentas reales) − Σ(disponible buckets)`. Fondear es una acción de la pestaña Buckets (no un `movement`). Arrastre cumulativo al leer, sin cron.

**Tech Stack:** Next.js 15 (App Router) + tRPC v11 + Prisma 6 + Postgres + Decimal.js + Vitest + Playwright. shadcn sobre Base UI. Strict TDD.

**Spec:** `docs/superpowers/specs/2026-06-14-bucket-funding-envelope-design.md`

**Convenciones del repo (recordatorio):**
- Tests de integración corren en serie (`vitest.config.ts` ya tiene `fileParallelism:false`); usan `src/test/reset-db.ts` (`resetDb()`) en `beforeEach`.
- Aislamiento por usuario: writes con `updateMany({ where:{ id, userId } })` + chequeo de `count` → `NOT_FOUND`. Reads con `where:{ userId }`. Todo `protectedProcedure`.
- Montos: nunca `number` crudo; helpers en `src/lib/money.ts`. DTOs de tRPC devuelven montos como **string** (sin transformer).
- Migraciones: `mise exec -- npx prisma migrate dev [--create-only] --name <n>` (aplica a `buckets_dev`); luego a test: `mise exec -- env DATABASE_URL="postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public" DATABASE_DIRECT_URL="postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public" npx prisma migrate deploy`.
- Correr tests: `mise exec -- npm run test:run [-- <archivo>]`. Typecheck: `mise exec -- npm run typecheck`. Lint: `mise exec -- npm run lint`.
- Commits por bloque en `main`, **sin pushear** (Nacho pushea).
- Asegurar Postgres local: `docker compose -f docker-compose.local.yml up -d`.

**Fuera de alcance:** editar cuentas/movimientos, fecha editable en movimiento, form de movimientos intent-based, cuentas de inversión, UX de tarjeta. **La tarjeta NO se toca.**

---

## Task 1: Migración de schema (Bucket sin tipos + BucketPeriod simplificado)

**Files:**
- Modify: `prisma/schema.prisma` (modelos `Bucket`, `BucketPeriod`; eliminar enums `BucketType`, `RolloverMode`)
- Create: `prisma/migrations/<ts>_envelope_buckets/migration.sql` (editada a mano)

- [ ] **Step 1: Editar `prisma/schema.prisma`**

Eliminar los enums `BucketType` y `RolloverMode`. Dejar `Bucket` así (sacar `type`, `rollover`; renombrar `monthlyBudget`→`monthlyTarget`):

```prisma
model Bucket {
  id            String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  userId        String    @map("user_id") @db.Uuid
  name          String
  currency      Currency
  monthlyTarget Decimal?  @map("monthly_target") @db.Decimal(18, 4)
  goalTarget    Decimal?  @map("goal_target") @db.Decimal(18, 4)
  goalDeadline  DateTime? @map("goal_deadline") @db.Date
  icon          String?
  color         String?
  archivedAt    DateTime? @map("archived_at") @db.Timestamptz
  createdAt     DateTime  @default(now()) @map("created_at") @db.Timestamptz
  updatedAt     DateTime  @updatedAt @map("updated_at") @db.Timestamptz

  user               User           @relation(fields: [userId], references: [id], onDelete: Cascade)
  periods            BucketPeriod[]
  paymentForAccounts Account[]      @relation("AccountPaymentBucket")
  movements          Movement[]     @relation("MovementBucket")
  movementsFrom      Movement[]     @relation("MovementBucketFrom")
  movementsTo        Movement[]     @relation("MovementBucketTo")

  @@index([userId], map: "buckets_user_idx")
  @@map("buckets")
}
```

`BucketPeriod` sin `carriedIn`/`closedAt`:

```prisma
model BucketPeriod {
  id          String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  bucketId    String   @map("bucket_id") @db.Uuid
  periodStart DateTime @map("period_start") @db.Date
  allocated   Decimal  @db.Decimal(18, 4)

  bucket Bucket @relation(fields: [bucketId], references: [id], onDelete: Cascade)

  @@unique([bucketId, periodStart])
  @@map("bucket_periods")
}
```

- [ ] **Step 2: Generar migración sin aplicar**

Run: `mise exec -- npx prisma migrate dev --create-only --name envelope_buckets`
Expected: crea `prisma/migrations/<ts>_envelope_buckets/migration.sql`.

- [ ] **Step 3: Editar el SQL para preservar el budget (RENAME en vez de drop+add)**

Reescribir `migration.sql` con esto (preserva `monthly_budget`→`monthly_target`; elimina lo viejo):

```sql
-- Bucket: dejar de depender de tipos; el presupuesto pasa a ser meta opcional.
ALTER TABLE "buckets" DROP CONSTRAINT IF EXISTS "bucket_type_fields";
ALTER TABLE "buckets" RENAME COLUMN "monthly_budget" TO "monthly_target";
ALTER TABLE "buckets" DROP COLUMN "type";
ALTER TABLE "buckets" DROP COLUMN "rollover";

DROP TYPE "BucketType";
DROP TYPE "RolloverMode";

-- bucket_periods: el arrastre se deriva, no se almacena.
ALTER TABLE "bucket_periods" DROP COLUMN "carried_in";
ALTER TABLE "bucket_periods" DROP COLUMN "closed_at";
```

- [ ] **Step 4: Aplicar a dev + regenerar cliente**

Run: `mise exec -- npx prisma migrate dev`
Expected: "Your database is now in sync" + Prisma Client regenerado.

- [ ] **Step 5: Aplicar a la DB de test**

Run: `mise exec -- env DATABASE_URL="postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public" DATABASE_DIRECT_URL="postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public" npx prisma migrate deploy`
Expected: "All migrations have been successfully applied."

- [ ] **Step 6: NO commitear todavía** — el código (router/overview/tests) referencia `type`/`monthlyBudget` y va a romper typecheck. Se arregla en las tasks 5/8/9 y se commitea con cada una. (Si preferís un commit de schema aislado, commitear acá solo `prisma/` y aceptar typecheck roto temporal — recomendado NO; seguir a Task 2.)

---

## Task 2: `bucketAvailable` (disponible = allocated + movimientos) — pura, TDD

**Files:**
- Modify: `src/server/services/balances.ts`
- Test: `src/server/services/balances.test.ts`

- [ ] **Step 1: Escribir el test (agregar al final de balances.test.ts)**

```ts
import { bucketAvailable } from "./balances"; // agregar al import existente

describe("bucketAvailable", () => {
  const B = "buc-1";
  const movs = [
    mk({ type: "expense", bucketId: B, bucketDelta: "-300" }),
    mk({ type: "expense", bucketId: B, bucketDelta: "-50" }),
  ];

  it("disponible = asignado − gastado", () => {
    // asignado 1000, gastado 350
    expect(bucketAvailable(movs, B, "1000").toString()).toBe("650");
  });

  it("sin asignación, disponible = 0 − gastado", () => {
    expect(bucketAvailable(movs, B, "0").toString()).toBe("-350");
  });
});
```

- [ ] **Step 2: Correr → falla**

Run: `mise exec -- npm run test:run -- src/server/services/balances.test.ts`
Expected: FAIL ("bucketAvailable is not a function").

- [ ] **Step 3: Implementar en `balances.ts`**

```ts
// disponible de un sobre = lo asignado (Σ bucket_periods.allocated) + el efecto neto
// de los movimientos sobre ese bucket (gasto −, transfer ±, crédito). El ingreso ya
// no aporta a buckets (entra a "Para asignar").
export function bucketAvailable(
  movements: MovementLeg[],
  bucketId: string,
  allocatedTotal: { toString(): string } | string | number,
): Decimal {
  return money(String(allocatedTotal)).plus(bucketBalance(movements, bucketId));
}
```

- [ ] **Step 4: Correr → pasa**

Run: `mise exec -- npm run test:run -- src/server/services/balances.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/services/balances.ts src/server/services/balances.test.ts
git commit -m "feat(buckets): bucketAvailable (disponible = asignado + movimientos)"
```

---

## Task 3: `toAssign` ("Para asignar") — pura, TDD

**Files:**
- Modify: `src/server/services/balances.ts`
- Test: `src/server/services/balances.test.ts`

- [ ] **Step 1: Test**

```ts
import { toAssign } from "./balances"; // agregar al import

describe("toAssign", () => {
  it("Para asignar = Σ cuentas reales − Σ disponible de buckets", () => {
    expect(toAssign(["1000", "500"], ["650", "200"]).toString()).toBe("650");
  });
  it("listas vacías = 0", () => {
    expect(toAssign([], []).toString()).toBe("0");
  });
});
```

- [ ] **Step 2: Correr → falla.** `mise exec -- npm run test:run -- src/server/services/balances.test.ts` → FAIL.

- [ ] **Step 3: Implementar (usa `sum` de money.ts — importarlo si falta)**

```ts
import { money, sum } from "@/lib/money"; // ajustar el import existente para incluir sum

// "Para asignar" de UNA moneda = plata real (cuentas bank/wallet/cash) menos lo
// ya repartido en sobres. Derivado; se calcula por moneda en el caller.
export function toAssign(
  realAccountBalances: Array<{ toString(): string } | string | number>,
  bucketAvailables: Array<{ toString(): string } | string | number>,
): Decimal {
  return sum(realAccountBalances.map(String)).minus(sum(bucketAvailables.map(String)));
}
```

- [ ] **Step 4: Correr → pasa.** Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/services/balances.ts src/server/services/balances.test.ts
git commit -m "feat(buckets): toAssign (Para asignar derivado por moneda)"
```

---

## Task 4: `bucketHistory` (grilla mensual) — pura, TDD

**Files:**
- Create: `src/server/services/bucket-history.ts`
- Test: `src/server/services/bucket-history.test.ts`

Mes = primer día del mes en TZ AR (`America/Argentina/Buenos_Aires`). Para slicing usamos `src/lib/dates.ts` si tiene helper de mes; si no, derivar el `period_start` (YYYY-MM-01) desde `occurredAt` con `date-fns-tz` (`toZonedTime` + `format(d, "yyyy-MM-01")`).

- [ ] **Step 1: Test**

```ts
import { describe, it, expect } from "vitest";
import { bucketHistory } from "./bucket-history";

describe("bucketHistory", () => {
  const B = "buc-1";
  // dos meses: enero asignó 1000 gastó 300; febrero asignó 500 gastó 100
  const periods = [
    { periodStart: "2026-01-01", allocated: "1000" },
    { periodStart: "2026-02-01", allocated: "500" },
  ];
  const movements = [
    { type: "expense", bucketId: B, bucketToId: null, bucketFromId: null, amountFrom: "300", amountTo: null, bucketDelta: "-300", occurredAt: "2026-01-15T12:00:00.000Z" },
    { type: "expense", bucketId: B, bucketToId: null, bucketFromId: null, amountFrom: "100", amountTo: null, bucketDelta: "-100", occurredAt: "2026-02-10T12:00:00.000Z" },
  ];

  it("arma la grilla con asignado, gastado y disponible cumulativo, más nuevo primero", () => {
    const rows = bucketHistory(periods, movements, B);
    expect(rows).toEqual([
      { month: "2026-02-01", allocated: "500", spent: "100", available: "1100" }, // (1000-300)+(500-100)
      { month: "2026-01-01", allocated: "1000", spent: "300", available: "700" },
    ]);
  });
});
```

- [ ] **Step 2: Correr → falla.** `mise exec -- npm run test:run -- src/server/services/bucket-history.test.ts` → FAIL.

- [ ] **Step 3: Implementar `bucket-history.ts`**

```ts
import Decimal from "decimal.js";
import { toZonedTime, format } from "date-fns-tz";

import { money } from "@/lib/money";

const TZ = "America/Argentina/Buenos_Aires";

interface PeriodRow { periodStart: string; allocated: { toString(): string } | string | number }
interface MovementRow {
  type: string;
  bucketId: string | null;
  amountFrom: { toString(): string } | string | number | null;
  amountTo: { toString(): string } | string | number | null;
  occurredAt: string | Date;
}
export interface HistoryRow { month: string; allocated: string; spent: string; available: string }

function monthKey(d: string | Date): string {
  return format(toZonedTime(new Date(d), TZ), "yyyy-MM-01");
}

// Gasto del bucket (categoría): expense usa amountFrom; credit_expense usa amountTo.
function spentAmount(m: MovementRow): Decimal {
  if (m.type === "expense") return money(String(m.amountFrom ?? "0"));
  if (m.type === "credit_expense") return money(String(m.amountTo ?? "0"));
  return new Decimal(0);
}

export function bucketHistory(
  periods: PeriodRow[],
  movements: MovementRow[],
  bucketId: string,
): HistoryRow[] {
  const allocByMonth = new Map<string, Decimal>();
  for (const p of periods) {
    allocByMonth.set(p.periodStart, money(String(p.allocated)));
  }
  const spentByMonth = new Map<string, Decimal>();
  for (const m of movements) {
    if (m.bucketId !== bucketId) continue;
    const amt = spentAmount(m);
    if (amt.isZero()) continue;
    const k = monthKey(m.occurredAt);
    spentByMonth.set(k, (spentByMonth.get(k) ?? new Decimal(0)).plus(amt));
  }
  const months = Array.from(new Set([...allocByMonth.keys(), ...spentByMonth.keys()])).sort();
  let running = new Decimal(0);
  const asc: HistoryRow[] = months.map((month) => {
    const allocated = allocByMonth.get(month) ?? new Decimal(0);
    const spent = spentByMonth.get(month) ?? new Decimal(0);
    running = running.plus(allocated).minus(spent);
    return {
      month,
      allocated: allocated.toString(),
      spent: spent.toString(),
      available: running.toString(),
    };
  });
  return asc.reverse(); // más nuevo primero
}
```

- [ ] **Step 4: Correr → pasa.** Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/services/bucket-history.ts src/server/services/bucket-history.test.ts
git commit -m "feat(buckets): bucketHistory (grilla mensual asignado/gastado/disponible)"
```

---

## Task 5: `bucket.create`/`update` sin tipo (con metas opcionales) — TDD

**Files:**
- Modify: `src/server/trpc/routers/bucket.ts`
- Test: `src/server/trpc/routers/bucket.test.ts` (reescribir el set: ya no hay `type`)

- [ ] **Step 1: Reescribir `bucket.test.ts`** (sacar lo de tipos; probar metas opcionales)

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";

async function authedCaller(userId: string) {
  const ctx = await createTRPCContext({ session: { user: { id: userId }, expires: "2099-01-01" } });
  return appRouter.createCaller(ctx);
}
let userId: string;
beforeEach(async () => {
  await resetDb();
  const u = await db.user.create({ data: { email: "nacho@buckets.app", passwordHash: "x" } });
  userId = u.id;
});

describe("bucket.create", () => {
  it("crea un bucket simple (sin meta)", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Alquiler", currency: "ARS" });
    expect(b.name).toBe("Alquiler");
    expect(b.monthlyTarget).toBeNull();
    expect(b.goalTarget).toBeNull();
  });
  it("crea un bucket con meta mensual y total", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Super", currency: "ARS", monthlyTarget: "150000" });
    expect(b.monthlyTarget?.toString()).toBe("150000");
  });
  it("rechaza meta negativa", async () => {
    const api = await authedCaller(userId);
    await expect(api.bucket.create({ name: "x", currency: "ARS", monthlyTarget: "-1" })).rejects.toThrow();
  });
});

describe("bucket.list / archive", () => {
  it("lista propios no archivados y archiva", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Alquiler", currency: "ARS" });
    expect(await api.bucket.list()).toHaveLength(1);
    await api.bucket.archive({ id: b.id });
    expect(await api.bucket.list()).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Correr → falla** (input con `type` ya no matchea). `mise exec -- npm run test:run -- src/server/trpc/routers/bucket.test.ts` → FAIL.

- [ ] **Step 3: Reescribir `bucket.ts`** — reemplazar el `createInput` discriminado por uno plano, y `update` que acepta metas. Mantener el patrón de aislamiento y el guard de bucket de pago en `archive` (sin cambios). Reemplazar el bloque `create`/`update`:

```ts
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { positiveMoneyString } from "@/lib/validators";
import { protectedProcedure, router } from "../trpc";

const currency = z.enum(["ARS", "USD"]);
const meta = {
  monthlyTarget: positiveMoneyString.optional(),
  goalTarget: positiveMoneyString.optional(),
  goalDeadline: z.string().date().optional(),
  icon: z.string().optional(),
  color: z.string().optional(),
};

export const bucketRouter = router({
  create: protectedProcedure
    .input(z.object({ name: z.string().min(1), currency, ...meta }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.bucket.create({
        data: {
          userId: ctx.session.user.id,
          name: input.name,
          currency: input.currency,
          monthlyTarget: input.monthlyTarget,
          goalTarget: input.goalTarget,
          goalDeadline: input.goalDeadline ? new Date(input.goalDeadline) : null,
          icon: input.icon,
          color: input.color,
        },
      });
    }),

  update: protectedProcedure
    .input(z.object({ id: z.string().uuid(), name: z.string().min(1).optional(), ...meta }))
    .mutation(async ({ ctx, input }) => {
      const res = await ctx.db.bucket.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: {
          name: input.name,
          monthlyTarget: input.monthlyTarget,
          goalTarget: input.goalTarget,
          goalDeadline: input.goalDeadline ? new Date(input.goalDeadline) : undefined,
          icon: input.icon,
          color: input.color,
        },
      });
      if (res.count === 0) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      return ctx.db.bucket.findUniqueOrThrow({ where: { id: input.id } });
    }),

  list: protectedProcedure.query(async ({ ctx }) =>
    ctx.db.bucket.findMany({ where: { userId: ctx.session.user.id, archivedAt: null }, orderBy: { createdAt: "asc" } }),
  ),

  archive: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const card = await ctx.db.account.findFirst({ where: { userId: ctx.session.user.id, paymentBucketId: input.id } });
      if (card) throw new TRPCError({ code: "BAD_REQUEST", message: "Este bucket es la reserva de pago de una tarjeta; se archiva con la tarjeta." });
      const res = await ctx.db.bucket.updateMany({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (res.count === 0) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      return { id: input.id };
    }),
});
```

- [ ] **Step 4: Correr la suite completa → pasa** (esto además destraba el typecheck roto de Task 1). `mise exec -- npm run test:run` y `mise exec -- npm run typecheck`. Si `overview.ts` o `movements.ts` o la UI rompen typecheck por `type`/`monthlyBudget`/`bucketId en income`, se arreglan en Tasks 8/9/10-12; correr solo el archivo de test de bucket acá: `mise exec -- npm run test:run -- src/server/trpc/routers/bucket.test.ts` → PASS.

- [ ] **Step 5: Commit**

```bash
git add prisma/ src/server/trpc/routers/bucket.ts src/server/trpc/routers/bucket.test.ts
git commit -m "feat(buckets): bucket sin tipos, metas opcionales + migracion envelope"
```

---

## Task 6: `bucket.fund` y `bucket.reassign` — TDD

**Files:**
- Modify: `src/server/trpc/routers/bucket.ts`
- Create: `src/server/services/buckets.ts` (helper `currentPeriodStart()`)
- Test: `src/server/trpc/routers/bucket-fund.test.ts`

- [ ] **Step 1: Test**

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { bucketAvailableFor } from "@/server/services/balances";

async function authedCaller(userId: string) {
  const ctx = await createTRPCContext({ session: { user: { id: userId }, expires: "2099-01-01" } });
  return appRouter.createCaller(ctx);
}
let userId: string;
beforeEach(async () => {
  await resetDb();
  const u = await db.user.create({ data: { email: "nacho@buckets.app", passwordHash: "x" } });
  userId = u.id;
});

describe("bucket.fund", () => {
  it("fondear suma al allocated del mes y sube el disponible", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: b.id, amount: "1000" });
    await api.bucket.fund({ bucketId: b.id, amount: "500" });
    expect((await bucketAvailableFor(db, b.id)).toString()).toBe("1500");
  });
});

describe("bucket.reassign", () => {
  it("mueve plata de un bucket a otro sin cambiar el total asignado", async () => {
    const api = await authedCaller(userId);
    const a = await api.bucket.create({ name: "Super", currency: "ARS" });
    const c = await api.bucket.create({ name: "Salidas", currency: "ARS" });
    await api.bucket.fund({ bucketId: a.id, amount: "1000" });
    await api.bucket.reassign({ fromId: a.id, toId: c.id, amount: "300" });
    expect((await bucketAvailableFor(db, a.id)).toString()).toBe("700");
    expect((await bucketAvailableFor(db, c.id)).toString()).toBe("300");
  });
  it("rechaza monedas distintas", async () => {
    const api = await authedCaller(userId);
    const a = await api.bucket.create({ name: "Super", currency: "ARS" });
    const c = await api.bucket.create({ name: "USD", currency: "USD" });
    await expect(api.bucket.reassign({ fromId: a.id, toId: c.id, amount: "1" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
```

- [ ] **Step 2: Correr → falla.** `mise exec -- npm run test:run -- src/server/trpc/routers/bucket-fund.test.ts` → FAIL.

- [ ] **Step 3a: Crear `src/server/services/buckets.ts`**

```ts
import { toZonedTime, format } from "date-fns-tz";

const TZ = "America/Argentina/Buenos_Aires";

// Primer día del mes actual en TZ AR, como Date a medianoche UTC del YYYY-MM-01
// (se guarda en bucket_periods.period_start, columna DATE).
export function currentPeriodStart(now: Date = new Date()): Date {
  const ym = format(toZonedTime(now, TZ), "yyyy-MM");
  return new Date(`${ym}-01T00:00:00.000Z`);
}
```

- [ ] **Step 3b: Agregar `bucketAvailableFor` a `balances.ts`** (wrapper que junta allocated + movimientos)

```ts
export async function bucketAvailableFor(db: PrismaClient, bucketId: string): Promise<Decimal> {
  const [periods, movements] = await Promise.all([
    db.bucketPeriod.findMany({ where: { bucketId }, select: { allocated: true } }),
    db.movement.findMany({
      where: { OR: [{ bucketId }, { bucketFromId: bucketId }, { bucketToId: bucketId }] },
      select: LEG_SELECT,
    }),
  ]);
  const allocatedTotal = sum(periods.map((p) => p.allocated.toString()));
  return allocatedTotal.plus(bucketBalance(movements, bucketId));
}
```

- [ ] **Step 3c: Agregar `fund` y `reassign` al `bucketRouter`** (helper interno para upsert del período)

```ts
import { currentPeriodStart } from "@/server/services/buckets";
import { positiveMoneyString } from "@/lib/validators";
import { money } from "@/lib/money";

// dentro de bucketRouter:
  fund: protectedProcedure
    .input(z.object({ bucketId: z.string().uuid(), amount: positiveMoneyString }))
    .mutation(async ({ ctx, input }) => {
      const bucket = await ctx.db.bucket.findFirst({
        where: { id: input.bucketId, userId: ctx.session.user.id, archivedAt: null },
      });
      if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      const periodStart = currentPeriodStart();
      const existing = await ctx.db.bucketPeriod.findUnique({
        where: { bucketId_periodStart: { bucketId: bucket.id, periodStart } },
      });
      const newAllocated = money(existing?.allocated.toString() ?? "0").plus(money(input.amount)).toString();
      await ctx.db.bucketPeriod.upsert({
        where: { bucketId_periodStart: { bucketId: bucket.id, periodStart } },
        create: { bucketId: bucket.id, periodStart, allocated: input.amount },
        update: { allocated: newAllocated },
      });
      return { id: bucket.id };
    }),

  reassign: protectedProcedure
    .input(z.object({ fromId: z.string().uuid(), toId: z.string().uuid(), amount: positiveMoneyString }))
    .mutation(async ({ ctx, input }) => {
      if (input.fromId === input.toId) throw new TRPCError({ code: "BAD_REQUEST", message: "Origen y destino iguales." });
      const [from, to] = await Promise.all([
        ctx.db.bucket.findFirst({ where: { id: input.fromId, userId: ctx.session.user.id, archivedAt: null } }),
        ctx.db.bucket.findFirst({ where: { id: input.toId, userId: ctx.session.user.id, archivedAt: null } }),
      ]);
      if (!from || !to) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      if (from.currency !== to.currency) throw new TRPCError({ code: "BAD_REQUEST", message: "Reasignar es entre buckets de la misma moneda." });
      const periodStart = currentPeriodStart();
      await ctx.db.$transaction(async (tx) => {
        for (const [b, sign] of [[from, -1], [to, 1]] as const) {
          const existing = await tx.bucketPeriod.findUnique({ where: { bucketId_periodStart: { bucketId: b.id, periodStart } } });
          const next = money(existing?.allocated.toString() ?? "0").plus(money(input.amount).times(sign)).toString();
          await tx.bucketPeriod.upsert({
            where: { bucketId_periodStart: { bucketId: b.id, periodStart } },
            create: { bucketId: b.id, periodStart, allocated: money(input.amount).times(sign).toString() },
            update: { allocated: next },
          });
        }
      });
      return { ok: true };
    }),
```

- [ ] **Step 4: Correr → pasa.** `mise exec -- npm run test:run -- src/server/trpc/routers/bucket-fund.test.ts` → PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/services/buckets.ts src/server/services/balances.ts src/server/trpc/routers/bucket.ts src/server/trpc/routers/bucket-fund.test.ts
git commit -m "feat(buckets): fondear y reasignar (allocated por mes)"
```

---

## Task 7: `bucket.detail` (disponible + metas + histórico) — TDD

**Files:**
- Modify: `src/server/trpc/routers/bucket.ts`
- Test: `src/server/trpc/routers/bucket-detail.test.ts`

- [ ] **Step 1: Test** — crea bucket, fondea, gasta, pide detalle; verifica `available` (string) y que `history` trae una fila del mes actual con asignado/gastado.

```ts
// ...mismo boilerplate authedCaller/resetDb...
describe("bucket.detail", () => {
  it("devuelve disponible (string) y la grilla histórica", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const b = await api.bucket.create({ name: "Super", currency: "ARS", monthlyTarget: "100000" });
    await api.bucket.fund({ bucketId: b.id, amount: "1000" });
    await api.movement.create({ type: "expense", accountFromId: acc.id, amountFrom: "300", bucketId: b.id });

    const d = await api.bucket.detail({ id: b.id });
    expect(d.name).toBe("Super");
    expect(d.available).toBe("700");
    expect(d.monthlyTarget).toBe("100000");
    expect(d.history[0].allocated).toBe("1000");
    expect(d.history[0].spent).toBe("300");
    expect(d.history[0].available).toBe("700");
  });
});
```

- [ ] **Step 2: Correr → falla.** FAIL.

- [ ] **Step 3: Implementar `detail`** (DTO con strings + `bucketHistory`)

```ts
import { bucketHistory } from "@/server/services/bucket-history";
import { bucketAvailableFor } from "@/server/services/balances";

  detail: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const bucket = await ctx.db.bucket.findFirst({
        where: { id: input.id, userId: ctx.session.user.id },
      });
      if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      const [available, periods, movements, card] = await Promise.all([
        bucketAvailableFor(ctx.db, bucket.id),
        ctx.db.bucketPeriod.findMany({ where: { bucketId: bucket.id }, select: { periodStart: true, allocated: true } }),
        ctx.db.movement.findMany({
          where: { bucketId: bucket.id },
          select: { type: true, bucketId: true, amountFrom: true, amountTo: true, occurredAt: true },
        }),
        ctx.db.account.findFirst({ where: { userId: ctx.session.user.id, paymentBucketId: bucket.id }, select: { id: true } }),
      ]);
      const history = bucketHistory(
        periods.map((p) => ({ periodStart: p.periodStart.toISOString().slice(0, 10), allocated: p.allocated.toString() })),
        movements.map((m) => ({ type: m.type, bucketId: m.bucketId, amountFrom: m.amountFrom?.toString() ?? null, amountTo: m.amountTo?.toString() ?? null, occurredAt: m.occurredAt.toISOString() })),
        bucket.id,
      );
      return {
        id: bucket.id,
        name: bucket.name,
        currency: bucket.currency,
        monthlyTarget: bucket.monthlyTarget?.toString() ?? null,
        goalTarget: bucket.goalTarget?.toString() ?? null,
        available: available.toString(),
        isPaymentBucket: card !== null,
        history,
      };
    }),
```

- [ ] **Step 4: Correr → pasa.** PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/trpc/routers/bucket.ts src/server/trpc/routers/bucket-detail.test.ts
git commit -m "feat(buckets): bucket.detail con disponible + grilla historica"
```

---

## Task 8: `income` sin bucket — TDD

**Files:**
- Modify: `src/server/services/movements.ts` (sacar `bucketId` del caso income)
- Modify: `src/server/trpc/routers/movement.ts` (sacar `bucketId` del input income)
- Test: `src/server/trpc/routers/movement.test.ts` (ajustar el test de income que asignaba bucket)

- [ ] **Step 1: Ajustar el test** — el caso "ajusta el balance de la cuenta y del bucket" usaba income con bucket. Cambiarlo: income ya no toca buckets; el bucket baja con un `expense`. Reemplazar ese `it` por:

```ts
it("income ajusta solo la cuenta; expense ajusta cuenta y bucket", async () => {
  const api = await authedCaller(userId);
  const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
  const bucket = await api.bucket.create({ name: "Super", currency: "ARS" });
  await api.bucket.fund({ bucketId: bucket.id, amount: "1000" });
  await api.movement.create({ type: "income", accountToId: acc.id, amountTo: "1000" });
  await api.movement.create({ type: "expense", accountFromId: acc.id, amountFrom: "300", bucketId: bucket.id });
  expect((await accountBalanceFor(db, acc.id)).toString()).toBe("700");
  expect((await bucketAvailableFor(db, bucket.id)).toString()).toBe("700");
});
```

(Importar `bucketAvailableFor` en el test.)

- [ ] **Step 2: Correr → falla** (income todavía acepta bucketId / o el assert no cuadra). FAIL.

- [ ] **Step 3a: `movements.ts`** — en el caso `income`, eliminar todo el bloque `if (input.bucketId) {...}` y sacar `bucketId`/`bucketDelta` del `create`. El tipo `CreateMovementInput` income queda `{ type:"income"; accountToId; amountTo; occurredAt?; description? }` (sin `bucketId`).

- [ ] **Step 3b: `movement.ts`** — en el `z.object` de income del `createInput`, eliminar la línea `bucketId: z.string().uuid().optional(),`.

- [ ] **Step 4: Correr → pasa.** `mise exec -- npm run test:run -- src/server/trpc/routers/movement.test.ts` → PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/services/movements.ts src/server/trpc/routers/movement.ts src/server/trpc/routers/movement.test.ts
git commit -m "feat(movements): income no asigna bucket (va a Para asignar)"
```

---

## Task 9: `overview` con "Para asignar" + disponible — TDD

**Files:**
- Modify: `src/server/services/overview.ts`
- Test: `src/server/trpc/routers/overview.test.ts`

- [ ] **Step 1: Reescribir el test de overview** (sin `monthlyBudget`; con `toAssign` y `available` por bucket con allocated)

```ts
it("devuelve disponible por bucket, Para asignar por moneda y marca el bucket de pago", async () => {
  const api = await authedCaller(userId);
  const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
  await api.movement.create({ type: "income", accountToId: bank.id, amountTo: "10000" });
  const b = await api.bucket.create({ name: "Super", currency: "ARS", monthlyTarget: "100000" });
  await api.bucket.fund({ bucketId: b.id, amount: "3000" });
  await api.movement.create({ type: "expense", accountFromId: bank.id, amountFrom: "500", bucketId: b.id });

  const ov = await api.overview.get();
  const bucketRow = ov.buckets.find((x) => x.id === b.id)!;
  expect(bucketRow.available).toBe("2500");      // 3000 - 500
  expect(bucketRow.monthlyTarget).toBe("100000");
  // Para asignar ARS = cuentas reales (10000-500=9500) - disponible buckets (2500) = 7000
  expect(ov.toAssign.find((t) => t.currency === "ARS")!.amount).toBe("7000");
});
```

- [ ] **Step 2: Correr → falla.** FAIL.

- [ ] **Step 3: Reescribir `getOverview`** (traer allocated por bucket; usar `bucketAvailable` y `toAssign`)

```ts
import type { PrismaClient } from "@prisma/client";
import { accountBalance, bucketAvailable, toAssign, LEG_SELECT } from "./balances";

export async function getOverview(db: PrismaClient, userId: string) {
  const [accounts, buckets, movements, periods] = await Promise.all([
    db.account.findMany({ where: { userId, archivedAt: null }, orderBy: { createdAt: "asc" } }),
    db.bucket.findMany({ where: { userId, archivedAt: null }, orderBy: { createdAt: "asc" } }),
    db.movement.findMany({ where: { userId }, select: LEG_SELECT }),
    db.bucketPeriod.findMany({
      where: { bucket: { userId } },
      select: { bucketId: true, allocated: true },
    }),
  ]);

  const allocByBucket = new Map<string, string[]>();
  for (const p of periods) {
    const arr = allocByBucket.get(p.bucketId) ?? [];
    arr.push(p.allocated.toString());
    allocByBucket.set(p.bucketId, arr);
  }
  const paymentBucketIds = new Set(accounts.map((a) => a.paymentBucketId).filter((id): id is string => id !== null));

  const bucketDtos = buckets.map((b) => {
    const allocatedTotal = (allocByBucket.get(b.id) ?? []).reduce((acc, v) => acc + Number(v), 0); // ver nota
    const available = bucketAvailable(movements, b.id, allocatedTotal);
    return {
      id: b.id,
      name: b.name,
      currency: b.currency,
      monthlyTarget: b.monthlyTarget?.toString() ?? null,
      goalTarget: b.goalTarget?.toString() ?? null,
      available: available.toString(),
      isPaymentBucket: paymentBucketIds.has(b.id),
    };
  });

  const accountDtos = accounts.map((a) => ({
    id: a.id, name: a.name, type: a.type, currency: a.currency,
    paymentBucketId: a.paymentBucketId,
    balance: accountBalance(movements, a.id).toString(),
  }));

  const currencies = ["ARS", "USD"] as const;
  const toAssignDtos = currencies.map((cur) => {
    const realBalances = accountDtos.filter((a) => a.type !== "credit_card" && a.currency === cur).map((a) => a.balance);
    const bucketAvails = bucketDtos.filter((b) => b.currency === cur).map((b) => b.available);
    return { currency: cur, amount: toAssign(realBalances, bucketAvails).toString() };
  }).filter((t) => t.amount !== "0" || accountDtos.some((a) => a.currency === t.currency));

  return { accounts: accountDtos, buckets: bucketDtos, toAssign: toAssignDtos };
}
```

> **Nota (corregir antes de implementar):** NO usar `Number(v)` para sumar montos (regla money). Reemplazar `allocatedTotal` por una suma con Decimal: `import { sum } from "@/lib/money"` y `const allocatedTotal = sum(allocByBucket.get(b.id) ?? []).toString();` Pasar ese string a `bucketAvailable`.

- [ ] **Step 4: Correr → pasa.** `mise exec -- npm run test:run -- src/server/trpc/routers/overview.test.ts` → PASS. Después la suite entera: `mise exec -- npm run test:run` y `typecheck` deberían quedar verdes salvo la UI (Tasks 10-12).

- [ ] **Step 5: Commit**

```bash
git add src/server/services/overview.ts src/server/trpc/routers/overview.test.ts
git commit -m "feat(overview): Para asignar por moneda + disponible de bucket con allocated"
```

---

## Task 10: UI — pestaña Buckets (banner Para asignar + alta sin tipo)

**Files:**
- Modify: `src/app/(dashboard)/buckets/page.tsx`
- Modify: `src/lib/format.ts` (ya no hace falta `BUCKET_TYPE_LABELS`; dejarlo o quitarlo)

- [ ] **Step 1: Reescribir `buckets/page.tsx`** (client). Cambios respecto al actual:
  - Banner arriba: por cada `ov.toAssign`, mostrar "Para asignar · {currency}: {formatCurrency(amount, currency)}" con clase verde si `Number(amount) >= 0`, roja si `< 0`.
  - Dialog "Nuevo bucket": sacar el `<select>` de tipo y los campos condicionales; dejar `name`, `currency`, y opcionales `monthlyTarget` (input) y `goalTarget` + `goalDeadline`. Llamar `api.bucket.create({ name, currency, monthlyTarget: monthlyTarget||undefined, goalTarget: goalTarget||undefined, goalDeadline: goalDeadline||undefined })`.
  - Lista: cada bucket es un `<Link href={`/buckets/${b.id}`}>` mostrando nombre, disponible `formatCurrency(b.available, b.currency)`, y si `b.monthlyTarget` un sub-texto "meta mensual {formatCurrency}". El badge "pago de tarjeta" si `b.isPaymentBucket`. Sacar el botón Archivar de acá (se mueve al detalle).
  - Mantener `api.useUtils()` + `toast`.

Patrón de referencia: el `buckets/page.tsx` actual (mismo estilo de Dialog/Input/Button, `selectClass` para selects nativos).

- [ ] **Step 2: typecheck + smoke**

Run: `mise exec -- npm run typecheck` → EXIT 0.
Levantar dev (`mise exec -- npm run dev &`) y `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/buckets` → 307 (redirect a login) sin errores de compilación en el log.

- [ ] **Step 3: Commit**

```bash
git add "src/app/(dashboard)/buckets/page.tsx" src/lib/format.ts
git commit -m "feat(ui): pestaña Buckets con Para asignar + alta sin tipo"
```

---

## Task 11: UI — detalle del bucket (`/buckets/[id]`)

**Files:**
- Create: `src/app/(dashboard)/buckets/[id]/page.tsx` (client component; usa `useParams`)

- [ ] **Step 1: Crear la página** con:
  - `const { id } = useParams<{ id: string }>();` y `const detail = api.bucket.detail.useQuery({ id });`
  - Header: nombre + disponible grande (`formatCurrency(detail.data.available, detail.data.currency)`).
  - **Fondear**: input monto + botón → `api.bucket.fund.useMutation` con `{ bucketId: id, amount }`; onSuccess invalida `bucket.detail` y `overview.get`, toast.
  - **Editar**: dialog con nombre + metas → `api.bucket.update`. **Archivar** → `api.bucket.archive` (redirige a `/buckets` onSuccess).
  - **Grilla histórica**: tabla de `detail.data.history` (mes, asignado, gastado, disponible) con `formatCurrency`.
  - Estado loading / not-found (si `detail.error`).
  - Patrón: client component, `api` de `@/trpc/react`, shadcn Card/Button/Input/Dialog (Base UI: `DialogTrigger render={<Button/>}`), selects nativos.

- [ ] **Step 2: typecheck + smoke.** `mise exec -- npm run typecheck` → 0. `curl` a `/buckets/<algún-uuid>` compila (307 a login sin error en log).

- [ ] **Step 3: Commit**

```bash
git add "src/app/(dashboard)/buckets/[id]/page.tsx"
git commit -m "feat(ui): detalle de bucket (fondear, editar, grilla historica)"
```

---

## Task 12: UI — income sin bucket + Dashboard con "Para asignar"

**Files:**
- Modify: `src/app/(dashboard)/movimientos/page.tsx`
- Modify: `src/components/dashboard-overview.tsx`

- [ ] **Step 1: `movimientos/page.tsx`** — en el caso `income` del form, eliminar el `bucketSelect(...)` (income ya no lleva bucket) y sacar `bucketId` del `create.mutate` de income. Quitar también el tipo `bucket_transfer` del selector de tipos (la reasignación vive en Buckets ahora) — sacarlo de `MOVEMENT_TYPE_LABELS` y del `switch`/render.

- [ ] **Step 2: `dashboard-overview.tsx`** — agregar arriba un bloque "Para asignar" por moneda desde `overview.data.toAssign` (verde/rojo). En la sección de buckets, reemplazar la referencia a `b.monthlyBudget`/`goalTarget` "/ meta" por: mostrar `available` y, si `monthlyTarget`, "meta {formatCurrency}". (El cálculo de `disponible` ya viene en `b.available`.)

- [ ] **Step 3: typecheck + suite + lint**

Run: `mise exec -- npm run typecheck` → 0; `mise exec -- npm run test:run` → todo verde; `mise exec -- npm run lint` → 0.

- [ ] **Step 4: Commit**

```bash
git add "src/app/(dashboard)/movimientos/page.tsx" src/components/dashboard-overview.tsx
git commit -m "feat(ui): income sin bucket + Dashboard con Para asignar"
```

---

## Task 13: E2E del flujo de sobres

**Files:**
- Create: `e2e/envelope.spec.ts`

- [ ] **Step 1: Escribir el E2E** — signup → login → crear cuenta bank ARS → income $10000 → crear bucket "Super" → entrar al detalle → fondear $3000 → cargar un gasto $500 desde Super (en /movimientos) → volver al detalle: disponible = `$ 2.500,00` y la grilla muestra asignado 3000 / gastado 500. En el dashboard: "Para asignar" ARS visible.

Patrón de robustez (ya aprendido): usar `await expect(locator).toHaveValue(/.+/)` tras `selectOption`, y `page.waitForResponse(r => r.url().includes("movement.create"))` antes de navegar. Email único por corrida (`e2e-${Date.now()}`). `test.setTimeout(60_000)`.

- [ ] **Step 2: Correr E2E** (dev server arriba; reusa por `reuseExistingServer`)

Run: `mise exec -- npx playwright test e2e/envelope.spec.ts --repeat-each=3 --workers=1`
Expected: 3/3 PASS.

- [ ] **Step 3: Limpiar usuarios de test de buckets_dev**

Run: `docker exec buckets_db_dev psql -U buckets -d buckets_dev -tAc "DELETE FROM users WHERE email LIKE 'e2e-%';"`

- [ ] **Step 4: Commit**

```bash
git add e2e/envelope.spec.ts
git commit -m "test(e2e): flujo de sobres (fondear -> gastar -> disponible/grilla)"
```

---

## Self-review (hecho por el autor del plan)

**Cobertura de la spec:**
- §3 modelo de datos → Task 1 (schema), Task 5 (bucket sin tipo).
- §4 flujo/invariantes → Tasks 6 (fund/reassign), 8 (income), 9 (Para asignar).
- §5 cálculos → Tasks 2 (disponible), 3 (toAssign), 4 (histórico), 7 (detail).
- §6 UX → Tasks 10 (banner+lista+alta), 11 (detalle), 12 (income+dashboard).
- §7 migración → Task 1. Tests → Tasks 2-9 + 13. ✓ Sin gaps.

**Notas de consistencia:**
- `bucketAvailable(movements, bucketId, allocatedTotal)` (Task 2) y `bucketAvailableFor(db, bucketId)` (Task 6) — nombres distintos a propósito (pura vs wrapper).
- `currentPeriodStart()` (Task 6) usado por `fund`/`reassign`; `bucket_periods.period_start` es `@db.Date`.
- Decimal everywhere: en overview NO usar `Number()` para sumar allocated (ver nota en Task 9, Step 3) — usar `sum` de money.ts.
- El índice unique de Prisma para el upsert es `bucketId_periodStart` (deriva de `@@unique([bucketId, periodStart])`).

**Orden de commits:** Task 1 deja typecheck roto a propósito hasta Task 5/8/9; cada task posterior corre su archivo de test aislado y al final de Task 12 la suite + typecheck + lint quedan verdes. Si se prefiere nunca romper typecheck, fusionar Task 1 dentro de Task 5 (un solo commit schema+router).
