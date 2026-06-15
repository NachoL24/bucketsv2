import { describe, it, expect } from "vitest";
import Decimal from "decimal.js";

import {
  accountBalance,
  bucketBalance,
  bucketAvailable,
  toAssign,
  bucketAvailableFromPeriods,
  toAssignByCurrency,
  type MovementLeg,
  type PeriodRow,
} from "./balances";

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
  bucketId: null,
  bucketFromId: null,
  bucketToId: null,
  bucketDelta: null,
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
