import { describe, it, expect } from "vitest";
import Decimal from "decimal.js";

import {
  accountBalance,
  bucketBalance,
  bucketAvailable,
  toAssign,
  toAssignByCurrency,
  bucketSliceEffects,
  bucketAvailableFromSlices,
  bucketEffectsByCurrency,
  type MovementLeg,
  type PeriodRow,
  type BucketSlices,
} from "./balances";

describe("toAssignByCurrency", () => {
  it("una reserva USD descuenta del pozo USD, no del ARS", () => {
    const res = toAssignByCurrency(
      [{ currency: "USD", balance: "2000" }, { currency: "ARS", balance: "0" }],
      [{ sourceCurrency: "USD", allocated: "415" }],
    );
    expect(res.find((r) => r.currency === "USD")!.amount).toBe("1585");
    expect(res.find((r) => r.currency === "ARS")!.amount).toBe("0");
  });
});

const mk = (over: Partial<MovementLeg>): MovementLeg => ({
  type: "expense",
  accountFromId: null,
  accountToId: null,
  amountFrom: null,
  amountTo: null,
  currencyTo: null,
  bucketId: null,
  bucketFromId: null,
  bucketToId: null,
  bucketDelta: null,
  reserveDelta: null,
  reserveCurrency: null,
  fxRate: null,
  bucketCurrency: null,
  ...over,
});

describe("accountBalance", () => {
  it("suma lo que entra (accountTo) y resta lo que sale (accountFrom)", () => {
    const A = "acc-A";
    const movs = [
      mk({ type: "income", accountToId: A, amountTo: "1000" }),
      mk({ type: "expense", accountFromId: A, amountFrom: "300" }),
      mk({
        type: "transfer",
        accountFromId: A,
        accountToId: "acc-B",
        amountFrom: "200",
        amountTo: "200",
      }),
    ];
    expect(accountBalance(movs, A).toString()).toBe("500"); // 1000 - 300 - 200
  });

  it("en un exchange aplica el monto de cada pata en su moneda", () => {
    const USD = "acc-USD";
    const ARS = "acc-ARS";
    const movs = [
      mk({
        type: "exchange",
        accountFromId: USD,
        accountToId: ARS,
        amountFrom: "100",
        amountTo: "118750",
      }),
    ];
    expect(accountBalance(movs, USD).toString()).toBe("-100");
    expect(accountBalance(movs, ARS).toString()).toBe("118750");
  });
});

describe("bucketBalance", () => {
  it("aplica el delta del bucket primario y las transferencias entre buckets", () => {
    const X = "buc-X";
    const movs = [
      mk({ type: "income", bucketId: X, bucketDelta: "1000" }),
      mk({ type: "expense", bucketId: X, bucketDelta: "-300" }),
      mk({
        type: "bucket_transfer",
        bucketFromId: X,
        bucketToId: "buc-Y",
        bucketDelta: "200",
      }),
      mk({
        type: "bucket_transfer",
        bucketFromId: "buc-Z",
        bucketToId: X,
        bucketDelta: "50",
      }),
    ];
    expect(bucketBalance(movs, X).toString()).toBe("550"); // 1000 - 300 - 200 + 50
  });
});

describe("balances con tipos de crédito", () => {
  const CARD = "acc-card";
  const REAL = "acc-real";
  const CAT = "buc-cat";
  const RESERVE = "buc-reserve";

  const movs = [
    // credit_expense $5000: deuda +5000, categoría -5000, reserve +5000
    mk({
      type: "credit_expense",
      accountToId: CARD,
      amountTo: "5000",
      bucketId: CAT,
      bucketToId: RESERVE,
    }),
    // credit_payment $2000: real -2000, deuda -2000, reserve -2000
    mk({
      type: "credit_payment",
      accountFromId: REAL,
      accountToId: CARD,
      amountFrom: "2000",
      amountTo: "2000",
      bucketFromId: RESERVE,
    }),
  ];

  it("la deuda de la tarjeta sube con credit_expense y baja con credit_payment", () => {
    expect(accountBalance(movs, CARD).toString()).toBe("3000"); // 5000 - 2000
    expect(accountBalance(movs, REAL).toString()).toBe("-2000");
  });

  it("la categoría baja y el reserve sigue la deuda (invariante reserve ≈ deuda)", () => {
    expect(bucketBalance(movs, CAT).toString()).toBe("-5000");
    expect(bucketBalance(movs, RESERVE).toString()).toBe("3000"); // 5000 - 2000
    // invariante central: reserve de pago == deuda de la tarjeta
    expect(bucketBalance(movs, RESERVE).toString()).toBe(
      accountBalance(movs, CARD).toString(),
    );
  });
});

describe("bucketAvailable", () => {
  const B = "buc-1";
  const movs = [
    mk({ type: "expense", bucketId: B, bucketDelta: "-300" }),
    mk({ type: "expense", bucketId: B, bucketDelta: "-50" }),
  ];

  it("disponible = asignado − gastado", () => {
    expect(bucketAvailable(movs, B, "1000").toString()).toBe("650");
  });

  it("sin asignación, disponible = 0 − gastado", () => {
    expect(bucketAvailable(movs, B, "0").toString()).toBe("-350");
  });
});

describe("toAssign", () => {
  it("Para asignar = Σ cuentas reales − Σ disponible de buckets", () => {
    expect(toAssign(["1000", "500"], ["650", "200"]).toString()).toBe("650");
  });

  it("listas vacías = 0", () => {
    expect(toAssign([], []).toString()).toBe("0");
  });
});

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
    // Split diff = 200000 − fxConvert(153.85 USD→ARS, 1300) = −5 → clamp a 0, nunca negativo.
    expect(pago.firm.toString()).toBe("0");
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
    // + split diff = 100 − 30 − fxConvert(91000→USD) = 0.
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
    expect(Object.keys(fx.reserves)).toHaveLength(0);
  });
});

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

describe("bucketAvailableFromSlices", () => {
  const rows: PeriodRow[] = [{ sourceCurrency: "USD", allocated: "200", indicativeRate: "1300" }];

  it("valúa slices con la cotización de referencia si está", () => {
    const fx: BucketSlices = { firm: new Decimal(0), reserves: {} };
    // ref 1400 pisa el indicativeRate 1300 de la fila.
    expect(bucketAvailableFromSlices("ARS", rows, fx, "1400").toString()).toBe("280000");
  });

  it("sin referencia: fallback al indicativeRate de las filas", () => {
    const fx: BucketSlices = { firm: new Decimal(0), reserves: {} };
    expect(bucketAvailableFromSlices("ARS", rows, fx, null).toString()).toBe("260000");
  });

  it("efectos de reserva se netean con las filas de esa moneda", () => {
    // Reservó US$200, un gasto consumió US$153.85 → slice US$46.15 a ref 1300.
    const fx: BucketSlices = { firm: new Decimal(0), reserves: { USD: new Decimal("-153.85") } };
    expect(bucketAvailableFromSlices("ARS", rows, fx, "1300").toString()).toBe("59995");
  });

  it("sin referencia + efectos de reserva: fallback ponderado aplica rate sobre el slice ya neteado", () => {
    // slice = 200 − 153.85 = 46.15; avgRate = (200×1300)/200 = 1300 → 46.15×1300 = 59995
    const fx: BucketSlices = { firm: new Decimal(0), reserves: { USD: new Decimal("-153.85") } };
    expect(bucketAvailableFromSlices("ARS", rows, fx, null).toString()).toBe("59995");
  });

  it("sin referencia + múltiples filas a distinto rate: avgRate ponderado", () => {
    // avgRate = (200×1300 + 100×1500)/300 = 410000/300 = 1366.666...
    // value = 300 × 1366.666... — Decimal.js produce 410000.00000000000001 por el redondeo del avgRate intermedio
    const multiRows: PeriodRow[] = [
      { sourceCurrency: "USD", allocated: "200", indicativeRate: "1300" },
      { sourceCurrency: "USD", allocated: "100", indicativeRate: "1500" },
    ];
    const fx: BucketSlices = { firm: new Decimal(0), reserves: {} };
    expect(bucketAvailableFromSlices("ARS", multiRows, fx, null).toString()).toBe("410000.00000000000001");
  });

  it("firme = filas firmes + efecto firme, sin cotización", () => {
    const r: PeriodRow[] = [{ sourceCurrency: "ARS", allocated: "50000", indicativeRate: null }];
    const fx: BucketSlices = { firm: new Decimal(-20000), reserves: {} };
    expect(bucketAvailableFromSlices("ARS", r, fx, "9999").toString()).toBe("30000");
  });
});
