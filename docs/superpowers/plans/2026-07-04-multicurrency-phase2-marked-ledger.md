# Fase 2 Multi-moneda — Marca en el Ledger — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gastos y tarjeta cross-moneda con conversión diferida: la marca de moneda de origen viaja en el ledger (slices por moneda, todo derivado), split "mi parte", cotización de referencia por usuario, y UI unificada de gasto/transferencia.

**Architecture:** Enfoque B del spec (`docs/superpowers/specs/2026-07-04-multicurrency-phase2-marked-ledger-design.md`): dos columnas nuevas en `Movement` (`reserveDelta` + `reserveCurrency`) marcan el consumo/aporte a slices de reserva; `bucketDelta` pasa a ser siempre la parte firme. Los reducers de `balances.ts` se vuelven slice-aware; `movements.ts` gana el algoritmo de consumo; el bucket de pago recibe los mismos slices que entrega la categoría (regla de oro). Nada se almacena: borrar un movimiento restaura todo.

**Tech Stack:** Next.js + tRPC + Prisma (Postgres) + decimal.js + vitest + Playwright. Montos SIEMPRE como string vía `money()` (regla dura de `src/lib/money.ts`).

**Convención FX de este plan:** `Movement.fxRate` y `User.fxRateUsdArs` se normalizan SIEMPRE como **pesos por dólar (ARS per USD)**. Solo existen ARS y USD. El helper `fxConvert` hace todas las conversiones; nunca operar rates a mano.

---

## Task 1: Migración de schema (aditiva, sin backfill)

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_phase2_marked_ledger/migration.sql` (la genera prisma)

- [ ] **Step 1: Editar el schema**

En `model User`, después de `defaultCurrency`:

```prisma
  // Cotización de referencia (pesos por dólar). La setea el usuario a mano;
  // valúa TODOS los estimados en vivo y pre-carga formularios. Nullable: el
  // usuario mono-moneda nunca la ve ni la necesita.
  fxRateUsdArs Decimal? @map("fx_rate_usd_ars") @db.Decimal(18, 8)
```

En `model Movement`, después de `bucketDelta`:

```prisma
  // Fase 2 multi-moneda: delta al slice de RESERVA del bucket primario (bucketId)
  // en reserveCurrency (positivo entra, negativo sale). bucketDelta pasa a ser
  // siempre la parte FIRME (moneda del sobre). Null = movimiento sin marca
  // (comportamiento pre-Fase 2). Ver spec 2026-07-04 §3.
  reserveDelta    Decimal?  @map("reserve_delta") @db.Decimal(18, 4)
  reserveCurrency Currency? @map("reserve_currency")
```

- [ ] **Step 2: Generar y aplicar la migración**

Run: `npx prisma migrate dev --name phase2_marked_ledger`
Expected: migración creada y aplicada, client regenerado, sin warnings de data loss.

- [ ] **Step 3: Verificar que los tests existentes siguen verdes**

Run: `npx vitest run`
Expected: todos PASS (la migración es aditiva).

- [ ] **Step 4: Commit**

```bash
git add prisma/
git commit -m "feat(db): columnas reserve_delta/reserve_currency en movements y fx_rate_usd_ars en users"
```

---

## Task 2: Helper `fxConvert` + reducer de efectos por slice

**Files:**
- Modify: `src/lib/money.ts` (agregar `fxConvert`)
- Modify: `src/server/services/balances.ts` (extender `MovementLeg` y `LEG_SELECT`, agregar `bucketSliceEffects`)
- Test: `src/lib/money.test.ts`, `src/server/services/balances.test.ts`

- [ ] **Step 1: Tests de `fxConvert` (fallan)**

En `src/lib/money.test.ts`:

```ts
import { fxConvert, money } from "./money";

describe("fxConvert", () => {
  it("misma moneda: identidad", () => {
    expect(fxConvert(money("100"), "ARS", "ARS", money("1300")).toString()).toBe("100");
  });
  it("USD→ARS multiplica por arsPerUsd", () => {
    expect(fxConvert(money("70"), "USD", "ARS", money("1300")).toString()).toBe("91000");
  });
  it("ARS→USD divide por arsPerUsd", () => {
    expect(fxConvert(money("91000"), "ARS", "USD", money("1300")).toString()).toBe("70");
  });
});
```

- [ ] **Step 2: Run para ver FAIL** — `npx vitest run src/lib/money.test.ts` → FAIL "fxConvert is not exported"

- [ ] **Step 3: Implementar `fxConvert` en `src/lib/money.ts`**

```ts
/**
 * Convierte entre ARS y USD con la cotización normalizada como PESOS POR DÓLAR.
 * Única función de conversión de la app: nunca operar rates a mano.
 */
export function fxConvert(
  amount: Decimal,
  from: string,
  to: string,
  arsPerUsd: Decimal,
): Decimal {
  if (from === to) return amount;
  if (from === "USD" && to === "ARS") return amount.times(arsPerUsd);
  if (from === "ARS" && to === "USD") return amount.div(arsPerUsd);
  throw new Error(`Par de monedas no soportado: ${from}→${to}`);
}
```

- [ ] **Step 4: Run** — `npx vitest run src/lib/money.test.ts` → PASS

- [ ] **Step 5: Tests de `bucketSliceEffects` (fallan)**

En `src/server/services/balances.test.ts` (usa el helper `mk` existente; extenderlo con los campos nuevos en su default: `reserveDelta: null, reserveCurrency: null, fxRate: null, currencyTo: null, bucketCurrency: null`):

```ts
import { bucketSliceEffects } from "./balances";

describe("bucketSliceEffects", () => {
  it("expense marcado: firme y reserva por separado", () => {
    // Gasto US$100 con cuenta USD contra sobre ARS: consumió US$30 de reserva
    // + $91.000 firmes (70 × 1300).
    const movs = [mk({
      type: "expense", bucketId: "b1",
      bucketDelta: "-91000", reserveDelta: "-30", reserveCurrency: "USD", fxRate: "1300",
    })];
    const fx = bucketSliceEffects(movs, "b1", "ARS");
    expect(fx.firm.toString()).toBe("-91000");
    expect(fx.reserves.USD.toString()).toBe("-30");
  });

  it("expense legado (sin marca): bucketDelta va todo a firme", () => {
    const movs = [mk({ type: "expense", bucketId: "b1", bucketDelta: "-5000" })];
    const fx = bucketSliceEffects(movs, "b1", "ARS");
    expect(fx.firm.toString()).toBe("-5000");
    expect(Object.keys(fx.reserves)).toHaveLength(0);
  });

  it("credit_expense legado: categoría baja y reserva de pago sube por amountTo", () => {
    const movs = [mk({ type: "credit_expense", bucketId: "cat", bucketToId: "pago", amountTo: "5000" })];
    expect(bucketSliceEffects(movs, "cat", "ARS").firm.toString()).toBe("-5000");
    expect(bucketSliceEffects(movs, "pago", "ARS").firm.toString()).toBe("5000");
  });

  it("credit_expense flujo 2: el slice USD viaja de la categoría al bucket de pago", () => {
    // Gasto $200.000 con Visa ARS; la categoría ARS entregó US$153.85 de su reserva.
    const movs = [mk({
      type: "credit_expense", bucketId: "cat", bucketToId: "pago",
      amountTo: "200000", currencyTo: "ARS", bucketCurrency: "ARS",
      bucketDelta: null, reserveDelta: "-153.85", reserveCurrency: "USD", fxRate: "1300",
    })];
    const cat = bucketSliceEffects(movs, "cat", "ARS");
    expect(cat.firm.toString()).toBe("0");
    expect(cat.reserves.USD.toString()).toBe("-153.85");
    const pago = bucketSliceEffects(movs, "pago", "ARS");
    expect(pago.reserves.USD.toString()).toBe("153.85");
    // Split diff = 200000 − fxConvert(153.85 USD→ARS, 1300) = 200000 − 200005 → clamp 0
    // (153.85 redondeado; el residuo de redondeo se clampa a 0, nunca negativo).
    expect(pago.firm.gte(0)).toBe(true);
  });

  it("credit_expense flujo 1 (Uruguay): US$30 de reserva + $91.000 firmes; el pago USD recibe firme USD + slice ARS", () => {
    const movs = [mk({
      type: "credit_expense", bucketId: "cat", bucketToId: "pago",
      amountTo: "100", currencyTo: "USD", bucketCurrency: "ARS",
      bucketDelta: "-91000", reserveDelta: "-30", reserveCurrency: "USD", fxRate: "1300",
    })];
    const cat = bucketSliceEffects(movs, "cat", "ARS");
    expect(cat.firm.toString()).toBe("-91000");
    expect(cat.reserves.USD.toString()).toBe("-30");
    const pago = bucketSliceEffects(movs, "pago", "USD");
    // Recibe: 30 USD (misma moneda que el pago → firme) + slice ARS 91000
    // + split diff = 100 − 30 − fxConvert(91000→USD) = 100 − 30 − 70 = 0.
    expect(pago.firm.toString()).toBe("30");
    expect(pago.reserves.ARS.toString()).toBe("91000");
  });

  it("credit_expense con split: la diferencia llega firme al bucket de pago en moneda tarjeta", () => {
    // $100.000 con tarjeta ARS, mi parte $60.000 (todo firme), categoría ARS.
    const movs = [mk({
      type: "credit_expense", bucketId: "cat", bucketToId: "pago",
      amountTo: "100000", currencyTo: "ARS", bucketCurrency: "ARS",
      bucketDelta: "-60000", reserveDelta: null, fxRate: null,
    })];
    expect(bucketSliceEffects(movs, "cat", "ARS").firm.toString()).toBe("-60000");
    expect(bucketSliceEffects(movs, "pago", "ARS").firm.toString()).toBe("100000");
  });

  it("exchange marcado (conversión sobre bucket de pago): reserva baja, firme sube", () => {
    const movs = [mk({
      type: "exchange", bucketId: "pago",
      bucketDelta: "207700", reserveDelta: "-153.85", reserveCurrency: "USD", fxRate: "1350",
    })];
    const fx = bucketSliceEffects(movs, "pago", "ARS");
    expect(fx.firm.toString()).toBe("207700");
    expect(fx.reserves.USD.toString()).toBe("-153.85");
  });

  it("credit_payment y bucket_transfer: firme, como siempre", () => {
    const movs = [
      mk({ type: "credit_payment", bucketFromId: "pago", amountFrom: "200000" }),
      mk({ type: "bucket_transfer", bucketFromId: "pago", bucketDelta: "7700" }),
    ];
    const fx = bucketSliceEffects(movs, "pago", "ARS");
    expect(fx.firm.toString()).toBe("-207700");
  });
});
```

- [ ] **Step 6: Run para ver FAIL** — `npx vitest run src/server/services/balances.test.ts`

- [ ] **Step 7: Implementar en `src/server/services/balances.ts`**

Extender `MovementLeg` y `LEG_SELECT`:

```ts
export interface MovementLeg {
  type: string;
  accountFromId: string | null;
  accountToId: string | null;
  amountFrom: { toString(): string } | string | number | null;
  amountTo: { toString(): string } | string | number | null;
  currencyTo: string | null;
  bucketId: string | null;
  bucketFromId: string | null;
  bucketToId: string | null;
  bucketDelta: { toString(): string } | string | number | null;
  reserveDelta: { toString(): string } | string | number | null;
  reserveCurrency: string | null;
  fxRate: { toString(): string } | string | number | null;
  /** Moneda del bucket primario (bucketId). Prisma: `bucket: { select: { currency } }` aplanado por el caller. */
  bucketCurrency: string | null;
}

export const LEG_SELECT = {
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
  bucket: { select: { currency: true } },
} as const;

/** Aplana el select de Prisma a MovementLeg (bucket.currency → bucketCurrency). */
export function toLeg(m: {
  bucket: { currency: string } | null;
  [k: string]: unknown;
}): MovementLeg {
  const { bucket, ...rest } = m;
  return { ...(rest as Omit<MovementLeg, "bucketCurrency">), bucketCurrency: bucket?.currency ?? null };
}
```

Nuevo reducer (los existentes `accountBalance`/`bucketBalance` quedan intactos hasta el rewire de Task 3/4):

```ts
import { fxConvert } from "@/lib/money";

/** Efectos de los movimientos sobre un bucket, separados por slice de moneda. */
export interface BucketSlices {
  firm: Decimal;
  reserves: Record<string, Decimal>;
}

function addReserve(s: BucketSlices, ccy: string, amt: Decimal) {
  if (amt.isZero()) return;
  s.reserves[ccy] = (s.reserves[ccy] ?? new Decimal(0)).plus(amt);
}

/** Suma amt al slice que corresponda: firme si ccy es la del bucket, reserva si no. */
function addSlice(s: BucketSlices, bucketCurrency: string, ccy: string, amt: Decimal) {
  if (ccy === bucketCurrency) s.firm = s.firm.plus(amt);
  else addReserve(s, ccy, amt);
}

// Efectos por slice. Reglas (spec 2026-07-04 §3-§4):
// - Marcado (reserveDelta/bucketDelta nuevos): bucketDelta = firme del bucket
//   primario; reserveDelta = slice reserveCurrency del bucket primario.
// - credit_expense: el bucket de pago (bucketToId) recibe los MISMOS slices que
//   entrega la categoría (regla de oro) + la diferencia del split como firme en
//   moneda tarjeta. Legado (sin marca): amountTo a ambos, como siempre.
// - credit_payment: firme del bucket de pago baja por amountFrom (sin cambios).
// - bucket_transfer / expense legado: bucketDelta firme (sin cambios).
export function bucketSliceEffects(
  movements: MovementLeg[],
  bucketId: string,
  bucketCurrency: string,
): BucketSlices {
  const s: BucketSlices = { firm: new Decimal(0), reserves: {} };
  for (const m of movements) {
    const marked = m.reserveDelta != null || (m.type === "credit_expense" && m.bucketDelta != null);

    if (m.type === "credit_expense") {
      if (m.bucketId === bucketId) {
        if (marked) {
          s.firm = s.firm.plus(dec(m.bucketDelta));
          if (m.reserveCurrency) addReserve(s, m.reserveCurrency, dec(m.reserveDelta));
        } else {
          s.firm = s.firm.minus(dec(m.amountTo)); // legado
        }
      }
      if (m.bucketToId === bucketId) {
        if (marked) {
          const rate = dec(m.fxRate);
          const cardCcy = m.currencyTo ?? bucketCurrency;
          const catCcy = m.bucketCurrency ?? cardCcy;
          const firmGiven = dec(m.bucketDelta).abs();
          const resGiven = dec(m.reserveDelta).abs();
          // Regla de oro: llegan los mismos slices que entregó la categoría.
          addSlice(s, bucketCurrency, catCcy, firmGiven);
          if (m.reserveCurrency) addSlice(s, bucketCurrency, m.reserveCurrency, resGiven);
          // Split diff en moneda tarjeta (clamp a 0: residuos de redondeo).
          const givenInCard = fxConvert(firmGiven, catCcy, cardCcy, rate.isZero() ? new Decimal(1) : rate)
            .plus(m.reserveCurrency ? fxConvert(resGiven, m.reserveCurrency, cardCcy, rate.isZero() ? new Decimal(1) : rate) : new Decimal(0));
          const diff = dec(m.amountTo).minus(givenInCard);
          if (diff.gt(0)) addSlice(s, bucketCurrency, cardCcy, diff);
        } else {
          s.firm = s.firm.plus(dec(m.amountTo)); // legado
        }
      }
      continue;
    }

    if (m.type === "credit_payment") {
      if (m.bucketFromId === bucketId) s.firm = s.firm.minus(dec(m.amountFrom));
      continue;
    }

    // expense / exchange marcado / bucket_transfer / futuro: patas genéricas.
    if (m.bucketId === bucketId) {
      s.firm = s.firm.plus(dec(m.bucketDelta));
      if (m.reserveCurrency) addReserve(s, m.reserveCurrency, dec(m.reserveDelta));
    }
    if (m.bucketToId === bucketId) s.firm = s.firm.plus(dec(m.bucketDelta));
    if (m.bucketFromId === bucketId) s.firm = s.firm.minus(dec(m.bucketDelta));
  }
  return s;
}
```

Nota: `dec()` ya existe en el archivo y devuelve 0 para null.

- [ ] **Step 8: Run** — `npx vitest run src/server/services/balances.test.ts src/lib/money.test.ts` → PASS. Después `npx vitest run` completo → PASS (LEG_SELECT cambió: si algún test tipa MovementLeg literal, extenderlo con los campos nuevos en null).

- [ ] **Step 9: Commit**

```bash
git add src/lib/money.ts src/lib/money.test.ts src/server/services/balances.ts src/server/services/balances.test.ts
git commit -m "feat(balances): fxConvert + bucketSliceEffects, efectos por slice de moneda"
```

---

## Task 3: Valuación con cotización de referencia + `bucketSlicesFor`

**Files:**
- Modify: `src/server/services/balances.ts`
- Test: `src/server/services/balances.test.ts`

- [ ] **Step 1: Tests (fallan)**

```ts
import { bucketAvailableFromSlices } from "./balances";

describe("bucketAvailableFromSlices", () => {
  const rows: PeriodRow[] = [{ sourceCurrency: "USD", allocated: "200", indicativeRate: "1300" }];

  it("valúa slices con la cotización de referencia si está", () => {
    const fx = { firm: new Decimal(0), reserves: {} };
    // ref 1400 pisa el indicativeRate 1300 de la fila.
    expect(bucketAvailableFromSlices("ARS", rows, fx, "1400").toString()).toBe("280000");
  });

  it("sin referencia: fallback al indicativeRate de las filas", () => {
    const fx = { firm: new Decimal(0), reserves: {} };
    expect(bucketAvailableFromSlices("ARS", rows, fx, null).toString()).toBe("260000");
  });

  it("efectos de reserva se netean con las filas de esa moneda", () => {
    // Reservó US$200, un gasto consumió US$153.85 → slice US$46.15 a ref 1300.
    const fx = { firm: new Decimal(0), reserves: { USD: new Decimal("-153.85") } };
    expect(bucketAvailableFromSlices("ARS", rows, fx, "1300").toString()).toBe("59995");
  });

  it("firme = filas firmes + efecto firme, sin cotización", () => {
    const r: PeriodRow[] = [{ sourceCurrency: "ARS", allocated: "50000", indicativeRate: null }];
    const fx = { firm: new Decimal(-20000), reserves: {} };
    expect(bucketAvailableFromSlices("ARS", r, fx, "9999").toString()).toBe("30000");
  });
});
```

- [ ] **Step 2: Run FAIL** — `npx vitest run src/server/services/balances.test.ts`

- [ ] **Step 3: Implementar**

```ts
// Disponible del sobre = firme (filas firmes + efecto firme) + cada slice de
// reserva (filas de esa moneda + efectos marcados) valuado a la cotización de
// REFERENCIA del usuario. Fallback sin referencia: promedio ponderado de los
// indicativeRate de las filas de esa moneda (comportamiento Fase 1); si tampoco
// hay, 0 (conservador). La referencia siempre es ARS por USD → fxConvert.
export function bucketAvailableFromSlices(
  bucketCurrency: string,
  rows: PeriodRow[],
  effects: BucketSlices,
  fxRateUsdArs: string | null,
): Decimal {
  let total = effects.firm;
  const reserveCcys = new Set<string>([
    ...rows.filter((r) => r.sourceCurrency !== bucketCurrency).map((r) => r.sourceCurrency),
    ...Object.keys(effects.reserves),
  ]);
  for (const r of rows) {
    if (r.sourceCurrency === bucketCurrency) total = total.plus(money(String(r.allocated)));
  }
  for (const ccy of reserveCcys) {
    const ccyRows = rows.filter((r) => r.sourceCurrency === ccy);
    const allocated = ccyRows.reduce((a, r) => a.plus(money(String(r.allocated))), new Decimal(0));
    const slice = allocated.plus(effects.reserves[ccy] ?? new Decimal(0));
    let value: Decimal;
    if (fxRateUsdArs != null) {
      value = fxConvert(slice, ccy, bucketCurrency, money(fxRateUsdArs));
    } else {
      const weighted = ccyRows.reduce((a, r) => a.plus(money(String(r.allocated)).times(r.indicativeRate == null ? new Decimal(0) : money(String(r.indicativeRate)))), new Decimal(0));
      const avgRate = allocated.isZero() ? new Decimal(0) : weighted.div(allocated);
      value = slice.times(avgRate); // rate por fila ya es "moneda del sobre por unidad de origen"
    }
    total = total.plus(value);
  }
  return total;
}

/** Slices actuales de un bucket desde la DB (filas de fondeo + efectos marcados), en su moneda de origen. */
export async function bucketSlicesFor(
  db: PrismaClient,
  bucketId: string,
): Promise<{ currency: string; firm: Decimal; reserves: Record<string, Decimal> }> {
  const [bucket, periods, movements] = await Promise.all([
    db.bucket.findUniqueOrThrow({ where: { id: bucketId }, select: { currency: true } }),
    db.bucketPeriod.findMany({ where: { bucketId }, select: { allocated: true, sourceCurrency: true } }),
    db.movement.findMany({
      where: { OR: [{ bucketId }, { bucketFromId: bucketId }, { bucketToId: bucketId }] },
      select: LEG_SELECT,
    }),
  ]);
  const fx = bucketSliceEffects(movements.map(toLeg), bucketId, bucket.currency);
  let firm = fx.firm;
  const reserves = { ...fx.reserves };
  for (const p of periods) {
    const amt = money(p.allocated.toString());
    if (p.sourceCurrency === bucket.currency) firm = firm.plus(amt);
    else reserves[p.sourceCurrency] = (reserves[p.sourceCurrency] ?? new Decimal(0)).plus(amt);
  }
  return { currency: bucket.currency, firm, reserves };
}
```

Rewire `bucketAvailableFor` para usar los nuevos (recibe `fxRateUsdArs: string | null` como parámetro nuevo; los callers lo cargan del user):

```ts
export async function bucketAvailableFor(
  db: PrismaClient,
  bucketId: string,
  fxRateUsdArs: string | null = null,
): Promise<Decimal> {
  const [bucket, periods, movements] = await Promise.all([
    db.bucket.findUniqueOrThrow({ where: { id: bucketId }, select: { currency: true } }),
    db.bucketPeriod.findMany({ where: { bucketId }, select: { allocated: true, sourceCurrency: true, indicativeRate: true } }),
    db.movement.findMany({
      where: { OR: [{ bucketId }, { bucketFromId: bucketId }, { bucketToId: bucketId }] },
      select: LEG_SELECT,
    }),
  ]);
  const rows: PeriodRow[] = periods.map((p) => ({
    sourceCurrency: p.sourceCurrency,
    allocated: p.allocated.toString(),
    indicativeRate: p.indicativeRate?.toString() ?? null,
  }));
  return bucketAvailableFromSlices(
    bucket.currency,
    rows,
    bucketSliceEffects(movements.map(toLeg), bucketId, bucket.currency),
    fxRateUsdArs,
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run` → PASS (los tests viejos de `bucketAvailableFromPeriods` siguen verdes; NO borrar esa función todavía — la usa overview hasta Task 4).

- [ ] **Step 5: Commit**

```bash
git add src/server/services/balances.ts src/server/services/balances.test.ts
git commit -m "feat(balances): valuación por slices con cotización de referencia + bucketSlicesFor"
```

---

## Task 4: "Para asignar" agrupa por moneda de la marca + rewire de overview

**Files:**
- Modify: `src/server/services/balances.ts`, `src/server/services/overview.ts`
- Test: `src/server/services/balances.test.ts`, `src/server/trpc/routers/overview.test.ts`

- [ ] **Step 1: Tests del reducer (fallan)**

```ts
import { bucketEffectsByCurrency } from "./balances";

describe("bucketEffectsByCurrency", () => {
  it("flujo 2: Para asignar inmóvil en AMBAS monedas al gastar con tarjeta", () => {
    // Categoría ARS entrega US$153.85; Pago Visa ARS los recibe. Neto USD = 0, ARS = 0.
    const movs = [mk({
      type: "credit_expense", bucketId: "cat", bucketToId: "pago",
      amountTo: "200000", currencyTo: "ARS", bucketCurrency: "ARS",
      bucketDelta: null, reserveDelta: "-153.85", reserveCurrency: "USD", fxRate: "1300",
    })];
    const buckets = [
      { id: "cat", currency: "ARS" },
      { id: "pago", currency: "ARS" },
    ];
    const eff = bucketEffectsByCurrency(movs, buckets);
    expect((eff.USD ?? new Decimal(0)).toString()).toBe("0");
    expect((eff.ARS ?? new Decimal(0)).toString()).toBe("0");
  });

  it("gasto directo marcado: el efecto reserva cuenta en la moneda de la MARCA", () => {
    // US$50 de cuenta USD contra sobre ARS con reserva USD: efecto USD −50, ARS 0.
    const movs = [mk({
      type: "expense", bucketId: "b1", bucketCurrency: "ARS",
      bucketDelta: null, reserveDelta: "-50", reserveCurrency: "USD", fxRate: "1300",
    })];
    const eff = bucketEffectsByCurrency(movs, [{ id: "b1", currency: "ARS" }]);
    expect(eff.USD.toString()).toBe("-50");
    expect((eff.ARS ?? new Decimal(0)).toString()).toBe("0");
  });
});
```

- [ ] **Step 2: Run FAIL**

- [ ] **Step 3: Implementar en `balances.ts`**

```ts
// Efecto neto de los movimientos sobre TODOS los sobres, agrupado por la moneda
// del SLICE (firme → moneda del sobre; reserva → reserveCurrency). Alimenta
// toAssignByCurrency: así "Para asignar" descuenta en la moneda verdadera de la
// marca y no se mueve al gastar cross-moneda.
export function bucketEffectsByCurrency(
  movements: MovementLeg[],
  buckets: Array<{ id: string; currency: string }>,
): Record<string, Decimal> {
  const out: Record<string, Decimal> = {};
  const add = (ccy: string, amt: Decimal) => {
    out[ccy] = (out[ccy] ?? new Decimal(0)).plus(amt);
  };
  for (const b of buckets) {
    const fx = bucketSliceEffects(movements, b.id, b.currency);
    add(b.currency, fx.firm);
    for (const [ccy, amt] of Object.entries(fx.reserves)) add(ccy, amt);
  }
  return out;
}
```

- [ ] **Step 4: Rewire `overview.ts`**

Reemplazar el cálculo de `bucketDtos.available` y `bucketEffects` (líneas 51-105):

```ts
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { fxRateUsdArs: true },
  });
  const fxRef = user.fxRateUsdArs?.toString() ?? null;
  const legs = movements.map(toLeg);

  const bucketDtos = buckets.map((b) => ({
    id: b.id,
    name: b.name,
    currency: b.currency,
    monthlyTarget: b.monthlyTarget?.toString() ?? null,
    goalTarget: b.goalTarget?.toString() ?? null,
    available: bucketAvailableFromSlices(
      b.currency,
      rowsByBucket.get(b.id) ?? [],
      bucketSliceEffects(legs, b.id, b.currency),
      fxRef,
    ).toString(),
    isPaymentBucket: paymentBucketIds.has(b.id),
  }));
```

y

```ts
  const effByCcy = bucketEffectsByCurrency(legs, buckets.map((b) => ({ id: b.id, currency: b.currency })));
  const bucketEffects = (["ARS", "USD"] as const).map((cur) => ({
    currency: cur,
    effect: (effByCcy[cur] ?? new Decimal(0)).toString(),
  }));

  const toAssignDtos = toAssignByCurrency(realByCurrency, sourcedAllocations, bucketEffects);

  return { accounts: accountDtos, buckets: bucketDtos, toAssign: toAssignDtos, fxRateUsdArs: fxRef };
```

(Imports: `bucketSliceEffects`, `bucketAvailableFromSlices`, `bucketEffectsByCurrency`, `toLeg`, `Decimal` de decimal.js. Borrar los imports que quedan sin uso: `bucketBalance`, `bucketAvailableFromPeriods`.)

- [ ] **Step 5: Borrar `bucketAvailableFromPeriods` de `balances.ts`** y sus tests (reemplazada por `bucketAvailableFromSlices`). `bucketBalance` queda: aún la usa `bucketBalanceFor` (movements.ts la usa para el tope legado hasta Task 8).

- [ ] **Step 6: Run** — `npx vitest run` → PASS (ajustar tests de overview si asertan el shape del DTO: ahora incluye `fxRateUsdArs`).

- [ ] **Step 7: Commit**

```bash
git add src/server/services/balances.ts src/server/services/balances.test.ts src/server/services/overview.ts src/server/trpc/routers/overview.test.ts
git commit -m "feat(overview): Para asignar por moneda de la marca + disponible valuado a referencia"
```

---

## Task 5: Algoritmo de consumo por slices (puro)

**Files:**
- Create: `src/server/services/slices.ts`
- Test: `src/server/services/slices.test.ts`

- [ ] **Step 1: Tests (fallan)**

```ts
import { describe, it, expect } from "vitest";
import Decimal from "decimal.js";
import { planSliceConsumption } from "./slices";

const slices = (firm: string, usd?: string) => ({
  firm: new Decimal(firm),
  reserves: usd ? { USD: new Decimal(usd) } : {},
});

describe("planSliceConsumption", () => {
  it("cross-moneda: consume la reserva de la moneda del gasto 1:1 primero", () => {
    // US$100 contra sobre ARS con US$30 reservados, rate usuario 1300.
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "USD", amount: "100",
      slices: slices("500000", "30"), arsPerUsd: "1300",
    });
    expect(plan).toEqual({
      firmPart: "91000", reservePart: "30", reserveCurrency: "USD", fxArsPerUsd: "1300",
    });
  });

  it("cross-moneda sin reserva ni cotización: RATE_REQUIRED", () => {
    expect(() => planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "USD", amount: "100",
      slices: slices("500000"), arsPerUsd: null,
    })).toThrow("RATE_REQUIRED");
  });

  it("cross-moneda cubierto 100% por reserva: no necesita cotización", () => {
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "USD", amount: "20",
      slices: slices("0", "30"), arsPerUsd: null,
    });
    expect(plan).toEqual({ firmPart: "0", reservePart: "20", reserveCurrency: "USD", fxArsPerUsd: null });
  });

  it("misma moneda: firme primero, luego reservas a cotización de referencia (flujo 2)", () => {
    // $200.000 contra sobre ARS sin firme, con US$200 de reserva, ref 1300.
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "ARS", amount: "200000",
      slices: slices("0", "200"), arsPerUsd: "1300",
    });
    expect(plan.firmPart).toBe("0");
    expect(plan.reservePart).toBe("153.8462"); // 200000/1300 redondeado a 4 dec (roundMoney)
    expect(plan.reserveCurrency).toBe("USD");
  });

  it("misma moneda: nunca bloquea — el excedente va al firme (negativo)", () => {
    // $300.000 contra firme $100.000 + US$100 @1300 ($130.000): sobran $70.000 → firme.
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "ARS", amount: "300000",
      slices: slices("100000", "100"), arsPerUsd: "1300",
    });
    expect(plan.firmPart).toBe("170000"); // 100000 cubiertos + 70000 en descubierto
    expect(plan.reservePart).toBe("100");
  });

  it("misma moneda sin referencia: todo firme (mono-moneda no ve nada raro)", () => {
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "ARS", amount: "5000",
      slices: slices("100000"), arsPerUsd: null,
    });
    expect(plan).toEqual({ firmPart: "5000", reservePart: "0", reserveCurrency: null, fxArsPerUsd: null });
  });
});
```

- [ ] **Step 2: Run FAIL** — `npx vitest run src/server/services/slices.test.ts`

- [ ] **Step 3: Implementar `src/server/services/slices.ts`**

```ts
import Decimal from "decimal.js";

import { money, roundMoney, fxConvert } from "@/lib/money";

// Algoritmo de consumo por slices (spec 2026-07-04, decisión 2). Puro: decide
// cuánto sale del firme y cuánto de la reserva; el caller escribe el movimiento.
// NUNCA bloquea por falta de fondos: el descubierto cae al firme (negativo),
// como cualquier gasto grande. Solo falla si necesita cotización y no la tiene.

export interface ConsumptionPlan {
  /** Parte firme, en moneda del sobre, ≥ 0 (se escribe como bucketDelta negativo). */
  firmPart: string;
  /** Parte de reserva, en reserveCurrency, ≥ 0 (se escribe como reserveDelta negativo). */
  reservePart: string;
  reserveCurrency: string | null;
  /** Cotización usada (ARS por USD), congelada en Movement.fxRate. */
  fxArsPerUsd: string | null;
}

export function planSliceConsumption(args: {
  bucketCurrency: string;
  spendCurrency: string;
  amount: string;
  slices: { firm: Decimal; reserves: Record<string, Decimal> };
  arsPerUsd: string | null;
}): ConsumptionPlan {
  const amount = money(args.amount);
  const rate = args.arsPerUsd == null ? null : money(args.arsPerUsd);

  if (args.spendCurrency !== args.bucketCurrency) {
    // Gasto en otra moneda: reserva de esa moneda primero, 1:1 sin cotización.
    const avail = Decimal.max(args.slices.reserves[args.spendCurrency] ?? new Decimal(0), 0);
    const reservePart = Decimal.min(amount, avail);
    const remainder = amount.minus(reservePart);
    if (remainder.isZero()) {
      return { firmPart: "0", reservePart: reservePart.toString(), reserveCurrency: args.spendCurrency, fxArsPerUsd: null };
    }
    if (rate == null) throw new Error("RATE_REQUIRED");
    return {
      firmPart: roundMoney(fxConvert(remainder, args.spendCurrency, args.bucketCurrency, rate)).toString(),
      reservePart: reservePart.toString(),
      reserveCurrency: reservePart.isZero() ? null : args.spendCurrency,
      fxArsPerUsd: rate.toString(),
    };
  }

  // Gasto en la moneda del sobre: firme primero; si no alcanza y hay reserva en
  // otra moneda + cotización de referencia, consume reserva; el resto queda en
  // descubierto sobre el firme.
  const firmAvail = Decimal.max(args.slices.firm, 0);
  let firmPart = Decimal.min(amount, firmAvail);
  let remainder = amount.minus(firmPart);
  let reservePart = new Decimal(0);
  let reserveCurrency: string | null = null;
  let fxUsed: string | null = null;

  if (remainder.gt(0) && rate != null) {
    const otherCcy = args.bucketCurrency === "ARS" ? "USD" : "ARS";
    const resAvail = Decimal.max(args.slices.reserves[otherCcy] ?? new Decimal(0), 0);
    const resValueInBucket = fxConvert(resAvail, otherCcy, args.bucketCurrency, rate);
    const covered = Decimal.min(remainder, resValueInBucket);
    if (covered.gt(0)) {
      reservePart = roundMoney(fxConvert(covered, args.bucketCurrency, otherCcy, rate));
      reserveCurrency = otherCcy;
      fxUsed = rate.toString();
      remainder = remainder.minus(covered);
    }
  }
  firmPart = firmPart.plus(remainder); // descubierto → firme negativo
  return {
    firmPart: firmPart.toString(),
    reservePart: reservePart.toString(),
    reserveCurrency,
    fxArsPerUsd: fxUsed,
  };
}
```

- [ ] **Step 4: Run** — `npx vitest run src/server/services/slices.test.ts` → PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/services/slices.ts src/server/services/slices.test.ts
git commit -m "feat(slices): algoritmo puro de consumo por slices (firme/reserva, nunca bloquea)"
```

---

## Task 6: `expense` cross-moneda + split

**Files:**
- Modify: `src/server/services/movements.ts`, `src/server/trpc/routers/movement.ts`
- Test: `src/server/services/movements.test.ts`

- [ ] **Step 1: Tests (fallan)** — siguen el patrón de integración existente en `movements.test.ts` (db real de test):

```ts
it("expense cross-moneda: consume reserva 1:1 y el resto firme con cotización", async () => {
  // Sobre ARS con reserva de US$30 fondeada; gasto de US$100 desde cuenta USD.
  const m = await createMovement(db, userId, {
    type: "expense", accountFromId: usdAccount.id, amountFrom: "100",
    bucketId: arsBucket.id, rate: "1300",
  });
  expect(m.reserveDelta?.toString()).toBe("-30");
  expect(m.reserveCurrency).toBe("USD");
  expect(m.bucketDelta?.toString()).toBe("-91000");
  expect(m.fxRate?.toString()).toBe("1300");
});

it("expense con split: el sobre solo descuenta mi parte", async () => {
  const m = await createMovement(db, userId, {
    type: "expense", accountFromId: arsAccount.id, amountFrom: "100000",
    bucketId: arsBucket.id, bucketAmount: "60000",
  });
  expect(m.amountFrom?.toString()).toBe("100000");
  expect(m.bucketDelta?.toString()).toBe("-60000");
});

it("expense rechaza bucketAmount mayor al total", async () => {
  await expect(createMovement(db, userId, {
    type: "expense", accountFromId: arsAccount.id, amountFrom: "100",
    bucketId: arsBucket.id, bucketAmount: "200",
  })).rejects.toThrow(/mi parte/i);
});

it("expense cross-moneda sin cotización nI reserva suficiente: pide cotización", async () => {
  await expect(createMovement(db, userId, {
    type: "expense", accountFromId: usdAccount.id, amountFrom: "100",
    bucketId: arsBucketSinReserva.id,
  })).rejects.toThrow(/cotización/i);
});
```

- [ ] **Step 2: Run FAIL** — `npx vitest run src/server/services/movements.test.ts`

- [ ] **Step 3: Implementar**

En `CreateMovementInput`, el variant `expense` gana campos:

```ts
  | {
      type: "expense";
      accountFromId: string;
      amountFrom: string;
      bucketId?: string;
      /** Mi parte (split), en la moneda del gasto. Default: el total. */
      bucketAmount?: string;
      /** Cotización ARS por USD si el gasto cruza moneda y la reserva no alcanza. */
      rate?: string;
      occurredAt?: string;
      description?: string;
    }
```

El `case "expense"` reemplaza la validación de misma moneda por el consumo:

```ts
    case "expense": {
      const acc = await loadAccount(db, userId, input.accountFromId);
      let bucketFields: Partial<Prisma.MovementUncheckedCreateInput> = {};
      if (input.bucketId) {
        const bucket = await loadBucket(db, userId, input.bucketId);
        await assertNotPaymentBucket(db, userId, bucket.id);
        const myShare = money(input.bucketAmount ?? input.amountFrom);
        if (myShare.gt(money(input.amountFrom))) {
          badRequest("Mi parte no puede superar el total del gasto.");
        }
        const slices = await bucketSlicesFor(db, bucket.id);
        let plan;
        try {
          plan = planSliceConsumption({
            bucketCurrency: bucket.currency,
            spendCurrency: acc.currency,
            amount: myShare.toString(),
            slices,
            arsPerUsd: input.rate ?? null,
          });
        } catch (e) {
          if (e instanceof Error && e.message === "RATE_REQUIRED") {
            badRequest("Gasto en otra moneda: necesita una cotización (pesos por dólar).");
          }
          throw e;
        }
        bucketFields = {
          bucketId: bucket.id,
          bucketDelta: money(plan.firmPart).isZero() ? null : money(plan.firmPart).neg().toString(),
          reserveDelta: money(plan.reservePart).isZero() ? null : money(plan.reservePart).neg().toString(),
          reserveCurrency: money(plan.reservePart).isZero() ? null : plan.reserveCurrency,
          fxRate: plan.fxArsPerUsd,
        };
      }
      return db.movement.create({
        data: {
          ...base,
          type: "expense",
          accountFromId: acc.id,
          amountFrom: input.amountFrom,
          currencyFrom: acc.currency,
          ...bucketFields,
        },
      });
    }
```

(Imports nuevos: `bucketSlicesFor` de `./balances`, `planSliceConsumption` de `./slices`.)

En el router (`movement.ts`), el variant zod de expense:

```ts
  z.object({
    type: z.literal("expense"),
    accountFromId: z.string().uuid(),
    amountFrom: positiveMoneyString,
    bucketId: z.string().uuid().optional(),
    bucketAmount: positiveMoneyString.optional(),
    rate: positiveMoneyString.optional(),
    occurredAt,
    description,
  }),
```

- [ ] **Step 4: Run** — `npx vitest run src/server/services/movements.test.ts` → PASS; luego `npx vitest run` → PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/services/movements.ts src/server/trpc/routers/movement.ts src/server/services/movements.test.ts
git commit -m "feat(movements): expense cross-moneda por slices + split mi parte"
```

---

## Task 7: `credit_expense` cross-moneda + split (regla de oro)

**Files:**
- Modify: `src/server/services/movements.ts`, `src/server/trpc/routers/movement.ts`
- Test: `src/server/services/movements.test.ts`

- [ ] **Step 1: Tests (fallan)**

```ts
it("credit_expense flujo 2: marca el consumo de reserva y Para asignar no se mueve", async () => {
  // Sobre ARS fondeado con US$200 @ref 1300; usuario con fxRateUsdArs=1300.
  const m = await createMovement(db, userId, {
    type: "credit_expense", accountToId: visaArs.id, bucketId: superBucket.id, amountTo: "200000",
  });
  expect(m.reserveCurrency).toBe("USD");
  expect(m.reserveDelta?.toString()).toBe("-153.8462");
  expect(m.bucketDelta).toBeNull();
  const overviewAfter = await getOverview(db, userId);
  const usd = overviewAfter.toAssign.find((t) => t.currency === "USD")!;
  const ars = overviewAfter.toAssign.find((t) => t.currency === "ARS")!;
  expect(usd.amount).toBe(usdToAssignBefore); // capturado antes del gasto
  expect(ars.amount).toBe(arsToAssignBefore);
});

it("credit_expense cross-moneda (Uruguay): tarjeta USD contra sobre ARS", async () => {
  const m = await createMovement(db, userId, {
    type: "credit_expense", accountToId: visaUsd.id, bucketId: comprasArs.id,
    amountTo: "100", rate: "1300",
  });
  expect(m.amountTo?.toString()).toBe("100");
  expect(m.currencyTo).toBe("USD");
  // comprasArs tenía US$30 de reserva: 30 a la reserva, 70×1300 al firme.
  expect(m.reserveDelta?.toString()).toBe("-30");
  expect(m.bucketDelta?.toString()).toBe("-91000");
});

it("credit_expense con split: deuda y reserva de pago completas, sobre solo mi parte", async () => {
  const m = await createMovement(db, userId, {
    type: "credit_expense", accountToId: visaArs.id, bucketId: superBucket.id,
    amountTo: "100000", bucketAmount: "60000",
  });
  expect(m.amountTo?.toString()).toBe("100000");
  // La deuda de la tarjeta sube 100000 y el bucket de pago la respalda entera:
  expect((await accountBalanceFor(db, visaArs.id)).toString()).toBe("100000");
  const pago = await bucketSlicesFor(db, visaArs.paymentBucketId!);
  expect(pago.firm.plus(/* valuación de slices si hay */ new Decimal(0)).gte(0)).toBe(true);
});

it("credit_expense ya NO exige categoría de la misma moneda", async () => {
  await expect(createMovement(db, userId, {
    type: "credit_expense", accountToId: visaUsd.id, bucketId: comprasArs.id,
    amountTo: "10", rate: "1300",
  })).resolves.toBeTruthy();
});
```

- [ ] **Step 2: Run FAIL**

- [ ] **Step 3: Implementar el `case "credit_expense"`**

```ts
    case "credit_expense": {
      // Gasto con tarjeta: deuda +total (moneda tarjeta); la categoría entrega
      // slices por MI PARTE (regla de consumo) y el bucket de pago recibe esos
      // mismos slices + la diferencia del split como firme (regla de oro, spec §3).
      const card = await loadAccount(db, userId, input.accountToId);
      if (card.type !== "credit_card") {
        badRequest("La cuenta destino debe ser una tarjeta de crédito.");
      }
      if (!card.paymentBucketId) {
        badRequest("La tarjeta no tiene bucket de pago vinculado.");
      }
      const category = await loadBucket(db, userId, input.bucketId);
      await assertNotPaymentBucket(db, userId, category.id);

      const myShare = money(input.bucketAmount ?? input.amountTo);
      if (myShare.gt(money(input.amountTo))) {
        badRequest("Mi parte no puede superar el total del gasto.");
      }
      // Cotización: la del input (gasto cross) o la de referencia del usuario (flujo 2).
      const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { fxRateUsdArs: true } });
      const arsPerUsd = input.rate ?? user.fxRateUsdArs?.toString() ?? null;

      const slices = await bucketSlicesFor(db, category.id);
      let plan;
      try {
        plan = planSliceConsumption({
          bucketCurrency: category.currency,
          spendCurrency: card.currency,
          amount: myShare.toString(),
          slices,
          arsPerUsd,
        });
      } catch (e) {
        if (e instanceof Error && e.message === "RATE_REQUIRED") {
          badRequest("Gasto en otra moneda: necesita una cotización (pesos por dólar).");
        }
        throw e;
      }
      return db.movement.create({
        data: {
          ...base,
          type: "credit_expense",
          accountToId: card.id,
          amountTo: input.amountTo,
          currencyTo: card.currency,
          bucketId: category.id,
          bucketToId: card.paymentBucketId,
          bucketDelta: money(plan.firmPart).isZero() ? null : money(plan.firmPart).neg().toString(),
          reserveDelta: money(plan.reservePart).isZero() ? null : money(plan.reservePart).neg().toString(),
          reserveCurrency: money(plan.reservePart).isZero() ? null : plan.reserveCurrency,
          fxRate: plan.fxArsPerUsd ?? arsPerUsd,
        },
      });
    }
```

⚠️ Sutileza para el reducer (ya resuelta en Task 2): un `credit_expense` NUEVO pero 100% firme y sin split (bucketDelta = −amountTo, sin reserveDelta) produce en `bucketSliceEffects` el MISMO resultado que el caso legado (categoría −amountTo, pago +amountTo). Verificarlo con un test si hay dudas.

Input del router:

```ts
  z.object({
    type: z.literal("credit_expense"),
    accountToId: z.string().uuid(),
    bucketId: z.string().uuid(),
    amountTo: positiveMoneyString,
    bucketAmount: positiveMoneyString.optional(),
    rate: positiveMoneyString.optional(),
    occurredAt,
    description,
  }),
```

- [ ] **Step 4: Run** — `npx vitest run` → PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/services/movements.ts src/server/trpc/routers/movement.ts src/server/services/movements.test.ts
git commit -m "feat(movements): credit_expense cross-moneda con regla de oro + split"
```

---

## Task 8: `credit_payment` topea con el firme

**Files:**
- Modify: `src/server/services/movements.ts`
- Test: `src/server/services/movements.test.ts`

- [ ] **Step 1: Test (falla)**

```ts
it("credit_payment: no se puede pagar más que el FIRME de la reserva (los slices no cuentan)", async () => {
  // Pago Visa tiene US$153.85 de slice (sin convertir) y 0 firme.
  await expect(createMovement(db, userId, {
    type: "credit_payment", accountFromId: bancoArs.id, accountToId: visaArs.id, amount: "200000",
  })).rejects.toThrow(/reservado|firme/i);
});
```

- [ ] **Step 2: Run FAIL**

- [ ] **Step 3: Implementar** — en el `case "credit_payment"`, reemplazar:

```ts
      const reserveBalance = await bucketBalanceFor(db, card.paymentBucketId);
      if (money(input.amount).gt(reserveBalance)) {
        badRequest("No podés pagar más de lo reservado en el bucket de pago.");
      }
```

por:

```ts
      const { firm } = await bucketSlicesFor(db, card.paymentBucketId);
      if (money(input.amount).gt(firm)) {
        badRequest("No podés pagar más que el firme del bucket de pago. Convertí los slices pendientes primero.");
      }
```

Si `bucketBalanceFor` queda sin usos, borrarla junto con `bucketBalance` (verificar con `rg -n "bucketBalanceFor|bucketBalance\b" src/`); si aún tiene usos, dejarla.

- [ ] **Step 4: Run** — `npx vitest run` → PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/services/movements.ts src/server/services/movements.test.ts src/server/services/balances.ts
git commit -m "feat(movements): credit_payment topea con el firme de la reserva de pago"
```

---

## Task 9: Cotización de referencia — mutation + query

**Files:**
- Modify: `src/server/trpc/routers/user.ts`
- Test: `src/server/trpc/routers/user.test.ts`

- [ ] **Step 1: Test (falla)**

```ts
it("setFxRate guarda la cotización de referencia y overview la devuelve", async () => {
  await caller.user.setFxRate({ rate: "1350" });
  const o = await caller.overview.get();
  expect(o.fxRateUsdArs).toBe("1350");
});
```

- [ ] **Step 2: Run FAIL**

- [ ] **Step 3: Implementar** en `user.ts` (import `protectedProcedure` y `positiveMoneyString`):

```ts
  // Cotización de referencia (pesos por dólar): valúa estimados y pre-carga forms.
  setFxRate: protectedProcedure
    .input(z.object({ rate: positiveMoneyString }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.user.update({
        where: { id: ctx.session.user.id },
        data: { fxRateUsdArs: input.rate },
      });
      return { ok: true };
    }),
```

- [ ] **Step 4: Run** — PASS. **Step 5: Commit**

```bash
git add src/server/trpc/routers/user.ts src/server/trpc/routers/user.test.ts
git commit -m "feat(user): cotización de referencia USD→ARS configurable"
```

---

## Task 10: Conversión sobre el bucket de pago (exchange marcado)

**Files:**
- Modify: `src/server/services/slices.ts` (servicio `convertPaymentSlice`), `src/server/trpc/routers/bucket.ts`
- Test: `src/server/trpc/routers/bucket-convert.test.ts`

- [ ] **Step 1: Tests (fallan)**

```ts
it("convertPaymentSlice: exchange real + slice baja + firme sube (derivado)", async () => {
  // Pago Visa ARS con slice de US$153.85. Convertir todo a 1350.
  await caller.bucket.convertPaymentSlice({
    bucketId: pagoVisa.id, sliceCurrency: "USD", amount: "153.85", rate: "1350",
    fromAccountId: walbitUsd.id, toAccountId: galiciaArs.id,
  });
  const slices = await bucketSlicesFor(db, pagoVisa.id);
  expect((slices.reserves.USD ?? new Decimal(0)).toString()).toBe("0");
  expect(slices.firm.toString()).toBe("207697.5"); // 153.85 × 1350
  // Y las cuentas se movieron de verdad:
  expect((await accountBalanceFor(db, walbitUsd.id)).toString()).toBe(usdBefore.minus("153.85").toString());
});

it("convertPaymentSlice: no se puede convertir más que el slice", async () => {
  await expect(caller.bucket.convertPaymentSlice({
    bucketId: pagoVisa.id, sliceCurrency: "USD", amount: "9999", rate: "1350",
    fromAccountId: walbitUsd.id, toAccountId: galiciaArs.id,
  })).rejects.toThrow(/slice|pendiente/i);
});

it("convertPaymentSlice: borrar el movimiento restaura el slice (todo derivado)", async () => {
  const before = await bucketSlicesFor(db, pagoVisa.id);
  const mov = await convertirYCapturarId();
  await caller.movement.delete({ id: mov.id });
  const after = await bucketSlicesFor(db, pagoVisa.id);
  expect(after.firm.toString()).toBe(before.firm.toString());
  expect((after.reserves.USD ?? new Decimal(0)).toString()).toBe((before.reserves.USD ?? new Decimal(0)).toString());
});
```

- [ ] **Step 2: Run FAIL**

- [ ] **Step 3: Servicio en `slices.ts`**

```ts
import { TRPCError } from "@trpc/server";
import type { PrismaClient } from "@prisma/client";
import { bucketSlicesFor } from "./balances";

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

// Conversión de un slice del bucket de pago: UN movimiento exchange con marca de
// bucket (spec §4). Derivado: borrar el movimiento restaura el slice. NO muta
// bucket_periods (eso es convertReservation, para reservas de FONDEO no gastadas).
export async function convertPaymentSlice(
  db: PrismaClient,
  userId: string,
  input: {
    bucketId: string;
    sliceCurrency: "ARS" | "USD";
    amount: string;   // en sliceCurrency
    rate: string;     // moneda del sobre por unidad del slice
    fromAccountId: string;
    toAccountId: string;
  },
) {
  const bucket = await db.bucket.findFirst({ where: { id: input.bucketId, userId, archivedAt: null } });
  if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
  const card = await db.account.findFirst({ where: { userId, paymentBucketId: bucket.id } });
  if (!card) badRequest("Esta conversión es solo para buckets de pago de tarjeta.");
  if (input.sliceCurrency === bucket.currency) badRequest("Ese slice ya está en la moneda del sobre.");

  const slices = await bucketSlicesFor(db, bucket.id);
  const pending = slices.reserves[input.sliceCurrency] ?? new Decimal(0);
  const amount = money(input.amount);
  if (amount.lte(0)) badRequest("El monto debe ser mayor a 0.");
  if (amount.gt(pending)) badRequest("No podés convertir más que el slice pendiente.");

  const [from, to] = await Promise.all([
    db.account.findFirst({ where: { id: input.fromAccountId, userId, archivedAt: null } }),
    db.account.findFirst({ where: { id: input.toAccountId, userId, archivedAt: null } }),
  ]);
  if (!from || !to) throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
  if (from.currency !== input.sliceCurrency) badRequest("La cuenta de origen debe ser de la moneda del slice.");
  if (to.currency !== bucket.currency) badRequest("La cuenta de destino debe ser de la moneda del sobre.");

  const firmGained = roundMoney(amount.times(money(input.rate)));
  // fxRate del movimiento normalizado ARS por USD:
  const arsPerUsd = input.sliceCurrency === "USD" ? money(input.rate) : new Decimal(1).div(money(input.rate));

  return db.movement.create({
    data: {
      userId,
      type: "exchange",
      occurredAt: new Date(),
      accountFromId: from.id,
      accountToId: to.id,
      amountFrom: amount.toString(),
      amountTo: firmGained.toString(),
      currencyFrom: from.currency,
      currencyTo: to.currency,
      fxRate: roundMoney(arsPerUsd).toString(),
      bucketId: bucket.id,
      bucketDelta: firmGained.toString(),          // firme sube
      reserveDelta: amount.neg().toString(),        // slice baja
      reserveCurrency: input.sliceCurrency,
    },
  });
}
```

(Imports en la cabecera del archivo: `money`, `roundMoney` de `@/lib/money`, `Decimal` de decimal.js.)

⚠️ El reducer genérico de Task 2 aplica `bucketDelta`/`reserveDelta` de cualquier tipo con `bucketId` — el exchange marcado ya funciona sin tocar `bucketSliceEffects`.

- [ ] **Step 4: Router** en `bucket.ts`:

```ts
  convertPaymentSlice: protectedProcedure
    .input(z.object({
      bucketId: z.string().uuid(),
      sliceCurrency: currency,
      amount: positiveMoneyString,
      rate: positiveMoneyString,
      fromAccountId: z.string().uuid(),
      toAccountId: z.string().uuid(),
    }))
    .mutation(({ ctx, input }) => convertPaymentSlice(ctx.db, ctx.session.user.id, input)),
```

- [ ] **Step 5: Run** — `npx vitest run` → PASS. **Step 6: Commit**

```bash
git add src/server/services/slices.ts src/server/trpc/routers/bucket.ts src/server/trpc/routers/bucket-convert.test.ts
git commit -m "feat(buckets): conversión de slices del bucket de pago via exchange marcado"
```

---

## Task 11: Sacar excedente + cubrir faltante del bucket de pago

**Files:**
- Modify: `src/server/services/slices.ts`, `src/server/trpc/routers/bucket.ts`
- Test: `src/server/trpc/routers/bucket.test.ts`

- [ ] **Step 1: Tests (fallan)**

```ts
it("paymentWithdrawExcess: saca a Para asignar solo si firme > deuda, hasta la diferencia", async () => {
  // firme 207700, deuda 200000 → excedente 7700.
  await caller.bucket.paymentWithdrawExcess({ bucketId: pagoVisa.id, amount: "7700" });
  expect((await bucketSlicesFor(db, pagoVisa.id)).firm.toString()).toBe("200000");
  await expect(caller.bucket.paymentWithdrawExcess({ bucketId: pagoVisa.id, amount: "1" }))
    .rejects.toThrow(/excedente/i);
});

it("paymentCover: cubre faltante desde otro sobre, tope deuda − firme", async () => {
  // firme 195000, deuda 200000 → faltante 5000.
  await caller.bucket.paymentCover({ bucketId: pagoVisa.id, amount: "5000", fromBucketId: ahorroArs.id });
  expect((await bucketSlicesFor(db, pagoVisa.id)).firm.toString()).toBe("200000");
  await expect(caller.bucket.paymentCover({ bucketId: pagoVisa.id, amount: "1", fromBucketId: ahorroArs.id }))
    .rejects.toThrow(/faltante/i);
});

it("paymentCover sin fromBucketId: sale de Para asignar (una sola pata)", async () => {
  await caller.bucket.paymentCover({ bucketId: pagoVisa2.id, amount: "3000" });
  const m = await db.movement.findFirst({ orderBy: { createdAt: "desc" } });
  expect(m!.bucketToId).toBe(pagoVisa2.id);
  expect(m!.bucketFromId).toBeNull();
});
```

- [ ] **Step 2: Run FAIL**

- [ ] **Step 3: Servicios en `slices.ts`**

```ts
/** Deuda actual de la tarjeta dueña del bucket de pago + firme del bucket. */
async function paymentBucketState(db: PrismaClient, userId: string, bucketId: string) {
  const card = await db.account.findFirst({ where: { userId, paymentBucketId: bucketId } });
  if (!card) badRequest("Esta operación es solo para buckets de pago de tarjeta.");
  const [{ firm }, debt] = await Promise.all([
    bucketSlicesFor(db, bucketId),
    accountBalanceFor(db, card.id),
  ]);
  return { card, firm, debt };
}

// Sacar excedente (spec §4): movimiento de UNA pata de bucket — el firme baja y
// "Para asignar" sube por derivación. Solo lo que sobra: tope firme − deuda.
export async function paymentWithdrawExcess(
  db: PrismaClient,
  userId: string,
  input: { bucketId: string; amount: string },
) {
  const { firm, debt } = await paymentBucketState(db, userId, input.bucketId);
  const excess = firm.minus(debt);
  if (money(input.amount).gt(excess)) {
    badRequest("No podés sacar más que el excedente (firme − deuda).");
  }
  return db.movement.create({
    data: {
      userId,
      type: "bucket_transfer",
      occurredAt: new Date(),
      bucketFromId: input.bucketId,
      bucketDelta: money(input.amount).toString(),
      description: "Excedente de reserva de pago",
    },
  });
}

// Cubrir faltante (spec §4): bucket_transfer hacia el bucket de pago (excepción
// sancionada al blindaje), desde otro sobre o desde Para asignar (sin origen).
// Tope: deuda − firme. La moneda es la del bucket de pago (firme).
export async function paymentCover(
  db: PrismaClient,
  userId: string,
  input: { bucketId: string; amount: string; fromBucketId?: string },
) {
  const { firm, debt } = await paymentBucketState(db, userId, input.bucketId);
  const shortfall = debt.minus(firm);
  if (money(input.amount).gt(shortfall)) {
    badRequest("No podés cubrir más que el faltante (deuda − firme).");
  }
  let fromBucketId: string | null = null;
  if (input.fromBucketId) {
    const from = await db.bucket.findFirst({
      where: { id: input.fromBucketId, userId, archivedAt: null },
    });
    if (!from) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket de origen no encontrado." });
    const target = await db.bucket.findUniqueOrThrow({ where: { id: input.bucketId }, select: { currency: true } });
    if (from.currency !== target.currency) badRequest("Cubrir faltante es en la moneda del bucket de pago.");
    fromBucketId = from.id;
  }
  return db.movement.create({
    data: {
      userId,
      type: "bucket_transfer",
      occurredAt: new Date(),
      bucketFromId: fromBucketId,
      bucketToId: input.bucketId,
      bucketDelta: money(input.amount).toString(),
      description: "Cobertura de faltante de reserva de pago",
    },
  });
}
```

(Import extra: `accountBalanceFor` de `./balances`.)

⚠️ El reducer existente ya suma `bucketToId → +bucketDelta` y `bucketFromId → −bucketDelta` para `bucket_transfer`, y la variante de una sola pata cae en las mismas ramas. No tocar reducers.

- [ ] **Step 4: Router** en `bucket.ts`:

```ts
  paymentWithdrawExcess: protectedProcedure
    .input(z.object({ bucketId: z.string().uuid(), amount: positiveMoneyString }))
    .mutation(({ ctx, input }) => paymentWithdrawExcess(ctx.db, ctx.session.user.id, input)),

  paymentCover: protectedProcedure
    .input(z.object({ bucketId: z.string().uuid(), amount: positiveMoneyString, fromBucketId: z.string().uuid().optional() }))
    .mutation(({ ctx, input }) => paymentCover(ctx.db, ctx.session.user.id, input)),
```

- [ ] **Step 5: Run** — `npx vitest run` → PASS. **Step 6: Commit**

```bash
git add src/server/services/slices.ts src/server/trpc/routers/bucket.ts src/server/trpc/routers/bucket.test.ts
git commit -m "feat(buckets): sacar excedente y cubrir faltante del bucket de pago"
```

---

## Task 12: `bucket.detail` expone slices/deuda + historial marcado

**Files:**
- Modify: `src/server/trpc/routers/bucket.ts` (detail), `src/server/services/bucket-history.ts`
- Test: `src/server/trpc/routers/bucket-detail.test.ts`, `src/server/services/bucket-history.test.ts`

- [ ] **Step 1: Tests (fallan)**

```ts
// bucket-detail.test.ts
it("detail de bucket de pago incluye slices pendientes, firme y deuda", async () => {
  const d = await caller.bucket.detail({ id: pagoVisa.id });
  expect(d.isPaymentBucket).toBe(true);
  expect(d.slices).toEqual([{ currency: "USD", amount: "153.8462" }]);
  expect(d.firm).toBe("0");
  expect(d.debt).toBe("200000");
});

// bucket-history.test.ts
it("spent de un movimiento marcado = |bucketDelta| + |reserveDelta| convertido", () => {
  const rows = bucketHistory([], [{
    type: "credit_expense", bucketId: "b1", amountFrom: null, amountTo: "100",
    occurredAt: "2026-07-04T12:00:00Z",
    bucketDelta: "-91000", reserveDelta: "-30", reserveCurrency: "USD", fxRate: "1300",
  }], "b1", "ARS");
  expect(rows[0].spent).toBe("130000"); // 91000 + 30×1300
});
```

- [ ] **Step 2: Run FAIL**

- [ ] **Step 3: `bucket-history.ts`** — extender `MovementRow` con `bucketDelta`, `reserveDelta`, `reserveCurrency`, `fxRate` (todos `| null`) y reescribir `spentAmount`:

```ts
// Gasto del bucket como categoría, en la moneda del sobre. Marcado: |bucketDelta|
// + |reserveDelta| convertido con el fxRate congelado del movimiento. Legado:
// expense usa amountFrom; credit_expense usa amountTo.
function spentAmount(m: MovementRow, bucketCurrency?: string): Decimal {
  const marked = m.reserveDelta != null || (m.type === "credit_expense" && m.bucketDelta != null);
  if (marked && bucketCurrency) {
    const firm = money(String(m.bucketDelta ?? "0")).abs();
    const res = money(String(m.reserveDelta ?? "0")).abs();
    const rate = m.fxRate == null ? new Decimal(0) : money(String(m.fxRate));
    const resValue = m.reserveCurrency && !res.isZero()
      ? fxConvert(res, m.reserveCurrency, bucketCurrency, rate.isZero() ? new Decimal(1) : rate)
      : new Decimal(0);
    return firm.plus(resValue);
  }
  if (m.type === "expense") return money(String(m.amountFrom ?? "0"));
  if (m.type === "credit_expense") return money(String(m.amountTo ?? "0"));
  return new Decimal(0);
}
```

y pasarle `bucketCurrency` en el loop (`spentAmount(m, bucketCurrency)`). En `bucket.ts` detail, agregar los campos al select de movements: `bucketDelta: true, reserveDelta: true, reserveCurrency: true, fxRate: true` y mapearlos al DTO del history.

- [ ] **Step 4: `bucket.detail`** — después de calcular `available`, agregar:

```ts
      const [{ firm, reserves }, user] = await Promise.all([
        bucketSlicesFor(ctx.db, bucket.id),
        ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id }, select: { fxRateUsdArs: true } }),
      ]);
      const debt = card ? (await accountBalanceFor(ctx.db, card.id)).toString() : null;
```

y al return:

```ts
        firm: firm.toString(),
        slices: Object.entries(reserves)
          .filter(([, v]) => !v.isZero())
          .map(([currency, v]) => ({ currency, amount: v.toString() })),
        debt,
        fxRateUsdArs: user.fxRateUsdArs?.toString() ?? null,
```

También pasar la referencia al available: `bucketAvailableFor(ctx.db, bucket.id, user.fxRateUsdArs?.toString() ?? null)` (mover la carga del user ANTES del Promise.all de available).

- [ ] **Step 5: Run** — `npx vitest run` → PASS. **Step 6: Commit**

```bash
git add src/server/trpc/routers/bucket.ts src/server/trpc/routers/bucket-detail.test.ts src/server/services/bucket-history.ts src/server/services/bucket-history.test.ts
git commit -m "feat(buckets): detail expone slices/firme/deuda + historial slice-aware"
```

---

## Task 13: UI movimientos — gasto unificado, mi parte, cotización, transferencia cross

**Files:**
- Modify: `src/app/(dashboard)/movimientos/page.tsx`

Sin test unitario de UI (convención del repo: la UI se cubre por E2E, Task 15).

- [ ] **Step 1: Unificar el dropdown** — `SELECTABLE_TYPES` pasa a `["income", "expense", "transfer", "credit_payment"]` con labels `expense: "Gasto"`, `transfer: "Transferencia / Cambio"`. (`exchange` y `credit_expense` desaparecen del selector; siguen en `MOVEMENT_LABELS` para el historial.)

- [ ] **Step 2: Gasto unificado** — el select de cuenta del gasto usa TODAS las cuentas (`accounts`, no `realAccounts`). Estados nuevos:

```tsx
const [myShare, setMyShare] = useState("");
const [rate, setRate] = useState("");
```

Derivados (después de `const buckets = ...`):

```tsx
const fxRef = overview.data?.fxRateUsdArs ?? "";
const spendAccount = accounts.find((a) => a.id === accountFromId);
const spendBucket = buckets.find((b) => b.id === bucketId);
const crossCurrency = !!spendAccount && !!spendBucket && spendAccount.currency !== spendBucket.currency;
```

En el submit, `case "expense"` se bifurca por tipo de cuenta:

```tsx
case "expense": {
  const shared = {
    bucketId: bucketId || undefined,
    bucketAmount: myShare.trim() || undefined,
    rate: crossCurrency ? (rate.trim() || fxRef || undefined) : undefined,
    occurredAt, description: desc,
  };
  if (spendAccount?.type === "credit_card") {
    create.mutate({ type: "credit_expense", accountToId: accountFromId, bucketId, amountTo: amount, bucketAmount: shared.bucketAmount, rate: shared.rate, occurredAt, description: desc });
  } else {
    create.mutate({ type: "expense", accountFromId, amountFrom: amount, ...shared });
  }
  break;
}
```

(Para tarjeta el bucket es obligatorio: el `bucketSelect` del gasto pasa a `optional={spendAccount?.type !== "credit_card"}`.)

Campos nuevos en el form del gasto:

```tsx
{type === "expense" && (
  <div className="flex flex-col gap-2">
    <Label htmlFor="myshare">Mi parte (opcional, si es compartido)</Label>
    <Input id="myshare" inputMode="decimal" value={myShare} onChange={(e) => setMyShare(e.target.value)} placeholder={amount || "Total"} />
  </div>
)}
{type === "expense" && crossCurrency && (
  <div className="flex flex-col gap-2">
    <Label htmlFor="rate">Cotización (pesos por dólar)</Label>
    <Input id="rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={fxRef || "1300"} required={!fxRef} />
  </div>
)}
```

- [ ] **Step 3: Transferencia cross-moneda** — el `case "transfer"` detecta monedas distintas y arma un exchange:

```tsx
case "transfer": {
  const from = accounts.find((a) => a.id === accountFromId);
  const to = accounts.find((a) => a.id === accountToId);
  if (from && to && from.currency !== to.currency) {
    const r = rate.trim() || fxRef;
    if (!r) { toast.error("Poné la cotización (pesos por dólar)."); return; }
    // amountTo derivado con fxConvert manual: USD→ARS multiplica, ARS→USD divide.
    const amountTo = from.currency === "USD"
      ? money(amount).times(money(r)).toString()
      : money(amount).div(money(r)).toDecimalPlaces(4).toString();
    create.mutate({ type: "exchange", accountFromId, accountToId, amountFrom: amount, amountTo, occurredAt, description: desc });
  } else {
    create.mutate({ type: "transfer", accountFromId, accountToId, amount, occurredAt, description: desc });
  }
  break;
}
```

(Import `money` de `@/lib/money`. Mostrar el campo cotización también cuando `type === "transfer"` y las cuentas elegidas difieren en moneda — mismo bloque `crossCurrency` generalizado: `const transferCross = type === "transfer" && from && to && from.currency !== to.currency`.)

- [ ] **Step 4: Verificación manual** — `npx tsc --noEmit` y `npx eslint src/app/\(dashboard\)/movimientos/page.tsx` → sin errores. Smoke manual con la app local si está corriendo.

- [ ] **Step 5: Commit**

```bash
git add "src/app/(dashboard)/movimientos/page.tsx"
git commit -m "feat(ui): gasto unificado con mi parte y cotización + transferencia cross-moneda"
```

---

## Task 14: UI buckets — chip Dólar ref + panel del bucket de pago

**Files:**
- Modify: `src/app/(dashboard)/buckets/page.tsx`, `src/app/(dashboard)/buckets/[id]/page.tsx`

- [ ] **Step 1: Chip de cotización en `/buckets`** — arriba de la grilla (el patrón de mutación + invalidate es el mismo de los dialogs existentes del archivo):

```tsx
const [editingFx, setEditingFx] = useState(false);
const [fxDraft, setFxDraft] = useState("");
const setFx = api.user.setFxRate.useMutation({
  onSuccess: async () => {
    await utils.overview.get.invalidate();
    setEditingFx(false);
    toast.success("Cotización actualizada");
  },
  onError: (e) => toast.error(e.message),
});
const fxRef = overview.data?.fxRateUsdArs ?? null;
const currencies = new Set([...accounts.map((a) => a.currency), ...buckets.map((b) => b.currency)]);
```

```tsx
{currencies.size > 1 && (
  <div className="flex items-center gap-2 text-sm">
    {editingFx ? (
      <>
        <Input className="w-28" inputMode="decimal" value={fxDraft} onChange={(e) => setFxDraft(e.target.value)} aria-label="Dólar de referencia" />
        <Button size="sm" onClick={() => setFx.mutate({ rate: fxDraft })} disabled={setFx.isPending}>Guardar</Button>
      </>
    ) : (
      <button className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => { setFxDraft(fxRef ?? ""); setEditingFx(true); }}>
        Dólar ref: {fxRef ? `$${fxRef}` : "sin configurar"} ✏️
      </button>
    )}
  </div>
)}
```

(Gating mono-moneda: el chip solo aparece con más de una moneda en juego.)

- [ ] **Step 2: Panel del bucket de pago en `/buckets/[id]`** — cuando `detail.isPaymentBucket`, render debajo del disponible (reusar los patrones de dialog/form ya presentes en el archivo para Convertir/Sacar/Fondear de Fase 1):

```tsx
{d.isPaymentBucket && (
  <Card>
    <CardContent className="flex flex-col gap-3 py-4">
      <p className="text-sm font-medium">Reserva de pago</p>
      <p className="text-sm tabular-nums">Firme: {formatCurrency(d.firm, d.currency)} · Deuda: {formatCurrency(d.debt ?? "0", d.currency)}</p>
      {d.slices.map((s) => (
        <div key={s.currency} className="flex items-center justify-between text-sm">
          <span>{formatCurrency(s.amount, s.currency)} sin convertir</span>
          <Button size="sm" variant="outline" onClick={() => openConvertSlice(s.currency, s.amount)}>Convertir</Button>
        </div>
      ))}
      {money(d.firm).gt(money(d.debt ?? "0")) && (
        <Button size="sm" variant="outline" onClick={openWithdrawExcess}>
          Sacar excedente ({formatCurrency(money(d.firm).minus(money(d.debt ?? "0")).toString(), d.currency)})
        </Button>
      )}
      {money(d.firm).lt(money(d.debt ?? "0")) && (
        <Button size="sm" variant="outline" onClick={openCover}>
          Cubrir faltante ({formatCurrency(money(d.debt ?? "0").minus(money(d.firm)).toString(), d.currency)})
        </Button>
      )}
    </CardContent>
  </Card>
)}
```

Los tres handlers abren dialogs (mismo patrón que el dialog Convertir existente) que llaman `api.bucket.convertPaymentSlice`, `api.bucket.paymentWithdrawExcess` y `api.bucket.paymentCover`, con la cotización pre-cargada desde `d.fxRateUsdArs`. Convert pide cuentas origen (moneda del slice) y destino (moneda del sobre) filtrando `accounts` por currency, como el dialog de convert de Fase 1.

- [ ] **Step 3: Verificación** — `npx tsc --noEmit` + eslint de los dos archivos → sin errores.

- [ ] **Step 4: Commit**

```bash
git add "src/app/(dashboard)/buckets/page.tsx" "src/app/(dashboard)/buckets/[id]/page.tsx"
git commit -m "feat(ui): chip dólar de referencia + panel del bucket de pago (slices, convertir, excedente, faltante)"
```

---

## Task 15: E2E — el mes completo de Nacho + espejo con faltante

**Files:**
- Create: `e2e/multicurrency-phase2.spec.ts` (patrón de `e2e/multicurrency.spec.ts`: signup + flujo por UI)

- [ ] **Step 1: Escribir el spec**

```ts
import { test, expect } from "@playwright/test";
// Helpers de signup/crear cuenta/bucket: copiar el patrón de e2e/multicurrency.spec.ts.

test("mes completo: fondeo USD → gasto tarjeta ARS → slice → convertir → pagar → excedente", async ({ page }) => {
  // 1. Setup: cuenta Walbit (USD, income 1000), cuenta Galicia (ARS), Visa ARS, sobre Súper ARS.
  // 2. Configurar Dólar ref 1300 en /buckets.
  // 3. Fondear Súper con US$200 (reserva cross, Fase 1). Disponible ≈ $260.000.
  // 4. Gasto $200.000 con Visa ARS contra Súper (tipo Gasto, cuenta = Visa).
  //    Verificar: "Para asignar" USD y ARS NO cambiaron.
  // 5. En /buckets/<pagoVisa>: ver "US$153,85 sin convertir". Convertir todo a 1350
  //    (Walbit → Galicia). Verificar firme $207.697,50.
  // 6. Pago de tarjeta $200.000 (Galicia → Visa).
  // 7. "Sacar excedente ($7.697,50)" → Para asignar ARS sube en eso.
});

test("faltante: conversión a peor cotización → cubrir faltante desde otro sobre", async ({ page }) => {
  // Igual hasta el paso 5 pero convirtiendo a 1250 → firme $192.312,50 < deuda.
  // "Cubrir faltante" desde sobre Ahorro → firme = deuda → pagar OK.
});

test("gasto compartido: mi parte descuenta del sobre, la tarjeta debe el total", async ({ page }) => {
  // Gasto $100.000 Visa ARS, Mi parte $60.000, sobre Súper (firme).
  // Verificar: disponible del sobre bajó $60.000; deuda Visa $100.000;
  // Para asignar ARS bajó $40.000.
});
```

Completar los TODOs de setup con los helpers reales del spec de Fase 1 (mismos selectores de UI que Task 13/14 introduce; los números son los del spec §5).

- [ ] **Step 2: Run** — `npx playwright test e2e/multicurrency-phase2.spec.ts` → PASS (3 tests). Después la suite completa: `npx playwright test` y `npx vitest run` → PASS.

- [ ] **Step 3: Commit**

```bash
git add e2e/multicurrency-phase2.spec.ts
git commit -m "test(e2e): ciclo completo fase 2 — slice, conversión diferida, excedente/faltante y split"
```

---

## Post-plan (fuera de tasks, decisión del CEO)

- Merge del branch de trabajo → `staging` (workflow: staging primero para validar dogfoodeando; `main` queda como punto de retorno estable).
- Marcar en Notion: "Sobres multi-moneda" → Resuelta (Fase 2 completa), "Gasto cross-moneda" → Resuelta, "Tipos de gastos" → Resuelta, "Gastos compartidos" → nota "split resuelto; registro de deudores pendiente" (queda abierta o se desdobla).
