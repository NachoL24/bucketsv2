import { createHash } from "node:crypto";
import type { Currency, Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

export const budgetMonthCloseFormat = 1;
type Input = { month: string; choiceKey: string; previewHash: string };
type Candidate = {
  currency: Currency;
  cutoff: Date;
  // Changing the state fingerprint invalidates the preview, including when
  // different ledger rows produce the same totals.
  stateFingerprint: string;
  blockers: readonly string[];
  snapshot: Prisma.InputJsonObject;
};
type Receipt = {
  month: string;
  currency: Currency;
  cutoff: Date;
  formatVersion: number;
  confirmedAt: Date;
};

const revision = (parts: readonly unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export function budgetMonthCloseRevision(userId: string, month: string, choiceKey: string, candidate: Candidate) {
  return revision([
    budgetMonthCloseFormat, userId, month, choiceKey, candidate.currency, candidate.cutoff.toISOString(),
    candidate.stateFingerprint, candidate.blockers, candidate.snapshot,
  ]);
}

function stale(): never {
  throw new TRPCError({ code: "CONFLICT", message: "El cierre cambió. Volvé a revisar la vista previa." });
}
function dto(row: Receipt) {
  return { month: row.month, currency: row.currency, cutoff: row.cutoff.toISOString(),
    formatVersion: row.formatVersion, confirmedAt: row.confirmedAt.toISOString() };
}

type Evaluate = (tx: Prisma.TransactionClient, userId: string, month: string) => Promise<Candidate>;

/** Server-only persistence primitive. The owner comes from authenticated
 * context and the evaluator and canonical choiceKey are entirely server-side.
 * Do not wire this to web/MCP before the applied snapshot is consumed by the
 * budget readers and historical edits are handled. */
export async function persistBudgetMonthClose(
  db: PrismaClient, userId: string, input: Input, evaluate: Evaluate,
) {
  const key = { userId_month: { userId, month: input.month } };
  const choice = revision([budgetMonthCloseFormat, userId, input.month, input.choiceKey]);
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        // Same owner's row as the history guard. The actual row version also
        // fences writers whose Repeatable Read snapshot predates this close.
        await tx.$executeRaw`UPDATE users SET updated_at = updated_at WHERE id = ${userId}::uuid`;
        const existing = await tx.budgetMonthClose.findUnique({ where: key });
        if (existing) {
          const snapshot = existing.snapshot;
          if (existing.previewHash !== input.previewHash || !snapshot || typeof snapshot !== "object" ||
            Array.isArray(snapshot) || snapshot.choice !== choice) stale();
          return dto(existing);
        }
        const candidate = await evaluate(tx, userId, input.month);
        if (candidate.blockers.length || budgetMonthCloseRevision(userId, input.month, input.choiceKey, candidate) !== input.previewHash) {
          stale();
        }
        const row = await tx.budgetMonthClose.create({ data: {
          userId, month: input.month, currency: candidate.currency, cutoff: candidate.cutoff,
          formatVersion: budgetMonthCloseFormat, previewHash: input.previewHash,
          snapshot: { ...candidate.snapshot, choice },
        } });
        return dto(row);
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      const meta = error && typeof error === "object" && "meta" in error ? error.meta : null;
      const sqlState = meta && typeof meta === "object" && "code" in meta ? meta.code : null;
      if (code === "P2034" || (code === "P2010" && (sqlState === "40001" || sqlState === "40P01"))) {
        if (attempt < 3) continue;
        stale();
      }
      if (code === "P2002") {
        // Same composite key: a concurrent confirmation may have committed.
        // Reload on a fresh transaction and only replay the exact choice.
        if (attempt < 3) continue;
        stale();
      }
      throw error;
    }
  }
}
