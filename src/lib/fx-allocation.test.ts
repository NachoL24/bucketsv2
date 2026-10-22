import { describe, expect, it } from "vitest";
import { planFxAllocation, type FxBucket } from "./fx-allocation";

const source = "00000000-0000-4000-8000-000000000001";
const destination = "00000000-0000-4000-8000-000000000002";
const buckets: FxBucket[] = [
  { id: source, name: "Demo USD", currency: "USD", firm: "900", isPaymentBucket: false },
  { id: destination, name: "Demo ARS", currency: "ARS", firm: "0", reserves: { USD: "900" }, isPaymentBucket: false },
];
const base = { currencyFrom: "USD", currencyTo: "ARS", amountFrom: "500", amountTo: "800000", buckets };
const selection = { bucketFromId: source, bucketToId: destination, amountFrom: "400" };

describe("explicit FX allocation planning", () => {
  it("does not silently select a bucket or convert free cash", () => {
    expect(planFxAllocation({ ...base, selections: [] }).rows).toEqual([]);
    const plan = planFxAllocation({ ...base, selections: [selection] });
    expect(plan.selectedFrom).toBe("400");
    expect(plan.selectedTo).toBe("640000");
    expect(plan.remainingFrom).toBe("100");
  });
  it("converts a selected foreign reserve inside the same envelope", () => {
    const plan = planFxAllocation({ ...base, selections: [{ ...selection, bucketFromId: destination }] });
    expect(plan.rows[0]).toMatchObject({ reserve: true, amountTo: "640000" });
  });
  it("uses net received amounts rather than reference FX or a second fee deduction", () => {
    expect(planFxAllocation({ ...base, amountTo: "790000", selections: [selection] }).selectedTo).toBe("632000");
  });
  it("caps historical corrections at the unallocated exchange amount", () => {
    expect(() => planFxAllocation({ ...base, usedFrom: "200", usedTo: "320000", selections: [selection] })).toThrow("cupo");
  });
  it("rejects overspending, repeated slices, missing owners and wrong destination currency", () => {
    expect(() => planFxAllocation({ ...base, selections: [{ ...selection, amountFrom: "901" }] })).toThrow("Saldo");
    expect(() => planFxAllocation({ ...base, selections: [selection, selection] })).toThrow("una sola vez");
    expect(() => planFxAllocation({ ...base, buckets: [], selections: [selection] })).toThrow("no disponible");
    expect(() => planFxAllocation({ ...base, selections: [{ ...selection, bucketToId: source }] })).toThrow("destino");
  });
  it("keeps payment reserves inside their own payment envelope", () => {
    const cardBuckets = buckets.map(b => ({ ...b, isPaymentBucket: true }));
    expect(() => planFxAllocation({ ...base, buckets: cardBuckets, selections: [selection] })).toThrow("mismo sobre");
    expect(planFxAllocation({ ...base, buckets: cardBuckets, selections: [{ ...selection, bucketFromId: destination }] }).selectedTo).toBe("640000");
  });
  it("assigns the rounding residual deterministically over multiple batches", () => {
    const first = planFxAllocation({ ...base, amountFrom: "3", amountTo: "1", selections: [{ ...selection, amountFrom: "1" }] });
    expect(first.selectedTo).toBe("0.3333");
    const second = planFxAllocation({ ...base, amountFrom: "3", amountTo: "1", usedFrom: "1", usedTo: first.selectedTo, selections: [{ ...selection, amountFrom: "2" }] });
    expect(second.selectedTo).toBe("0.6667");
    expect(second.remainingFrom).toBe("0");
  });
});
