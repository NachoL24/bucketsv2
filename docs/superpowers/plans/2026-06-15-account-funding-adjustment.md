# Fondeo de cuentas (saldo inicial + puesta a punto) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir declarar el saldo inicial al crear una cuenta real y reconciliar ("puesta a punto") el saldo cuando difiere de la realidad, ambos modelados con un nuevo tipo de movimiento `adjustment`.

**Architecture:** El balance de cuenta es 100% derivado de movimientos. Se agrega un `MovementType` `adjustment` que reusa las patas de cuenta existentes (delta>0 → `accountTo`; delta<0 → `accountFrom`; monto positivo). El usuario siempre ingresa el monto ABSOLUTO; el delta lo calcula la app. El `adjustment` se crea solo desde flujos de cuenta (alta con saldo inicial y acción "Ajustar saldo"), nunca desde el form de carga de movimientos, pero sí aparece en el historial. Los reducers `accountBalance`/`toAssign`/`overview` ya son genéricos → cero cambios de lógica de balance.

**Tech Stack:** Next.js 15 (App Router), tRPC v11, Prisma 6 + Postgres, Zod, Vitest 2 (integración contra `buckets_test`), Playwright (E2E contra dev), decimal.js (`@/lib/money`).

**Spec:** `docs/superpowers/specs/2026-06-14-account-funding-adjustment-design.md`

---

## File Structure

- `prisma/schema.prisma` — agrega `adjustment` al enum `MovementType` (Task 1).
- `prisma/migrations/<ts>_add_adjustment_movement_type/` — migración del enum (Task 1).
- `src/lib/validators.ts` — nuevo `nonNegativeMoneyString` (Task 3).
- `src/server/services/movements.ts` — helper puro `adjustmentMovementData` + variante `adjustment` en `createMovement` (Task 2).
- `src/server/services/movements.test.ts` — **nuevo**: tests de integración del `adjustment` a nivel servicio (Task 2).
- `src/server/trpc/routers/account.ts` — `create` gana `initialBalance`; nueva mutation `setBalance` (Tasks 3, 4).
- `src/server/trpc/routers/account.test.ts` — tests de `initialBalance` y `setBalance` (Tasks 3, 4).
- `src/app/(dashboard)/cuentas/page.tsx` — campo "Saldo inicial" + acción "Ajustar saldo" (Task 5).
- `src/app/(dashboard)/movimientos/page.tsx` — separar tipos cargables del label del historial; agregar label "Ajuste de saldo" (Task 6).
- `e2e/account-funding.spec.ts` — **nuevo**: E2E del flujo (Task 7).

---

## Task 1: Agregar `adjustment` al enum `MovementType` + migración

**Files:**
- Modify: `prisma/schema.prisma:32-40`
- Create: `prisma/migrations/<timestamp>_add_adjustment_movement_type/migration.sql` (lo genera Prisma)

- [ ] **Step 1: Agregar el valor al enum**

En `prisma/schema.prisma`, el enum `MovementType` queda:

```prisma
enum MovementType {
  income
  expense
  transfer
  exchange
  bucket_transfer
  credit_expense
  credit_payment
  adjustment
}
```

- [ ] **Step 2: Generar y aplicar la migración a la DB de dev**

Run: `npx prisma migrate dev --name add_adjustment_movement_type`
Expected: crea `prisma/migrations/<ts>_add_adjustment_movement_type/migration.sql` con `ALTER TYPE "MovementType" ADD VALUE 'adjustment';`, la aplica a `buckets_dev` y regenera el client. Salida termina en "Your database is now in sync with your schema."

> Nota: `ALTER TYPE ... ADD VALUE` no se puede usar en la MISMA transacción donde se crea, pero acá solo lo agregamos (no lo usamos en la migración) → OK en Postgres 12+.

- [ ] **Step 3: Aplicar la migración a la DB de test**

Run:
```bash
DATABASE_URL="postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public" \
DATABASE_DIRECT_URL="postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public" \
npx prisma migrate deploy
```
Expected: "All migrations have been successfully applied." (incluida la nueva).

- [ ] **Step 4: Verificar typecheck**

Run: `npx tsc --noEmit`
Expected: EXIT 0 (el client regenerado incluye `'adjustment'` en el tipo `MovementType`).

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(movement): agrega tipo adjustment al enum MovementType"
```

---

## Task 2: Helper `adjustmentMovementData` + variante `adjustment` en `createMovement`

**Files:**
- Modify: `src/server/services/movements.ts`
- Test: `src/server/services/movements.test.ts` (crear)

- [ ] **Step 1: Escribir el test que falla**

Crear `src/server/services/movements.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "vitest";

import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
import { accountBalanceFor } from "@/server/services/balances";
import { createCreditCard } from "@/server/services/credit-cards";

let userId: string;

beforeEach(async () => {
  await resetDb();
  const u = await db.user.create({
    data: { email: "nacho@buckets.app", passwordHash: "x" },
  });
  userId = u.id;
});

async function realAccount(currency: "ARS" | "USD" = "ARS") {
  return db.account.create({
    data: { userId, name: "Galicia", type: "bank", currency },
  });
}

describe("createMovement: adjustment", () => {
  it("delta positivo entra por accountTo y sube el balance", async () => {
    const acc = await realAccount();
    const mov = await createMovement(db, userId, {
      type: "adjustment",
      accountId: acc.id,
      delta: "10000",
    });

    expect(mov.type).toBe("adjustment");
    expect(mov.accountToId).toBe(acc.id);
    expect(mov.amountTo?.toString()).toBe("10000");
    expect(mov.currencyTo).toBe("ARS");
    expect(mov.accountFromId).toBeNull();
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("10000");
  });

  it("delta negativo sale por accountFrom y baja el balance", async () => {
    const acc = await realAccount();
    await createMovement(db, userId, { type: "adjustment", accountId: acc.id, delta: "10000" });
    const mov = await createMovement(db, userId, {
      type: "adjustment",
      accountId: acc.id,
      delta: "-3000",
    });

    expect(mov.accountFromId).toBe(acc.id);
    expect(mov.amountFrom?.toString()).toBe("3000");
    expect(mov.currencyFrom).toBe("ARS");
    expect(mov.accountToId).toBeNull();
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("7000");
  });

  it("rechaza delta cero", async () => {
    const acc = await realAccount();
    await expect(
      createMovement(db, userId, { type: "adjustment", accountId: acc.id, delta: "0" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rechaza ajustar una tarjeta de crédito", async () => {
    const { account: card } = await createCreditCard(db, userId, { name: "Visa", currency: "ARS" });
    await expect(
      createMovement(db, userId, { type: "adjustment", accountId: card.id, delta: "5000" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run src/server/services/movements.test.ts`
Expected: FAIL — TypeScript/runtime error porque `createMovement` no acepta `type: "adjustment"`.

- [ ] **Step 3: Implementar el helper y la variante**

En `src/server/services/movements.ts`:

1. Ampliar imports del top:

```ts
import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import { Prisma } from "@prisma/client";
import type { PrismaClient, Currency } from "@prisma/client";

import { money } from "@/lib/money";
import { bucketBalanceFor } from "./balances";
```

2. Agregar la variante al union `CreateMovementInput` (después de `credit_payment`):

```ts
  | {
      type: "adjustment";
      accountId: string;
      delta: string; // firmado: + sube el saldo, − lo baja
      occurredAt?: string;
      description?: string;
    };
```

3. Agregar el helper puro (debajo de `assertNotPaymentBucket`, antes de `createMovement`):

```ts
// Arma el `data` de un movimiento de ajuste de saldo. ÚNICA fuente de verdad del
// mapeo signo→pata: delta>0 entra por accountTo (+), delta<0 sale por accountFrom (−),
// monto siempre positivo. No valida — lo hacen los callers.
export function adjustmentMovementData(
  account: { id: string; userId: string; currency: Currency },
  deltaSigned: string,
  occurredAt: Date,
  description?: string,
): Prisma.MovementUncheckedCreateInput {
  const delta = money(deltaSigned);
  const amount = delta.abs().toString();
  const leg = delta.gt(0)
    ? { accountToId: account.id, amountTo: amount, currencyTo: account.currency }
    : { accountFromId: account.id, amountFrom: amount, currencyFrom: account.currency };
  return {
    userId: account.userId,
    type: "adjustment",
    occurredAt,
    description,
    ...leg,
  };
}
```

4. Agregar el `case "adjustment"` dentro del `switch (input.type)` de `createMovement` (antes del cierre del switch):

```ts
    case "adjustment": {
      // Solo cuentas reales: una tarjeta no "tiene plata", tiene deuda espejada
      // por su bucket reserve (R6-C). Reconciliar deuda es otro flujo.
      const acc = await loadAccount(db, userId, input.accountId);
      if (acc.type === "credit_card") {
        badRequest("El ajuste de saldo es solo para cuentas reales (no tarjetas).");
      }
      if (money(input.delta).isZero()) {
        badRequest("El ajuste no puede ser cero.");
      }
      return db.movement.create({
        data: adjustmentMovementData(acc, input.delta, occurredAt, input.description),
      });
    }
```

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run src/server/services/movements.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/server/services/movements.ts src/server/services/movements.test.ts
git commit -m "feat(movement): variante adjustment en createMovement + helper adjustmentMovementData"
```

---

## Task 3: `account.create` con `initialBalance` opcional

**Files:**
- Modify: `src/lib/validators.ts`
- Modify: `src/server/trpc/routers/account.ts:11-31`
- Test: `src/server/trpc/routers/account.test.ts`

- [ ] **Step 1: Escribir el test que falla**

Agregar al `describe("account.create", ...)` de `src/server/trpc/routers/account.test.ts` (necesita import de `accountBalanceFor`):

```ts
// arriba del archivo, junto a los otros imports:
// import { accountBalanceFor } from "@/server/services/balances";

  it("crea la cuenta con saldo inicial vía movimiento adjustment", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
      initialBalance: "50000",
    });

    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("50000");
    const movs = await db.movement.findMany({ where: { accountToId: acc.id } });
    expect(movs).toHaveLength(1);
    expect(movs[0]!.type).toBe("adjustment");

    // El saldo inicial cae en "Para asignar" (no toca buckets).
    const ov = await api.overview.get();
    const ars = ov.toAssign.find((t) => t.currency === "ARS");
    expect(ars?.amount).toBe("50000");
  });

  it("sin saldo inicial no crea ningún movimiento", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "MP", type: "wallet", currency: "ARS" });
    const movs = await db.movement.findMany({ where: { accountToId: acc.id } });
    expect(movs).toHaveLength(0);
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("0");
  });

  it("saldo inicial 0 no crea movimiento", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({
      name: "Efectivo",
      type: "cash",
      currency: "ARS",
      initialBalance: "0",
    });
    const movs = await db.movement.findMany({ where: { accountToId: acc.id } });
    expect(movs).toHaveLength(0);
  });

  it("rechaza saldo inicial negativo", async () => {
    const api = await authedCaller(userId);
    await expect(
      api.account.create({
        name: "Galicia",
        type: "bank",
        currency: "ARS",
        initialBalance: "-100",
      }),
    ).rejects.toThrow();
  });
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run src/server/trpc/routers/account.test.ts`
Expected: FAIL — `initialBalance` no existe en el input de `create`.

- [ ] **Step 3: Agregar el validador `nonNegativeMoneyString`**

En `src/lib/validators.ts`, al final:

```ts
/** Monto mayor o igual a 0 (≥ 0). Para saldos iniciales / reales. */
export const nonNegativeMoneyString = moneyString.refine(
  (s) => money(s).gte(0),
  "El monto no puede ser negativo",
);
```

- [ ] **Step 4: Extender el router `account.create`**

En `src/server/trpc/routers/account.ts`:

1. Ampliar imports:

```ts
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { formatMoney, money } from "@/lib/money";
import { nonNegativeMoneyString } from "@/lib/validators";
import { accountBalanceFor } from "@/server/services/balances";
import { createCreditCard } from "@/server/services/credit-cards";
import { adjustmentMovementData, createMovement } from "@/server/services/movements";
import { protectedProcedure, router } from "../trpc";
```

2. `createInput` gana el campo:

```ts
const createInput = z.object({
  name: z.string().min(1),
  type: z.enum(["bank", "wallet", "cash"]),
  currency: z.enum(["ARS", "USD"]),
  groupKey: z.string().min(1).optional(),
  initialBalance: nonNegativeMoneyString.optional(),
});
```

3. Reemplazar el handler `create` por una tx interactiva:

```ts
  create: protectedProcedure
    .input(createInput)
    .mutation(async ({ ctx, input }) => {
      return ctx.db.$transaction(async (tx) => {
        const account = await tx.account.create({
          data: {
            userId: ctx.session.user.id,
            name: input.name,
            type: input.type,
            currency: input.currency,
            groupKey: input.groupKey,
          },
        });
        // Saldo inicial = primer adjustment (cae en "Para asignar"). Mismo helper
        // que la reconciliación → única fuente de verdad del signo→pata.
        if (input.initialBalance && money(input.initialBalance).gt(0)) {
          await tx.movement.create({
            data: adjustmentMovementData(account, input.initialBalance, new Date()),
          });
        }
        return account;
      });
    }),
```

> `money` y `createMovement` se importan acá porque `createMovement` lo usa Task 4. Si tu linter marca `createMovement` sin uso tras Task 3, dejá ese import para Task 4 (se usa en `setBalance`).

- [ ] **Step 5: Correr el test para verificar que pasa**

Run: `npx vitest run src/server/trpc/routers/account.test.ts`
Expected: PASS (incluye los 4 tests nuevos + los existentes).

- [ ] **Step 6: Commit**

```bash
git add src/lib/validators.ts src/server/trpc/routers/account.ts src/server/trpc/routers/account.test.ts
git commit -m "feat(account): saldo inicial opcional al crear cuenta (adjustment)"
```

---

## Task 4: Mutation `account.setBalance` (puesta a punto)

**Files:**
- Modify: `src/server/trpc/routers/account.ts`
- Test: `src/server/trpc/routers/account.test.ts`

- [ ] **Step 1: Escribir el test que falla**

Agregar un nuevo `describe` a `src/server/trpc/routers/account.test.ts`:

```ts
describe("account.setBalance", () => {
  async function bankWith(api: Awaited<ReturnType<typeof authedCaller>>, amount: string) {
    return api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
      initialBalance: amount,
    });
  }

  it("sube el saldo al monto real (delta positivo)", async () => {
    const api = await authedCaller(userId);
    const acc = await bankWith(api, "1000");
    await api.account.setBalance({ id: acc.id, targetBalance: "1500" });
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("1500");
  });

  it("baja el saldo al monto real (delta negativo)", async () => {
    const api = await authedCaller(userId);
    const acc = await bankWith(api, "1000");
    await api.account.setBalance({ id: acc.id, targetBalance: "700" });
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("700");
  });

  it("rechaza si el saldo ya coincide", async () => {
    const api = await authedCaller(userId);
    const acc = await bankWith(api, "1000");
    await expect(
      api.account.setBalance({ id: acc.id, targetBalance: "1000" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("no permite ajustar la cuenta de otro usuario (NOT_FOUND)", async () => {
    const api = await authedCaller(userId);
    const acc = await bankWith(api, "1000");
    const otherApi = await authedCaller(otherUserId);
    await expect(
      otherApi.account.setBalance({ id: acc.id, targetBalance: "5000" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rechaza ajustar una tarjeta de crédito", async () => {
    const api = await authedCaller(userId);
    const { account: card } = await api.account.createCreditCard({ name: "Visa", currency: "ARS" });
    await expect(
      api.account.setBalance({ id: card.id, targetBalance: "5000" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run src/server/trpc/routers/account.test.ts`
Expected: FAIL — `account.setBalance` no existe.

- [ ] **Step 3: Implementar `setBalance`**

En `src/server/trpc/routers/account.ts`, agregar la mutation dentro del `router({ ... })` (después de `update`):

```ts
  // Puesta a punto: el usuario ingresa el saldo REAL absoluto; la app calcula el
  // delta contra el saldo derivado y lo registra como un adjustment. Solo cuentas
  // reales. El delta cae en "Para asignar".
  setBalance: protectedProcedure
    .input(z.object({ id: z.string().uuid(), targetBalance: nonNegativeMoneyString }))
    .mutation(async ({ ctx, input }) => {
      const acc = await ctx.db.account.findFirst({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
      });
      if (!acc) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      if (acc.type === "credit_card") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "El ajuste de saldo es solo para cuentas reales (no tarjetas).",
        });
      }
      const current = await accountBalanceFor(ctx.db, acc.id);
      const delta = money(input.targetBalance).minus(current);
      if (delta.isZero()) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "El saldo ya coincide con la realidad.",
        });
      }
      return createMovement(ctx.db, ctx.session.user.id, {
        type: "adjustment",
        accountId: acc.id,
        delta: delta.toString(),
      });
    }),
```

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run src/server/trpc/routers/account.test.ts`
Expected: PASS (todos, incluido el nuevo `describe`).

- [ ] **Step 5: Correr toda la suite + typecheck**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS toda la suite, EXIT 0 en tsc.

- [ ] **Step 6: Commit**

```bash
git add src/server/trpc/routers/account.ts src/server/trpc/routers/account.test.ts
git commit -m "feat(account): setBalance para puesta a punto del saldo real"
```

---

## Task 5: UI — campo "Saldo inicial" + acción "Ajustar saldo"

**Files:**
- Modify: `src/app/(dashboard)/cuentas/page.tsx`

- [ ] **Step 1: Agregar estado para saldo inicial y ajuste**

En `CuentasPage`, junto a los otros `useState`:

```ts
  const [initialBalance, setInitialBalance] = useState("");
  const [adjustFor, setAdjustFor] = useState<{ id: string; name: string } | null>(null);
  const [target, setTarget] = useState("");
```

Y en `resetForm`, agregar:

```ts
    setInitialBalance("");
```

- [ ] **Step 2: Agregar la mutation `setBalance`**

Debajo de `archive`:

```ts
  const setBalance = api.account.setBalance.useMutation({
    onSuccess: async () => {
      await utils.overview.get.invalidate();
      setAdjustFor(null);
      setTarget("");
      toast.success("Saldo ajustado");
    },
    onError,
  });
```

- [ ] **Step 3: Pasar `initialBalance` al crear cuenta real**

En `onSubmit`, la rama no-tarjeta:

```ts
    } else {
      createAccount.mutate({
        name: name.trim(),
        type,
        currency,
        initialBalance: initialBalance.trim() || undefined,
      });
    }
```

- [ ] **Step 4: Agregar el campo "Saldo inicial" al form (solo cuentas reales)**

En el `<form>` de alta, después del bloque de Moneda y antes del `{type === "credit_card" && (...)}`:

```tsx
              {type !== "credit_card" && (
                <div className="flex flex-col gap-2">
                  <Label htmlFor="initialBalance">Saldo inicial (opcional)</Label>
                  <Input
                    id="initialBalance"
                    inputMode="decimal"
                    value={initialBalance}
                    onChange={(e) => setInitialBalance(e.target.value)}
                    placeholder="0"
                  />
                  <p className="text-xs text-muted-foreground">
                    La plata que ya tenés en esta cuenta. Queda lista para asignar.
                  </p>
                </div>
              )}
```

- [ ] **Step 5: Agregar el botón "Ajustar saldo" en cada cuenta real**

Dentro del `<div className="flex items-center gap-4">` de cada cuenta, antes del botón "Archivar":

```tsx
                  {!isCard && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setAdjustFor({ id: a.id, name: a.name });
                        setTarget("");
                      }}
                    >
                      Ajustar saldo
                    </Button>
                  )}
```

- [ ] **Step 6: Agregar el diálogo de ajuste**

Al final del `return`, justo antes de cerrar el `<div className="flex flex-col gap-4">` raíz (después del `<div className="flex flex-col gap-2">` que lista las cuentas):

```tsx
      <Dialog
        open={adjustFor !== null}
        onOpenChange={(o) => {
          if (!o) {
            setAdjustFor(null);
            setTarget("");
          }
        }}
      >
        <DialogContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (adjustFor) setBalance.mutate({ id: adjustFor.id, targetBalance: target });
            }}
            className="flex flex-col gap-4"
          >
            <DialogHeader>
              <DialogTitle>Ajustar saldo</DialogTitle>
              <DialogDescription>
                ¿Cuánta plata tenés realmente en {adjustFor?.name}? La app calcula el
                ajuste sola.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor="target">Saldo real</Label>
              <Input
                id="target"
                inputMode="decimal"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder="0"
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={setBalance.isPending}>
                {setBalance.isPending ? "Ajustando..." : "Ajustar"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
```

- [ ] **Step 7: Typecheck**

Run: `npx tsc --noEmit`
Expected: EXIT 0.

- [ ] **Step 8: Commit**

```bash
git add "src/app/(dashboard)/cuentas/page.tsx"
git commit -m "feat(ui): saldo inicial al crear cuenta + acción Ajustar saldo"
```

---

## Task 6: UI — historial muestra "Ajuste de saldo" sin que sea cargable

**Files:**
- Modify: `src/app/(dashboard)/movimientos/page.tsx:13-28,169-173,243-264`

- [ ] **Step 1: Separar tipos cargables del mapa de labels**

Reemplazar el bloque `type MovementType ...` + `MOVEMENT_TYPE_LABELS` (líneas ~13-28) por:

```ts
type MovementType =
  | "income"
  | "expense"
  | "transfer"
  | "exchange"
  | "credit_expense"
  | "credit_payment";

// Tipos que el usuario PUEDE cargar a mano (alimentan el dropdown). `adjustment`
// NO está acá: se crea solo desde flujos de cuenta (saldo inicial / ajustar saldo).
const SELECTABLE_TYPES: MovementType[] = [
  "income",
  "expense",
  "transfer",
  "exchange",
  "credit_expense",
  "credit_payment",
];

const SELECTABLE_TYPE_LABELS: Record<MovementType, string> = {
  income: "Ingreso",
  expense: "Gasto",
  transfer: "Transferencia",
  exchange: "Cambio de moneda",
  credit_expense: "Gasto con tarjeta",
  credit_payment: "Pago de tarjeta",
};

// Labels para MOSTRAR en el historial. Incluye los que no son cargables pero sí
// aparecen listados (adjustment).
const MOVEMENT_LABELS: Record<string, string> = {
  ...SELECTABLE_TYPE_LABELS,
  adjustment: "Ajuste de saldo",
};
```

- [ ] **Step 2: Alimentar el dropdown desde `SELECTABLE_TYPES`**

En el `<select id="mtype">`, reemplazar el `.map` (líneas ~169-173):

```tsx
                  {SELECTABLE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {SELECTABLE_TYPE_LABELS[t]}
                    </option>
                  ))}
```

- [ ] **Step 3: Usar `MOVEMENT_LABELS` en el render del historial**

En la lista de "Últimos movimientos", reemplazar (línea ~251):

```tsx
                    {MOVEMENT_LABELS[m.type] ?? m.type}
```

(antes era `{MOVEMENT_TYPE_LABELS[m.type as MovementType]}`).

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: EXIT 0.

- [ ] **Step 5: Commit**

```bash
git add "src/app/(dashboard)/movimientos/page.tsx"
git commit -m "feat(ui): historial muestra Ajuste de saldo sin exponerlo como tipo cargable"
```

---

## Task 7: E2E Playwright del flujo de fondeo

**Files:**
- Create: `e2e/account-funding.spec.ts`

- [ ] **Step 1: Escribir el test E2E**

Crear `e2e/account-funding.spec.ts`:

```ts
import { test, expect } from "@playwright/test";

// Fondeo de cuentas end-to-end: alta con saldo inicial → impacta balance y "Para
// asignar"; puesta a punto vía "Ajustar saldo" → corrige el balance. Corre contra
// dev (webServer = next dev -> buckets_dev). Email único por corrida.
test("fondeo de cuentas: saldo inicial → Para asignar → ajustar saldo", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const email = `e2e-${Date.now()}@buckets.app`;
  const password = "supersecret123";

  // signup + login
  await page.goto("/signup");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (mín. 8)").fill(password);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await page.waitForURL("**/login");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Resumen" })).toBeVisible();

  // alta con saldo inicial $50.000
  await page.goto("/cuentas");
  await page.getByRole("button", { name: "Nueva cuenta" }).click();
  await page.getByLabel("Nombre").fill("Galicia");
  await page.getByLabel("Saldo inicial (opcional)").fill("50000");
  await page.getByRole("button", { name: "Crear" }).click();
  await expect(page.getByText("Galicia")).toBeVisible();
  await expect(page.getByText("$ 50.000,00").first()).toBeVisible();

  // dashboard: "Para asignar" refleja los 50.000
  await page.goto("/");
  await expect(page.getByText(/Para asignar/).first()).toBeVisible();
  await expect(page.getByText("$ 50.000,00").first()).toBeVisible();

  // puesta a punto: el saldo real es $45.000
  await page.goto("/cuentas");
  await page.getByRole("button", { name: "Ajustar saldo" }).click();
  await page.getByLabel("Saldo real").fill("45000");
  const adjResp = page.waitForResponse((r) => r.url().includes("account.setBalance"));
  await page.getByRole("button", { name: "Ajustar" }).click();
  await adjResp;
  await expect(page.getByText("$ 45.000,00").first()).toBeVisible();
});
```

- [ ] **Step 2: Correr el E2E**

Run: `npx playwright test e2e/account-funding.spec.ts`
Expected: PASS (1 test). Requiere `buckets_dev` migrada (Task 1 ya la aplicó a dev).

- [ ] **Step 3: Commit**

```bash
git add e2e/account-funding.spec.ts
git commit -m "test(e2e): fondeo de cuentas (saldo inicial + ajustar saldo)"
```

---

## Verificación final

- [ ] `npx vitest run` → toda la suite verde.
- [ ] `npx tsc --noEmit` → EXIT 0.
- [ ] `npx eslint` → sin errores.
- [ ] `npx playwright test e2e/account-funding.spec.ts` → verde.
- [ ] Deploy staging-first (push a `staging`) para dogfooding, según el workflow del CEO.
