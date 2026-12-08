import { describe, expect, it } from "vitest";
import { applyBudgetMonthCloseOffsets } from "./budget-month-close-balances";
import { planBudgetResetNow, type EnvelopePosition } from "./budget-reset-now-plan";
import { money } from "@/lib/money";

const envelope = (id: string, firm: string, reserves: Record<string, string> = {}, isPaymentBucket = false): EnvelopePosition =>
  ({ id, currency: "ARS", firm, reserves, isPaymentBucket });

describe("restart from today's envelope balances", () => {
  it("clears signed slices and keeps protected and card-payment envelopes out of both offset sets", () => {
    const ordinary = envelope("ordinary", "-90", { USD: "12.125" });
    const protectedEnvelope = envelope("savings", "300");
    const paymentEnvelope = envelope("card", "200", {}, true);
    const settled = envelope("ordinary", "-20", { USD: "12.125" });
    const { offsets, nativeCashOffsets } = planBudgetResetNow(
      [ordinary, protectedEnvelope, paymentEnvelope],
      [settled, protectedEnvelope, paymentEnvelope],
      new Set(["savings"]),
    );
    expect(offsets).toEqual([
      { bucketId: "ordinary", currency: "ARS", amount: "90" },
      { bucketId: "ordinary", currency: "USD", amount: "-12.125" },
    ]);
    expect(nativeCashOffsets).toEqual([
      { bucketId: "ordinary", currency: "ARS", amount: "20" },
      { bucketId: "ordinary", currency: "USD", amount: "-12.125" },
    ]);
    const zero = applyBudgetMonthCloseOffsets({ firm: money(ordinary.firm), reserves: { USD: money("12.125") } }, "ARS", offsets);
    expect(zero.firm.toFixed()).toBe("0");
    expect(zero.reserves.USD.toFixed()).toBe("0");
  });

  it("does not turn a card-funded deficit into a second native-cash charge", () => {
    expect(planBudgetResetNow([envelope("a", "-90")], [envelope("a", "0")], new Set())).toEqual({
      offsets: [{ bucketId: "a", currency: "ARS", amount: "90" }], nativeCashOffsets: [],
    });
  });

  it("fails instead of silently assuming a missing cash position is zero", () => {
    expect(() => planBudgetResetNow([envelope("a", "10")], [], new Set())).toThrow(/settled cash/);
  });
});
