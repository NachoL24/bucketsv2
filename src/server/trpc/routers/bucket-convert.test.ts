import { describe, it, expect, beforeEach } from "vitest";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { accountBalanceFor, bucketAvailableFor } from "@/server/services/balances";

async function authedCaller(userId: string) {
  const ctx = await createTRPCContext({ session: { user: { id: userId }, expires: "2099-01-01" } });
  return appRouter.createCaller(ctx);
}
let userId: string;
beforeEach(async () => {
  await resetDb();
  const u = await db.user.create({ data: { email: "nacho@buckets.app", passwordHash: "x" } });
  userId = u.id;
});

describe("bucket.convert", () => {
  it("convierte parte de la reserva: exchange real + sobre firme + vuelto reservado", async () => {
    const api = await authedCaller(userId);
    const walbit = await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    const galicia = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

    await api.bucket.convert({
      bucketId: comida.id, sourceCurrency: "USD", amount: "400", rate: "1250",
      fromAccountId: walbit.id, toAccountId: galicia.id,
    });

    expect((await accountBalanceFor(db, walbit.id)).toString()).toBe("1600");
    expect((await accountBalanceFor(db, galicia.id)).toString()).toBe("500000");

    const rows = await db.bucketPeriod.findMany({ where: { bucketId: comida.id } });
    const ars = rows.find((r) => r.sourceCurrency === "ARS")!;
    const usd = rows.find((r) => r.sourceCurrency === "USD")!;
    expect(ars.allocated.toString()).toBe("500000");
    expect(usd.allocated.toString()).toBe("15");
    expect((await bucketAvailableFor(db, comida.id)).toString()).toBe("518075");
  });

  it("rechaza convertir más de lo reservado en esa moneda", async () => {
    const api = await authedCaller(userId);
    const walbit = await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    const galicia = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });
    await expect(
      api.bucket.convert({ bucketId: comida.id, sourceCurrency: "USD", amount: "500", rate: "1250", fromAccountId: walbit.id, toAccountId: galicia.id }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("bucket.withdraw", () => {
  it("saca parte de la reserva: baja allocated y libera Para asignar de esa moneda", async () => {
    const api = await authedCaller(userId);
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

    await api.bucket.withdraw({ bucketId: comida.id, sourceCurrency: "USD", amount: "15" });

    const row = await db.bucketPeriod.findFirst({ where: { bucketId: comida.id, sourceCurrency: "USD" } });
    expect(row!.allocated.toString()).toBe("400");

    const ov = await api.overview.get();
    expect(ov.toAssign.find((t) => t.currency === "USD")!.amount).toBe("1600"); // 2000 − 400
  });

  it("saca la moneda firme del sobre (des-presupuestar) y libera Para asignar de esa moneda", async () => {
    const api = await authedCaller(userId);
    await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "5000" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "1000" });

    await api.bucket.withdraw({ bucketId: comida.id, sourceCurrency: "ARS", amount: "400" });

    const row = await db.bucketPeriod.findFirst({ where: { bucketId: comida.id, sourceCurrency: "ARS" } });
    expect(row!.allocated.toString()).toBe("600");

    const ov = await api.overview.get();
    expect(ov.toAssign.find((t) => t.currency === "ARS")!.amount).toBe("4400"); // 5000 − 600
  });

  it("rechaza sacar más de lo fondeado este mes en esa moneda", async () => {
    const api = await authedCaller(userId);
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });
    await expect(
      api.bucket.withdraw({ bucketId: comida.id, sourceCurrency: "USD", amount: "500" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
