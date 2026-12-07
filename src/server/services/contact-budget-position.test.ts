import { describe, expect, it } from "vitest";
import { contactBudgetPositions, excludedOpenCardCredit } from "./contact-wealth";

const row = (contactId: string, currency: "ARS" | "USD", kind: string, amount: string) =>
  ({ contactId, contact: { name: contactId }, currency, kind, amount,
    sourceMovementId: null, reversesEntryId: null, reversal: null, sourceMovement: null });

const cardCredit = (contactId: string, credit: string, outstanding: string, movementId = "card-purchase") => ({
  ...row(contactId, "ARS", "expense_credit", credit),
  sourceMovementId: movementId,
  sourceMovement: { source: "mcp", type: "credit_expense", recoveries: [
    { id: "open-ars", amount: outstanding, currency: "ARS" },
    { id: "open-usd", amount: "1000", currency: "USD" },
  ] },
});

describe("contact budget positions", () => {
  it("nets only within the same person and native currency, excluding malformed opposite balances", () => {
    const result = contactBudgetPositions([
      row("a", "ARS", "expense_debt", "-90"), row("a", "ARS", "expense_credit", "110"),
      row("a", "USD", "expense_debt", "-5"),
      row("b", "ARS", "expense_debt", "-50"), row("b", "ARS", "receipt", "-10"),
      row("c", "ARS", "payment", "70"), row("c", "ARS", "expense_credit", "25"),
      row("d", "ARS", "expense_debt", "-10"), row("d", "ARS", "expense_credit", "10"),
    ]);
    expect(result.map(({ contactId, currency, netPayable, nettableCredit }) =>
      [contactId, currency, netPayable, nettableCredit])).toEqual([
      ["a", "ARS", "0", "110"], ["a", "USD", "5", "0"],
      ["b", "ARS", "50", "0"], ["c", "ARS", "0", "25"], ["d", "ARS", "0", "10"],
    ]);
    expect(result[2]).toMatchObject({ grossPayable: "50", grossCredit: "-10" });
    expect(result[3]).toMatchObject({ grossPayable: "-70" });
  });

  it("does not use the open balance of a card claim to cancel a payable to the same person", () => {
    expect(contactBudgetPositions([
      row("a", "ARS", "expense_debt", "-60"), cardCredit("a", "100", "80"),
      row("a", "ARS", "receipt", "-20"), row("a", "ARS", "expense_credit", "25"),
    ])).toEqual([{
      contactId: "a", name: "a", currency: "ARS", grossPayable: "60", grossCredit: "105",
      excludedCardCredit: "80", nettableCredit: "25", netPayable: "35",
    }]);
  });

  it("caps exclusion by source credit, deduplicates nested claims and ignores reversals", () => {
    const reversed = cardCredit("a", "500", "500", "reversed");
    const rows = [
      cardCredit("a", "40", "100"), cardCredit("a", "10", "100"),
      { ...reversed, reversal: { id: "undo" } }, { ...reversed, amount: "-500", reversesEntryId: "original" },
    ];
    expect(excludedOpenCardCredit(rows, "ARS").toString()).toBe("50");
    expect(excludedOpenCardCredit(rows.slice(0, 2).map((entry) => ({
      ...entry, sourceMovement: { ...entry.sourceMovement, recoveries: [{ id: "partial", amount: "30", currency: "ARS" }] },
    })), "ARS").toString()).toBe("30");
    expect(contactBudgetPositions(rows)[0]).toMatchObject({ grossCredit: "50", nettableCredit: "0" });
  });
});
