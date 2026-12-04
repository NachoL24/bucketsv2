import { describe, it, expect } from "vitest";

import { bucketHistory } from "./bucket-history";

describe("bucketHistory", () => {
  const B = "buc-1";
  const periods = [
    { periodStart: "2026-01-01", allocated: "1000" },
    { periodStart: "2026-02-01", allocated: "500" },
  ];
  const movements = [
    {
      type: "expense",
      bucketId: B,
      amountFrom: "300",
      amountTo: null,
      occurredAt: "2026-01-15T12:00:00.000Z",
    },
    {
      type: "expense",
      bucketId: B,
      amountFrom: "100",
      amountTo: null,
      occurredAt: "2026-02-10T12:00:00.000Z",
    },
  ];

  it("arma la grilla con asignado, gastado y disponible cumulativo, más nuevo primero", () => {
    const rows = bucketHistory(periods, movements, B);
    expect(rows).toEqual([
      { month: "2026-02-01", allocated: "500", spent: "100", transferred: "0", available: "1100" },
      { month: "2026-01-01", allocated: "1000", spent: "300", transferred: "0", available: "700" },
    ]);
  });

  it.each([
    { currency: "USD", source: "ARS", reserve: "15408", firm: "16.81", expense: "119.29", allocated: "25.81", available: "-93.48" },
    { currency: "ARS", source: "USD", reserve: "9", firm: "16.81", expense: "119.29", allocated: "15424.81", available: "15305.52" },
  ])("convierte el fondeo $source → $currency usando ARS por USD", ({ currency, source, reserve, firm, expense, allocated, available }) => {
    const periodStart = "2026-11-01";
    const rows = bucketHistory([
      { periodStart, sourceCurrency: currency, allocated: firm },
      { periodStart, sourceCurrency: source, allocated: reserve, indicativeRate: "1712" },
    ], [{
      type: "expense", bucketId: B, amountFrom: expense, amountTo: null,
      occurredAt: "2026-12-01T02:59:59.999Z",
    }], B, currency);
    expect(rows).toEqual([{ month: periodStart, allocated, spent: expense, transferred: "0", available }]);
  });

  it("no valora reservas sin cotización positiva ni revalúa el fondeo firme", () => {
    const periodStart = "2026-11-01";
    const rows = bucketHistory([
      { periodStart, sourceCurrency: "USD", allocated: "17", indicativeRate: "1712" },
      { periodStart, sourceCurrency: "ARS", allocated: "9000" },
      { periodStart, sourceCurrency: "ARS", allocated: "1000", indicativeRate: "0" },
    ], [], B, "USD");
    expect(rows[0]).toMatchObject({ allocated: "17", available: "17" });
  });

  it.each(["expense", "credit_expense"])("ignora la parte propia cero en un %s recuperable al 100%", (type) => {
    const rows = bucketHistory([{ periodStart: "2026-07-01", allocated: "1000" }], [{
      type, bucketId: B, amountFrom: type === "expense" ? "400" : null,
      amountTo: type === "credit_expense" ? "400" : null, occurredAt: "2026-07-04T12:00:00Z",
      bucketDelta: null, reserveDelta: null, bucketCoveredDelta: "0",
    }], B, "ARS");
    expect(rows[0]).toMatchObject({ spent: "0", available: "1000" });
  });

  it("mantiene el importe bruto para crédito legado sin ningún marcador", () => {
    const rows = bucketHistory([], [{
      type: "credit_expense", bucketId: B, amountFrom: null, amountTo: "400",
      occurredAt: "2026-07-04T12:00:00Z", bucketCoveredDelta: null,
    }], B, "ARS");
    expect(rows[0]).toMatchObject({ spent: "400", available: "-400" });
  });

  it("spent de un movimiento marcado = |bucketDelta| + |reserveDelta| convertido", () => {
    const rows = bucketHistory([], [{
      type: "credit_expense", bucketId: "b1", amountFrom: null, amountTo: "100",
      occurredAt: "2026-07-04T12:00:00Z",
      bucketDelta: "-91000", reserveDelta: "-30", reserveCurrency: "USD", fxRate: "1300",
    }], "b1", "ARS");
    expect(rows[0].spent).toBe("130000"); // 91000 + 30×1300
  });

  it("expense con split: spent usa mi parte (bucketDelta), no el total (amountFrom)", () => {
    // bucketDelta = −60000 (mi parte); amountFrom = 100000 (total compartido); reserveDelta null
    // Antes del fix, caía a legacy y devolvía amountFrom = 100000. Ahora debe dar 60000.
    const rows = bucketHistory([], [{
      type: "expense", bucketId: "b1", amountFrom: "100000", amountTo: null,
      occurredAt: "2026-07-04T12:00:00Z",
      bucketDelta: "-60000", reserveDelta: null,
    }], "b1", "ARS");
    expect(rows[0].spent).toBe("60000");
  });

  it("expense sin split (bucketDelta = −amountFrom) sigue dando el monto correcto", () => {
    // Movimiento nuevo sin split: bucketDelta = −5000 = −amountFrom → marked=true, |bucketDelta| = 5000 = amountFrom.
    const rows = bucketHistory([], [{
      type: "expense", bucketId: "b1", amountFrom: "5000", amountTo: null,
      occurredAt: "2026-07-04T12:00:00Z",
      bucketDelta: "-5000", reserveDelta: null,
    }], "b1", "ARS");
    expect(rows[0].spent).toBe("5000");
  });

  it("exchange (conversión de slice) NO cuenta como gasto — spent es 0", () => {
    // convertPaymentSlice crea un exchange con bucketDelta POSITIVO.
    // Antes del fix, la rama marked hacía |bucketDelta|+reserveValue y devolvía 207692.37.
    // Con el fix, exchange no es expense ni credit_expense → cae al default → 0.
    const rows = bucketHistory([], [{
      type: "exchange", bucketId: "b1", amountFrom: "153.8462", amountTo: "207692.37",
      occurredAt: "2026-07-04T12:00:00Z",
      bucketDelta: "207692.37", reserveDelta: "-153.8462", reserveCurrency: "USD", fxRate: "1350",
    }], "b1", "ARS");
    expect(rows[0]?.spent ?? "0").toBe("0");
  });

  it("credit_expense marcado en el mismo mes sí cuenta como gasto (rama buena intacta)", () => {
    // Ambos movimientos en el mismo mes: el exchange no suma nada; el credit_expense sí.
    const rows = bucketHistory([], [
      {
        type: "exchange", bucketId: "b1", amountFrom: "153.8462", amountTo: "207692.37",
        occurredAt: "2026-07-04T12:00:00Z",
        bucketDelta: "207692.37", reserveDelta: "-153.8462", reserveCurrency: "USD", fxRate: "1350",
      },
      {
        type: "credit_expense", bucketId: "b1", amountFrom: null, amountTo: "200",
        occurredAt: "2026-07-04T14:00:00Z",
        bucketDelta: "-91000", reserveDelta: "-30", reserveCurrency: "USD", fxRate: "1300",
      },
    ], "b1", "ARS");
    // Solo el credit_expense cuenta: 91000 + 30×1300 = 130000.
    expect(rows[0].spent).toBe("130000");
  });

  it("ignora gastos de otros buckets", () => {
    const rows = bucketHistory(
      [{ periodStart: "2026-01-01", allocated: "1000" }],
      [
        {
          type: "expense",
          bucketId: "otro",
          amountFrom: "999",
          amountTo: null,
          occurredAt: "2026-01-15T12:00:00.000Z",
        },
      ],
      B,
    );
    expect(rows).toEqual([
      { month: "2026-01-01", allocated: "1000", spent: "0", transferred: "0", available: "1000" },
    ]);
  });

  it("incluye conversiones de sobres en el disponible y las muestra como transferencias", () => {
    const rows = bucketHistory(
      [{ periodStart: "2026-01-01", allocated: "100" }],
      [{
        type: "bucket_exchange",
        bucketId: null,
        bucketFromId: B,
        bucketToId: null,
        amountFrom: "20",
        amountTo: "0",
        occurredAt: "2026-01-15T12:00:00.000Z",
      }],
      B,
    );
    expect(rows).toEqual([
      { month: "2026-01-01", allocated: "100", spent: "0", transferred: "-20", available: "80" },
    ]);
  });
});
