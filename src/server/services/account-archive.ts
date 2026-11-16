import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { formatMoney } from "@/lib/money";
import { accountArchiveInput } from "@/server/features/account-contracts";
import { convertedCommitmentFor } from "./installment-commitments";
import { withBudgetLock } from "./budget-lock";
import { accountBalanceFor, bucketSlicesFor } from "./bucket-queries";

/** A paid card may still have a firm deficit or foreign backing. Never hide it. */
export async function archiveAccount(db: PrismaClient, userId: string, raw: unknown) {
  const { id } = accountArchiveInput.parse(raw);
  return withBudgetLock(db, userId, async tx => {
    const account = await tx.account.findFirst({ where: { id, userId, archivedAt: null } });
    if (!account) throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
    const now = new Date();
    if (account.type === "credit_card") {
      const debt = await accountBalanceFor(tx, id, userId);
      const future = await convertedCommitmentFor(tx, userId, id);
      if (!future.isZero()) throw new TRPCError({ code: "BAD_REQUEST", message: "La tarjeta conserva saldo pendiente de cuotas futuras; confirmalas antes de archivar." });
      if (!debt.isZero()) throw new TRPCError({ code: "BAD_REQUEST", message: `Primero pagá el saldo pendiente (${formatMoney(debt)}) antes de archivar la tarjeta.` });
      if (account.paymentBucketId) {
        const slices = await bucketSlicesFor(tx, account.paymentBucketId, userId);
        if (!slices.firm.isZero() || Object.values(slices.reserves).some(value => !value.isZero())) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Primero resolvé el faltante o liberá el excedente de la reserva de pago antes de archivar la tarjeta." });
        }
        await tx.bucket.updateMany({ where: { id: account.paymentBucketId, userId }, data: { archivedAt: now } });
      }
    }
    await tx.account.update({ where: { id }, data: { archivedAt: now } });
    return { id };
  });
}
