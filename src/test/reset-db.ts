import { db } from "@/server/db";

// Limpia las tablas de la DB de test en orden de FK. movements RESTRICT-referencia
// accounts y buckets, así que se borra primero. Lo usan los beforeEach de los
// tests de integración, que comparten la misma buckets_test (ver fileParallelism
// en vitest.config.ts). Mantener este orden si se agregan tablas con FK.
export async function resetDb() {
  // Synthetic test-only teardown, so closed history guards do not reject cleanup.
  await db.budgetMonthClose.deleteMany();
  await db.budgetReset.deleteMany();
  await db.fixedBudgetFunding.deleteMany();
  await db.fxAllocation.deleteMany();
  await db.movementRuleAudit.deleteMany();
  await db.ruleRevision.deleteMany();
  await db.categorizationRule.deleteMany();
  await db.installmentEvent.deleteMany();
  await db.installment.deleteMany();
  await db.installmentSeries.deleteMany();
  await db.authRateLimit.deleteMany();
  // Ledger history is immutable through a DB trigger; TRUNCATE is the test-only
  // reset primitive and does not model a product delete/correction.
  await db.$executeRawUnsafe('TRUNCATE TABLE "contact_ledger_entries"');
  await db.contactSettlement.deleteMany();
  await db.contactMigration.deleteMany();
  await db.contact.deleteMany();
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
