import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { appendContactLedgerEntry } from "@/server/services/contacts";

async function authedCaller(userId: string) {
  const ctx = await createTRPCContext({
    session: { user: { id: userId }, expires: "2099-01-01" },
  });
  return appRouter.createCaller(ctx);
}

let userId: string;

beforeEach(async () => {
  await resetDb();
  const u = await db.user.create({
    data: { email: "nacho@buckets.app", passwordHash: "x" },
  });
  userId = u.id;
});

describe("overview.get", () => {
  it("devuelve disponible por bucket y Para asignar tras efectos ya liquidados", async () => {
    const api = await authedCaller(userId);
    const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    await api.movement.create({ type: "income", accountToId: bank.id, amountTo: "10000" });
    const b = await api.bucket.create({ name: "Super", currency: "ARS", monthlyTarget: "100000" });
    await api.bucket.fund({ bucketId: b.id, amount: "3000" });
    await api.movement.create({
      type: "expense",
      accountFromId: bank.id,
      amountFrom: "500",
      bucketId: b.id,
    });

    const ov = await api.overview.get();
    const bucketRow = ov.buckets.find((x) => x.id === b.id)!;
    expect(bucketRow.available).toBe("2500"); // 3000 fondeado − 500 gastado
    expect(bucketRow.monthlyTarget).toBe("100000");
    // Para asignar ARS = 9500 banco − 3000 asignado − (-500 ya gastados) = 7000.
    expect(ov.toAssign.find((t) => t.currency === "ARS")!.amount).toBe("7000");
    expect(ov.reconciliation).toEqual([
      {
        currency: "ARS",
        realBalance: "9500",
        allocations: "3000",
        effects: "-500",
        toAssign: "7000",
        unexplainedDifference: "0",
        isReconciled: true,
      },
    ]);
    expect(ov.fxRateUsdArs).toBeNull();
  });

  it("gasto en efectivo sin fondear deja disponible su monto para categorizar", async () => {
    const api = await authedCaller(userId);
    const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    await api.movement.create({ type: "income", accountToId: bank.id, amountTo: "10000" });
    const b = await api.bucket.create({ name: "Salidas", currency: "ARS" });
    // Bucket con 0 fondeo
    await api.movement.create({
      type: "expense",
      accountFromId: bank.id,
      amountFrom: "1000",
      bucketId: b.id,
    });

    const ov = await api.overview.get();
    expect(ov.accounts.find((a) => a.id === bank.id)!.balance).toBe("9000");
    expect(ov.buckets.find((x) => x.id === b.id)!.available).toBe("-1000");
    // El déficit recupera el monto ya gastado para poder asignarlo al rubro.
    expect(ov.toAssign.find((t) => t.currency === "ARS")!.amount).toBe("10000");
    expect(ov.reconciliation.find((r) => r.currency === "ARS")).toEqual({
      currency: "ARS",
      realBalance: "9000",
      allocations: "0",
      effects: "-1000",
      toAssign: "10000",
      unexplainedDifference: "0",
      isReconciled: true,
    });
  });

  it("gasto con tarjeta sin fondear genera deuda y déficit pero no fabrica dinero en Para asignar", async () => {
    const api = await authedCaller(userId);
    const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    await api.movement.create({ type: "income", accountToId: bank.id, amountTo: "10000" });
    const { account: card, paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const b = await api.bucket.create({ name: "Salidas", currency: "ARS" });

    // Gasto con tarjeta de 2000 ARS en sobre sin fondear
    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: b.id,
      amountTo: "2000",
    });

    const ov = await api.overview.get();
    expect(ov.accounts.find((a) => a.id === bank.id)!.balance).toBe("10000");
    expect(ov.accounts.find((a) => a.id === card.id)!.balance).toBe("2000");
    expect(ov.buckets.find((x) => x.id === b.id)!.available).toBe("-2000");
    expect(ov.buckets.find((x) => x.id === paymentBucket.id)!.available).toBe("0");

    // ToAssign es el efectivo líquido real no asignado (10000), no fabrica dinero (no es 12000)
    expect(ov.toAssign.find((t) => t.currency === "ARS")!.amount).toBe("10000");
    expect(ov.reconciliation.find((r) => r.currency === "ARS")).toEqual({
      currency: "ARS",
      realBalance: "10000",
      allocations: "0",
      effects: "0",
      toAssign: "10000",
      unexplainedDifference: "0",
      isReconciled: true,
    });
  });

  it("reservar USD para un sobre ARS descuenta del pozo USD, no del ARS", async () => {
    const api = await authedCaller(userId);
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

    const ov = await api.overview.get();
    expect(ov.toAssign.find((t) => t.currency === "USD")!.amount).toBe("1585");
    expect(ov.toAssign.find((t) => t.currency === "ARS")!.amount).toBe("0");
    expect(ov.reconciliation.find((row) => row.currency === "USD")!.allocations).toBe("415");
    expect(ov.reconciliation.find((row) => row.currency === "ARS")!.allocations).toBe("0");
    expect(ov.buckets.find((b) => b.id === comida.id)!.available).toBe("500075");
  });

  it("gasto cross-moneda preserva asignaciones y refleja disponibilidad sin alterar Para asignar", async () => {
    await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "1000" } });
    const api = await authedCaller(userId);
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "10000" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1000" });

    const { account: card } = await api.account.createCreditCard({
      name: "Visa ARS",
      currency: "ARS",
    });

    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: comida.id,
      amountTo: "5000",
    });

    const ov = await api.overview.get();
    // USD ToAssign = 2000 - 415 = 1585
    expect(ov.toAssign.find((t) => t.currency === "USD")!.amount).toBe("1585");
    // ARS ToAssign = 10000 - 0 = 10000
    expect(ov.toAssign.find((t) => t.currency === "ARS")!.amount).toBe("10000");

    const recUsd = ov.reconciliation.find((r) => r.currency === "USD")!;
    expect(recUsd.realBalance).toBe("2000");
    expect(recUsd.allocations).toBe("415");
    expect(recUsd.toAssign).toBe("1585");
    expect(recUsd.isReconciled).toBe(true);

    const recArs = ov.reconciliation.find((r) => r.currency === "ARS")!;
    expect(recArs.realBalance).toBe("10000");
    expect(recArs.allocations).toBe("0");
    expect(recArs.toAssign).toBe("10000");
    expect(recArs.isReconciled).toBe(true);
  });

  it("marca el bucket de pago de la tarjeta", async () => {
    const api = await authedCaller(userId);
    const { account: card, paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const ov = await api.overview.get();
    expect(ov.accounts.find((a) => a.id === card.id)!.type).toBe("credit_card");
    const reserve = ov.buckets.find((b) => b.id === paymentBucket.id)!;
    expect(reserve.isPaymentBucket).toBe(true);
  });
});

describe("overview.get - patrimonio neto (Issue #18)", () => {
  it("calcula activos no tarjeta, deuda de tarjetas, patrimonio nominal por moneda y conversión con fxRate", async () => {
    const api = await authedCaller(userId);

    // Cuentas de activos (no tarjeta)
    await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "100000" });
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });

    // Tarjetas de crédito
    const { account: visa } = await api.account.createCreditCard({ name: "Visa Galicia", currency: "ARS" });
    const { account: amex } = await api.account.createCreditCard({ name: "Amex Directa", currency: "USD" });

    // Categorías para los consumos
    const catArs = await api.bucket.create({ name: "Super", currency: "ARS" });
    const catUsd = await api.bucket.create({ name: "Hosting", currency: "USD" });

    // Gastos con tarjeta -> generan deuda
    await api.movement.create({
      type: "credit_expense",
      accountToId: visa.id,
      bucketId: catArs.id,
      amountTo: "20000",
    });
    await api.movement.create({
      type: "credit_expense",
      accountToId: amex.id,
      bucketId: catUsd.id,
      amountTo: "500",
    });

    // Cotización de referencia: 1200 pesos por dólar
    await api.user.setFxRate({ rate: "1200" });

    const ov = await api.overview.get();

    const netWorth = ov.netWorth;
    expect(netWorth).toBeDefined();

    // Activos no tarjeta separados por ARS/USD
    expect(netWorth.assetsByCurrency).toEqual([
      { currency: "ARS", amount: "100000" },
      { currency: "USD", amount: "2000" },
    ]);

    // Deuda de tarjetas separada por ARS/USD
    expect(netWorth.cardDebtByCurrency).toEqual([
      { currency: "ARS", amount: "20000" },
      { currency: "USD", amount: "500" },
    ]);

    // Patrimonio neto nominal por moneda (activos - deuda sin mezclar monedas)
    // ARS: 100000 - 20000 = 80000
    // USD: 2000 - 500 = 1500
    expect(netWorth.netWorthByCurrency).toEqual([
      { currency: "ARS", amount: "80000" },
      { currency: "USD", amount: "1500" },
    ]);

    // Equivalentes convertidos con Decimal usando fxRateUsdArs
    // netWorthArs = 80000 ARS + (1500 USD * 1200) = 80000 + 1800000 = 1880000
    expect(netWorth.netWorthArs).toBe("1880000");

    // netWorthUsd = 1500 USD + (80000 ARS / 1200) = 1500 + 66.66666... = 1566.6667
    expect(netWorth.netWorthUsd).toBe("1566.6667");
  });

  it("sin tasa de cambio, devuelve netWorthByCurrency nominal y equivalentes convertidos en null", async () => {
    const api = await authedCaller(userId);

    await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "50000" });
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "1000" });
    const { account: visa } = await api.account.createCreditCard({ name: "Visa", currency: "ARS" });
    const cat = await api.bucket.create({ name: "Salidas", currency: "ARS" });

    await api.movement.create({
      type: "credit_expense",
      accountToId: visa.id,
      bucketId: cat.id,
      amountTo: "10000",
    });

    const ov = await api.overview.get();

    const netWorth = ov.netWorth;
    expect(netWorth).toBeDefined();

    expect(netWorth.assetsByCurrency).toEqual([
      { currency: "ARS", amount: "50000" },
      { currency: "USD", amount: "1000" },
    ]);
    expect(netWorth.cardDebtByCurrency).toEqual([
      { currency: "ARS", amount: "10000" },
      { currency: "USD", amount: "0" },
    ]);
    expect(netWorth.netWorthByCurrency).toEqual([
      { currency: "ARS", amount: "40000" },
      { currency: "USD", amount: "1000" },
    ]);
    // Sin cotización -> equivalentes convertidos null
    expect(netWorth.netWorthArs).toBeNull();
    expect(netWorth.netWorthUsd).toBeNull();
  });

  it("soporta patrimonio neto negativo cuando la deuda de tarjetas supera los activos", async () => {
    const api = await authedCaller(userId);

    await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "5000" });
    const { account: visa } = await api.account.createCreditCard({ name: "Visa", currency: "ARS" });
    const { account: amex } = await api.account.createCreditCard({ name: "Amex", currency: "USD" });
    const catArs = await api.bucket.create({ name: "Gastos ARS", currency: "ARS" });
    const catUsd = await api.bucket.create({ name: "Gastos USD", currency: "USD" });

    await api.movement.create({
      type: "credit_expense",
      accountToId: visa.id,
      bucketId: catArs.id,
      amountTo: "15000",
    });
    await api.movement.create({
      type: "credit_expense",
      accountToId: amex.id,
      bucketId: catUsd.id,
      amountTo: "100",
    });

    await api.user.setFxRate({ rate: "1000" });

    const ov = await api.overview.get();

    const netWorth = ov.netWorth;
    expect(netWorth).toBeDefined();

    expect(netWorth.netWorthByCurrency).toEqual([
      { currency: "ARS", amount: "-10000" },
      { currency: "USD", amount: "-100" },
    ]);
    // -10000 + (-100 * 1000) = -110000
    expect(netWorth.netWorthArs).toBe("-110000");
    // -100 + (-10000 / 1000) = -110
    expect(netWorth.netWorthUsd).toBe("-110");
  });

  it("calcula correctamente el patrimonio neto con múltiples cuentas por tipo y moneda", async () => {
    const api = await authedCaller(userId);

    // Múltiples cuentas ARS
    await api.account.create({ name: "Santander", type: "bank", currency: "ARS", initialBalance: "40000" });
    await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "60000" });

    // Múltiples cuentas USD
    await api.account.create({ name: "Efectivo USD", type: "cash", currency: "USD", initialBalance: "500" });
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "1500" });

    // Múltiples tarjetas ARS
    const { account: visa } = await api.account.createCreditCard({ name: "Visa", currency: "ARS" });
    const { account: master } = await api.account.createCreditCard({ name: "Mastercard", currency: "ARS" });
    const cat = await api.bucket.create({ name: "Varios", currency: "ARS" });

    await api.movement.create({
      type: "credit_expense",
      accountToId: visa.id,
      bucketId: cat.id,
      amountTo: "15000",
    });
    await api.movement.create({
      type: "credit_expense",
      accountToId: master.id,
      bucketId: cat.id,
      amountTo: "5000",
    });

    await api.user.setFxRate({ rate: "1000" });

    const ov = await api.overview.get();

    const netWorth = ov.netWorth;
    expect(netWorth).toBeDefined();

    expect(netWorth.assetsByCurrency).toEqual([
      { currency: "ARS", amount: "100000" },
      { currency: "USD", amount: "2000" },
    ]);
    expect(netWorth.cardDebtByCurrency).toEqual([
      { currency: "ARS", amount: "20000" },
      { currency: "USD", amount: "0" },
    ]);
    expect(netWorth.netWorthByCurrency).toEqual([
      { currency: "ARS", amount: "80000" },
      { currency: "USD", amount: "2000" },
    ]);
    // 80000 + (2000 * 1000) = 2080000
    expect(netWorth.netWorthArs).toBe("2080000");
    // 2000 + (80000 / 1000) = 2080
    expect(netWorth.netWorthUsd).toBe("2080");
  });
});

describe("dashboard read model", () => {
  it("returns only open recovery amounts by currency, without exposing another user", async () => {
    const api = await authedCaller(userId);
    const bank = await api.account.create({ name: "Synthetic", type: "cash", currency: "ARS" });
    const movement = await api.movement.create({ type: "income", accountToId: bank.id, amountTo: "1000" });
    await db.recovery.createMany({ data: [
      { userId, movementId: movement.id, amount: "20.1234", currency: "ARS", status: "open" },
      { userId, movementId: movement.id, amount: "30", currency: "ARS", status: "open" },
      { userId, movementId: movement.id, amount: "5", currency: "USD", status: "open" },
      { userId, movementId: movement.id, amount: "999", currency: "ARS", status: "settled" },
    ] });
    const other = await db.user.create({ data: { email: "summary-other@test.local", passwordHash: "synthetic" } });
    const otherApi = await authedCaller(other.id);
    const otherAccount = await otherApi.account.create({ name: "Private", type: "cash", currency: "USD" });
    const otherMovement = await otherApi.movement.create({ type: "income", accountToId: otherAccount.id, amountTo: "9999" });
    await db.recovery.create({ data: { userId: other.id, movementId: otherMovement.id, amount: "9999", currency: "USD", status: "open" } });
    const result = await api.overview.get();
    expect(result.summary.recoveryTotals).toEqual([
      { currency: "ARS", total: "50.1234", count: 2 }, { currency: "USD", total: "5", count: 1 },
    ]);
    expect(result.summary.totals.find((row) => row.currency === "ARS")?.real).toBe("1000");
  });

  it("bounds recent activity to the six newest movements and scopes the user", async () => {
    const api = await authedCaller(userId);
    const account = await api.account.create({ name: "Synthetic", type: "cash", currency: "ARS" });
    for (let i = 1; i <= 8; i++) {
      await api.movement.create({ type: "income", accountToId: account.id, amountTo: "10", description: `Entry ${i}`, occurredAt: `2026-01-${String(i).padStart(2, "0")}T12:00:00Z` });
    }
    const result = await api.overview.get();
    expect(result.summary.recentMovements.map((row) => row.description)).toEqual(["Entry 8", "Entry 7", "Entry 6", "Entry 5", "Entry 4", "Entry 3"]);
    expect(result.summary.recentMovements[0].amountTo).toBe("10");
    expect(result.summary.recentMovements[0].occurredAt).toBe("2026-01-08T12:00:00.000Z");
  });
});

describe("overview.get - inclusive net worth", () => {
  it("counts current ledger balances and only open legacy recovery remainder, including archived contacts", async () => {
    await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "1000" } });
    const api = await authedCaller(userId);
    const arsAccount = await api.account.create({ name: "Synthetic ARS", type: "bank", currency: "ARS", initialBalance: "1100" });
    const usdAccount = await api.account.create({ name: "Synthetic USD", type: "wallet", currency: "USD", initialBalance: "100" });
    const { account: arsCard } = await api.account.createCreditCard({ name: "Synthetic card ARS", currency: "ARS" });
    const { account: usdCard } = await api.account.createCreditCard({ name: "Synthetic card USD", currency: "USD" });
    const arsBucket = await api.bucket.create({ name: "Synthetic shared ARS", currency: "ARS" });
    const usdBucket = await api.bucket.create({ name: "Synthetic shared USD", currency: "USD" });
    await api.movement.create({ type: "credit_expense", accountToId: arsCard.id, bucketId: arsBucket.id, amountTo: "200" });
    await api.movement.create({ type: "credit_expense", accountToId: usdCard.id, bucketId: usdBucket.id, amountTo: "10" });

    const shared = await api.movement.create({
      type: "expense", accountFromId: arsAccount.id, amountFrom: "100", bucketId: arsBucket.id,
      bucketAmount: "70", sharedWith: "Synthetic current contact",
    });
    const sharedRecovery = await db.recovery.findFirstOrThrow({ where: { userId, movementId: shared.id, status: "open" } });
    await api.recovery.settle({ clientMutationId: randomUUID(), recoveryId: sharedRecovery.id, amount: "10", accountToId: arsAccount.id });

    const legacyArs = await db.movement.create({ data: {
      userId, type: "expense", accountFromId: arsAccount.id, amountFrom: "40", currencyFrom: "ARS",
      occurredAt: new Date(), sharedWith: "Synthetic legacy ARS", aRecuperar: "30",
    } });
    const legacyUsd = await db.movement.create({ data: {
      userId, type: "expense", accountFromId: usdAccount.id, amountFrom: "20", currencyFrom: "USD",
      occurredAt: new Date(), sharedWith: "Synthetic legacy USD", aRecuperar: "15",
    } });
    const [legacyArsRecovery] = await Promise.all([
      db.recovery.create({ data: { userId, movementId: legacyArs.id, amount: "30", currency: "ARS" } }),
      db.recovery.create({ data: { userId, movementId: legacyUsd.id, amount: "15", currency: "USD" } }),
    ]);
    await api.recovery.settle({ clientMutationId: randomUUID(), recoveryId: legacyArsRecovery.id, amount: "5", accountToId: arsAccount.id });

    const archivedContact = await db.contact.create({ data: { userId, name: "Synthetic archived contact", normalizedName: "synthetic archived contact" } });
    await appendContactLedgerEntry(db, userId, { contactId: archivedContact.id, currency: "ARS", amount: "7", description: "Synthetic archived credit" });
    await appendContactLedgerEntry(db, userId, { contactId: archivedContact.id, currency: "ARS", amount: "-11", description: "Synthetic archived payable" });
    await appendContactLedgerEntry(db, userId, { contactId: archivedContact.id, currency: "USD", amount: "4", description: "Synthetic archived USD credit" });
    await appendContactLedgerEntry(db, userId, { contactId: archivedContact.id, currency: "USD", amount: "-9", description: "Synthetic archived USD payable" });
    await db.contact.update({ where: { id: archivedContact.id }, data: { archivedAt: new Date() } });

    const otherUser = await db.user.create({ data: { email: "overview-other@buckets.test", passwordHash: "synthetic" } });
    const otherContact = await db.contact.create({ data: { userId: otherUser.id, name: "Private contact", normalizedName: "private contact" } });
    await appendContactLedgerEntry(db, otherUser.id, { contactId: otherContact.id, currency: "ARS", amount: "9999", description: "Must not leak" });
    const otherMovement = await db.movement.create({ data: {
      userId: otherUser.id, type: "expense", accountFromId: null, amountFrom: null, currencyFrom: "ARS",
      occurredAt: new Date(), sharedWith: "Private legacy", aRecuperar: "9999",
    } });
    await db.recovery.create({ data: { userId: otherUser.id, movementId: otherMovement.id, amount: "9999", currency: "ARS" } });

    const overview = await api.overview.get();
    expect(overview.netWorth.assetsByCurrency).toEqual([
      { currency: "ARS", amount: "975" }, { currency: "USD", amount: "80" },
    ]);
    expect(overview.netWorth.cardDebtByCurrency).toEqual([
      { currency: "ARS", amount: "200" }, { currency: "USD", amount: "10" },
    ]);
    expect(overview.netWorth.contactCreditByCurrency).toEqual([
      { currency: "ARS", amount: "27" }, { currency: "USD", amount: "4" },
    ]);
    expect(overview.netWorth.contactDebtByCurrency).toEqual([
      { currency: "ARS", amount: "11" }, { currency: "USD", amount: "9" },
    ]);
    expect(overview.netWorth.legacyRecoveryByCurrency).toEqual([
      { currency: "ARS", amount: "25" }, { currency: "USD", amount: "15" },
    ]);
    expect(overview.netWorth.netWorthByCurrency).toEqual([
      { currency: "ARS", amount: "816" }, { currency: "USD", amount: "80" },
    ]);
    expect(overview.netWorth.netWorthArs).toBe("80816");
    expect(overview.netWorth.netWorthUsd).toBe("80.816");
    expect(overview.summary.recoveryTotals).toEqual([
      { currency: "ARS", total: "45", count: 2 }, { currency: "USD", total: "15", count: 1 },
    ]);
  });
});
