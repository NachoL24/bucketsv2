import { describe, it, expect, beforeEach } from "vitest";
import Decimal from "decimal.js";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { accountBalanceFor, bucketAvailableFor, bucketSlicesFor } from "@/server/services/bucket-queries";
import { createMovement } from "@/server/services/movements";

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

describe("bucket.convertPaymentSlice", () => {
  // Fixture: Pago Visa ARS con slice de US$153.85 (flujo 2 crédito).
  // Fórmula: 153.85 × 1300 = 200005 → roundMoney(200005/1300) = 153.85 exacto.
  let paymentBucketId: string;
  let walbitUsdId: string;
  let galiciaArsId: string;
  let usdBefore: Decimal;

  beforeEach(async () => {
    const api = await authedCaller(userId);

    // Cotización de referencia para flujo 2 (sin rate en el input del credit_expense).
    await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "1300" } });

    // Cuentas para la conversión: wallet USD de salida, banco ARS de entrada.
    const walbitUsd = await api.account.create({ name: "Walbit USD", type: "wallet", currency: "USD", initialBalance: "500" });
    const galiciaArs = await api.account.create({ name: "Galicia ARS", type: "bank", currency: "ARS" });
    walbitUsdId = walbitUsd.id;
    galiciaArsId = galiciaArs.id;

    // Tarjeta ARS → crea automáticamente el bucket de pago.
    const { account: visaArs, paymentBucket } = await api.account.createCreditCard({ name: "Visa ARS", currency: "ARS" });
    paymentBucketId = paymentBucket.id;

    // Categoría ARS fondeada con US$200 de reserva.
    const cat = await api.bucket.create({ name: "Super ARS", currency: "ARS" });
    await api.bucket.fund({ bucketId: cat.id, amount: "200", sourceCurrency: "USD", indicativeRate: "1300" });

    // credit_expense flujo 2: amountTo=200005 (=153.85×1300) → reserveDelta=-153.85 USD.
    // El bucket de pago recibe el slice USD por la regla de oro.
    await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visaArs.id,
      bucketId: cat.id,
      amountTo: "200005",
    });

    usdBefore = await accountBalanceFor(db, walbitUsdId);
  });

  it("convertPaymentSlice: exchange real + slice baja + firme sube (derivado)", async () => {
    const api = await authedCaller(userId);
    await api.bucket.convertPaymentSlice({
      bucketId: paymentBucketId, sliceCurrency: "USD", amount: "153.85", rate: "1350",
      fromAccountId: walbitUsdId, toAccountId: galiciaArsId,
    });
    const slices = await bucketSlicesFor(db, paymentBucketId);
    expect((slices.reserves.USD ?? new Decimal(0)).toString()).toBe("0");
    expect(slices.firm.toString()).toBe("207697.5"); // 153.85 × 1350
    // Las cuentas se movieron de verdad.
    expect((await accountBalanceFor(db, walbitUsdId)).toString()).toBe(usdBefore.minus("153.85").toString());
  });

  it("convertPaymentSlice: no se puede convertir más que el slice", async () => {
    const api = await authedCaller(userId);
    await expect(api.bucket.convertPaymentSlice({
      bucketId: paymentBucketId, sliceCurrency: "USD", amount: "9999", rate: "1350",
      fromAccountId: walbitUsdId, toAccountId: galiciaArsId,
    })).rejects.toThrow(/slice|pendiente/i);
  });

  it("convertPaymentSlice: borrar el movimiento restaura el slice (todo derivado)", async () => {
    const api = await authedCaller(userId);
    const before = await bucketSlicesFor(db, paymentBucketId);

    const mov = await api.bucket.convertPaymentSlice({
      bucketId: paymentBucketId, sliceCurrency: "USD", amount: "100", rate: "1350",
      fromAccountId: walbitUsdId, toAccountId: galiciaArsId,
    });

    await api.movement.delete({ id: mov.id });

    const after = await bucketSlicesFor(db, paymentBucketId);
    expect(after.firm.toString()).toBe(before.firm.toString());
    expect((after.reserves.USD ?? new Decimal(0)).toString()).toBe(
      (before.reserves.USD ?? new Decimal(0)).toString(),
    );
  });
});

describe("bucket.convertPaymentSlice — fxRate invertido (slice ARS en bucket USD)", () => {
  // Caso Uruguay: tarjeta USD + categoría ARS deja slice ARS en el bucket de pago USD.
  // Convierte ese slice ARS→USD y verifica el fxRate normalizado (arsPerUsd = 1/rate).
  it("slice ARS en bucket de pago USD: firme USD sube, fxRate normalizado", async () => {
    const api = await authedCaller(userId);

    // Tarjeta USD → bucket de pago en USD.
    const { account: visaUsd, paymentBucket } = await api.account.createCreditCard({ name: "Visa USD", currency: "USD" });

    // Categoría ARS fondeada con fondos genuinos. El credit_expense cruzado consumirá el saldo pre-fondeado y transferirá reserves.ARS al bucket de pago.
    const compras = await api.bucket.create({ name: "Compras", currency: "ARS" });
    await api.bucket.fund({ bucketId: compras.id, amount: "70000" });

    // 70 USD contra categoría ARS, rate=1000 (ARS/USD):
    //   planSliceConsumption → firmPart=70000 ARS, coveredFirmPart=70000 ARS, reservePart=0.
    //   El bucket de pago USD recibe reserves.ARS=70000 pre-fondeados reales.
    await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visaUsd.id,
      bucketId: compras.id,
      amountTo: "70",
      rate: "1000",
    });

    // Cuentas para la conversión ARS→USD.
    const galiciaArs = await api.account.create({ name: "Galicia ARS", type: "bank", currency: "ARS", initialBalance: "100000" });
    const walbitUsd = await api.account.create({ name: "Walbit USD", type: "wallet", currency: "USD" });

    // Convertir 70000 ARS → USD. rate = 0.001 (USD por ARS = 1/1000).
    //   firmGained = 70000 × 0.001 = 70 USD.
    //   arsPerUsd = 1 / 0.001 = 1000.
    const mov = await api.bucket.convertPaymentSlice({
      bucketId: paymentBucket.id,
      sliceCurrency: "ARS",
      amount: "70000",
      rate: "0.001",
      fromAccountId: galiciaArs.id,
      toAccountId: walbitUsd.id,
    });

    const slices = await bucketSlicesFor(db, paymentBucket.id);
    // Slice ARS baja a 0.
    expect((slices.reserves.ARS ?? new Decimal(0)).toString()).toBe("0");
    // Firme USD sube: 70000 × 0.001 = 70.
    expect(slices.firm.toString()).toBe("70");
    // Cuenta ARS origen debitada: 100000 − 70000 = 30000.
    expect((await accountBalanceFor(db, galiciaArs.id)).toString()).toBe("30000");
    // Cuenta USD destino acreditada.
    expect((await accountBalanceFor(db, walbitUsd.id)).toString()).toBe("70");
    // fxRate normalizado: arsPerUsd = 1 / 0.001 = 1000.
    const movement = await db.movement.findUniqueOrThrow({ where: { id: mov.id } });
    expect(movement.fxRate?.toString()).toBe("1000");
  });
});
