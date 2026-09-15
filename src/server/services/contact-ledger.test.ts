import { describe, it, expect } from "vitest";
import Decimal from "decimal.js";

import {
  normalizeContactName,
  createContactLedgerEntry,
  calculateContactBalances,
  type ContactLedgerEntry,
} from "./contact-ledger";

describe("normalizeContactName", () => {
  it("trims leading and trailing whitespace", () => {
    expect(normalizeContactName("  John Doe  ")).toBe("john doe");
  });

  it("collapses multiple consecutive internal whitespace characters into a single space", () => {
    expect(normalizeContactName("John   \t  \n  Doe")).toBe("john doe");
    expect(normalizeContactName("María    de    los   Ángeles")).toBe("maría de los ángeles");
  });

  it("converts uppercase characters to lowercase key", () => {
    expect(normalizeContactName("CARLOS ALBERTO")).toBe("carlos alberto");
    expect(normalizeContactName("Alice Smith")).toBe("alice smith");
  });

  it("handles already normalized names", () => {
    expect(normalizeContactName("juan perez")).toBe("juan perez");
  });

  it("handles empty or whitespace-only strings", () => {
    expect(normalizeContactName("")).toBe("");
    expect(normalizeContactName("    ")).toBe("");
  });
});

describe("createContactLedgerEntry", () => {
  it("creates a valid ledger entry with positive amount", () => {
    const entry = createContactLedgerEntry({
      contactId: "contact-1",
      currency: "ARS",
      amount: "1500.50",
      description: "Préstamo almuerzo",
    });

    expect(entry.contactId).toBe("contact-1");
    expect(entry.currency).toBe("ARS");
    expect(entry.amount).toBeInstanceOf(Decimal);
    expect(entry.amount.toString()).toBe("1500.5");
    expect(entry.description).toBe("Préstamo almuerzo");
  });

  it("creates a valid ledger entry with signed negative amount", () => {
    const entry = createContactLedgerEntry({
      contactId: "contact-1",
      currency: "USD",
      amount: -50,
      description: "Devolución parcial",
    });

    expect(entry.contactId).toBe("contact-1");
    expect(entry.currency).toBe("USD");
    expect(entry.amount.toString()).toBe("-50");
    expect(entry.description).toBe("Devolución parcial");
  });

  it("preserves optional metadata fields when provided", () => {
    const date = new Date("2026-09-15T00:00:00.000Z");
    const entry = createContactLedgerEntry({
      id: "entry-123",
      contactId: "contact-2",
      currency: "ars",
      amount: "2000",
      description: "Cena compartida",
      date,
      movementId: "mov-456",
    });

    expect(entry.id).toBe("entry-123");
    expect(entry.contactId).toBe("contact-2");
    expect(entry.currency).toBe("ARS");
    expect(entry.date).toEqual(date);
    expect(entry.movementId).toBe("mov-456");
  });

  it("rejects zero amounts", () => {
    expect(() =>
      createContactLedgerEntry({
        contactId: "contact-1",
        currency: "ARS",
        amount: "0",
      })
    ).toThrow(/zero|nonzero/i);

    expect(() =>
      createContactLedgerEntry({
        contactId: "contact-1",
        currency: "ARS",
        amount: 0,
      })
    ).toThrow(/zero|nonzero/i);

    expect(() =>
      createContactLedgerEntry({
        contactId: "contact-1",
        currency: "ARS",
        amount: new Decimal(0),
      })
    ).toThrow(/zero|nonzero/i);
  });

  it("rejects invalid non-numeric amounts", () => {
    expect(() =>
      createContactLedgerEntry({
        contactId: "contact-1",
        currency: "ARS",
        amount: "not-a-number",
      })
    ).toThrow();
  });

  it("rejects missing or empty contactId", () => {
    expect(() =>
      createContactLedgerEntry({
        contactId: "",
        currency: "ARS",
        amount: "100",
      })
    ).toThrow(/contactId/i);

    expect(() =>
      createContactLedgerEntry({
        contactId: "   ",
        currency: "ARS",
        amount: "100",
      })
    ).toThrow(/contactId/i);
  });

  it("rejects unsupported currencies and precision beyond the persisted 4 decimal places", () => {
    expect(() =>
      createContactLedgerEntry({ contactId: "contact-1", currency: "EUR", amount: "100" })
    ).toThrow(/currency/i);
    expect(() =>
      createContactLedgerEntry({ contactId: "contact-1", currency: "ARS", amount: "0.00001" })
    ).toThrow(/decimal|precision/i);
  });

  it("rejects missing or empty currency", () => {
    expect(() =>
      createContactLedgerEntry({
        contactId: "contact-1",
        currency: "",
        amount: "100",
      })
    ).toThrow(/currency/i);

    expect(() =>
      createContactLedgerEntry({
        contactId: "contact-1",
        currency: "   ",
        amount: "100",
      })
    ).toThrow(/currency/i);
  });
});

describe("calculateContactBalances", () => {
  it("returns an empty object when entries list is empty", () => {
    const balances = calculateContactBalances([]);
    expect(balances).toEqual({});
  });

  it("calculates signed net balance for a single contact and single currency", () => {
    const entries: ContactLedgerEntry[] = [
      createContactLedgerEntry({ contactId: "c1", currency: "ARS", amount: "1000" }),
      createContactLedgerEntry({ contactId: "c1", currency: "ARS", amount: "-300" }),
      createContactLedgerEntry({ contactId: "c1", currency: "ARS", amount: "200" }),
    ];

    const balances = calculateContactBalances(entries);
    expect(balances.c1.ARS.toString()).toBe("900");
  });

  it("calculates balances across multiple contacts independently", () => {
    const entries: ContactLedgerEntry[] = [
      createContactLedgerEntry({ contactId: "c1", currency: "ARS", amount: "1000" }),
      createContactLedgerEntry({ contactId: "c2", currency: "ARS", amount: "500" }),
      createContactLedgerEntry({ contactId: "c1", currency: "ARS", amount: "-400" }),
      createContactLedgerEntry({ contactId: "c2", currency: "ARS", amount: "200" }),
    ];

    const balances = calculateContactBalances(entries);
    expect(balances.c1.ARS.toString()).toBe("600");
    expect(balances.c2.ARS.toString()).toBe("700");
  });

  it("does not net currencies (keeps ARS and USD separate per contact)", () => {
    const entries: ContactLedgerEntry[] = [
      createContactLedgerEntry({ contactId: "c1", currency: "ARS", amount: "5000" }),
      createContactLedgerEntry({ contactId: "c1", currency: "USD", amount: "-100" }),
      createContactLedgerEntry({ contactId: "c1", currency: "ARS", amount: "-2000" }),
      createContactLedgerEntry({ contactId: "c1", currency: "USD", amount: "40" }),
    ];

    const balances = calculateContactBalances(entries);
    expect(balances.c1.ARS.toString()).toBe("3000");
    expect(balances.c1.USD.toString()).toBe("-60");
  });

  it("correctly computes balance when sum results in exact zero net balance", () => {
    const entries: ContactLedgerEntry[] = [
      createContactLedgerEntry({ contactId: "c1", currency: "ARS", amount: "1500" }),
      createContactLedgerEntry({ contactId: "c1", currency: "ARS", amount: "-1500" }),
    ];

    const balances = calculateContactBalances(entries);
    expect(balances.c1.ARS.toString()).toBe("0");
    expect(balances.c1.ARS.isZero()).toBe(true);
  });

  it("maintains decimal precision without floating point errors", () => {
    const entries: ContactLedgerEntry[] = [
      createContactLedgerEntry({ contactId: "c1", currency: "USD", amount: "0.1" }),
      createContactLedgerEntry({ contactId: "c1", currency: "USD", amount: "0.2" }),
    ];

    const balances = calculateContactBalances(entries);
    expect(balances.c1.USD.toString()).toBe("0.3");
  });

  it("validates nonzero amounts when raw entries are passed directly", () => {
    const invalidEntries = [
      { contactId: "c1", currency: "ARS", amount: "0" },
    ] as unknown as ContactLedgerEntry[];

    expect(() => calculateContactBalances(invalidEntries)).toThrow(/zero|nonzero/i);
  });

  it("validates missing contactId or currency when raw entries are passed", () => {
    expect(() =>
      calculateContactBalances([{ contactId: "", currency: "ARS", amount: "100" }] as unknown as Parameters<typeof calculateContactBalances>[0])
    ).toThrow(/contactId/i);

    expect(() =>
      calculateContactBalances([{ contactId: "c1", currency: "", amount: "100" }] as unknown as Parameters<typeof calculateContactBalances>[0])
    ).toThrow(/currency/i);
  });
});
