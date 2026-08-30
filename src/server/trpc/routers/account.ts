import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { formatMoney, money } from "@/lib/money";
import { nonNegativeMoneyString } from "@/lib/validators";
import { accountBalanceFor } from "@/server/services/bucket-queries";
import { createCreditCard } from "@/server/services/credit-cards";
import { adjustmentMovementData, createMovement } from "@/server/services/movements";
import { protectedProcedure, router } from "../trpc";

// Path genérico de creación: bank/wallet/cash. La tarjeta de crédito tiene su
// propio flujo (autocrea + vincula su bucket reserve de pago) — slice de tarjeta.
const createInput = z.object({
  name: z.string().min(1),
  type: z.enum(["bank", "wallet", "cash"]),
  currency: z.enum(["ARS", "USD"]),
  groupKey: z.string().min(1).optional(),
  initialBalance: nonNegativeMoneyString.optional(),
});

export const accountRouter = router({
  create: protectedProcedure
    .input(createInput)
    .mutation(async ({ ctx, input }) => {
      return ctx.db.$transaction(async (tx) => {
        const account = await tx.account.create({
          data: {
            userId: ctx.session.user.id,
            name: input.name,
            type: input.type,
            currency: input.currency,
            groupKey: input.groupKey,
          },
        });
        // Saldo inicial = primer adjustment (cae en "Para asignar"). Mismo helper
        // que la reconciliación → única fuente de verdad del signo→pata.
        if (input.initialBalance && money(input.initialBalance).gt(0)) {
          await tx.movement.create({
            data: adjustmentMovementData(account, input.initialBalance, new Date()),
          });
        }
        return account;
      });
    }),

  // Alta de tarjeta: autocrea y vincula su bucket reserve de pago (tx atómica).
  createCreditCard: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1),
        currency: z.enum(["ARS", "USD"]),
        paymentBucketName: z.string().min(1).optional(),
        groupKey: z.string().min(1).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      createCreditCard(ctx.db, ctx.session.user.id, input),
    ),

  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.account.findMany({
      where: { userId: ctx.session.user.id, archivedAt: null },
      orderBy: { createdAt: "asc" },
    });
  }),

  update: protectedProcedure
    .input(z.object({ id: z.string().uuid(), name: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      // updateMany scopea el write por userId: si count=0, no es del usuario (o no existe).
      const res = await ctx.db.account.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: { name: input.name },
      });
      if (res.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      return ctx.db.account.findUniqueOrThrow({ where: { id: input.id } });
    }),

  archive: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const acc = await ctx.db.account.findFirst({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
      });
      if (!acc) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }

      // R6-B: no se archiva una tarjeta con deuda pendiente; quedaría plata
      // congelada en el bucket reserve. Se archiva la tarjeta + su bucket juntos.
      if (acc.type === "credit_card") {
        const debt = await accountBalanceFor(ctx.db, acc.id);
        if (!debt.isZero()) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Primero pagá el saldo pendiente (${formatMoney(debt)}) antes de archivar la tarjeta.`,
          });
        }
        const now = new Date();
        await ctx.db.$transaction([
          ctx.db.account.update({ where: { id: acc.id }, data: { archivedAt: now } }),
          ...(acc.paymentBucketId
            ? [
                ctx.db.bucket.update({
                  where: { id: acc.paymentBucketId },
                  data: { archivedAt: now },
                }),
              ]
            : []),
        ]);
        return { id: input.id };
      }

      await ctx.db.account.update({
        where: { id: acc.id },
        data: { archivedAt: new Date() },
      });
      return { id: input.id };
    }),

  // Puesta a punto: el usuario ingresa el saldo REAL absoluto; la app calcula el
  // delta contra el saldo derivado y lo registra como un adjustment. Solo cuentas
  // reales. El delta cae en "Para asignar".
  // targetBalance es ≥ 0 a propósito: en V1 las cuentas reales no modelan
  // sobregiro (overdraft). Si más adelante hace falta, se relaja el validador.
  setBalance: protectedProcedure
    .input(z.object({ id: z.string().uuid(), targetBalance: nonNegativeMoneyString }))
    .mutation(async ({ ctx, input }) => {
      const acc = await ctx.db.account.findFirst({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
      });
      if (!acc) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      if (acc.type === "credit_card") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "El ajuste de saldo es solo para cuentas reales (no tarjetas).",
        });
      }
      const current = await accountBalanceFor(ctx.db, acc.id);
      const delta = money(input.targetBalance).minus(current);
      if (delta.isZero()) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "El saldo ya coincide con la realidad.",
        });
      }
      return createMovement(ctx.db, ctx.session.user.id, {
        type: "adjustment",
        accountId: acc.id,
        delta: delta.toString(),
      });
    }),

  getReconciliation: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const account = await ctx.db.account.findFirst({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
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

      const [computedBalance, lastAdjustment, lastReconciliation] = await Promise.all([
        accountBalanceFor(ctx.db, account.id),
        ctx.db.movement.findFirst({
          where: {
            userId: ctx.session.user.id,
            type: "adjustment",
            OR: [{ accountFromId: account.id }, { accountToId: account.id }],
          },
          orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
          select: {
            id: true,
            occurredAt: true,
            description: true,
            accountFromId: true,
            amountFrom: true,
            amountTo: true,
          },
        }),
        ctx.db.accountReconciliation.findFirst({
          where: { userId: ctx.session.user.id, accountId: account.id },
          orderBy: [{ observedAt: "desc" }, { createdAt: "desc" }],
        }),
      ]);

      return {
        accountId: account.id,
        currency: account.currency,
        computedBalance: computedBalance.toString(),
        lastAdjustment: lastAdjustment
          ? {
              id: lastAdjustment.id,
              occurredAt: lastAdjustment.occurredAt.toISOString(),
              description: lastAdjustment.description,
              delta: money(
                (lastAdjustment.accountFromId === account.id
                  ? lastAdjustment.amountFrom
                  : lastAdjustment.amountTo
                )?.toString() ?? "0",
              )
                .times(lastAdjustment.accountFromId === account.id ? -1 : 1)
                .toString(),
            }
          : null,
        latestBankSnapshot: lastReconciliation
          ? {
              id: lastReconciliation.id,
              observedBalance: lastReconciliation.observedBalance.toString(),
              computedBalance: lastReconciliation.computedBalance.toString(),
              difference: lastReconciliation.difference.toString(),
              status: lastReconciliation.status,
              observedAt: lastReconciliation.observedAt.toISOString(),
              notes: lastReconciliation.notes,
            }
          : null,
      };
    }),

  reconcile: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        observedBalance: nonNegativeMoneyString,
        observedAt: z.coerce.date().optional(),
        notes: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const account = await ctx.db.account.findFirst({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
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
      const computedBalance = await accountBalanceFor(ctx.db, account.id);
      const observedBalance = money(input.observedBalance);
      const difference = observedBalance.minus(computedBalance);
      return ctx.db.accountReconciliation.create({
        data: {
          userId: ctx.session.user.id,
          accountId: account.id,
          observedBalance: observedBalance.toString(),
          computedBalance: computedBalance.toString(),
          difference: difference.toString(),
          status: difference.isZero() ? "resolved" : "open",
          observedAt: input.observedAt ?? new Date(),
          resolvedAt: difference.isZero() ? new Date() : null,
          notes: input.notes,
        },
      });
    }),

  detail: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const account = await ctx.db.account.findFirst({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
      });
      if (!account) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      const [balance, movements] = await Promise.all([
        accountBalanceFor(ctx.db, account.id),
        ctx.db.movement.findMany({
          where: {
            OR: [{ accountFromId: account.id }, { accountToId: account.id }],
          },
          orderBy: { occurredAt: "desc" },
          select: {
            id: true,
            type: true,
            occurredAt: true,
            description: true,
            accountFromId: true,
            accountToId: true,
            amountFrom: true,
            amountTo: true,
            currencyFrom: true,
            currencyTo: true,
            accountFrom: { select: { name: true } },
            accountTo: { select: { name: true } },
            bucket: { select: { name: true } },
          },
        }),
      ]);
      return {
        id: account.id,
        name: account.name,
        type: account.type,
        currency: account.currency,
        balance: balance.toString(),
        movements: movements.map((m) => {
          const isTo = m.accountToId === account.id;
          const sign = isTo && m.type === "credit_payment" ? -1 : isTo ? 1 : -1;
          const rawAmount = isTo ? m.amountTo : m.amountFrom;
          const rawCurrency = isTo ? m.currencyTo : m.currencyFrom;
          if (rawAmount == null || rawCurrency == null) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: `Movimiento ${m.id} con pata de cuenta sin monto o moneda.`,
            });
          }
          return {
            id: m.id,
            type: m.type,
            occurredAt: m.occurredAt.toISOString(),
            description: m.description,
            amount: money(rawAmount.toString()).times(sign).toString(),
            currency: rawCurrency,
            counterpartAccountName: isTo
              ? (m.accountFrom?.name ?? null)
              : (m.accountTo?.name ?? null),
            counterpartBucketName: m.bucket?.name ?? null,
          };
        }),
      };
    }),
});
