import { expect, it } from "vitest";
import { previewAgreedContactOffset } from "./budget-contact-offset";

const input = { contactId: "person", currency: "ARS" as const, amount: "150", payableMovementIds: ["purchase"] };
const payable = {
  sequence: BigInt(2), amount: "-150", kind: "expense_debt", sourceMovementId: "purchase", reversal: null, reversesEntryId: null as string | null,
  sourceMovement: { source: "mcp", type: "contact_expense", recoveries: [] },
};
const credit = {
  sequence: BigInt(1), amount: "200", kind: "adjustment", sourceMovementId: null, reversal: null, reversesEntryId: null as string | null, sourceMovement: null,
};

it("does not release a hold twice if an earlier settlement may already cover the selected purchase", () => {
  const payment = { ...credit, sequence: BigInt(3), amount: "100", kind: "payment" };
  expect(previewAgreedContactOffset(input, [credit, payable, payment]))
    .toMatchObject({ selectedPayables: "150", payableBefore: "50", released: "50", payableAfter: "0" });
});

it("does not use an open card recovery as offset credit", () => {
  const cardCredit = { ...credit, sourceMovementId: "credit-charge",
    sourceMovement: { source: "mcp", type: "credit_expense", recoveries: [{ id: "recovery", amount: "200" }] } };
  expect(previewAgreedContactOffset(input, [cardCredit, payable]))
    .toMatchObject({ released: "0", payableAfter: "150" });
});

it("rejects unknown, reversed and duplicate payable selections", () => {
  expect(() => previewAgreedContactOffset(input, [credit])).toThrow();
  expect(() => previewAgreedContactOffset(input, [credit, { ...payable, reversal: { id: "reversed" } }])).toThrow();
  expect(() => previewAgreedContactOffset({ ...input, payableMovementIds: ["purchase", "purchase"] }, [credit, payable])).toThrow();
});

it("caps the release at the agreed amount and remaining eligible credit", () => {
  expect(previewAgreedContactOffset({ ...input, amount: "40" }, [credit, payable]).released).toBe("40");
  expect(previewAgreedContactOffset(input, [{ ...credit, amount: "35" }, payable]).released).toBe("35");
});

it("accepts a legacy adjustment linked to a contact-paid purchase", () => {
  expect(previewAgreedContactOffset(input, [credit, { ...payable, kind: "adjustment" }]))
    .toMatchObject({ selectedPayables: "150", released: "150" });
});

it("does not reduce selected payables for a reversed payment or offset", () => {
  const oldPayable = { ...payable, sequence: BigInt(0), amount: "-50", sourceMovementId: "older" };
  for (const kind of ["payment", "offset_debt"]) {
    const reduction = { ...credit, id: "reduction", sequence: BigInt(3), amount: "100", kind, reversal: { id: "reverse" } };
    const reverse = { ...credit, id: "reverse", sequence: BigInt(4), amount: "-100", kind, reversesEntryId: reduction.id };
    expect(previewAgreedContactOffset(input, [oldPayable, credit, payable, reduction, reverse]))
      .toMatchObject({ payableBefore: "200", selectedPayables: "150", released: "150", payableAfter: "50" });
  }
});

it("excludes only the remaining open card recoveries, each once, after partial collection", () => {
  const cardCredit = { ...credit, amount: "70", sourceMovementId: "credit-charge",
    sourceMovement: { source: "mcp", type: "credit_expense", recoveries: [
      { id: "recovery-a", amount: "35" }, { id: "recovery-b", amount: "15" },
    ] } };
  const extraLedgerRow = { ...cardCredit, amount: "30" };
  const partialReceipt = { ...credit, kind: "receipt", amount: "-50" };
  const otherCredit = { ...credit, amount: "20" };
  expect(previewAgreedContactOffset(input, [cardCredit, extraLedgerRow, payable, partialReceipt, otherCredit]))
    .toMatchObject({ released: "20", payableAfter: "130", creditAfter: "50" });
});
