import type { Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { money } from "@/lib/money";
import type { BucketSlices } from "./balances";

const offsetsSchema = z.array(z.object({
  bucketId: z.string().uuid(),
  currency: z.enum(["ARS", "USD"]),
  amount: z.string().regex(/^-?[0-9]{1,25}(?:\.[0-9]{1,4})?$/),
}).strict()).max(1000);
const snapshotSchema = z.object({ offsets: offsetsSchema, nativeCashOffsets: offsetsSchema.optional() }).passthrough();
type Rows = z.infer<typeof offsetsSchema>;

export function decodeBudgetMonthCloseOffsets(
  row: { formatVersion: number; snapshot: unknown }, component: "offsets" | "nativeCashOffsets" = "offsets",
): Rows {
  const snapshot = snapshotSchema.safeParse(row.snapshot);
  const offsets = snapshot.success ? snapshot.data[component] ?? [] : [];
  if (row.formatVersion !== 1 || !snapshot.success ||
    new Set(offsets.map(({ bucketId, currency }) => `${bucketId}:${currency}`)).size !== offsets.length) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "El cierre guardado no es compatible con esta versión." });
  }
  return offsets;
}

export function applyBudgetMonthCloseOffsets(
  effect: BucketSlices, currency: string, offsets: readonly { currency: string; amount: string }[],
) {
  let firm = effect.firm;
  const reserves = { ...effect.reserves };
  for (const offset of offsets) {
    const amount = money(offset.amount);
    if (offset.currency === currency) firm = firm.plus(amount);
    else reserves[offset.currency] = (reserves[offset.currency] ?? money(0)).plus(amount);
  }
  return { firm, reserves };
}

export async function readBudgetMonthCloseOffsets(
  db: PrismaClient | Prisma.TransactionClient, userId: string, asOf = new Date(),
  component: "offsets" | "nativeCashOffsets" = "offsets",
) {
  const select = { formatVersion: true, snapshot: true, cutoff: true, month: true } as const;
  const where = { userId, cutoff: { lte: asOf } };
  const [closes, resets] = await Promise.all([
    db.budgetMonthClose.findMany({ where, select }),
    db.budgetReset.findMany({ where, select }),
  ]);
  const rows = [
    ...closes.map(row => ({ ...row, kind: "month_close" as const })),
    ...resets.map(row => ({ ...row, kind: "restart" as const })),
  ].sort((a, b) => +a.cutoff - +b.cutoff || a.kind.localeCompare(b.kind));
  const offsets = new Map<string, Array<Rows[number] & {
    cutoff: Date; openingMonth: string; kind: "restart" | "month_close"; referenceRate: string | null;
  }>>();
  for (const row of rows) {
    const [year, month] = row.month.split("-").map(Number);
    const openingMonth = new Date(Date.UTC(year, month - (row.kind === "restart" ? 1 : 0), 1)).toISOString().slice(0, 10);
    const snapshot = row.snapshot;
    const referenceRate = snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) &&
      typeof snapshot.referenceRate === "string" ? snapshot.referenceRate : null;
    for (const offset of decodeBudgetMonthCloseOffsets(row, component)) {
      const existing = offsets.get(offset.bucketId) ?? [];
      existing.push({ ...offset, cutoff: row.cutoff, openingMonth, kind: row.kind, referenceRate });
      offsets.set(offset.bucketId, existing);
    }
  }
  return offsets;
}
