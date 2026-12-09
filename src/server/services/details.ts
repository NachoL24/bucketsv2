import { NONCASH_RECONCILIATION } from "@/lib/noncash-reconciliation";
import { applyBudgetMonthCloseOffsets, readBudgetMonthCloseOffsets } from "./budget-month-close-balances";
import type { Currency, Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { money } from "@/lib/money";
import { accountBalanceFor } from "./bucket-queries";
import { bucketHistory } from "./bucket-history";
import {
  bucketAvailableFromSlices,
  bucketSliceEffects,
  combineSlices,
  toLeg,
} from "./balances";

type DbClient = PrismaClient | Prisma.TransactionClient;

export async function accountDetailForUser(db: DbClient, userId: string, id: string) {
  const account = await db.account.findFirst({
    where: { id, userId, archivedAt: null },
  });
  if (!account) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
  }
  const [balance, movements] = await Promise.all([
    accountBalanceFor(db, account.id, userId),
    db.movement.findMany({
      where: {
        userId,
        OR: [{ accountFromId: account.id }, { accountToId: account.id }],
      },
      orderBy: { occurredAt: "desc" },
      select: {
        id: true,
        type: true,
        source: true,
        occurredAt: true,
        description: true,
        accountFromId: true,
        accountToId: true,
        amountFrom: true,
        amountTo: true,
        currencyFrom: true,
        currencyTo: true,
        accountFrom: { select: { name: true, userId: true } },
        accountTo: { select: { name: true, userId: true } },
        bucket: { select: { name: true, userId: true } },
      },
    }),
  ]);

  return {
    id: account.id,
    name: account.name,
    type: account.type,
    currency: account.currency,
    balance: balance.toString(),
    movements: movements.map((movement) => {
      const isTo = movement.accountToId === account.id;
      const sign = isTo && movement.type === "credit_payment" ? -1 : isTo ? 1 : -1;
      const rawAmount = isTo ? movement.amountTo : movement.amountFrom;
      const rawCurrency = isTo ? movement.currencyTo : movement.currencyFrom;
      if (rawAmount == null || rawCurrency == null) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `Movimiento ${movement.id} con pata de cuenta sin monto o moneda.`,
        });
      }
      return {
        id: movement.id,
        type: movement.type,
        occurredAt: movement.occurredAt.toISOString(),
        description: movement.description,
        amount: money(rawAmount.toString()).times(sign).toString(),
        currency: rawCurrency,
        counterpartAccountName: isTo
          ? (movement.accountFrom?.userId === userId ? movement.accountFrom.name : null)
          : (movement.accountTo?.userId === userId ? movement.accountTo.name : null),
        counterpartBucketName: movement.bucket?.userId === userId ? movement.bucket.name : null,
      };
    }),
  };
}

export async function accountReconciliationForUser(db: DbClient, userId: string, id: string) {
  const account = await db.account.findFirst({
    where: { id, userId, archivedAt: null },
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
    accountBalanceFor(db, account.id, userId),
    db.movement.findFirst({
      where: {
        userId,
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
    db.accountReconciliation.findFirst({
      where: { userId, accountId: account.id },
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
              : lastAdjustment.amountTo)?.toString() ?? "0",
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
}

export async function bucketDetailForUser(db: DbClient, userId: string, id: string) {
  const bucket = await db.bucket.findFirst({ where: { id, userId } });
  if (!bucket) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
  }
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { fxRateUsdArs: true, timezone: true },
  });
  const fxRef = user.fxRateUsdArs?.toString() ?? null;
  const [periods, movements, card, offsets] = await Promise.all([
    db.bucketPeriod.findMany({
      where: { bucketId: bucket.id, bucket: { is: { userId } } },
      select: { periodStart: true, allocated: true, sourceCurrency: true, indicativeRate: true },
    }),
    db.movement.findMany({
      where: {
        userId,
        OR: [{ bucketId: bucket.id }, { bucketFromId: bucket.id }, { bucketToId: bucket.id }],
      },
      orderBy: { occurredAt: "desc" },
      select: {
        id: true,
        description: true,
        type: true,
        source: true,
        notes: true,
        accountFromId: true,
        accountToId: true,
        amountFrom: true,
        amountTo: true,
        currencyTo: true,
        bucketId: true,
        currencyFrom: true,
        bucketFromId: true,
        bucketToId: true,
        bucketDelta: true,
        bucketCoveredDelta: true,
        reserveDelta: true,
        reserveCurrency: true,
        fxRate: true,
        occurredAt: true,
        bucket: { select: { currency: true, userId: true } },
        accountFrom: { select: { name: true, userId: true } },
        accountTo: { select: { name: true, userId: true } },
        bucketFrom: { select: { name: true, userId: true } },
        bucketTo: { select: { name: true, userId: true } },
      },
    }),
    db.account.findFirst({
      where: { userId, paymentBucketId: bucket.id },
      select: { id: true },
    }),
    readBudgetMonthCloseOffsets(db, userId),
  ]);
  const debt = card ? (await accountBalanceFor(db, card.id, userId)).toString() : null;
  const mappedPeriods = periods.map((period) => ({
    periodStart: period.periodStart.toISOString().slice(0, 10),
    allocated: period.allocated.toString(),
    sourceCurrency: period.sourceCurrency,
    indicativeRate: period.indicativeRate?.toString() ?? null,
  }));
  const openingOffsets = card ? [] : offsets.get(bucket.id) ?? [];
  const effects = applyBudgetMonthCloseOffsets(
    bucketSliceEffects(movements.map(toLeg), bucket.id, bucket.currency), bucket.currency,
    openingOffsets,
  );
  const { firm, reserves } = combineSlices(bucket.currency, mappedPeriods, effects);
  const available = bucketAvailableFromSlices(bucket.currency, mappedPeriods, effects, fxRef);
  const history = bucketHistory(
    mappedPeriods,
    movements.map((movement) => ({
      type: movement.type,
      source: movement.source,
      bucketId: movement.bucketId,
      bucketFromId: movement.bucketFromId,
      bucketToId: movement.bucketToId,
      amountFrom: movement.amountFrom?.toString() ?? null,
      amountTo: movement.amountTo?.toString() ?? null,
      occurredAt: movement.occurredAt.toISOString(),
      bucketDelta: movement.bucketDelta?.toString() ?? null,
      bucketCoveredDelta: movement.bucketCoveredDelta?.toString() ?? null,
      reserveDelta: movement.reserveDelta?.toString() ?? null,
      reserveCurrency: movement.reserveCurrency,
      currencyFrom: movement.currencyFrom,
      currencyTo: movement.currencyTo,
      fxRate: movement.fxRate?.toString() ?? null,
    })),
    bucket.id,
    bucket.currency,
    new Set(openingOffsets.filter(row => row.kind === "month_close").map(row => row.openingMonth)),
    user.timezone,
    openingOffsets.filter(row => row.kind === "restart"),
  );
  const funding: Array<{ sourceCurrency: Currency; amount: string }> = [];
  if (firm.gt(0)) funding.push({ sourceCurrency: bucket.currency, amount: firm.toString() });
  for (const [currency, amount] of Object.entries(reserves)) {
    if (amount.gt(0)) funding.push({ sourceCurrency: currency as Currency, amount: amount.toString() });
  }

  return {
    id: bucket.id,
    name: bucket.name,
    currency: bucket.currency,
    monthlyTarget: bucket.monthlyTarget?.toString() ?? null,
    goalTarget: bucket.goalTarget?.toString() ?? null,
    goalDeadline: bucket.goalDeadline?.toISOString().slice(0, 10) ?? null,
    available: available.toString(),
    isPaymentBucket: card !== null,
    funding,
    history,
    firm: firm.toString(),
    slices: Object.entries(reserves)
      .filter(([, amount]) => !amount.isZero())
      .map(([currency, amount]) => ({ currency, amount: amount.toString() })),
    debt,
    noncashReconciliations: movements.flatMap(row => {
      if (row.source !== NONCASH_RECONCILIATION || !row.notes) return [];
      const { input, amounts, month } = JSON.parse(row.notes);
      return [{ id: row.id, month, input, amounts }];
    }),
    fxRateUsdArs: fxRef,
    movements: movements.map((movement) => {
      let firmDelta: string | null = null;
      let reserveDelta = movement.reserveDelta?.toString() ?? null;
      let reserveCurrency: Currency | null = movement.reserveCurrency;
      if (movement.type === "bucket_exchange") {
        const effects = bucketSliceEffects([toLeg({ ...movement, bucket: { currency: bucket.currency } })], bucket.id, bucket.currency);
        firmDelta = effects.firm.isZero() ? null : effects.firm.toString();
        const reserve = Object.entries(effects.reserves).find(([, amount]) => !amount.isZero());
        reserveDelta = reserve?.[1].toString() ?? null;
        reserveCurrency = (reserve?.[0] as Currency | undefined) ?? null;
      } else if (movement.source !== NONCASH_RECONCILIATION && movement.bucketDelta !== null) {
        const raw = money(movement.bucketDelta.toString());
        firmDelta = raw.isZero() && reserveDelta !== null ? null : movement.type === "bucket_transfer"
          ? (movement.bucketToId === bucket.id ? raw : raw.neg()).toString()
          : raw.toString();
      }
      return {
        id: movement.id,
        type: movement.type,
        occurredAt: movement.occurredAt.toISOString(),
        description: movement.description,
        firmDelta,
        reserveDelta,
        reserveCurrency,
        counterpartAccountName:
          (movement.accountFrom?.userId === userId ? movement.accountFrom.name : null) ??
          (movement.accountTo?.userId === userId ? movement.accountTo.name : null),
        counterpartBucketName: movement.bucketToId === bucket.id
          ? (movement.bucketFrom?.userId === userId ? movement.bucketFrom.name : null)
          : (movement.bucketTo?.userId === userId ? movement.bucketTo.name : null),
      };
    }),
  };
}
