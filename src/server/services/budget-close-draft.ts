import type { Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

import { budgetCloseDraftSnapshotInput, saveBudgetCloseDraftInput } from "../features/budget-close-contracts";
import { localBudgetMonths, type BudgetPlan, type Protection } from "./budget-close-preview";

type DraftSnapshot = Protection & Pick<BudgetPlan, "envelopes">;

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}
function conflict(): never {
  throw new TRPCError({ code: "CONFLICT", message: "El borrador cambió. Volvé a cargarlo antes de reemplazarlo." });
}

async function scopeIssue(tx: Prisma.TransactionClient, userId: string, snapshot: DraftSnapshot) {
  const accountIds = new Set(snapshot.protectedAccountIds);
  const protectedIds = new Set(snapshot.protectedBuckets.map((row) => row.bucketId));
  const plannedIds = new Set(snapshot.envelopes.map((row) => row.bucketId));
  if (accountIds.size !== snapshot.protectedAccountIds.length ||
      protectedIds.size !== snapshot.protectedBuckets.length ||
      plannedIds.size !== snapshot.envelopes.length) return "No se pueden repetir cuentas ni sobres.";
  if (snapshot.protectedBuckets.some((row) => row.backingAccountId && !accountIds.has(row.backingAccountId))) {
    return "La cuenta de respaldo tiene que estar marcada como protegida.";
  }
  if ([...plannedIds].some((id) => protectedIds.has(id))) return "Un sobre no puede ser protegido y operativo a la vez.";

  const allBuckets = [...protectedIds, ...plannedIds];
  const [accounts, buckets] = await Promise.all([
    accountIds.size === 0 ? [] : tx.account.findMany({
      where: { userId, id: { in: [...accountIds] }, archivedAt: null, type: { not: "credit_card" } },
      select: { id: true },
    }),
    allBuckets.length === 0 ? [] : tx.bucket.findMany({
      where: { userId, id: { in: allBuckets }, archivedAt: null, paymentForAccounts: { none: {} } },
      select: { id: true },
    }),
  ]);
  return accounts.length === accountIds.size && buckets.length === allBuckets.length
    ? null : "Una cuenta o sobre ya no está disponible. Revisá la selección antes de volver a guardar.";
}

async function currentContext(tx: Prisma.TransactionClient, userId: string, asOf: Date) {
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { defaultCurrency: true, timezone: true } });
  return { month: localBudgetMonths(asOf, user.timezone).currentMonth, currency: user.defaultCurrency };
}

export async function getBudgetCloseDraft(db: PrismaClient, userId: string, asOf = new Date()) {
  return db.$transaction(async (tx) => {
    const current = await currentContext(tx, userId, asOf);
    const row = await tx.budgetCloseDraft.findUnique({ where: { userId_month: { userId, month: current.month } } });
    if (!row) return { ...current, draft: null };
    const parsed = budgetCloseDraftSnapshotInput.safeParse(row.snapshot);
    const issue = row.currency !== current.currency ? "Cambió la moneda del presupuesto."
      : !parsed.success ? "El borrador guardado no es compatible."
      : await scopeIssue(tx, userId, parsed.data);
    // Fail closed: never drop a missing protection and promote it to operating money.
    return { ...current, draft: {
      revision: row.revision, savedAt: row.updatedAt.toISOString(), issue,
      input: issue || !parsed.success ? null : {
        protectedAccountIds: parsed.data.protectedAccountIds, protectedBuckets: parsed.data.protectedBuckets,
        plan: { currency: row.currency, month: row.month, envelopes: parsed.data.envelopes },
      },
    } };
  }, { isolationLevel: "RepeatableRead" });
}

export async function saveBudgetCloseDraft(db: PrismaClient, userId: string, args: unknown, asOf = new Date()) {
  const { plan, expectedRevision, protectedAccountIds, protectedBuckets } = saveBudgetCloseDraftInput.parse(args);
  return db.$transaction(async (tx) => {
    const current = await currentContext(tx, userId, asOf);
    if (plan.month !== current.month || plan.currency !== current.currency) {
      badRequest("El borrador debe usar la moneda y el mes local actuales. Volvé a generar la vista previa.");
    }
    const snapshot = { protectedAccountIds, protectedBuckets, envelopes: plan.envelopes };
    const issue = await scopeIssue(tx, userId, snapshot);
    if (issue) badRequest(issue);

    const key = { userId, month: current.month };
    const data = { ...key, currency: current.currency, snapshot };
    if (expectedRevision === null) {
      // Concurrent creates have one winner; no blind upsert can overwrite another session.
      const created = await tx.budgetCloseDraft.createMany({ data: [data], skipDuplicates: true });
      if (created.count !== 1) conflict();
    } else {
      const updated = await tx.budgetCloseDraft.updateMany({
        where: { ...key, revision: expectedRevision },
        data: { currency: current.currency, snapshot, revision: { increment: 1 } },
      });
      if (updated.count !== 1) conflict();
    }
    const saved = await tx.budgetCloseDraft.findUniqueOrThrow({ where: { userId_month: key }, select: { revision: true, updatedAt: true } });
    return { ...current, revision: saved.revision, savedAt: saved.updatedAt.toISOString() };
  });
}
