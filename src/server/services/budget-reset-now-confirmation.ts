import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { budgetCloseProtectionInput } from "../features/budget-close-contracts";
import { readBudgetMonthCloseLedgerRevision } from "./budget-month-close-candidate";
import { readBudgetResetNowCandidate } from "./budget-reset-now-candidate";
import { isPrismaTransactionConflict } from "./prisma-transaction-errors";

export const confirmBudgetResetInput = z.object({
  protection: budgetCloseProtectionInput,
  quotedAt: z.string().datetime(),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  confirm: z.literal(true),
}).strict();

const expiresMs = 15 * 60 * 1000;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function conflict(message = "El presupuesto cambió o la vista previa venció. Volvé a simular."): never {
  throw new TRPCError({ code: "CONFLICT", message });
}

function protectionChoice(args: unknown) {
  const choice = budgetCloseProtectionInput.parse(args);
  return {
    protectedAccountIds: [...choice.protectedAccountIds].sort(),
    protectedBuckets: [...choice.protectedBuckets].sort((a, b) => a.bucketId.localeCompare(b.bucketId)),
  };
}

async function evaluate(tx: Prisma.TransactionClient, userId: string, args: unknown, now: Date, quotedAt: Date) {
  const choice = protectionChoice(args);
  const candidate = await readBudgetResetNowCandidate(tx, userId, choice, now);
  const month = candidate.before.currentMonth;
  if (candidate.status !== "READY_FOR_REVIEW" || (!candidate.offsets.length && !candidate.fixedFundingReleased)) {
    return { candidate, month, revision: null };
  }
  const ledger = await readBudgetMonthCloseLedgerRevision(tx, userId, month, new Date(+now + 1));
  const revision = digest([1, userId, month, quotedAt.toISOString(), choice, ledger, candidate.before.timeZone,
    candidate.before.reference, candidate.before.carried, candidate.before.close,
    candidate.after.close, candidate.fixedFundingReleaseBucketIds, candidate.offsets, candidate.nativeCashOffsets, candidate.retained, candidate.nativeCash, candidate.details]);
  return { candidate, month, revision };
}

export async function quoteBudgetResetNow(db: PrismaClient, userId: string, args: unknown, now = new Date()) {
  return db.$transaction(async tx => {
    const { candidate, month, revision } = await evaluate(tx, userId, args, now, now);
    const existing = await tx.budgetReset.findUnique({ where: { userId_month: { userId, month } }, select: { confirmedAt: true } });
    return {
      ...candidate, month, quotedAt: now.toISOString(), revision: existing ? null : revision,
      alreadyAppliedAt: existing?.confirmedAt.toISOString() ?? null,
    };
  }, { isolationLevel: "RepeatableRead" });
}

const receipt = (row: { month: string; confirmedAt: Date; cutoff: Date }) =>
  ({ month: row.month, confirmedAt: row.confirmedAt.toISOString(), cutoff: row.cutoff.toISOString() });

/** Only called after an authenticated, explicit confirmation of a quote. */
export async function confirmBudgetResetNow(db: PrismaClient, userId: string, args: unknown, now = new Date()) {
  const input = confirmBudgetResetInput.parse(args);
  const quotedAt = new Date(input.quotedAt);
  const choiceHash = digest(protectionChoice(input.protection));
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(async tx => {
        await tx.$executeRaw`UPDATE users SET updated_at = updated_at WHERE id = ${userId}::uuid`;
        // Exact replays return the same receipt even after expiry or month end.
        const matching = await tx.budgetReset.findFirst({ where: { userId, previewHash: input.revision } });
        if (matching) {
          const snapshot = matching.snapshot;
          if (snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) &&
            snapshot.choiceHash === choiceHash && snapshot.quotedAt === input.quotedAt) return receipt(matching);
          conflict();
        }
        if (now < quotedAt || +now - +quotedAt > expiresMs) conflict();
        const { candidate, month, revision } = await evaluate(tx, userId, input.protection, now, quotedAt);
        if (candidate.status !== "READY_FOR_REVIEW" || revision !== input.revision) conflict();
        if (await tx.budgetReset.findUnique({ where: { userId_month: { userId, month } } })) {
          conflict("Ya hay un reinicio guardado para este mes.");
        }
        const stored = await tx.budgetReset.create({ data: {
          userId, month, cutoff: now, confirmedAt: now, currency: candidate.before.currency, formatVersion: 1, previewHash: revision,
          snapshot: { offsets: candidate.offsets, nativeCashOffsets: candidate.nativeCashOffsets,
            fixedFundingReleaseBucketIds: candidate.fixedFundingReleaseBucketIds,
            referenceRate: candidate.before.reference.arsPerUsd, retained: candidate.retained,
            envelopeIds: candidate.before.close.envelopes.map(row => row.bucketId),
            choiceHash, quotedAt: input.quotedAt },
        } });
        return receipt(stored);
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      if (isPrismaTransactionConflict(error) || code === "P2002") {
        if (attempt < 3) continue;
        conflict();
      }
      throw error;
    }
  }
}
