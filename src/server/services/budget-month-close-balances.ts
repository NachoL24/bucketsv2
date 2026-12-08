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
  const rows = await db.budgetMonthClose.findMany({
    where: { userId, cutoff: { lte: asOf } }, orderBy: [{ cutoff: "asc" }, { month: "asc" }],
    select: { formatVersion: true, snapshot: true, cutoff: true, month: true },
  });
  const offsets = new Map<string, Array<Rows[number] & { cutoff: Date; openingMonth: string }>>();
  for (const row of rows) {
    // A stored calendar label keeps UTC and Buenos Aires openings distinct.
    const [year, month] = row.month.split("-").map(Number);
    const openingMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
    for (const offset of decodeBudgetMonthCloseOffsets(row, component)) {
      const existing = offsets.get(offset.bucketId) ?? [];
      existing.push({ ...offset, cutoff: row.cutoff, openingMonth });
      offsets.set(offset.bucketId, existing);
    }
  }
  return offsets;
}
