import { expect, it } from "vitest";
import { previewAgreedContactOffset } from "./budget-contact-offset";

const input = { contactId: "person", currency: "ARS" as const, amount: "150", payableMovementIds: ["purchase"] };
const payable = {
  sequence: BigInt(2), amount: "-150", kind: "expense_debt", sourceMovementId: "purchase", reversal: null,
  sourceMovement: { source: "mcp", type: "contact_expense", recoveries: [] },
};
const credit = {
  sequence: BigInt(1), amount: "200", kind: "adjustment", sourceMovementId: null, reversal: null, sourceMovement: null,
};

it("does not release a hold twice if an earlier settlement may already cover the selected purchase", () => {
  const payment = { ...credit, sequence: BigInt(3), amount: "100", kind: "payment" };
  expect(previewAgreedContactOffset(input, [credit, payable, payment]))
    .toMatchObject({ selectedPayables: "150", payableBefore: "50", released: "50", payableAfter: "0" });
});

it("does not use an open card recovery as offset credit", () => {
  const cardCredit = { ...credit, sourceMovementId: "credit-charge",
    sourceMovement: { source: "mcp", type: "credit_expense", recoveries: [{ id: "recovery" }] } };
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
