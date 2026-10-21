import { describe, it, expect } from "vitest";
import Decimal from "decimal.js";

import {
  accountBalance,
  calculateNetWorth,
  reconcileByCurrency,
  toAssignByCurrency,
  bucketSliceEffects,
  bucketAvailableFromSlices,
  bucketEffectsByCurrency,
  type MovementLeg,
  type PeriodRow,
  type BucketSlices,
} from "./balances";

describe("reconcileByCurrency", () => {
  it("deriva Para asignar como saldo real menos asignaciones en moneda de origen, exponiendo efectos por separado", () => {
    const result = reconcileByCurrency(
      [{ currency: "ARS", balance: "1000" }, { currency: "USD", balance: "200" }],
      [{ sourceCurrency: "ARS", allocated: "300" }, { sourceCurrency: "USD", allocated: "40" }],
      [{ currency: "ARS", effect: "-20" }, { currency: "USD", effect: "-10" }],
      [{ currency: "ARS", amount: "720" }, { currency: "USD", amount: "170" }],
    );

    expect(result).toEqual([
      { currency: "ARS", realBalance: "1000", allocations: "300", effects: "-20", toAssign: "720", unexplainedDifference: "0", isReconciled: true },
      { currency: "USD", realBalance: "200", allocations: "40", effects: "-10", toAssign: "170", unexplainedDifference: "0", isReconciled: true },
    ]);
  });

  it("gasto en efectivo sin fondear restaura la capacidad de asignarlo en reconciliación", () => {
    const [result] = reconcileByCurrency(
      [{ currency: "ARS", balance: "900" }],
      [{ sourceCurrency: "ARS", allocated: "0" }],
      [{ currency: "ARS", effect: "-100" }],
      [{ currency: "ARS", amount: "1000" }],
    );

    expect(result).toEqual({
      currency: "ARS",
      realBalance: "900",
      allocations: "0",
      effects: "-100",
      toAssign: "1000",
      unexplainedDifference: "0",
      isReconciled: true,
    });
  });

  it("gasto con tarjeta sin fondear queda fuera de los efectos que cambian Para asignar", () => {
    const [result] = reconcileByCurrency(
      [{ currency: "ARS", balance: "1000" }],
      [{ sourceCurrency: "ARS", allocated: "0" }],
      [{ currency: "ARS", effect: "0" }],
      [{ currency: "ARS", amount: "1000" }],
    );

    expect(result).toEqual({
      currency: "ARS",
      realBalance: "1000",
      allocations: "0",
      effects: "0",
      toAssign: "1000",
      unexplainedDifference: "0",
      isReconciled: true,
    });
  });

  it("mantiene las reservas ARS y USD en su moneda de origen", () => {
    const result = reconcileByCurrency(
      [{ currency: "ARS", balance: "0" }, { currency: "USD", balance: "2000" }],
      [{ sourceCurrency: "USD", allocated: "415" }],
      [],
      [{ currency: "ARS", amount: "0" }, { currency: "USD", amount: "1585" }],
    );

    expect(result.find((row) => row.currency === "ARS")!.allocations).toBe("0");
    expect(result.find((row) => row.currency === "USD")!.allocations).toBe("415");
  });

  it("reporta cualquier diferencia no explicada, sin tolerancia arbitraria", () => {
    const [result] = reconcileByCurrency(
      [{ currency: "ARS", balance: "1000" }],
      [{ sourceCurrency: "ARS", allocated: "300" }],
      [],
      [{ currency: "ARS", amount: "699.9999" }],
    );

    expect(result.unexplainedDifference).toBe("0.0001");
    expect(result.isReconciled).toBe(false);
  });

  it("solo admite como cero el redondeo monetario centralizado", () => {
    const [result] = reconcileByCurrency(
      [{ currency: "ARS", balance: "1000" }],
      [{ sourceCurrency: "ARS", allocated: "300" }],
      [],
      [{ currency: "ARS", amount: "699.99996" }],
    );

    expect(result.unexplainedDifference).toBe("0");
    expect(result.isReconciled).toBe(true);
  });
});

describe("toAssignByCurrency", () => {
  it("define Para asignar como saldo real menos asignaciones en moneda de origen", () => {
    const res = toAssignByCurrency(
      [{ currency: "ARS", balance: "1000" }, { currency: "USD", balance: "200" }],
      [{ sourceCurrency: "ARS", allocated: "300" }, { sourceCurrency: "USD", allocated: "40" }],
    );
    expect(res.find((r) => r.currency === "ARS")!.amount).toBe("700");
    expect(res.find((r) => r.currency === "USD")!.amount).toBe("160");
  });

  it("un gasto en efectivo sin fondear reduce el saldo real y no infla Para asignar", () => {
    const res = toAssignByCurrency(
      [{ currency: "ARS", balance: "900" }],
      [{ sourceCurrency: "ARS", allocated: "0" }],
    );
    expect(res.find((r) => r.currency === "ARS")!.amount).toBe("900");
  });

  it("un gasto con tarjeta sin fondear no altera el saldo real ni fabrica dinero en Para asignar", () => {
    const res = toAssignByCurrency(
      [{ currency: "ARS", balance: "1000" }],
      [{ sourceCurrency: "ARS", allocated: "0" }],
    );
    expect(res.find((r) => r.currency === "ARS")!.amount).toBe("1000");
  });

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

  it("credit_expense con split: el pago recibe solo la parte propia pre-fondeada", () => {
    // $100.000 con tarjeta ARS, mi parte $60.000 (todo firme), categoría ARS.
    const movs = [mk({
      type: "credit_expense", bucketId: "cat", bucketToId: "pago",
      amountTo: "100000", currencyTo: "ARS", bucketCurrency: "ARS",
      bucketDelta: "-60000", reserveDelta: null, fxRate: null,
    })];
    expect(bucketSliceEffects(movs, "cat", "ARS").firm.toString()).toBe("-60000");
    expect(bucketSliceEffects(movs, "pago", "ARS").firm.toString()).toBe("60000");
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

describe("calculateNetWorth", () => {
  it("adds contact credit and unrepresented legacy recoveries and subtracts payables by currency", () => {
    const result = calculateNetWorth(
      [
        { type: "bank", currency: "ARS", balance: "1000" },
        { type: "wallet", currency: "USD", balance: "100" },
        { type: "credit_card", currency: "ARS", balance: "200" },
        { type: "credit_card", currency: "USD", balance: "10" },
      ],
      "1000",
      {
        contactCreditByCurrency: [{ currency: "ARS", amount: "37" }, { currency: "USD", amount: "4" }],
        contactDebtByCurrency: [{ currency: "ARS", amount: "11" }, { currency: "USD", amount: "9" }],
        legacyRecoveryByCurrency: [{ currency: "ARS", amount: "30" }, { currency: "USD", amount: "15" }],
      },
    );

    expect(result.assetsByCurrency).toEqual([
      { currency: "ARS", amount: "1000" }, { currency: "USD", amount: "100" },
    ]);
    expect(result.cardDebtByCurrency).toEqual([
      { currency: "ARS", amount: "200" }, { currency: "USD", amount: "10" },
    ]);
    expect(result.contactCreditByCurrency).toEqual([
      { currency: "ARS", amount: "37" }, { currency: "USD", amount: "4" },
    ]);
    expect(result.contactDebtByCurrency).toEqual([
      { currency: "ARS", amount: "11" }, { currency: "USD", amount: "9" },
    ]);
    expect(result.legacyRecoveryByCurrency).toEqual([
      { currency: "ARS", amount: "30" }, { currency: "USD", amount: "15" },
    ]);
    expect(result.netWorthByCurrency).toEqual([
      { currency: "ARS", amount: "856" }, { currency: "USD", amount: "100" },
    ]);
    expect(result.netWorthArs).toBe("100856");
    expect(result.netWorthUsd).toBe("100.856");
  });

  it.each(["0", "-1", "NaN", "Infinity", ""]) (
    "keeps nominal totals but withholds converted totals for invalid reference quote %s",
    (rate) => {
      const result = calculateNetWorth(
        [{ type: "bank", currency: "ARS", balance: "12" }],
        rate,
      );
      expect(result.netWorthByCurrency).toEqual([
        { currency: "ARS", amount: "12" }, { currency: "USD", amount: "0" },
      ]);
      expect(result.netWorthArs).toBeNull();
      expect(result.netWorthUsd).toBeNull();
    },
  );

  it("separa activos no tarjeta y deuda de tarjetas por ARS y USD", () => {
    const accounts = [
      { id: "1", name: "Galicia", type: "bank", currency: "ARS", balance: "100000" },
      { id: "2", name: "Walbit", type: "wallet", currency: "USD", balance: "2000" },
      { id: "3", name: "Efectivo", type: "cash", currency: "ARS", balance: "20000" },
      { id: "4", name: "Visa", type: "credit_card", currency: "ARS", balance: "30000" },
      { id: "5", name: "Amex", type: "credit_card", currency: "USD", balance: "500" },
    ];

    const result = calculateNetWorth(accounts, "1200");

    expect(result.assetsByCurrency).toEqual([
      { currency: "ARS", amount: "120000" },
      { currency: "USD", amount: "2000" },
    ]);
    expect(result.cardDebtByCurrency).toEqual([
      { currency: "ARS", amount: "30000" },
      { currency: "USD", amount: "500" },
    ]);
    expect(result.netWorthByCurrency).toEqual([
      { currency: "ARS", amount: "90000" },
      { currency: "USD", amount: "1500" },
    ]);
    // 90000 + 1500 * 1200 = 1890000
    expect(result.netWorthArs).toBe("1890000");
    // 1500 + 90000 / 1200 = 1575
    expect(result.netWorthUsd).toBe("1575");
  });

  it("devuelve null en equivalentes convertidos cuando fxRateUsdArs es null", () => {
    const accounts = [
      { id: "1", name: "Galicia", type: "bank", currency: "ARS", balance: "50000" },
      { id: "2", name: "Walbit", type: "wallet", currency: "USD", balance: "1000" },
    ];

    const result = calculateNetWorth(accounts, null);

    expect(result.netWorthByCurrency).toEqual([
      { currency: "ARS", amount: "50000" },
      { currency: "USD", amount: "1000" },
    ]);
    expect(result.netWorthArs).toBeNull();
    expect(result.netWorthUsd).toBeNull();
  });

  it("calcula conversiones usando Decimal sin error de coma flotante", () => {
    const accounts = [
      { id: "1", name: "Banco", type: "bank", currency: "ARS", balance: "0.1" },
      { id: "2", name: "Billetera", type: "wallet", currency: "ARS", balance: "0.2" },
      { id: "3", name: "USD", type: "wallet", currency: "USD", balance: "100" },
    ];

    const result = calculateNetWorth(accounts, "1300");

    expect(result.assetsByCurrency.find((a) => a.currency === "ARS")!.amount).toBe("0.3");
    expect(result.netWorthByCurrency.find((a) => a.currency === "ARS")!.amount).toBe("0.3");
    expect(result.netWorthArs).toBe("130000.3"); // 0.3 + 100 * 1300
  });

  it("maneja patrimonios netos negativos con precisión", () => {
    const accounts = [
      { id: "1", name: "Banco", type: "bank", currency: "ARS", balance: "1000" },
      { id: "2", name: "Visa", type: "credit_card", currency: "ARS", balance: "6000" },
      { id: "3", name: "Amex", type: "credit_card", currency: "USD", balance: "50" },
    ];

    const result = calculateNetWorth(accounts, "1000");

    expect(result.netWorthByCurrency).toEqual([
      { currency: "ARS", amount: "-5000" },
      { currency: "USD", amount: "-50" },
    ]);
    expect(result.netWorthArs).toBe("-55000"); // -5000 + (-50 * 1000)
    expect(result.netWorthUsd).toBe("-55"); // -50 + (-5000 / 1000)
  });
});
