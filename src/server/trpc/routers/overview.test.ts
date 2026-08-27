import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";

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
  it("devuelve disponible por bucket y Para asignar por moneda", async () => {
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
    // Para asignar ARS = real (10000 − 500 = 9500) − disponible buckets (2500) = 7000.
    // Gastar de un sobre NO cambia "Para asignar": el gasto baja real y disponible
    // por igual (presupuesto por sobres).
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
