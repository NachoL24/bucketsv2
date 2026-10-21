import { describe, expect, it } from "vitest";
import { buildMovementCommand, localNoonIso } from "./command";

const ids = {
  bankArs: "00000000-0000-4000-8000-000000000001",
  bankArs2: "00000000-0000-4000-8000-000000000009",
  bankUsd: "00000000-0000-4000-8000-000000000002",
  cardArs: "00000000-0000-4000-8000-000000000003",
  contact: "00000000-0000-4000-8000-000000000004",
  bucketArs: "00000000-0000-4000-8000-000000000005",
  bucketUsd: "00000000-0000-4000-8000-000000000006",
  paymentBucket: "00000000-0000-4000-8000-000000000007",
  movement: "00000000-0000-4000-8000-000000000008",
};

const options = {
  accounts: [
    { id: ids.bankArs, name: "Banco", type: "bank" as const, currency: "ARS" as const },
    { id: ids.bankArs2, name: "Caja", type: "cash" as const, currency: "ARS" as const },
    { id: ids.bankUsd, name: "Dólares", type: "bank" as const, currency: "USD" as const },
    { id: ids.cardArs, name: "Tarjeta", type: "credit_card" as const, currency: "ARS" as const },
  ],
  buckets: [
    { id: ids.bucketArs, name: "Comida", currency: "ARS" as const, firm: "900", isPaymentBucket: false },
    { id: ids.bucketUsd, name: "Comida", currency: "USD" as const, firm: "120", isPaymentBucket: false },
    { id: ids.paymentBucket, name: "Pago tarjeta", currency: "ARS" as const, firm: "0", isPaymentBucket: true },
  ],
  contacts: [{ id: ids.contact, name: "Ana" }],
  fxRateUsdArs: "1300",
};

const base = {
  amount: "1.23456789",
  occurredDate: "2026-10-19",
  description: "  Café  ",
  clientMutationId: ids.movement,
};

describe("buildMovementCommand", () => {
  it("serializes local noon and keeps arbitrary positive decimal strings", () => {
    expect(localNoonIso("2026-10-19")).toBe(new Date("2026-10-19T12:00:00").toISOString());
    expect(buildMovementCommand({
      ...base,
      type: "income",
      accountToId: ids.bankArs,
    }, options)).toEqual({
      type: "income",
      accountToId: ids.bankArs,
      amountTo: "1.23456789",
      occurredAt: new Date("2026-10-19T12:00:00").toISOString(),
      description: "Café",
      clientMutationId: ids.movement,
    });
  });

  it("maps a card-backed expense to the canonical credit expense and allows an optional reference", () => {
    expect(buildMovementCommand({
      ...base,
      type: "expense",
      accountFromId: ids.cardArs,
      bucketId: ids.bucketArs,
      sharedExpense: true,
      myShare: "0.23456789",
    }, options)).toMatchObject({
      type: "credit_expense",
      accountToId: ids.cardArs,
      amountTo: base.amount,
      bucketAmount: "0.23456789",
      clientMutationId: ids.movement,
    });
    expect((buildMovementCommand({
      ...base,
      type: "expense",
      accountFromId: ids.cardArs,
      bucketId: ids.bucketArs,
    }, options) as { sharedWith?: string }).sharedWith).toBeUndefined();
  });

  it("derives contact-paid amount from its selected bucket currency without a real account", () => {
    expect(buildMovementCommand({
      ...base,
      type: "contact_expense",
      contactId: ids.contact,
      bucketId: ids.bucketUsd,
      myShare: "1.2345",
    }, options)).toMatchObject({
      type: "contact_expense",
      contactId: ids.contact,
      bucketId: ids.bucketUsd,
      amount: base.amount,
      bucketAmount: "1.2345",
      clientMutationId: ids.movement,
    });
  });

  it("converts cross-currency transfers in either direction and suggests only matched firm buckets", () => {
    const usdToArs = buildMovementCommand({
      ...base,
      amount: "1.23456789",
      type: "transfer",
      accountFromId: ids.bankUsd,
      accountToId: ids.bankArs,
      convertMatchedBuckets: true,
    }, options);
    expect(usdToArs).toMatchObject({
      type: "exchange",
      amountFrom: "1.23456789",
      amountTo: "1604.9383",
      bucketConversions: [{
        bucketFromId: ids.bucketUsd,
        bucketToId: ids.bucketArs,
        amountFrom: "1.2346",
        amountTo: "1604.9383",
      }],
    });
    expect(buildMovementCommand({
      ...base,
      amount: "12345.6789",
      type: "transfer",
      accountFromId: ids.bankArs,
      accountToId: ids.bankUsd,
      rate: "1300",
      convertMatchedBuckets: false,
    }, options)).toMatchObject({
      type: "exchange",
      amountTo: "9.4967",
      bucketConversions: [],
    });
  });

  it("requires a positive explicit FX rate for a cross-currency expense", () => {
    expect(() => buildMovementCommand({
      ...base,
      type: "expense",
      accountFromId: ids.bankUsd,
      bucketId: ids.bucketArs,
      rate: "0",
    }, options)).toThrow(/cotiz|tasa|rate/i);
  });

  it("allows a contact-paid share equal to the total, but not above it", () => {
    expect(buildMovementCommand({
      ...base,
      type: "contact_expense",
      contactId: ids.contact,
      bucketId: ids.bucketArs,
      myShare: base.amount,
    }, options)).toMatchObject({ bucketAmount: base.amount });
    expect(() => buildMovementCommand({
      ...base,
      type: "contact_expense",
      contactId: ids.contact,
      bucketId: ids.bucketArs,
      myShare: "1.23456790",
    }, options)).toThrow(/superar|total/i);
  });

  it("retains same-currency transfer and same-currency card payment commands", () => {
    expect(buildMovementCommand({
      ...base,
      type: "transfer",
      accountFromId: ids.bankArs,
      accountToId: ids.bankArs2,
    }, options)).toMatchObject({
      type: "transfer",
      accountFromId: ids.bankArs,
      accountToId: ids.bankArs2,
      amount: base.amount,
    });
    expect(buildMovementCommand({
      ...base,
      type: "credit_payment",
      accountFromId: ids.bankArs,
      accountToId: ids.cardArs,
    }, options)).toMatchObject({
      type: "credit_payment",
      accountFromId: ids.bankArs,
      accountToId: ids.cardArs,
      amount: base.amount,
    });
  });

  it("rejects invalid positive amounts, shared splits, missing FX, and account identity violations", () => {
    expect(() => buildMovementCommand({ ...base, amount: "0", type: "income", accountToId: ids.bankArs }, options)).toThrow();
    expect(() => buildMovementCommand({ ...base, type: "expense", accountFromId: ids.bankArs, bucketId: ids.bucketArs, sharedExpense: true, sharedWith: "Ana", myShare: base.amount }, options)).toThrow(/parte|propia/i);
    expect(() => buildMovementCommand({ ...base, type: "transfer", accountFromId: ids.bankUsd, accountToId: ids.bankArs, rate: "" }, { ...options, fxRateUsdArs: null })).toThrow(/cotiz/i);
    expect(() => buildMovementCommand({ ...base, type: "transfer", accountFromId: ids.bankArs, accountToId: ids.bankArs }, options)).toThrow(/distintas/i);
  });
});
