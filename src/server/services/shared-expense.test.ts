/**
 * TDD — Gasto compartido (shared expense) — Issue #16 slice 2.
 *
 * Invariantes:
 *  - La cuenta registra el total (como un expense normal).
 *  - El bucket solo recibe la parte del usuario (userShare = bucketAmount).
 *  - El remanente (total - userShare) queda en aRecuperar para auditoría.
 *  - sharedWith es una etiqueta libre (con quién se comparte).
 *  - Borrar el movimiento revierte todo (los balances son derivados).
 *  - Funciona en ARS y USD.
 *  - Funciona con tarjeta de crédito (credit_expense compartido).
 *  - Rechaza sharedWith sin bucketAmount (la parte del usuario es obligatoria
 *    para poder calcular a_recuperar).
 *  - Rechaza bucketAmount >= amountFrom (si no recuperás nada, no es compartido).
 *  - El expense ordinario sin sharedWith sigue funcionando igual.
 */
import { describe, it, expect, beforeEach } from "vitest";

import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
import { accountBalanceFor, bucketAvailableFor, bucketSlicesFor } from "@/server/services/bucket-queries";
import { createCreditCard } from "@/server/services/credit-cards";
import { createContact, getContactDetail } from "@/server/services/contacts";

let userId: string;

beforeEach(async () => {
  await resetDb();
  const u = await db.user.create({
    data: { email: "nacho@buckets.app", passwordHash: "x" },
  });
  userId = u.id;
});

async function realAccount(currency: "ARS" | "USD" = "ARS") {
  return db.account.create({
    data: { userId, name: "Galicia", type: "bank", currency },
  });
}

async function arsBucketFunded(amount: string) {
  const b = await db.bucket.create({
    data: { userId, name: "Comida", currency: "ARS" },
  });
  await db.bucketPeriod.create({
    data: {
      bucketId: b.id,
      periodStart: new Date("2026-07-01"),
      allocated: amount,
      sourceCurrency: "ARS",
    },
  });
  return b;
}

// ──────────────────────────────────────────────────────────────────────────────
// expense compartido — caso base ARS
// ──────────────────────────────────────────────────────────────────────────────

describe("createMovement: shared expense (expense tipo)", () => {
  it("registra el total en la cuenta y solo la parte en el bucket", async () => {
    const acc = await realAccount("ARS");
    const bucket = await arsBucketFunded("200000");

    // Almuerzo de $50.000 con un colega; yo pago $30.000
    const m = await createMovement(db, userId, {
      type: "expense",
      accountFromId: acc.id,
      amountFrom: "50000",
      bucketId: bucket.id,
      bucketAmount: "30000",
      sharedWith: "Diego",
    });

    // Cuenta: sale el total
    expect(m.amountFrom?.toString()).toBe("50000");
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("-50000");

    // Bucket: solo mi parte
    expect(m.bucketDelta?.toString()).toBe("-30000");

    // A recuperar = total - userShare
    expect(m.aRecuperar?.toString()).toBe("20000");
    expect(m.sharedWith).toBe("Diego");
    const contact = await db.contact.findFirstOrThrow({ where: { userId, normalizedName: "diego" }, include: { ledgerEntries: true } });
    expect(contact.ledgerEntries).toHaveLength(1);
    expect(contact.ledgerEntries[0]).toMatchObject({ currency: "ARS", amount: expect.anything(), sourceMovementId: m.id });
    expect(contact.ledgerEntries[0].amount.toString()).toBe("20000");
  });

  it("preserva el historial compartido y no permite borrar un movimiento ya vinculado a cuenta corriente", async () => {
    const acc = await realAccount("ARS");
    const bucket = await arsBucketFunded("200000");

    const m = await createMovement(db, userId, {
      type: "expense",
      accountFromId: acc.id,
      amountFrom: "50000",
      bucketId: bucket.id,
      bucketAmount: "30000",
      sharedWith: "Diego",
    });

    // Balances afectados
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("-50000");

    // El asiento inmutable preserva trazabilidad; una corrección futura deberá
    // ser un movimiento y asiento compensatorio, no un delete destructivo.
    await expect(db.movement.delete({ where: { id: m.id } })).rejects.toMatchObject({ code: "P2003" });
  });

  it("funciona con cuenta USD", async () => {
    const acc = await realAccount("USD");
    const bucket = await db.bucket.create({
      data: { userId, name: "Resto USD", currency: "USD" },
    });
    await db.bucketPeriod.create({
      data: {
        bucketId: bucket.id,
        periodStart: new Date("2026-07-01"),
        allocated: "500",
        sourceCurrency: "USD",
      },
    });

    const m = await createMovement(db, userId, {
      type: "expense",
      accountFromId: acc.id,
      amountFrom: "100",
      bucketId: bucket.id,
      bucketAmount: "50",
      sharedWith: "Ana",
    });

    expect(m.amountFrom?.toString()).toBe("100");
    expect(m.bucketDelta?.toString()).toBe("-50");
    expect(m.aRecuperar?.toString()).toBe("50");
    expect(m.sharedWith).toBe("Ana");
  });

  it("rechaza sharedWith sin bucketAmount (parte del usuario obligatoria)", async () => {
    const acc = await realAccount("ARS");
    const bucket = await arsBucketFunded("100000");

    await expect(
      createMovement(db, userId, {
        type: "expense",
        accountFromId: acc.id,
        amountFrom: "50000",
        bucketId: bucket.id,
        sharedWith: "Diego",
        // sin bucketAmount
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rechaza bucketAmount igual al total (nada que recuperar)", async () => {
    const acc = await realAccount("ARS");
    const bucket = await arsBucketFunded("100000");

    await expect(
      createMovement(db, userId, {
        type: "expense",
        accountFromId: acc.id,
        amountFrom: "50000",
        bucketId: bucket.id,
        bucketAmount: "50000", // igual al total → aRecuperar = 0
        sharedWith: "Diego",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("un expense ordinario con bucketAmount sin sharedWith no toca aRecuperar", async () => {
    const acc = await realAccount("ARS");
    const bucket = await arsBucketFunded("100000");

    const m = await createMovement(db, userId, {
      type: "expense",
      accountFromId: acc.id,
      amountFrom: "50000",
      bucketId: bucket.id,
      bucketAmount: "30000",
      // sin sharedWith
    });

    expect(m.aRecuperar).toBeNull();
    expect(m.sharedWith).toBeNull();
    expect(m.bucketDelta?.toString()).toBe("-30000");
  });

  it("sharedWith sin bucketId también se rechaza", async () => {
    const acc = await realAccount("ARS");

    await expect(
      createMovement(db, userId, {
        type: "expense",
        accountFromId: acc.id,
        amountFrom: "50000",
        sharedWith: "Diego",
        // sin bucketId ni bucketAmount: no tiene sentido compartido sin categoría
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("createMovement: contact_expense", () => {
  it("consumes only my ARS share, does not create a real-account effect, and records a negative contact balance", async () => {
    const bucket = await arsBucketFunded("100000");
    const cami = await createContact(db, userId, "Cami");

    const movement = await createMovement(db, userId, {
      type: "contact_expense",
      contactId: cami.id,
      bucketId: bucket.id,
      amount: "50000",
      bucketAmount: "30000",
      description: "Cena pagada por Cami",
    });

    expect(movement.type).toBe("contact_expense");
    expect(movement.accountFromId).toBeNull();
    expect(movement.accountToId).toBeNull();
    expect(movement.bucketDelta?.toString()).toBe("-30000");
    expect((await bucketAvailableFor(db, bucket.id)).toString()).toBe("70000");
    expect(await db.recovery.count({ where: { userId } })).toBe(0);
    await expect(getContactDetail(db, userId, cami.id)).resolves.toMatchObject({
      entries: [{ currency: "ARS", amount: "-30000", sourceMovementId: movement.id, balanceAfter: "-30000" }],
    });
  });

  it("keeps USD independent and rejects a contact owned by another user", async () => {
    const bucket = await db.bucket.create({ data: { userId, name: "Viaje", currency: "USD" } });
    await db.bucketPeriod.create({ data: { bucketId: bucket.id, periodStart: new Date("2026-07-01"), allocated: "100", sourceCurrency: "USD" } });
    const other = await db.user.create({ data: { email: "other-contact-expense@buckets.app", passwordHash: "x" } });
    const foreignContact = await createContact(db, other.id, "Cami");

    await expect(createMovement(db, userId, {
      type: "contact_expense", contactId: foreignContact.id, bucketId: bucket.id, amount: "20", bucketAmount: "10",
    })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const cami = await createContact(db, userId, "Cami");
    await createMovement(db, userId, {
      type: "contact_expense", contactId: cami.id, bucketId: bucket.id, amount: "20", bucketAmount: "10",
    });
    await expect(getContactDetail(db, userId, cami.id)).resolves.toMatchObject({
      entries: [{ currency: "USD", amount: "-10", balanceAfter: "-10" }],
    });
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// credit_expense compartido — tarjeta ARS
// ──────────────────────────────────────────────────────────────────────────────

describe("createMovement: shared credit_expense", () => {
  it("registra la deuda total en la tarjeta y solo la parte en el bucket", async () => {
    const { account: visa, paymentBucket } = await createCreditCard(db, userId, {
      name: "Visa ARS",
      currency: "ARS",
    });
    const bucket = await arsBucketFunded("200000");

    // Cena de $80.000; yo pago la mitad ($40.000)
    const m = await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visa.id,
      bucketId: bucket.id,
      amountTo: "80000",
      bucketAmount: "40000",
      sharedWith: "Laura",
    });

    // Tarjeta: deuda completa
    expect(m.amountTo?.toString()).toBe("80000");

    // Bucket de categoría: solo mi parte
    expect(m.bucketDelta?.toString()).toBe("-40000");

    // A recuperar
    expect(m.aRecuperar?.toString()).toBe("40000");
    expect(m.sharedWith).toBe("Laura");

    // Bucket de pago: recibe solo la parte efectivamente pre-fondeada por la categoría (40000)
    const pago = await bucketSlicesFor(db, paymentBucket.id);
    expect(pago.firm.toString()).toBe("40000");
  });

  it("preserva el historial de un credit_expense compartido", async () => {
    const { account: visa } = await createCreditCard(db, userId, {
      name: "Visa ARS",
      currency: "ARS",
    });
    const bucket = await arsBucketFunded("200000");

    const m = await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visa.id,
      bucketId: bucket.id,
      amountTo: "80000",
      bucketAmount: "40000",
      sharedWith: "Laura",
    });

    await expect(db.movement.delete({ where: { id: m.id } })).rejects.toMatchObject({ code: "P2003" });
  });

  it("rechaza sharedWith sin bucketAmount en credit_expense", async () => {
    const { account: visa } = await createCreditCard(db, userId, {
      name: "Visa ARS",
      currency: "ARS",
    });
    const bucket = await arsBucketFunded("200000");

    await expect(
      createMovement(db, userId, {
        type: "credit_expense",
        accountToId: visa.id,
        bucketId: bucket.id,
        amountTo: "80000",
        sharedWith: "Laura",
        // sin bucketAmount
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
