import { describe, it, expect } from "vitest";

import { accountBalance, bucketBalance, type MovementLeg } from "./balances";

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
