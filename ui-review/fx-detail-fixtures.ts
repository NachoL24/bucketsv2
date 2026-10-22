// Generates read-only UI fixtures exclusively in this task's ephemeral test DB.
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { db } from "../src/server/db";
import { createMovement } from "../src/server/services/movements";
import { allocateExchange } from "../src/server/services/fx-allocation";
import { bucketDetailForUser } from "../src/server/services/details";

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/buckets_fx_test") throw new Error("Dedicated fixture DB required.");
  const user = await db.user.create({ data: { email: `fx-visual-${randomUUID()}@example.test`, passwordHash: "fixture-only", fxRateUsdArs: "1600" } });
  const userId = user.id;
  const from = await db.account.create({ data: { userId, name: "Demo USD", currency: "USD", type: "bank" } });
  const to = await db.account.create({ data: { userId, name: "Demo ARS", currency: "ARS", type: "bank" } });
  const source = await db.bucket.create({ data: { userId, name: "Proyecto · origen", currency: "ARS" } });
  const target = await db.bucket.create({ data: { userId, name: "Proyecto · destino", currency: "ARS" } });
  await db.bucketPeriod.create({ data: { bucketId: source.id, periodStart: new Date("2026-01-01"), allocated: "900", sourceCurrency: "USD", indicativeRate: "1600" } });
  await createMovement(db, userId, { type: "income", accountToId: from.id, amountTo: "1000" });
  const exchange = await createMovement(db, userId, { type: "exchange", accountFromId: from.id, accountToId: to.id, amountFrom: "500", amountTo: "800000" });
  await allocateExchange(db, userId, { exchangeId: exchange.id, requestId: randomUUID(), selections: [{ bucketFromId: source.id, bucketToId: target.id, amountFrom: "400" }] });
  const details = { source: await bucketDetailForUser(db, userId, source.id), target: await bucketDetailForUser(db, userId, target.id) };
  writeFileSync("ui-review/fx-detail-data.json", JSON.stringify(details, null, 2));
  console.log("Generated synthetic source/destination DTOs from canonical services.");
}
main().finally(() => db.$disconnect());
