import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { formatMoney, money } from "@/lib/money";
import { accountBalanceFor } from "@/server/services/bucket-queries";
import { createCreditCard } from "@/server/services/credit-cards";
import { adjustmentMovementData, createMovement } from "@/server/services/movements";
import { accountReconciliationForUser } from "@/server/services/details";
import {
  accountArchiveInput,
  accountCreateCreditCardInput,
  accountCreateInput,
  accountReconcileInput,
  accountSetBalanceInput,
  accountUpdateInput,
} from "./account-contracts";

export function accountHandlers(db: PrismaClient, userId: string) {
  return {
    accountCreate: async (input: unknown) => {
      const parsed = accountCreateInput.parse(input);
      return db.$transaction(async (tx) => {
        const account = await tx.account.create({
          data: {
            userId,
            name: parsed.name,
            type: parsed.type,
            currency: parsed.currency,
            groupKey: parsed.groupKey,
          },
        });
        if (parsed.initialBalance && money(parsed.initialBalance).gt(0)) {
          await tx.movement.create({
            data: adjustmentMovementData(account, parsed.initialBalance, new Date()),
          });
        }
        return account;
      });
    },

    accountCreateCreditCard: (input: unknown) =>
      createCreditCard(db, userId, accountCreateCreditCardInput.parse(input)),

    accountUpdate: async (input: unknown) => {
      const parsed = accountUpdateInput.parse(input);
      const updated = await db.account.updateMany({
        where: { id: parsed.id, userId },
        data: { name: parsed.name },
      });
      if (updated.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      return db.account.findFirstOrThrow({ where: { id: parsed.id, userId } });
    },

    accountArchive: async (input: unknown) => {
      const { id } = accountArchiveInput.parse(input);
      const account = await db.account.findFirst({
        where: { id, userId, archivedAt: null },
      });
      if (!account) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      if (account.type === "credit_card") {
        const debt = await accountBalanceFor(db, account.id, userId);
        if (!debt.isZero()) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Primero pagá el saldo pendiente (${formatMoney(debt)}) antes de archivar la tarjeta.`,
          });
        }
        const now = new Date();
        await db.$transaction([
          db.account.update({ where: { id: account.id }, data: { archivedAt: now } }),
          ...(account.paymentBucketId
            ? [
                db.bucket.updateMany({
                  where: { id: account.paymentBucketId, userId },
                  data: { archivedAt: now },
                }),
              ]
            : []),
        ]);
        return { id };
      }
      await db.account.update({ where: { id: account.id }, data: { archivedAt: new Date() } });
      return { id };
    },

    accountSetBalance: async (input: unknown) => {
      const parsed = accountSetBalanceInput.parse(input);
      const account = await db.account.findFirst({
        where: { id: parsed.id, userId, archivedAt: null },
      });
      if (!account) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      if (account.type === "credit_card") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "El ajuste de saldo es solo para cuentas reales (no tarjetas).",
        });
      }
      const current = await accountBalanceFor(db, account.id, userId);
      const delta = money(parsed.targetBalance).minus(current);
      if (delta.isZero()) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "El saldo ya coincide con la realidad." });
      }
      return createMovement(db, userId, {
        type: "adjustment",
        accountId: account.id,
        delta: delta.toString(),
      });
    },

    accountGetReconciliation: async (input: unknown) => {
      const { id } = accountArchiveInput.parse(input);
      return accountReconciliationForUser(db, userId, id);
    },

    accountReconcile: async (input: unknown) => {
      const parsed = accountReconcileInput.parse(input);
      const account = await db.account.findFirst({
        where: { id: parsed.id, userId, archivedAt: null },
      });
      if (!account) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      if (account.type === "credit_card") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "La reconciliación externa es solo para cuentas reales (no tarjetas).",
        });
      }
      const computedBalance = await accountBalanceFor(db, account.id, userId);
      const observedBalance = money(parsed.observedBalance);
      const difference = observedBalance.minus(computedBalance);
      return db.accountReconciliation.create({
        data: {
          userId,
          accountId: account.id,
          observedBalance: observedBalance.toString(),
          computedBalance: computedBalance.toString(),
          difference: difference.toString(),
          status: difference.isZero() ? "resolved" : "open",
          observedAt: parsed.observedAt ?? new Date(),
          resolvedAt: difference.isZero() ? new Date() : null,
          notes: parsed.notes,
        },
      });
    },
  };
}
