import { db } from "@/server/db";

// Limpia las tablas de la DB de test en orden de FK. movements RESTRICT-referencia
// accounts y buckets, así que se borra primero. Lo usan los beforeEach de los
// tests de integración, que comparten la misma buckets_test (ver fileParallelism
// en vitest.config.ts). Mantener este orden si se agregan tablas con FK.
export async function resetDb() {
  await db.mobileRefreshSession.deleteMany();
  await db.movement.deleteMany();
  await db.reminder.deleteMany();
  await db.recovery.deleteMany();
  await db.recurrentRule.deleteMany();
  await db.accountReconciliation.deleteMany();
  await db.account.deleteMany();
  await db.bucket.deleteMany();
  await db.apiKey.deleteMany();
  await db.user.deleteMany();
}
