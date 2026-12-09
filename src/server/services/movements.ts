import { previewRules } from "@/server/features/rules";
import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import { Prisma } from "@prisma/client";
import type { PrismaClient, Currency, Movement } from "@prisma/client";

type DbClient = PrismaClient | Prisma.TransactionClient;
type MovementMetadata = {
  source: string;
  recurrentRuleId?: string;
  reminderId?: string;
  // Internal only: an explicitly saved purchase reserve, not general category funds.
  installmentFunding?: { sourceCurrency: Currency; amount: string };
};

import { money, roundMoney } from "@/lib/money";
import { normalizeContactName } from "./contact-ledger";
import { bucketSlicesFor } from "./bucket-queries";
import { planSliceConsumption, RateRequiredError } from "./slices";
import type { ConsumptionPlan } from "./slices";
import { currentPeriodStartForUser } from "./buckets";
import { allocateExchange } from "./fx-allocation";
import type { FxSelection } from "@/lib/fx-allocation";

// Lógica de creación de movimientos con validación de invariantes (§2.5).
// Los 5 tipos simples son un INSERT único cada uno: como los balances son
// derivados, no hay múltiples writes que coordinar. Atomicidad gratis.

type CoreMovementInput =
  | {
      type: "income";
      accountToId: string;
      amountTo: string;
      occurredAt?: string;
      description?: string;
      clientMutationId?: string;
    }
  | {
      type: "expense";
      accountFromId: string;
      amountFrom: string;
      bucketId?: string;
      /** Mi parte (split), en la moneda del gasto. Default: el total. */
      bucketAmount?: string;
      /** Cotización ARS por USD si el gasto cruza moneda y la reserva no alcanza. */
      rate?: string;
      /** Etiqueta libre para un gasto compartido. */
      sharedWith?: string;
      occurredAt?: string;
      description?: string;
      clientMutationId?: string;
    }
  | {
      // El contacto pagó el total. No hay cuenta real del usuario involucrada:
      // el movimiento sólo audita el consumo de mi parte del bucket y la deuda.
      type: "contact_expense";
      contactId: string;
      bucketId: string;
      amount: string;
      bucketAmount: string;
      occurredAt?: string;
      description?: string;
      clientMutationId?: string;
    }
  | {
      type: "transfer";
      accountFromId: string;
      accountToId: string;
      amount: string;
      occurredAt?: string;
      description?: string;
      clientMutationId?: string;
    }
  | {
      type: "exchange";
      accountFromId: string;
      accountToId: string;
      amountFrom: string;
      amountTo: string;
      bucketConversions?: Array<{
        bucketFromId: string;
        bucketToId: string;
        amountFrom: string;
        amountTo: string;
      }>;
      allocationSelections?: FxSelection[];
      occurredAt?: string;
      description?: string;
      clientMutationId?: string;
    }
  | {
      type: "bucket_transfer";
      bucketFromId: string;
      bucketToId: string;
      amount: string;
      occurredAt?: string;
      description?: string;
      clientMutationId?: string;
    }
  | {
      type: "credit_expense";
      accountToId: string; // la tarjeta de crédito
      bucketId: string; // categoría del gasto (monthly|goal)
      amountTo: string;
      /** Mi parte (split), en la moneda de la tarjeta. Default: el total. */
      bucketAmount?: string;
      /** Cotización ARS por USD (flujo cross-moneda o fallback si no hay en el user). */
      rate?: string;
      /** Etiqueta libre para un gasto compartido. */
      sharedWith?: string;
      occurredAt?: string;
      description?: string;
      clientMutationId?: string;
    }
  | {
      type: "credit_payment";
      accountFromId: string; // cuenta real que paga
      accountToId: string; // la tarjeta de crédito
      amount: string;
      occurredAt?: string;
      description?: string;
      clientMutationId?: string;
    }
  | {
      type: "adjustment";
      accountId: string;
      delta: string; // firmado: + sube el saldo, − lo baja
      occurredAt?: string;
      description?: string;
      clientMutationId?: string;
    };

export type CreateMovementInput = CoreMovementInput & { ruleMode?: "bypass"; confirmedRuleId?: string; confirmedRuleVersion?: string; origin?: "web" | "mobile" | "notification" };

async function recordSharedExpenseContactEntry(
  db: DbClient,
  userId: string,
  input: { name: string; currency: Currency; amount: string; description?: string; sourceMovementId: string },
) {
  const name = input.name.trim().replace(/\s+/g, " ");
  const contact = await db.contact.upsert({
    where: { userId_normalizedName: { userId, normalizedName: normalizeContactName(name) } },
    create: { userId, name, normalizedName: normalizeContactName(name) },
    update: {},
  });
  await db.contactLedgerEntry.create({
    data: {
      userId,
      contactId: contact.id,
      currency: input.currency,
      amount: input.amount,
      description: input.description,
      sourceMovementId: input.sourceMovementId,
      kind: "expense_credit",
    },
  });
}

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

function planToSliceFields(
  plan: ConsumptionPlan,
  fxFallback: string | null = null,
): Pick<Prisma.MovementUncheckedCreateInput, "bucketDelta" | "bucketCoveredDelta" | "reserveDelta" | "reserveCurrency" | "fxRate"> {
  return {
    bucketDelta: money(plan.firmPart).isZero() ? null : money(plan.firmPart).neg().toString(),
    bucketCoveredDelta: money(plan.coveredFirmPart).isZero() ? "0" : money(plan.coveredFirmPart).neg().toString(),
    reserveDelta: money(plan.reservePart).isZero() ? null : money(plan.reservePart).neg().toString(),
    reserveCurrency: money(plan.reservePart).isZero() ? null : (plan.reserveCurrency as Currency | null),
    fxRate: plan.fxArsPerUsd ?? fxFallback,
  };
}

async function loadAccount(db: DbClient, userId: string, id: string) {
  const acc = await db.account.findFirst({
    where: { id, userId, archivedAt: null },
  });
  if (!acc) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
  }
  return acc;
}

async function loadBucket(db: DbClient, userId: string, id: string) {
  const buc = await db.bucket.findFirst({
    where: { id, userId, archivedAt: null },
  });
  if (!buc) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
  }
  return buc;
}

// El bucket reserve de pago de una tarjeta SOLO lo tocan credit_expense /
// credit_payment. Un movimiento manual (income/expense/bucket_transfer) sobre él
// rompería el invariante reserve ≈ deuda (R6-C).
async function assertNotPaymentBucket(
  db: DbClient,
  userId: string,
  bucketId: string,
) {
  const card = await db.account.findFirst({
    where: { userId, paymentBucketId: bucketId },
  });
  if (card) {
    badRequest(
      "Ese bucket es la reserva de pago de una tarjeta; se mueve con gastos/pagos de tarjeta.",
    );
  }
}

// Arma el `data` de un movimiento de ajuste de saldo. ÚNICA fuente de verdad del
// mapeo signo→pata: delta>0 entra por accountTo (+), delta<0 sale por accountFrom (−),
// monto siempre positivo.
//
// Exportada a propósito: la usan DOS callers — el `case "adjustment"` de
// createMovement (reconciliación) y la tx de fondeo inicial en account.create.
// PRECONDICIONES que el caller DEBE garantizar (este helper NO valida):
//   - `deltaSigned` ≠ 0 (un delta 0 caería en la pata negativa, que sería incorrecto).
//   - `account` es una cuenta real (no credit_card): ajustar deuda rompería R6-C.
// createMovement chequea ambas; account.create las cumple por construcción
// (initialBalance > 0 y el input solo admite bank/wallet/cash).
export function adjustmentMovementData(
  account: { id: string; userId: string; currency: Currency },
  deltaSigned: string,
  occurredAt: Date,
  description?: string,
): Prisma.MovementUncheckedCreateInput {
  const delta = money(deltaSigned);
  const amount = delta.abs().toString();
  const leg = delta.gt(0)
    ? { accountToId: account.id, amountTo: amount, currencyTo: account.currency }
    : { accountFromId: account.id, amountFrom: amount, currencyFrom: account.currency };
  return {
    userId: account.userId,
    type: "adjustment",
    occurredAt,
    description,
    ...leg,
  };
}

async function createMovementCore(
  db: DbClient,
  userId: string,
  input: CreateMovementInput,
  metadata?: MovementMetadata,
): Promise<Movement> {
  if (
    (input.type === "contact_expense" ||
      (input.type === "exchange" && (input.bucketConversions?.length ?? 0) > 0)) &&
    typeof (db as PrismaClient).$transaction === "function"
  ) {
    // These operations write multiple audit rows and must commit or roll back atomically.
    return (db as PrismaClient).$transaction((tx) => createMovementCore(tx, userId, input, metadata));
  }

  if (input.clientMutationId) {
    const existing = await db.movement.findFirst({
      where: { userId, clientMutationId: input.clientMutationId },
    });
    if (existing) return existing;
  }

  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
  const base = {
    userId,
    occurredAt,
    description: input.description,
    clientMutationId: input.clientMutationId,
    source: metadata?.source,
    recurrentRuleId: metadata?.recurrentRuleId,
    reminderId: metadata?.reminderId,
  };

  switch (input.type) {
    case "income": {
      // El ingreso entra a la cuenta y sube "Para asignar"; no se asigna a un bucket.
      const acc = await loadAccount(db, userId, input.accountToId);
      return db.movement.create({
        data: {
          ...base,
          type: "income",
          accountToId: acc.id,
          amountTo: input.amountTo,
          currencyTo: acc.currency,
        },
      });
    }

    case "expense": {
      const acc = await loadAccount(db, userId, input.accountFromId);
      const total = money(input.amountFrom);
      if (input.sharedWith !== undefined && !input.bucketId) {
        badRequest("Un gasto compartido necesita un bucket para registrar tu parte.");
      }
      if (input.sharedWith !== undefined && input.bucketAmount === undefined) {
        badRequest("Un gasto compartido necesita indicar tu parte.");
      }
      let bucketFields: Partial<Prisma.MovementUncheckedCreateInput> = {};
      let sharedFields: Partial<Prisma.MovementUncheckedCreateInput> = {};
      if (input.bucketId) {
        const bucket = await loadBucket(db, userId, input.bucketId);
        await assertNotPaymentBucket(db, userId, bucket.id);
        const myShare = money(input.bucketAmount ?? input.amountFrom);
        if (myShare.isNegative() && !myShare.isZero()) badRequest("Mi parte no puede ser negativa.");
        if (myShare.gt(total)) {
          badRequest("Mi parte no puede superar el total del gasto.");
        }
        if (input.sharedWith !== undefined && myShare.gte(total)) {
          badRequest("Un gasto compartido debe tener un importe a recuperar mayor a cero.");
        }
        // Cotización: la del input (gasto cross) o la de referencia del usuario (flujo directo).
        // Solo carga el user si input.rate no vino (lazy load, igual que credit_expense).
        const arsPerUsd =
          input.rate ??
          (await db.user.findUnique({ where: { id: userId }, select: { fxRateUsdArs: true } }))?.fxRateUsdArs?.toString() ??
          null;
        const slices = await bucketSlicesFor(db, bucket.id);
        let plan;
        try {
          plan = planSliceConsumption({
            bucketCurrency: bucket.currency,
            spendCurrency: acc.currency,
            amount: myShare.toString(),
            slices,
            arsPerUsd,
            allowForeignReserveForSameCurrency: false,
          });
        } catch (e) {
          if (e instanceof RateRequiredError) {
            badRequest("Gasto en otra moneda: necesita una cotización (pesos por dólar).");
          }
          throw e;
        }
        bucketFields = {
          bucketId: bucket.id,
          ...planToSliceFields(plan),
        };
        if (input.sharedWith !== undefined) {
          const toRecover = total.minus(myShare).toString();
          sharedFields = {
            sharedWith: input.sharedWith.trim(),
            aRecuperar: toRecover,
            recoveries: {
              create: {
                userId,
                amount: toRecover,
                currency: acc.currency,
                status: "open",
              },
            },
          };
        }
      }
      const movement = await db.movement.create({
        data: {
          ...base,
          type: "expense",
          accountFromId: acc.id,
          amountFrom: input.amountFrom,
          currencyFrom: acc.currency,
          ...bucketFields,
          ...sharedFields,
        },
      });
      if (input.sharedWith !== undefined) {
        await recordSharedExpenseContactEntry(db, userId, {
          name: input.sharedWith,
          currency: acc.currency,
          amount: total.minus(money(input.bucketAmount!)).toString(),
          description: input.description,
          sourceMovementId: movement.id,
        });
      }
      return movement;
    }

    case "contact_expense": {
      const contact = await db.contact.findFirst({ where: { id: input.contactId, userId, archivedAt: null } });
      if (!contact) throw new TRPCError({ code: "NOT_FOUND", message: "Contacto no encontrado." });
      const bucket = await loadBucket(db, userId, input.bucketId);
      await assertNotPaymentBucket(db, userId, bucket.id);
      const total = money(input.amount);
      const myShare = money(input.bucketAmount);
      if (myShare.gt(total)) badRequest("Mi parte no puede superar el total del gasto.");

      const plan = planSliceConsumption({
        bucketCurrency: bucket.currency,
        spendCurrency: bucket.currency,
        amount: myShare.toString(),
        slices: await bucketSlicesFor(db, bucket.id),
        arsPerUsd: null,
        allowForeignReserveForSameCurrency: false,
      });
      const movement = await db.movement.create({
        data: {
          ...base,
          type: "contact_expense",
          bucketId: bucket.id,
          ...planToSliceFields(plan),
        },
      });
      await db.contactLedgerEntry.create({
        data: {
          userId,
          contactId: contact.id,
          currency: bucket.currency,
          amount: myShare.neg().toString(),
          description: input.description,
          kind: "expense_debt", sourceMovementId: movement.id,
        },
      });
      return movement;
    }

    case "transfer": {
      if (input.accountFromId === input.accountToId) {
        badRequest("Origen y destino no pueden ser la misma cuenta.");
      }
      const from = await loadAccount(db, userId, input.accountFromId);
      const to = await loadAccount(db, userId, input.accountToId);
      if (from.currency !== to.currency) {
        badRequest("Una transferencia es entre cuentas de la misma moneda; usá exchange.");
      }
      return db.movement.create({
        data: {
          ...base,
          type: "transfer",
          accountFromId: from.id,
          accountToId: to.id,
          amountFrom: input.amount,
          amountTo: input.amount,
          currencyFrom: from.currency,
          currencyTo: to.currency,
        },
      });
    }

    case "exchange": {
      if (input.accountFromId === input.accountToId) {
        badRequest("Origen y destino no pueden ser la misma cuenta.");
      }
      const from = await loadAccount(db, userId, input.accountFromId);
      const to = await loadAccount(db, userId, input.accountToId);
      if (from.currency === to.currency) {
        badRequest("Un exchange es entre monedas distintas; usá transfer.");
      }
      const fxRate = money(input.amountTo)
        .div(money(input.amountFrom))
        .toDecimalPlaces(8, Decimal.ROUND_HALF_EVEN)
        .toString();
      const conversions = input.bucketConversions ?? [];
      if (input.allocationSelections?.length && conversions.length) badRequest("Usá una sola selección de asignaciones por cambio.");
      if (input.allocationSelections?.length && !input.clientMutationId) badRequest("La conversión necesita una clave de reintento.");
      const seenFrom = new Set<string>();
      const seenTo = new Set<string>();
      let totalFrom = money("0");
      let totalTo = money("0");
      const verifiedConversions: Array<{
        bucketFromId: string;
        bucketToId: string;
        amountFrom: string;
        amountTo: string;
      }> = [];
      for (const conversion of conversions) {
        if (conversion.bucketFromId === conversion.bucketToId ||
            seenFrom.has(conversion.bucketFromId) || seenTo.has(conversion.bucketToId)) {
          badRequest("Cada sobre puede participar una sola vez en el cambio.");
        }
        seenFrom.add(conversion.bucketFromId);
        seenTo.add(conversion.bucketToId);
        const bucketFrom = await loadBucket(db, userId, conversion.bucketFromId);
        const bucketTo = await loadBucket(db, userId, conversion.bucketToId);
        if (bucketFrom.currency !== from.currency || bucketTo.currency !== to.currency) {
          badRequest("Los sobres deben coincidir con las monedas de origen y destino.");
        }
        if (bucketFrom.name.trim().normalize("NFKC").toLocaleLowerCase("es-AR") !==
            bucketTo.name.trim().normalize("NFKC").toLocaleLowerCase("es-AR")) {
          badRequest("Solo se pueden convertir sobres con el mismo nombre.");
        }
        await assertNotPaymentBucket(db, userId, bucketFrom.id);
        await assertNotPaymentBucket(db, userId, bucketTo.id);
        const slices = await bucketSlicesFor(db, bucketFrom.id);
        const amountFrom = money(conversion.amountFrom);
        const amountTo = money(conversion.amountTo);
        if (amountFrom.gt(slices.firm)) {
          badRequest(`El sobre ${bucketFrom.name} no tiene saldo firme suficiente para convertir.`);
        }
        if (!amountTo.eq(roundMoney(amountFrom.times(input.amountTo).div(input.amountFrom)))) {
          badRequest(`El monto convertido del sobre ${bucketFrom.name} no coincide con la cotización.`);
        }
        totalFrom = totalFrom.plus(amountFrom);
        totalTo = totalTo.plus(amountTo);
        verifiedConversions.push({ bucketFromId: bucketFrom.id, bucketToId: bucketTo.id,
          amountFrom: amountFrom.toString(), amountTo: amountTo.toString() });
      }
      if (totalFrom.gt(money(input.amountFrom)) || totalTo.gt(money(input.amountTo))) {
        badRequest("La asignación a sobres no puede superar los montos del cambio.");
      }
      if (verifiedConversions.length === 0) {
        const exchange = await db.movement.create({
          data: {
            ...base,
            type: "exchange",
            accountFromId: from.id,
            accountToId: to.id,
            amountFrom: input.amountFrom,
            amountTo: input.amountTo,
            currencyFrom: from.currency,
            currencyTo: to.currency,
            fxRate,
          },
        });
        if (input.allocationSelections?.length) await allocateExchange(db, userId, { exchangeId: exchange.id, requestId: input.clientMutationId!, selections: input.allocationSelections });
        return exchange;
      }
      const writeExchangeAndConversions = async (tx: DbClient) => {
        const exchange = await tx.movement.create({
          data: {
            ...base,
            type: "exchange",
            accountFromId: from.id,
            accountToId: to.id,
            amountFrom: input.amountFrom,
            amountTo: input.amountTo,
            currencyFrom: from.currency,
            currencyTo: to.currency,
            fxRate,
          },
        });
        for (const conversion of verifiedConversions) {
          await tx.movement.create({
            data: {
              ...base,
              parentMovementId: exchange.id,
              clientMutationId: undefined,
              type: "bucket_exchange",
              bucketFromId: conversion.bucketFromId,
              bucketToId: conversion.bucketToId,
              amountFrom: conversion.amountFrom,
              amountTo: conversion.amountTo,
              currencyFrom: from.currency,
              currencyTo: to.currency,
              fxRate,
            },
          });
        }
        return exchange;
      };
      if (typeof (db as PrismaClient).$transaction === "function") {
        return (db as PrismaClient).$transaction((tx) => writeExchangeAndConversions(tx));
      }
      return writeExchangeAndConversions(db);
    }

    case "bucket_transfer": {
      if (input.bucketFromId === input.bucketToId) {
        badRequest("Origen y destino no pueden ser el mismo bucket.");
      }
      const from = await loadBucket(db, userId, input.bucketFromId);
      const to = await loadBucket(db, userId, input.bucketToId);
      if (from.currency !== to.currency) {
        badRequest("Un bucket_transfer es entre buckets de la misma moneda.");
      }
      await assertNotPaymentBucket(db, userId, from.id);
      await assertNotPaymentBucket(db, userId, to.id);
      return db.movement.create({
        data: {
          ...base,
          type: "bucket_transfer",
          bucketFromId: from.id,
          bucketToId: to.id,
          bucketDelta: money(input.amount).toString(),
        },
      });
    }

    case "credit_expense": {
      // Gasto con tarjeta: deuda +total (moneda tarjeta); la categoría entrega
      // slices por MI PARTE (regla de consumo) y el bucket de pago recibe esos
      // mismos slices + la diferencia del split como firme (regla de oro, spec §3).
      const card = await loadAccount(db, userId, input.accountToId);
      if (card.type !== "credit_card") {
        badRequest("La cuenta destino debe ser una tarjeta de crédito.");
      }
      if (!card.paymentBucketId) {
        badRequest("La tarjeta no tiene bucket de pago vinculado.");
      }
      const category = await loadBucket(db, userId, input.bucketId);
      await assertNotPaymentBucket(db, userId, category.id);

      const myShare = money(input.bucketAmount ?? input.amountTo);
      if (input.sharedWith !== undefined && input.bucketAmount === undefined) {
        badRequest("Un gasto compartido necesita indicar tu parte.");
      }
      if (myShare.isNegative() && !myShare.isZero()) badRequest("Mi parte no puede ser negativa.");
      if (myShare.gt(money(input.amountTo))) {
        badRequest("Mi parte no puede superar el total del gasto.");
      }
      if (input.sharedWith !== undefined && myShare.gte(money(input.amountTo))) {
        badRequest("Un gasto compartido debe tener un importe a recuperar mayor a cero.");
      }

      // Cotización: la del input (gasto cross) o la de referencia del usuario (flujo 2).
      // Solo carga el user si input.rate no vino (lazy load).
      const arsPerUsd =
        input.rate ??
        (await db.user.findUnique({ where: { id: userId }, select: { fxRateUsdArs: true } }))?.fxRateUsdArs?.toString() ??
        null;

      const earmark = metadata?.installmentFunding;
      if (earmark && earmark.sourceCurrency !== card.currency && !money(arsPerUsd ?? "0").gt(0))
        badRequest("Usá una cotización positiva para aplicar la reserva de la cuota.");
      const slices = earmark ? {
        firm: earmark.sourceCurrency === category.currency ? money(earmark.amount) : money(0),
        reserves: earmark.sourceCurrency !== category.currency ? { [earmark.sourceCurrency]: money(earmark.amount) } : {},
      } : await bucketSlicesFor(db, category.id);
      let plan;
      try {
        plan = planSliceConsumption({
          bucketCurrency: category.currency,
          spendCurrency: card.currency,
          amount: myShare.toString(),
          slices,
          arsPerUsd,
        });
      } catch (e) {
        if (e instanceof RateRequiredError) {
          badRequest("Gasto en otra moneda: necesita una cotización (pesos por dólar).");
        }
        throw e;
      }

      if (earmark) {
        const amount = earmark.sourceCurrency === category.currency ? plan.coveredFirmPart : plan.reservePart;
        if (money(amount).gt(earmark.amount)) throw new Error("Installment funding exceeded its native reserve.");
        if (money(amount).gt(0)) {
          // Move the consumed part from the purchase to the category and let the
          // ordinary credit movement transfer the same coverage into Pago tarjeta.
          // The planned hold ends when the installment is confirmed in this transaction.
          const periodStart = await currentPeriodStartForUser(db, userId, occurredAt);
          const sourceCurrency = earmark.sourceCurrency;
          await db.bucketPeriod.upsert({
            where: { bucketId_periodStart_sourceCurrency: { bucketId: category.id, periodStart, sourceCurrency } },
            create: { bucketId: category.id, periodStart, sourceCurrency, allocated: amount,
              indicativeRate: sourceCurrency === category.currency ? null : arsPerUsd },
            update: { allocated: { increment: amount } },
          });
        }
      }
      const movement = await db.movement.create({
        data: {
          ...base,
          type: "credit_expense",
          accountToId: card.id,
          amountTo: input.amountTo,
          currencyTo: card.currency,
          bucketId: category.id,
          bucketToId: card.paymentBucketId,
          ...planToSliceFields(plan, arsPerUsd),
          ...(input.sharedWith !== undefined
            ? {
                sharedWith: input.sharedWith.trim(),
                aRecuperar: money(input.amountTo).minus(myShare).toString(),
                recoveries: {
                  create: {
                    userId,
                    amount: money(input.amountTo).minus(myShare).toString(),
                    currency: card.currency,
                    status: "open",
                  },
                },
              }
            : {}),
        },
      });
      if (input.sharedWith !== undefined) {
        await recordSharedExpenseContactEntry(db, userId, {
          name: input.sharedWith,
          currency: card.currency,
          amount: money(input.amountTo).minus(myShare).toString(),
          description: input.description,
          sourceMovementId: movement.id,
        });
      }
      return movement;
    }

    case "credit_payment": {
      // Pago del resumen: UN insert (real -, deuda -, reserve -). El reserve
      // (bucketFromId) es el de la tarjeta. Un pago real sin cobertura deja firme negativo.
      if (input.accountFromId === input.accountToId) {
        badRequest("Origen y destino no pueden ser la misma cuenta.");
      }
      const real = await loadAccount(db, userId, input.accountFromId);
      if (!["bank", "wallet", "cash"].includes(real.type)) {
        badRequest("El pago sale de una cuenta real (bank/wallet/cash).");
      }
      const card = await loadAccount(db, userId, input.accountToId);
      if (card.type !== "credit_card") {
        badRequest("La cuenta a pagar debe ser una tarjeta de crédito.");
      }
      if (!card.paymentBucketId) {
        badRequest("La tarjeta no tiene bucket de pago vinculado.");
      }
      if (real.currency !== card.currency) {
        badRequest("Pago en otra moneda: se modela como exchange + pago, no como credit_payment directo.");
      }
      return db.movement.create({
        data: {
          ...base,
          type: "credit_payment",
          accountFromId: real.id,
          accountToId: card.id,
          amountFrom: input.amount,
          amountTo: input.amount,
          currencyFrom: real.currency,
          currencyTo: card.currency,
          bucketFromId: card.paymentBucketId,
        },
      });
    }

    case "adjustment": {
      // Solo cuentas reales: una tarjeta no "tiene plata", tiene deuda espejada
      // por su bucket reserve (R6-C). Reconciliar deuda es otro flujo.
      const acc = await loadAccount(db, userId, input.accountId);
      if (acc.type === "credit_card") {
        badRequest("El ajuste de saldo es solo para cuentas reales (no tarjetas).");
      }
      if (money(input.delta).isZero()) {
        badRequest("El ajuste no puede ser cero.");
      }
      return db.movement.create({
        data: adjustmentMovementData(acc, input.delta, occurredAt, input.description),
      });
    }
  }
}


export async function createMovement(db: DbClient, userId: string, input: CreateMovementInput, metadata?: MovementMetadata): Promise<Movement> {
  if (typeof (db as PrismaClient).$transaction === "function") return (db as PrismaClient).$transaction((tx) => createMovement(tx, userId, input, metadata));
  await db.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
  if (input.clientMutationId) {
    const existing = await db.movement.findFirst({ where: { userId, clientMutationId: input.clientMutationId } });
    if (existing) {
      if (input.type === "credit_payment" && (existing.source === "card_payment" || existing.type !== input.type || existing.accountFromId !== input.accountFromId || existing.accountToId !== input.accountToId || !money(existing.amountFrom?.toString() ?? "0").eq(input.amount) || (input.occurredAt && existing.occurredAt.toISOString() !== new Date(input.occurredAt).toISOString()) || (existing.description ?? undefined) !== input.description)) {
        throw new TRPCError({ code: "CONFLICT", message: "La clave de reintento corresponde a otro pago." });
      }
      if (input.type === "exchange" && input.allocationSelections) {
        const receipt = await db.fxAllocation.findUnique({ where: { userId_requestId: { userId, requestId: input.clientMutationId } } });
        const signature = JSON.stringify({ exchangeId: existing.id, selections: input.allocationSelections });
        if (existing.type !== "exchange" || existing.accountFromId !== input.accountFromId || existing.accountToId !== input.accountToId || !money(existing.amountFrom?.toString() ?? "0").eq(input.amountFrom) || !money(existing.amountTo?.toString() ?? "0").eq(input.amountTo) || (input.allocationSelections.length ? receipt?.signature !== signature : receipt != null)) {
          throw new TRPCError({ code: "CONFLICT", message: "La clave de reintento pertenece a otro cambio o selección." });
        }
      }
      return existing;
    }
  }
  const source = metadata?.source ?? input.origin ?? "web";
  const decision = await previewRules(db, userId, input, source);
  const bypass = input.ruleMode === "bypass";
  if (!bypass && input.confirmedRuleId && (input.confirmedRuleId !== decision.chosen?.id || input.confirmedRuleVersion !== decision.chosen?.version)) throw new TRPCError({ code: "CONFLICT", message: "La regla cambió. Revisá la propuesta nuevamente." });
  if (!bypass && decision.chosen && decision.chosen.mode !== "auto" && input.confirmedRuleId !== decision.chosen.id) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Regla pendiente de revisión: ${decision.explanation}` });
  }
  const effective = decision.chosen && !bypass ? decision.proposedInput : input;
  const movement = await createMovementCore(db, userId, effective, { ...metadata, source });
  if (decision.chosen) await db.movementRuleAudit.create({ data: { userId, movementId: movement.id, ruleId: decision.chosen.id,
    reason: bypass ? "Regla omitida por confirmación del usuario" : decision.explanation,
    before: JSON.parse(JSON.stringify(input)), after: JSON.parse(JSON.stringify(effective)) } });
  return movement;
}
