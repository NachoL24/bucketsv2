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
      { month: "2026-02-01", allocated: "500", spent: "100", available: "1100" },
      { month: "2026-01-01", allocated: "1000", spent: "300", available: "700" },
    ]);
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
      { month: "2026-01-01", allocated: "1000", spent: "0", available: "1000" },
    ]);
  });
});
