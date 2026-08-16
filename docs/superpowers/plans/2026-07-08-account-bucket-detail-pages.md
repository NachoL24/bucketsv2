# Account & Bucket Detail Pages — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar páginas de detalle `/accounts/[id]` y `/buckets/[id]` que muestran el estado actual de la entidad y la lista de movimientos que la impactaron, navegables desde el dashboard.

**Architecture:** RSC shell (maneja auth, recibe params) + componente `"use client"` con tRPC, idéntico al patrón `DashboardHome`/`DashboardOverview` ya existente. Backend: nuevo `account.detail` en `accountRouter` y extensión de `bucket.detail` para exponer movimientos enriquecidos.

**Tech Stack:** Next.js 15 App Router (params async), tRPC v11, Prisma, Vitest (integración contra DB real), Tailwind + componentes `ui/`.

---

## File Map

| Acción | Archivo | Responsabilidad |
|--------|---------|-----------------|
| Modificar | `src/lib/format.ts` | Agregar `MOVEMENT_TYPE_LABELS` |
| Modificar | `src/server/trpc/routers/account.ts` | Nuevo procedure `account.detail` |
| Modificar | `src/server/trpc/routers/account.test.ts` | Tests de `account.detail` |
| Modificar | `src/server/trpc/routers/bucket.ts` | Extender `bucket.detail` para exponer `movements` |
| Modificar | `src/server/trpc/routers/bucket-detail.test.ts` | Tests del campo `movements` |
| Modificar | `src/components/dashboard-overview.tsx` | Convertir rows en `<Link>` |
| Crear | `src/app/(dashboard)/accounts/[id]/page.tsx` | RSC shell de cuenta |
| Crear | `src/components/account-detail.tsx` | Componente client de detalle de cuenta |
| Crear | `src/app/(dashboard)/buckets/[id]/page.tsx` | RSC shell de bucket |
| Crear | `src/components/bucket-detail.tsx` | Componente client de detalle de bucket |

---

## Task 1: `account.detail` — backend con TDD

**Files:**
- Modify: `src/server/trpc/routers/account.test.ts`
- Modify: `src/server/trpc/routers/account.ts`

- [ ] **Step 1: Agregar los tests al final de `account.test.ts`**

Agregar al final del archivo (después del último `describe` existente):

```ts
describe("account.detail", () => {
  it("retorna cuenta, saldo cero y sin movimientos", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });

    const d = await api.account.detail({ id: acc.id });

    expect(d.name).toBe("Galicia");
    expect(d.type).toBe("bank");
    expect(d.currency).toBe("ARS");
    expect(d.balance).toBe("0");
    expect(d.movements).toHaveLength(0);
  });

  it("income: monto positivo, sin contraparte", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    await api.movement.create({ type: "income", accountToId: acc.id, amountTo: "5000", description: "Sueldo" });

    const d = await api.account.detail({ id: acc.id });

    expect(d.balance).toBe("5000");
    expect(d.movements).toHaveLength(1);
    const m = d.movements[0]!;
    expect(m.type).toBe("income");
    expect(m.amount).toBe("5000");
    expect(m.currency).toBe("ARS");
    expect(m.description).toBe("Sueldo");
    expect(m.counterpartAccountName).toBeNull();
    expect(m.counterpartBucketName).toBeNull();
  });

  it("expense: monto negativo, incluye nombre del bucket", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "5000" });
    const bucket = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: bucket.id, amount: "2000" });
    await api.movement.create({ type: "expense", accountFromId: acc.id, amountFrom: "300", bucketId: bucket.id });

    const d = await api.account.detail({ id: acc.id });

    const expense = d.movements.find((m) => m.type === "expense")!;
    expect(expense.amount).toBe("-300");
    expect(expense.currency).toBe("ARS");
    expect(expense.counterpartBucketName).toBe("Super");
    expect(expense.counterpartAccountName).toBeNull();
  });

  it("transfer: contrapartes correctas en ambos extremos", async () => {
    const api = await authedCaller(userId);
    const from = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "10000" });
    const to = await api.account.create({ name: "Brubank", type: "wallet", currency: "ARS" });
    await api.movement.create({ type: "transfer", accountFromId: from.id, accountToId: to.id, amount: "2000" });

    const fromDetail = await api.account.detail({ id: from.id });
    const outbound = fromDetail.movements.find((m) => m.type === "transfer")!;
    expect(outbound.amount).toBe("-2000");
    expect(outbound.counterpartAccountName).toBe("Brubank");

    const toDetail = await api.account.detail({ id: to.id });
    const inbound = toDetail.movements.find((m) => m.type === "transfer")!;
    expect(inbound.amount).toBe("2000");
    expect(inbound.counterpartAccountName).toBe("Galicia");
  });

  it("credit_payment: signo correcto en la cuenta real (negativo) y en la tarjeta (negativo = baja deuda)", async () => {
    const api = await authedCaller(userId);
    const real = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "10000" });
    const { account: card } = await api.account.createCreditCard({ name: "Visa", currency: "ARS" });
    // Generamos deuda primero
    const category = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: category.id, amount: "5000" });
    await api.movement.create({ type: "credit_expense", accountToId: card.id, bucketId: category.id, amountTo: "1000" });
    // Ahora pagamos
    await api.movement.create({ type: "credit_payment", accountFromId: real.id, accountToId: card.id, amount: "1000" });

    const realDetail = await api.account.detail({ id: real.id });
    const payment = realDetail.movements.find((m) => m.type === "credit_payment")!;
    expect(payment.amount).toBe("-1000");
    expect(payment.counterpartAccountName).toBe("Visa");

    const cardDetail = await api.account.detail({ id: card.id });
    const cardPayment = cardDetail.movements.find((m) => m.type === "credit_payment")!;
    expect(cardPayment.amount).toBe("-1000"); // deuda baja
    expect(cardPayment.counterpartAccountName).toBe("Galicia");
  });

  it("lanza NOT_FOUND para cuenta de otro usuario", async () => {
    const otherApi = await authedCaller(otherUserId);
    const acc = await otherApi.account.create({ name: "Ajena", type: "bank", currency: "ARS" });

    const api = await authedCaller(userId);
    await expect(api.account.detail({ id: acc.id })).rejects.toThrow("Cuenta no encontrada");
  });
});
```

- [ ] **Step 2: Correr los tests — esperar que fallen con "account.detail is not a function" o similar**

```bash
npx vitest run src/server/trpc/routers/account.test.ts
```

Resultado esperado: todos los `account.detail` tests fallan.

- [ ] **Step 3: Implementar `account.detail` en `account.ts`**

Agregar dentro de `accountRouter` (después de `setBalance`, antes del cierre `}`):

```ts
  detail: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const account = await ctx.db.account.findFirst({
        where: { id: input.id, userId: ctx.session.user.id },
      });
      if (!account) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      const [balance, movements] = await Promise.all([
        accountBalanceFor(ctx.db, account.id),
        ctx.db.movement.findMany({
          where: {
            OR: [{ accountFromId: account.id }, { accountToId: account.id }],
          },
          orderBy: { occurredAt: "desc" },
          select: {
            id: true,
            type: true,
            occurredAt: true,
            description: true,
            accountFromId: true,
            accountToId: true,
            amountFrom: true,
            amountTo: true,
            currencyFrom: true,
            currencyTo: true,
            accountFrom: { select: { name: true } },
            accountTo: { select: { name: true } },
            bucket: { select: { name: true } },
          },
        }),
      ]);
      return {
        id: account.id,
        name: account.name,
        type: account.type,
        currency: account.currency,
        balance: balance.toString(),
        movements: movements.map((m) => {
          const isTo = m.accountToId === account.id;
          // credit_payment en accountTo (la tarjeta) baja la deuda → signo negativo
          const sign = isTo && m.type === "credit_payment" ? -1 : isTo ? 1 : -1;
          const rawAmount = isTo ? m.amountTo : m.amountFrom;
          return {
            id: m.id,
            type: m.type,
            occurredAt: m.occurredAt.toISOString(),
            description: m.description,
            amount: money(rawAmount!.toString()).times(sign).toString(),
            currency: isTo ? m.currencyTo! : m.currencyFrom!,
            counterpartAccountName: isTo
              ? (m.accountFrom?.name ?? null)
              : (m.accountTo?.name ?? null),
            counterpartBucketName: m.bucket?.name ?? null,
          };
        }),
      };
    }),
```

- [ ] **Step 4: Correr los tests — esperar que todos pasen**

```bash
npx vitest run src/server/trpc/routers/account.test.ts
```

Resultado esperado: todos los tests pasan (incluyendo los anteriores).

- [ ] **Step 5: Commit**

```bash
git add src/server/trpc/routers/account.ts src/server/trpc/routers/account.test.ts
git commit -m "feat(account): procedure account.detail con movimientos enriquecidos"
```

---

## Task 2: Extender `bucket.detail` para exponer `movements`

**Files:**
- Modify: `src/server/trpc/routers/bucket-detail.test.ts`
- Modify: `src/server/trpc/routers/bucket.ts`

- [ ] **Step 1: Agregar tests al final de `bucket-detail.test.ts`**

Agregar al final del archivo:

```ts
describe("bucket.detail — campo movements", () => {
  it("retorna lista de movimientos vacía si no hay ninguno", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Vacaciones", currency: "ARS" });

    const d = await api.bucket.detail({ id: b.id });

    expect(d.movements).toEqual([]);
  });

  it("expense: firmDelta negativo e incluye nombre de cuenta", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "5000" });
    const b = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: b.id, amount: "1000" });
    await api.movement.create({ type: "expense", accountFromId: acc.id, amountFrom: "300", bucketId: b.id });

    const d = await api.bucket.detail({ id: b.id });

    expect(d.movements).toHaveLength(1);
    const m = d.movements[0]!;
    expect(m.type).toBe("expense");
    expect(m.firmDelta).toBe("-300");
    expect(m.reserveDelta).toBeNull();
    expect(m.counterpartAccountName).toBe("Galicia");
    expect(m.counterpartBucketName).toBeNull();
  });

  it("bucket_transfer: firmDelta con signo correcto para origen y destino", async () => {
    const api = await authedCaller(userId);
    const vac = await api.bucket.create({ name: "Vacaciones", currency: "ARS" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: vac.id, amount: "5000" });
    await api.movement.create({ type: "bucket_transfer", bucketFromId: vac.id, bucketToId: comida.id, amount: "1000" });

    const dVac = await api.bucket.detail({ id: vac.id });
    const outbound = dVac.movements.find((m) => m.type === "bucket_transfer")!;
    expect(outbound.firmDelta).toBe("-1000");
    expect(outbound.counterpartBucketName).toBe("Comida");
    expect(outbound.counterpartAccountName).toBeNull();

    const dComida = await api.bucket.detail({ id: comida.id });
    const inbound = dComida.movements.find((m) => m.type === "bucket_transfer")!;
    expect(inbound.firmDelta).toBe("1000");
    expect(inbound.counterpartBucketName).toBe("Vacaciones");
  });

  it("movimientos ordenados más reciente primero", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "5000" });
    const b = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: b.id, amount: "2000" });
    const past = new Date("2026-01-01T10:00:00Z").toISOString();
    const recent = new Date("2026-06-01T10:00:00Z").toISOString();
    await api.movement.create({ type: "expense", accountFromId: acc.id, amountFrom: "100", bucketId: b.id, occurredAt: past });
    await api.movement.create({ type: "expense", accountFromId: acc.id, amountFrom: "200", bucketId: b.id, occurredAt: recent });

    const d = await api.bucket.detail({ id: b.id });

    expect(d.movements[0]!.occurredAt).toBe(recent);
    expect(d.movements[1]!.occurredAt).toBe(past);
  });
});
```

- [ ] **Step 2: Correr los tests — esperar que fallen**

```bash
npx vitest run src/server/trpc/routers/bucket-detail.test.ts
```

Resultado esperado: los 4 tests nuevos fallan (Property 'movements' does not exist o similar).

- [ ] **Step 3: Modificar el select de movements en `bucket.detail` dentro de `bucket.ts`**

Localizar la llamada `ctx.db.movement.findMany` dentro del handler `detail`. Reemplazar el objeto completo:

```ts
// ANTES
ctx.db.movement.findMany({
  where: { OR: [{ bucketId: bucket.id }, { bucketFromId: bucket.id }, { bucketToId: bucket.id }] },
  select: {
    type: true,
    accountFromId: true,
    accountToId: true,
    amountFrom: true,
    amountTo: true,
    currencyTo: true,
    bucketId: true,
    bucketFromId: true,
    bucketToId: true,
    bucketDelta: true,
    reserveDelta: true,
    reserveCurrency: true,
    fxRate: true,
    occurredAt: true,
    bucket: { select: { currency: true } },
  },
}),

// DESPUÉS
ctx.db.movement.findMany({
  where: { OR: [{ bucketId: bucket.id }, { bucketFromId: bucket.id }, { bucketToId: bucket.id }] },
  orderBy: { occurredAt: "desc" },
  select: {
    id: true,
    type: true,
    description: true,
    accountFromId: true,
    accountToId: true,
    amountFrom: true,
    amountTo: true,
    currencyTo: true,
    bucketId: true,
    bucketFromId: true,
    bucketToId: true,
    bucketDelta: true,
    reserveDelta: true,
    reserveCurrency: true,
    fxRate: true,
    occurredAt: true,
    bucket: { select: { currency: true } },
    accountFrom: { select: { name: true } },
    accountTo: { select: { name: true } },
    bucketFrom: { select: { name: true } },
    bucketTo: { select: { name: true } },
  },
}),
```

- [ ] **Step 4: Agregar el campo `movements` al objeto retornado por `bucket.detail`**

Localizar el `return {` final del handler `detail` en `bucket.ts`. Agregar la propiedad `movements` al final del objeto retornado (antes del cierre `}`):

```ts
movements: movements.map((m) => {
  // firmDelta: signo desde la perspectiva del bucket consultado.
  // bucket_transfer almacena bucketDelta como positivo; la dirección está en bucketFromId/bucketToId.
  // expense/credit_expense: bucketDelta ya es negativo (planToSliceFields lo niega).
  let firmDelta: string | null = null;
  if (m.bucketDelta !== null) {
    const raw = money(m.bucketDelta.toString());
    if (m.type === "bucket_transfer") {
      firmDelta = (m.bucketToId === bucket.id ? raw : raw.neg()).toString();
    } else {
      firmDelta = raw.toString();
    }
  }
  return {
    id: m.id,
    type: m.type,
    occurredAt: m.occurredAt.toISOString(),
    description: m.description,
    firmDelta,
    reserveDelta: m.reserveDelta?.toString() ?? null,
    reserveCurrency: m.reserveCurrency,
    counterpartAccountName: m.accountFrom?.name ?? m.accountTo?.name ?? null,
    counterpartBucketName:
      m.bucketToId === bucket.id
        ? (m.bucketFrom?.name ?? null)
        : (m.bucketTo?.name ?? null),
  };
}),
```

- [ ] **Step 5: Correr los tests — esperar que todos pasen**

```bash
npx vitest run src/server/trpc/routers/bucket-detail.test.ts
```

Resultado esperado: todos los tests (anteriores + nuevos) pasan.

- [ ] **Step 6: Commit**

```bash
git add src/server/trpc/routers/bucket.ts src/server/trpc/routers/bucket-detail.test.ts
git commit -m "feat(bucket): exponer movements enriquecidos en bucket.detail"
```

---

## Task 3: Dashboard — convertir rows en links navegables

**Files:**
- Modify: `src/components/dashboard-overview.tsx`

- [ ] **Step 1: Agregar el import de `Link` al inicio de `dashboard-overview.tsx`**

Agregar la siguiente línea junto a los imports existentes (después de `"use client"`):

```ts
import Link from "next/link";
```

- [ ] **Step 2: Reemplazar el `div` de cada cuenta por un `Link`**

Localizar el bloque que renderiza las cuentas. Reemplazar el elemento raíz de cada fila:

```tsx
// ANTES
<div
  key={a.id}
  className="flex items-center justify-between rounded-lg border px-4 py-3"
>

// DESPUÉS
<Link
  key={a.id}
  href={`/accounts/${a.id}`}
  className="flex items-center justify-between rounded-lg border px-4 py-3 hover:bg-muted/50 transition-colors"
>
```

Cerrar con `</Link>` en lugar de `</div>`.

- [ ] **Step 3: Reemplazar el `div` de cada bucket por un `Link`**

Localizar el bloque que renderiza los buckets. Mismo reemplazo:

```tsx
// ANTES
<div
  key={b.id}
  className="flex items-center justify-between rounded-lg border px-4 py-3"
>

// DESPUÉS
<Link
  key={b.id}
  href={`/buckets/${b.id}`}
  className="flex items-center justify-between rounded-lg border px-4 py-3 hover:bg-muted/50 transition-colors"
>
```

Cerrar con `</Link>` en lugar de `</div>`.

- [ ] **Step 4: Typecheck**

```bash
npx tsc --noEmit
```

Resultado esperado: sin errores.

- [ ] **Step 5: Commit**

```bash
git add src/components/dashboard-overview.tsx
git commit -m "feat(dashboard): cuentas y buckets navegables al detalle"
```

---

## Task 4: Constante de tipos + página de detalle de cuenta

**Files:**
- Modify: `src/lib/format.ts`
- Create: `src/app/(dashboard)/accounts/[id]/page.tsx`
- Create: `src/components/account-detail.tsx`

- [ ] **Step 1: Agregar `MOVEMENT_TYPE_LABELS` a `format.ts`**

Agregar al final del archivo `src/lib/format.ts`:

```ts
export const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  income: "Ingreso",
  expense: "Gasto",
  transfer: "Transferencia",
  exchange: "Cambio",
  bucket_transfer: "Transferencia de sobre",
  credit_expense: "Gasto con tarjeta",
  credit_payment: "Pago de tarjeta",
  adjustment: "Ajuste",
};
```

- [ ] **Step 2: Crear el RSC shell `src/app/(dashboard)/accounts/[id]/page.tsx`**

Crear el archivo con el siguiente contenido:

```tsx
import { auth } from "@/server/auth";
import { redirect } from "next/navigation";
import { AccountDetail } from "@/components/account-detail";

export default async function AccountDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session) redirect("/login");
  const { id } = await params;
  return <AccountDetail id={id} />;
}
```

- [ ] **Step 3: Crear el componente client `src/components/account-detail.tsx`**

Crear el archivo con el siguiente contenido:

```tsx
"use client";

import Link from "next/link";
import { api } from "@/trpc/react";
import {
  formatCurrency,
  ACCOUNT_TYPE_LABELS,
  MOVEMENT_TYPE_LABELS,
} from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function AccountDetail({ id }: { id: string }) {
  const detail = api.account.detail.useQuery({ id });

  if (detail.isLoading) {
    return <p className="text-sm text-muted-foreground">Cargando...</p>;
  }
  if (!detail.data) {
    return <p className="text-sm text-red-500">Cuenta no encontrada.</p>;
  }

  const { name, type, currency, balance, movements } = detail.data;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/" className="text-sm text-muted-foreground hover:underline w-fit">
        ← Resumen
      </Link>

      <div>
        <h1 className="text-2xl font-semibold">{name}</h1>
        <p className="text-sm text-muted-foreground">
          {ACCOUNT_TYPE_LABELS[type] ?? type} · {currency}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm text-muted-foreground">Saldo</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-2xl font-semibold tabular-nums">
            {formatCurrency(balance, currency)}
          </p>
        </CardContent>
      </Card>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">
          Movimientos
        </h2>
        {movements.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay movimientos todavía.
          </p>
        ) : (
          movements.map((m) => {
            const positive = Number(m.amount) >= 0;
            const counterpart = m.counterpartAccountName ?? m.counterpartBucketName;
            return (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-lg border px-4 py-3"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm">
                    {MOVEMENT_TYPE_LABELS[m.type] ?? m.type}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(m.occurredAt).toLocaleDateString("es-AR")}
                    {m.description && ` · ${m.description}`}
                    {counterpart && ` · ${counterpart}`}
                  </span>
                </div>
                <span
                  className={`text-sm tabular-nums font-medium ${
                    positive ? "text-green-600" : "text-red-600"
                  }`}
                >
                  {positive ? "+" : ""}
                  {formatCurrency(m.amount, m.currency)}
                </span>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
```

- [ ] **Step 4: Typecheck**

```bash
npx tsc --noEmit
```

Resultado esperado: sin errores.

- [ ] **Step 5: Commit**

```bash
git add src/lib/format.ts src/app/(dashboard)/accounts src/components/account-detail.tsx
git commit -m "feat(account): página de detalle con movimientos"
```

---

## Task 5: Página de detalle de bucket

**Files:**
- Create: `src/app/(dashboard)/buckets/[id]/page.tsx`
- Create: `src/components/bucket-detail.tsx`

- [ ] **Step 1: Crear el RSC shell `src/app/(dashboard)/buckets/[id]/page.tsx`**

```tsx
import { auth } from "@/server/auth";
import { redirect } from "next/navigation";
import { BucketDetail } from "@/components/bucket-detail";

export default async function BucketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session) redirect("/login");
  const { id } = await params;
  return <BucketDetail id={id} />;
}
```

- [ ] **Step 2: Crear el componente client `src/components/bucket-detail.tsx`**

```tsx
"use client";

import Link from "next/link";
import { api } from "@/trpc/react";
import { formatCurrency, MOVEMENT_TYPE_LABELS } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function BucketDetail({ id }: { id: string }) {
  const detail = api.bucket.detail.useQuery({ id });

  if (detail.isLoading) {
    return <p className="text-sm text-muted-foreground">Cargando...</p>;
  }
  if (!detail.data) {
    return <p className="text-sm text-red-500">Bucket no encontrado.</p>;
  }

  const d = detail.data;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/" className="text-sm text-muted-foreground hover:underline w-fit">
        ← Resumen
      </Link>

      <div>
        <h1 className="text-2xl font-semibold">{d.name}</h1>
        <p className="text-sm text-muted-foreground">{d.currency}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm text-muted-foreground">
              Disponible
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">
              {formatCurrency(d.available, d.currency)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm text-muted-foreground">
              Firme
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">
              {formatCurrency(d.firm, d.currency)}
            </p>
          </CardContent>
        </Card>

        {d.slices.map((s) => (
          <Card key={s.currency}>
            <CardHeader>
              <CardTitle className="text-sm text-muted-foreground">
                Reserva · {s.currency}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tabular-nums">
                {formatCurrency(s.amount, s.currency)}
              </p>
            </CardContent>
          </Card>
        ))}

        {d.debt !== null && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm text-muted-foreground">
                Deuda de tarjeta
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tabular-nums">
                {formatCurrency(d.debt, d.currency)}
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">
          Movimientos
        </h2>
        {d.movements.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay movimientos todavía.
          </p>
        ) : (
          d.movements.map((m) => {
            // Mostramos firmDelta si está; si solo hay reserveDelta, lo mostramos con su moneda.
            const impact = m.firmDelta ?? m.reserveDelta;
            const impactCurrency =
              m.firmDelta !== null
                ? d.currency
                : (m.reserveCurrency ?? d.currency);
            const counterpart =
              m.counterpartAccountName ?? m.counterpartBucketName;
            const positive = impact !== null && Number(impact) >= 0;

            return (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-lg border px-4 py-3"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm">
                    {MOVEMENT_TYPE_LABELS[m.type] ?? m.type}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(m.occurredAt).toLocaleDateString("es-AR")}
                    {m.description && ` · ${m.description}`}
                    {counterpart && ` · ${counterpart}`}
                  </span>
                </div>
                {impact !== null && (
                  <span
                    className={`text-sm tabular-nums font-medium ${
                      positive ? "text-green-600" : "text-red-600"
                    }`}
                  >
                    {positive ? "+" : ""}
                    {formatCurrency(impact, impactCurrency)}
                  </span>
                )}
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
```

- [ ] **Step 3: Typecheck**

```bash
npx tsc --noEmit
```

Resultado esperado: sin errores.

- [ ] **Step 4: Commit**

```bash
git add src/app/(dashboard)/buckets src/components/bucket-detail.tsx
git commit -m "feat(bucket): página de detalle con movimientos"
```

---

## Verificación final

- [ ] Correr la suite completa de tests unitarios:

```bash
npx vitest run
```

Todos los tests deben pasar.
