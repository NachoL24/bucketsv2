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

describe("bucket.detail", () => {
  it("devuelve disponible (string) y la grilla histórica del mes", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
    });
    const b = await api.bucket.create({
      name: "Super",
      currency: "ARS",
      monthlyTarget: "100000",
    });
    await api.bucket.fund({ bucketId: b.id, amount: "1000" });
    await api.movement.create({
      type: "expense",
      accountFromId: acc.id,
      amountFrom: "300",
      bucketId: b.id,
    });

    const d = await api.bucket.detail({ id: b.id });
    expect(d.name).toBe("Super");
    expect(d.available).toBe("700");
    expect(d.monthlyTarget).toBe("100000");
    expect(d.history[0].allocated).toBe("1000");
    expect(d.history[0].spent).toBe("300");
    expect(d.history[0].available).toBe("700");
  });

  it("la grilla acumula firme + reserva del mismo mes (no la pisa) y coincide con el disponible", async () => {
    const api = await authedCaller(userId);
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    // Dos filas en el mismo período: firme ARS 1000 + reserva USD 415 @ 1205.
    await api.bucket.fund({ bucketId: comida.id, amount: "1000" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

    const d = await api.bucket.detail({ id: comida.id });
    // 1000 firme + 415 × 1205 (500075) estimado = 501075.
    expect(d.available).toBe("501075");
    expect(d.history).toHaveLength(1); // un solo mes, acumulado (no pisado)
    expect(d.history[0].allocated).toBe("501075");
    expect(d.history[0].available).toBe(d.available);
  });

  it("expone el desglose de fondeo del mes por moneda (firme + reservas) = tope para sacar", async () => {
    const api = await authedCaller(userId);
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "1000" }); // firme ARS
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

    const d = await api.bucket.detail({ id: comida.id });
    expect(d.funding.find((f) => f.sourceCurrency === "ARS")!.amount).toBe("1000");
    expect(d.funding.find((f) => f.sourceCurrency === "USD")!.amount).toBe("415");
  });
});
