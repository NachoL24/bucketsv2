# Sobres multi-moneda — Fase 1 (núcleo) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir fondear un sobre desde el pozo de la OTRA moneda (reservar US$ para un sobre de ARS y viceversa), con "Para asignar" por moneda consciente de esas reservas, disponible del sobre = firme + estimado, conversión explícita (total/parcial) y sacar una reserva de vuelta a "Para asignar".

**Architecture:** `bucket_periods` gana **`source_currency`** (de qué pozo salió la plata) e **`indicative_rate`** (cotización destino-por-origen para el estimado; manual en v1). La clave única pasa a `(bucket_id, period_start, source_currency)`: un sobre puede tener allocated firme (source = su moneda) Y reservas en otra moneda en el mismo período. Las reglas derivadas: `Para asignar(moneda) = real(moneda) − Σ allocated cuyo source = esa moneda`; `Disponible(sobre) = Σ(allocated × indicative_rate) + efecto de movimientos`. La conversión = un `exchange` real (mueve plata, fija cotización) + re-apuntar la fila de la reserva (origen −, firme +). La diferencia de FX la maneja el usuario reasignando. El usuario mono-moneda nunca crea una fila con source ≠ moneda del sobre → el modelo colapsa al actual.

**Tech Stack:** Next.js 15 (App Router), tRPC v11, Prisma 6 + Postgres, Zod, Vitest 2 (integración contra `buckets_test`), Playwright (E2E contra dev), decimal.js (`@/lib/money`).

**Spec:** `docs/superpowers/specs/2026-06-15-multicurrency-envelopes-deferred-conversion-design.md` (Fase 1 = núcleo; la tarjeta es Fase 2, fuera de este plan).

**Convención de cotización:** `indicative_rate` = **unidades de la moneda del sobre por unidad de la moneda de origen**. Estimado = `allocated × indicative_rate`. Ej.: reserva USD en sobre ARS, rate = 1205 (ARS por USD) → 415 × 1205 ≈ $500.075. Para filas firmes (source = moneda del sobre) `indicative_rate = 1`.

---

## File Structure

- `prisma/schema.prisma` — `BucketPeriod` gana `sourceCurrency` + `indicativeRate`; `@@unique` pasa a `(bucketId, periodStart, sourceCurrency)` (Task 1).
- `prisma/migrations/<ts>_bucket_period_source_currency/` — migración (Task 1).
- `src/server/services/balances.ts` — generaliza `toAssign` (por moneda de origen) y agrega `bucketAvailableFromPeriods` (firme + estimado). `LEG_SELECT` sin cambios (Tasks 2-3).
- `src/server/services/buckets.ts` — `currentPeriodStart` ya existe; sin cambios.
- `src/server/services/reservations.ts` — **nuevo**: `convertReservation` (exchange + re-source) como servicio puro/transaccional (Task 5).
- `src/server/trpc/routers/bucket.ts` — `fund` gana `sourceCurrency`/`indicativeRate`; nuevas mutations `convert` y `removeReservation` (Tasks 4-6).
- `src/server/services/overview.ts` — usa los reducers nuevos (Task 3).
- `src/app/(dashboard)/buckets/...` — selector de moneda al fondear (solo multi-moneda), disponible firme/estimado, acciones Convertir y Sacar reserva (Task 7).
- `e2e/multicurrency.spec.ts` — **nuevo** (Task 8).

---

## Task 1: Migración — `bucket_periods` gana `source_currency` + `indicative_rate`

**Files:**
- Modify: `prisma/schema.prisma` (model `BucketPeriod`, ~líneas 118-128)
- Create: `prisma/migrations/<ts>_bucket_period_source_currency/migration.sql`

- [ ] **Step 1: Editar el modelo**

`BucketPeriod` queda:

```prisma
model BucketPeriod {
  id            String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  bucketId      String   @map("bucket_id") @db.Uuid
  periodStart   DateTime @map("period_start") @db.Date
  allocated     Decimal  @db.Decimal(18, 4)
  // De qué pozo salió la plata (default: la moneda del sobre = firme).
  sourceCurrency Currency @default(ARS) @map("source_currency")
  // Cotización destino-por-origen para el estimado (solo cuando source ≠ moneda del sobre).
  indicativeRate Decimal? @map("indicative_rate") @db.Decimal(18, 8)

  bucket Bucket @relation(fields: [bucketId], references: [id], onDelete: Cascade)

  @@unique([bucketId, periodStart, sourceCurrency])
  @@map("bucket_periods")
}
```

> El `@default(ARS)` en `sourceCurrency` es solo para que la migración pueble las filas existentes; el código SIEMPRE setea `sourceCurrency` explícito al insertar.

- [ ] **Step 2: Generar la migración (dev)**

Run: `npx prisma migrate dev --name bucket_period_source_currency`
Expected: crea la migración (DROP del unique viejo, ADD COLUMN `source_currency` con default, ADD COLUMN `indicative_rate`, nuevo unique). La aplica a `buckets_dev`. Termina en "Your database is now in sync with your schema."

- [ ] **Step 3: Backfill correcto del source_currency en las filas existentes**

La migración generada pone `source_currency = 'ARS'` por el default, pero las filas existentes deben tener la moneda DE SU BUCKET. Editar el `migration.sql` generado y agregar al final:

```sql
-- Backfill: las filas existentes son firmes en la moneda de su bucket.
UPDATE "bucket_periods" bp
SET "source_currency" = b."currency"
FROM "buckets" b
WHERE bp."bucket_id" = b."id";
```

Luego re-aplicar a dev reseteando esa migración:
Run: `npx prisma migrate reset --skip-seed --force` (dev se puede resetear; es buckets_dev)
Expected: re-aplica todas las migraciones incluido el backfill. (Si preferís no resetear: aplicá el UPDATE a mano en `buckets_dev`.)

- [ ] **Step 4: Aplicar a la DB de test**

Run:
```bash
DATABASE_URL="postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public" \
DATABASE_DIRECT_URL="postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public" \
npx prisma migrate deploy
```
Expected: "All migrations have been successfully applied."

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: EXIT 0.

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(buckets): bucket_periods con source_currency + indicative_rate"
```

---

## Task 2: Reducers puros — `toAssign` por moneda de origen + disponible firme/estimado

**Files:**
- Modify: `src/server/services/balances.ts`
- Test: `src/server/services/balances.test.ts`

**Contexto:** hoy `bucketAvailable(movements, bucketId, allocatedTotal)` recibe el allocated total como UN número, y `toAssign(realBalances, bucketAvailables)` resta el disponible de los buckets. Generalizamos para que el allocated venga desglosado por fila `(sourceCurrency, allocated, indicativeRate)`.

- [ ] **Step 1: Escribir el test que falla**

Agregar a `src/server/services/balances.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import Decimal from "decimal.js";
import {
  bucketAvailableFromPeriods,
  toAssignByCurrency,
  type PeriodRow,
} from "@/server/services/balances";

const NO_MOVS = new Decimal(0);

describe("bucketAvailableFromPeriods", () => {
  it("firme: source = moneda del sobre, sin rate", () => {
    const rows: PeriodRow[] = [{ sourceCurrency: "ARS", allocated: "500000", indicativeRate: null }];
    expect(bucketAvailableFromPeriods("ARS", rows, NO_MOVS).toString()).toBe("500000");
  });

  it("estimado: reserva USD en sobre ARS usa indicative_rate", () => {
    const rows: PeriodRow[] = [{ sourceCurrency: "USD", allocated: "415", indicativeRate: "1205" }];
    expect(bucketAvailableFromPeriods("ARS", rows, NO_MOVS).toString()).toBe("500075");
  });

  it("mezcla firme + reserva", () => {
    const rows: PeriodRow[] = [
      { sourceCurrency: "ARS", allocated: "500000", indicativeRate: null },
      { sourceCurrency: "USD", allocated: "15", indicativeRate: "1205" },
    ];
    expect(bucketAvailableFromPeriods("ARS", rows, NO_MOVS).toString()).toBe("518075");
  });
});

describe("toAssignByCurrency", () => {
  it("una reserva USD descuenta del pozo USD, no del ARS", () => {
    // real: USD 2000, ARS 0. Una fila: sobre ARS, source USD, allocated 415.
    const res = toAssignByCurrency(
      [{ currency: "USD", balance: "2000" }, { currency: "ARS", balance: "0" }],
      [{ sourceCurrency: "USD", allocated: "415" }],
    );
    expect(res.find((r) => r.currency === "USD")!.amount).toBe("1585");
    expect(res.find((r) => r.currency === "ARS")!.amount).toBe("0");
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run src/server/services/balances.test.ts`
Expected: FAIL — `bucketAvailableFromPeriods` / `toAssignByCurrency` no existen.

- [ ] **Step 3: Implementar**

En `src/server/services/balances.ts`, agregar (debajo de `bucketAvailable`). El caller pasa el **efecto de los movimientos ya calculado** (`bucketBalance(movements, bucketId)`) para no acoplar el reducer al `bucketId`:

```ts
export interface PeriodRow {
  sourceCurrency: string;
  allocated: { toString(): string } | string | number;
  indicativeRate: { toString(): string } | string | number | null;
}

// Disponible de un sobre = Σ(allocated × cotización a la moneda del sobre) + efecto
// de los movimientos. Las filas firmes (source = moneda del sobre) usan rate 1; las
// reservas (source ≠ moneda) usan su indicative_rate (estimado).
export function bucketAvailableFromPeriods(
  bucketCurrency: string,
  rows: PeriodRow[],
  movementEffect: Decimal,
): Decimal {
  let alloc = new Decimal(0);
  for (const r of rows) {
    const amount = money(String(r.allocated));
    if (r.sourceCurrency === bucketCurrency) {
      alloc = alloc.plus(amount); // firme, 1:1
    } else {
      const rate = r.indicativeRate == null ? new Decimal(0) : money(String(r.indicativeRate));
      alloc = alloc.plus(amount.times(rate)); // estimado
    }
  }
  return alloc.plus(movementEffect);
}
```

`toAssignByCurrency`:

```ts
// "Para asignar" por moneda = real(moneda) − Σ allocated cuyo source = esa moneda.
// allocated viene en su moneda de origen, así que para source = moneda ya está en esa unidad.
export function toAssignByCurrency(
  realByCurrency: Array<{ currency: string; balance: { toString(): string } | string | number }>,
  sourcedAllocations: Array<{ sourceCurrency: string; allocated: { toString(): string } | string | number }>,
): Array<{ currency: string; amount: string }> {
  return realByCurrency.map(({ currency, balance }) => {
    const assigned = sourcedAllocations
      .filter((a) => a.sourceCurrency === currency)
      .reduce((acc, a) => acc.plus(money(String(a.allocated))), new Decimal(0));
    return { currency, amount: money(String(balance)).minus(assigned).toString() };
  });
}
```

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run src/server/services/balances.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/services/balances.ts src/server/services/balances.test.ts
git commit -m "feat(balances): disponible firme/estimado + Para asignar por moneda de origen"
```

---

## Task 3: Wire `overview` y el detalle del bucket a los reducers nuevos

**Files:**
- Modify: `src/server/services/overview.ts`
- Modify: `src/server/services/balances.ts` (`bucketAvailableFor` para que use filas)
- Test: `src/server/trpc/routers/overview.test.ts`

- [ ] **Step 1: Escribir el test que falla**

Agregar a `src/server/trpc/routers/overview.test.ts` (seguí el patrón de auth/caller existente del archivo):

```ts
it("reservar USD para un sobre ARS descuenta del pozo USD, no del ARS", async () => {
  const api = await authedCaller(userId);
  const usd = await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
  await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
  const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });

  // Reservar US$415 para Comida (sobre ARS) al cambio 1205.
  await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

  const ov = await api.overview.get();
  expect(ov.toAssign.find((t) => t.currency === "USD")!.amount).toBe("1585");
  expect(ov.toAssign.find((t) => t.currency === "ARS")!.amount).toBe("0");
  // Comida disponible estimado ≈ 500075
  expect(ov.buckets.find((b) => b.id === comida.id)!.available).toBe("500075");
});
```

> Este test depende de Task 4 (`fund` con `sourceCurrency`). Si ejecutás Task 3 antes que Task 4, escribí el `fund` extendido primero o reordená: la implementación de `fund` (Task 4) y el wiring (Task 3) se pueden combinar en un mismo batch. El reviewer de spec debe verificar el resultado conjunto.

- [ ] **Step 2: Implementar el wiring en `overview.ts`**

Reescribir el cálculo de `bucketDtos` y `toAssignDtos` para usar las filas con `sourceCurrency`/`indicativeRate` y los reducers nuevos. Cargar `bucketPeriod.findMany` con `select: { bucketId, periodStart, allocated, sourceCurrency, indicativeRate }`. Para cada bucket: `movementEffect = bucketBalance(movements, b.id)`; `available = bucketAvailableFromPeriods(b.currency, rowsDelBucket, movementEffect)`. Para `toAssign`: construir `realByCurrency` (balance de cuentas reales por moneda) y `sourcedAllocations` (todas las filas con su `sourceCurrency` y `allocated`), y llamar `toAssignByCurrency`.

```ts
// dentro de getOverview, reemplazar el armado de bucketDtos y toAssignDtos:
const periodsRaw = await db.bucketPeriod.findMany({
  where: { bucket: { userId } },
  select: { bucketId: true, allocated: true, sourceCurrency: true, indicativeRate: true },
});
const rowsByBucket = new Map<string, PeriodRow[]>();
for (const p of periodsRaw) {
  const arr = rowsByBucket.get(p.bucketId) ?? [];
  arr.push({ sourceCurrency: p.sourceCurrency, allocated: p.allocated.toString(), indicativeRate: p.indicativeRate?.toString() ?? null });
  rowsByBucket.set(p.bucketId, arr);
}

const bucketDtos = buckets.map((b) => ({
  id: b.id,
  name: b.name,
  currency: b.currency,
  monthlyTarget: b.monthlyTarget?.toString() ?? null,
  goalTarget: b.goalTarget?.toString() ?? null,
  available: bucketAvailableFromPeriods(b.currency, rowsByBucket.get(b.id) ?? [], bucketBalance(movements, b.id)).toString(),
  isPaymentBucket: paymentBucketIds.has(b.id),
}));

const realByCurrency = (["ARS", "USD"] as const)
  .map((cur) => ({
    currency: cur,
    balance: sum(accountDtos.filter((a) => a.type !== "credit_card" && a.currency === cur).map((a) => a.balance)).toString(),
  }))
  .filter((r) => accountDtos.some((a) => a.currency === r.currency) || buckets.some((b) => b.currency === r.currency));

const sourcedAllocations = periodsRaw.map((p) => ({ sourceCurrency: p.sourceCurrency, allocated: p.allocated.toString() }));
const toAssignDtos = toAssignByCurrency(realByCurrency, sourcedAllocations);
```

Importar `bucketAvailableFromPeriods`, `toAssignByCurrency`, `bucketBalance`, `type PeriodRow`, `sum`. Quitar los imports/uso viejos de `bucketAvailable`/`toAssign` si quedan sin uso.

- [ ] **Step 3: Actualizar `bucketAvailableFor` (detalle del bucket)**

En `balances.ts`, reescribir `bucketAvailableFor` para leer las filas con `sourceCurrency`/`indicativeRate` y la moneda del bucket, y delegar en `bucketAvailableFromPeriods`:

```ts
export async function bucketAvailableFor(db: PrismaClient, bucketId: string): Promise<Decimal> {
  const [bucket, periods, movements] = await Promise.all([
    db.bucket.findUniqueOrThrow({ where: { id: bucketId }, select: { currency: true } }),
    db.bucketPeriod.findMany({ where: { bucketId }, select: { allocated: true, sourceCurrency: true, indicativeRate: true } }),
    db.movement.findMany({ where: { OR: [{ bucketId }, { bucketFromId: bucketId }, { bucketToId: bucketId }] }, select: LEG_SELECT }),
  ]);
  const rows: PeriodRow[] = periods.map((p) => ({ sourceCurrency: p.sourceCurrency, allocated: p.allocated.toString(), indicativeRate: p.indicativeRate?.toString() ?? null }));
  return bucketAvailableFromPeriods(bucket.currency, rows, bucketBalance(movements, bucketId));
}
```

- [ ] **Step 4: Correr la suite afectada**

Run: `npx vitest run src/server/trpc/routers/overview.test.ts src/server/trpc/routers/bucket-fund.test.ts && npx tsc --noEmit`
Expected: PASS (los tests existentes de overview/fund siguen verdes con el modelo nuevo, + el test nuevo). EXIT 0.

> Si tests existentes de `bucket-fund.test.ts` rompen por la nueva firma de `fund`, se arreglan en Task 4 (mismo batch). Coordinar: Tasks 3 y 4 conviene implementarlas juntas.

- [ ] **Step 5: Commit**

```bash
git add src/server/services/overview.ts src/server/services/balances.ts src/server/trpc/routers/overview.test.ts
git commit -m "feat(overview): disponible y Para asignar con reservas cross-moneda"
```

---

## Task 4: `bucket.fund` con `sourceCurrency` + `indicativeRate`

**Files:**
- Modify: `src/server/trpc/routers/bucket.ts` (`fund`, ~líneas 68-88)
- Test: `src/server/trpc/routers/bucket-fund.test.ts`

- [ ] **Step 1: Escribir el test que falla**

Agregar a `src/server/trpc/routers/bucket-fund.test.ts`:

```ts
it("fondear con moneda de origen distinta crea una fila de reserva", async () => {
  const api = await authedCaller(userId);
  const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
  await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

  const rows = await db.bucketPeriod.findMany({ where: { bucketId: comida.id } });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.sourceCurrency).toBe("USD");
  expect(rows[0]!.allocated.toString()).toBe("415");
  expect(rows[0]!.indicativeRate!.toString()).toBe("1205");
});

it("fondear sin sourceCurrency usa la moneda del sobre (firme, sin rate)", async () => {
  const api = await authedCaller(userId);
  const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
  await api.bucket.fund({ bucketId: comida.id, amount: "1000" });
  const rows = await db.bucketPeriod.findMany({ where: { bucketId: comida.id } });
  expect(rows[0]!.sourceCurrency).toBe("ARS");
  expect(rows[0]!.indicativeRate).toBeNull();
});

it("fondear con source ≠ moneda del sobre exige indicativeRate", async () => {
  const api = await authedCaller(userId);
  const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
  await expect(
    api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD" }),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run src/server/trpc/routers/bucket-fund.test.ts`
Expected: FAIL — `fund` no acepta `sourceCurrency`.

- [ ] **Step 3: Implementar el `fund` extendido**

Reemplazar el handler `fund` en `bucket.ts`:

```ts
  fund: protectedProcedure
    .input(z.object({
      bucketId: z.string().uuid(),
      amount: positiveMoneyString,
      sourceCurrency: currency.optional(),
      indicativeRate: positiveMoneyString.optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const bucket = await ctx.db.bucket.findFirst({
        where: { id: input.bucketId, userId: ctx.session.user.id, archivedAt: null },
      });
      if (!bucket) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      const sourceCurrency = input.sourceCurrency ?? bucket.currency;
      const isReservation = sourceCurrency !== bucket.currency;
      if (isReservation && !input.indicativeRate) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Reservar desde otra moneda necesita una cotización." });
      }
      const indicativeRate = isReservation ? input.indicativeRate! : null;
      const periodStart = currentPeriodStart();
      const existing = await ctx.db.bucketPeriod.findUnique({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency } },
      });
      const next = money(existing?.allocated.toString() ?? "0").plus(money(input.amount)).toString();
      await ctx.db.bucketPeriod.upsert({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency } },
        create: { bucketId: bucket.id, periodStart, allocated: input.amount, sourceCurrency, indicativeRate },
        update: { allocated: next, indicativeRate },
      });
      return { id: bucket.id };
    }),
```

> Nota: el nombre del índice compuesto en Prisma Client es `bucketId_periodStart_sourceCurrency` (deriva del `@@unique`). Verificá el nombre exacto en el client generado tras Task 1.

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run src/server/trpc/routers/bucket-fund.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/trpc/routers/bucket.ts src/server/trpc/routers/bucket-fund.test.ts
git commit -m "feat(buckets): fund con moneda de origen + cotización (reservar cross-moneda)"
```

---

## Task 5: `bucket.convert` — realizar una reserva (exchange + re-source)

**Files:**
- Create: `src/server/services/reservations.ts`
- Modify: `src/server/trpc/routers/bucket.ts` (nueva mutation `convert`)
- Test: `src/server/trpc/routers/bucket-convert.test.ts` (crear)

**Mecánica:** convertir `amount` (en la moneda de ORIGEN de la reserva) a la cotización real `rate`. Crea un `exchange` (cuenta origen → cuenta destino, montos `amount` y `amount×rate`) y re-apunta el período: baja la fila `sourceCurrency=origen` en `amount`, sube la fila firme `sourceCurrency=monedaDelSobre` en `amount×rate`.

- [ ] **Step 1: Escribir el test que falla**

Crear `src/server/trpc/routers/bucket-convert.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { accountBalanceFor, bucketAvailableFor } from "@/server/services/balances";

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

describe("bucket.convert", () => {
  it("convierte parte de la reserva: exchange real + sobre firme + vuelto reservado", async () => {
    const api = await authedCaller(userId);
    const walbit = await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    const galicia = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

    // Convierte US$400 a 1250 → entran $500.000.
    await api.bucket.convert({
      bucketId: comida.id,
      sourceCurrency: "USD",
      amount: "400",
      rate: "1250",
      fromAccountId: walbit.id,
      toAccountId: galicia.id,
    });

    // Cuentas reales: Walbit 1600, Galicia 500000.
    expect((await accountBalanceFor(db, walbit.id)).toString()).toBe("1600");
    expect((await accountBalanceFor(db, galicia.id)).toString()).toBe("500000");

    // Filas del período: USD 15 (vuelto reservado) + ARS 500000 (firme).
    const rows = await db.bucketPeriod.findMany({ where: { bucketId: comida.id }, orderBy: { sourceCurrency: "asc" } });
    const ars = rows.find((r) => r.sourceCurrency === "ARS")!;
    const usd = rows.find((r) => r.sourceCurrency === "USD")!;
    expect(ars.allocated.toString()).toBe("500000");
    expect(usd.allocated.toString()).toBe("15");

    // Disponible Comida = 500000 firme + 15×1205 estimado = 518075.
    expect((await bucketAvailableFor(db, comida.id)).toString()).toBe("518075");
  });

  it("rechaza convertir más de lo reservado en esa moneda", async () => {
    const api = await authedCaller(userId);
    const walbit = await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    const galicia = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });
    await expect(
      api.bucket.convert({ bucketId: comida.id, sourceCurrency: "USD", amount: "500", rate: "1250", fromAccountId: walbit.id, toAccountId: galicia.id }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run src/server/trpc/routers/bucket-convert.test.ts`
Expected: FAIL — `bucket.convert` no existe.

- [ ] **Step 3: Implementar el servicio `convertReservation`**

Crear `src/server/services/reservations.ts`:

```ts
import { TRPCError } from "@trpc/server";
import type { PrismaClient, Currency } from "@prisma/client";
import { money } from "@/lib/money";
import { currentPeriodStart } from "@/server/services/buckets";

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

interface ConvertInput {
  bucketId: string;
  sourceCurrency: Currency;
  amount: string;      // en la moneda de origen
  rate: string;        // moneda del sobre por unidad de origen (cotización real)
  fromAccountId: string; // cuenta de la moneda de origen
  toAccountId: string;   // cuenta de la moneda del sobre
}

// Convierte parte (o todo) de una reserva: exchange real + re-source del período.
export async function convertReservation(db: PrismaClient, userId: string, input: ConvertInput) {
  return db.$transaction(async (tx) => {
    const bucket = await tx.bucket.findFirst({ where: { id: input.bucketId, userId, archivedAt: null } });
    if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
    if (input.sourceCurrency === bucket.currency) badRequest("No hay reserva en otra moneda para convertir.");

    const periodStart = currentPeriodStart();
    const reserve = await tx.bucketPeriod.findUnique({
      where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: input.sourceCurrency } },
    });
    const reserved = money(reserve?.allocated.toString() ?? "0");
    const amount = money(input.amount);
    if (amount.lte(0)) badRequest("El monto a convertir debe ser mayor a 0.");
    if (amount.gt(reserved)) badRequest("No podés convertir más de lo reservado en esa moneda.");

    const from = await tx.account.findFirst({ where: { id: input.fromAccountId, userId, archivedAt: null } });
    const to = await tx.account.findFirst({ where: { id: input.toAccountId, userId, archivedAt: null } });
    if (!from || !to) throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
    if (from.currency !== input.sourceCurrency) badRequest("La cuenta de origen debe ser de la moneda de la reserva.");
    if (to.currency !== bucket.currency) badRequest("La cuenta de destino debe ser de la moneda del sobre.");

    const toAmount = amount.times(money(input.rate)); // pesos que entran

    // 1) Exchange real (mueve plata, fija cotización).
    await tx.movement.create({
      data: {
        userId, type: "exchange", occurredAt: new Date(),
        accountFromId: from.id, accountToId: to.id,
        amountFrom: amount.toString(), amountTo: toAmount.toString(),
        currencyFrom: from.currency, currencyTo: to.currency,
        fxRate: money(input.rate).toString(),
      },
    });

    // 2) Re-source: baja la reserva (origen), sube el firme (moneda del sobre).
    const reservedNext = reserved.minus(amount).toString();
    await tx.bucketPeriod.update({
      where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: input.sourceCurrency } },
      data: { allocated: reservedNext },
    });
    const firme = await tx.bucketPeriod.findUnique({
      where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: bucket.currency } },
    });
    const firmeNext = money(firme?.allocated.toString() ?? "0").plus(toAmount).toString();
    await tx.bucketPeriod.upsert({
      where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: bucket.currency } },
      create: { bucketId: bucket.id, periodStart, allocated: toAmount.toString(), sourceCurrency: bucket.currency, indicativeRate: null },
      update: { allocated: firmeNext },
    });

    return { ok: true };
  });
}
```

> El vuelto queda como la fila de reserva con `allocated` reducido (US$15). Sacarlo a "Para asignar" es la acción de Task 6, no acá (decisión de UX del spec §6).

- [ ] **Step 4: Exponer la mutation en `bucket.ts`**

Agregar al `bucketRouter` (importar `convertReservation` de `@/server/services/reservations`):

```ts
  convert: protectedProcedure
    .input(z.object({
      bucketId: z.string().uuid(),
      sourceCurrency: currency,
      amount: positiveMoneyString,
      rate: positiveMoneyString,
      fromAccountId: z.string().uuid(),
      toAccountId: z.string().uuid(),
    }))
    .mutation(({ ctx, input }) => convertReservation(ctx.db, ctx.session.user.id, input)),
```

- [ ] **Step 5: Correr el test para verificar que pasa**

Run: `npx vitest run src/server/trpc/routers/bucket-convert.test.ts && npx tsc --noEmit`
Expected: PASS, EXIT 0.

- [ ] **Step 6: Commit**

```bash
git add src/server/services/reservations.ts src/server/trpc/routers/bucket.ts src/server/trpc/routers/bucket-convert.test.ts
git commit -m "feat(buckets): convertir una reserva (exchange real + re-source del período)"
```

---

## Task 6: `bucket.removeReservation` — sacar una reserva a "Para asignar"

**Files:**
- Modify: `src/server/trpc/routers/bucket.ts`
- Test: `src/server/trpc/routers/bucket-convert.test.ts`

- [ ] **Step 1: Escribir el test que falla**

Agregar a `bucket-convert.test.ts`:

```ts
describe("bucket.removeReservation", () => {
  it("saca parte de la reserva: baja allocated y libera Para asignar de esa moneda", async () => {
    const api = await authedCaller(userId);
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

    await api.bucket.removeReservation({ bucketId: comida.id, sourceCurrency: "USD", amount: "15" });

    const row = await db.bucketPeriod.findFirst({ where: { bucketId: comida.id, sourceCurrency: "USD" } });
    expect(row!.allocated.toString()).toBe("400");

    const ov = await api.overview.get();
    expect(ov.toAssign.find((t) => t.currency === "USD")!.amount).toBe("1600"); // 2000 − 400
  });

  it("rechaza sacar más de lo reservado", async () => {
    const api = await authedCaller(userId);
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });
    await expect(
      api.bucket.removeReservation({ bucketId: comida.id, sourceCurrency: "USD", amount: "500" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run src/server/trpc/routers/bucket-convert.test.ts`
Expected: FAIL — `bucket.removeReservation` no existe.

- [ ] **Step 3: Implementar la mutation**

En `bucket.ts`:

```ts
  removeReservation: protectedProcedure
    .input(z.object({ bucketId: z.string().uuid(), sourceCurrency: currency, amount: positiveMoneyString }))
    .mutation(async ({ ctx, input }) => {
      const bucket = await ctx.db.bucket.findFirst({
        where: { id: input.bucketId, userId: ctx.session.user.id, archivedAt: null },
      });
      if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      if (input.sourceCurrency === bucket.currency) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Eso es fondeo firme, no una reserva; usá reasignar." });
      }
      const periodStart = currentPeriodStart();
      const row = await ctx.db.bucketPeriod.findUnique({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: input.sourceCurrency } },
      });
      const reserved = money(row?.allocated.toString() ?? "0");
      if (money(input.amount).gt(reserved)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "No podés sacar más de lo reservado." });
      }
      await ctx.db.bucketPeriod.update({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: input.sourceCurrency } },
        data: { allocated: reserved.minus(money(input.amount)).toString() },
      });
      return { ok: true };
    }),
```

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run src/server/trpc/routers/bucket-convert.test.ts && npx tsc --noEmit`
Expected: PASS, EXIT 0.

- [ ] **Step 5: Commit**

```bash
git add src/server/trpc/routers/bucket.ts src/server/trpc/routers/bucket-convert.test.ts
git commit -m "feat(buckets): sacar una reserva de vuelta a Para asignar"
```

---

## Task 7: UI — fondear con moneda (solo multi-moneda), disponible firme/estimado, Convertir, Sacar reserva

**Files:**
- Modify: `src/app/(dashboard)/buckets/page.tsx` y/o el detalle del bucket (`src/app/(dashboard)/buckets/[id]/...`). Leer ambos primero para ubicar dónde vive el "Fondear" y el "disponible".

**Contexto a leer antes de tocar:** `fd . "src/app/(dashboard)/buckets" --type f` y leer la página de lista y la de detalle. El selector de moneda al fondear debe aparecer **solo si** hay cuentas/sobres en más de una moneda (`overview.data.toAssign.length > 1` o `accounts` con monedas distintas).

- [ ] **Step 1: Selector de moneda + cotización en "Fondear" (solo multi-moneda)**

En el form de Fondear, si el usuario tiene más de una moneda, agregar un `<select>` "¿con qué moneda?" (default: la del sobre) y, cuando la elegida ≠ la del sobre, un `<Input>` "Cotización (1 {origen} = ? {sobre})". Pasar `sourceCurrency`/`indicativeRate` a `api.bucket.fund.mutate`. Si es la moneda del sobre, no mandar esos campos.

- [ ] **Step 2: Mostrar disponible firme vs estimado**

En la lista y el detalle, cuando el bucket tiene filas reservadas en otra moneda, marcar la parte estimada. MVP: mostrar el `available` (ya viene calculado por overview) con un sufijo "estimado" si hay reservas cross-moneda. (El desglose fino firme/estimado por moneda se puede mejorar después; MVP = etiqueta.)

- [ ] **Step 3: Acción "Convertir"**

En el detalle del bucket, si hay reservas en otra moneda, botón "Convertir" → diálogo: cuánto (en la moneda de la reserva), cotización real, cuenta origen (de esa moneda) y cuenta destino (de la moneda del sobre). Llama `api.bucket.convert.mutate`. `onSuccess`: invalidar `overview.get`, `movement.list` y el detalle.

- [ ] **Step 4: Acción "Sacar reserva"**

Junto a Convertir, botón "Sacar a Para asignar" → diálogo: cuánto y de qué moneda. Llama `api.bucket.removeReservation.mutate`. `onSuccess`: invalidar `overview.get` y el detalle.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: EXIT 0.

- [ ] **Step 6: Commit**

```bash
git add "src/app/(dashboard)/buckets"
git commit -m "feat(ui): fondear cross-moneda, convertir y sacar reservas"
```

> Esta task es de UI sin test unitario; la cubre el E2E de Task 8. Seguí los patrones de los diálogos existentes (base-ui: `DialogTrigger render={...}`).

---

## Task 8: E2E del flujo cross-moneda

**Files:**
- Create: `e2e/multicurrency.spec.ts`

- [ ] **Step 1: Escribir el E2E**

Crear `e2e/multicurrency.spec.ts` siguiendo el patrón de `e2e/envelope.spec.ts` (signup/login). Flujo: crear cuenta USD (Walbit, saldo inicial 2000) + cuenta ARS (Galicia) + sobre ARS (Comida) → **fondear Comida con US$415 a 1205** → dashboard: "Para asignar USD" baja a 1585 y "Para asignar ARS" queda en 0 (no rojo) → **convertir US$400 a 1250** (Walbit→Galicia) → Comida muestra $500.000 firmes (+ vuelto), Galicia con $500.000. Usar `page.waitForResponse` sobre `bucket.fund` y `bucket.convert`. Email único por corrida.

- [ ] **Step 2: Correr el E2E**

Run: `npx playwright test e2e/multicurrency.spec.ts`
Expected: PASS. (Requiere `buckets_dev` migrada — Task 1 ya la aplicó.)

- [ ] **Step 3: Commit**

```bash
git add e2e/multicurrency.spec.ts
git commit -m "test(e2e): flujo de sobres cross-moneda (reservar → convertir)"
```

---

## Verificación final

- [ ] `npx vitest run` → toda la suite verde.
- [ ] `npx tsc --noEmit` → EXIT 0.
- [ ] `npx eslint` → sin errores.
- [ ] `npx playwright test` → verde.
- [ ] Revisar que el usuario mono-moneda no vea el selector de moneda ni acciones nuevas (degradación §2.7).
- [ ] Deploy staging-first para dogfooding.

## Notas para el plan de Fase 2 (tarjeta — NO en este plan)

- El `credit_expense` debe propagar la `source_currency` al mover valor categoría → sobre de pago, para que lo comprometido siga descontando del pozo USD y "Para asignar ARS" no se vaya a negativo durante el mes (spec §5). Es el punto interno más delicado y se diseña en el plan de Fase 2.
