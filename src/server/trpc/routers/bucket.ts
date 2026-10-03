import Decimal from "decimal.js";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { Currency } from "@prisma/client";

import { money } from "@/lib/money";
import { positiveMoneyString } from "@/lib/validators";
import { currentPeriodStart } from "@/server/services/buckets";
import { bucketHistory } from "@/server/services/bucket-history";
import { bucketSliceEffects, bucketAvailableFromSlices, combineSlices, toLeg } from "@/server/services/balances";
import { accountBalanceFor, bucketSlicesFor } from "@/server/services/bucket-queries";
import { convertReservation } from "@/server/services/reservations";
import { convertPaymentSlice, paymentReleaseForeignSlice, paymentWithdrawExcess, paymentCover } from "@/server/services/payment-bucket";
import { protectedProcedure, router } from "../trpc";

const currency = z.enum(["ARS", "USD"]);

// Atributos opcionales de un bucket: metas (solo nudge/progreso) + presentación.
const meta = {
  monthlyTarget: positiveMoneyString.optional(),
  goalTarget: positiveMoneyString.optional(),
  goalDeadline: z.string().date().optional(),
  icon: z.string().optional(),
  color: z.string().optional(),
};

export const bucketRouter = router({
  create: protectedProcedure
    .input(z.object({ name: z.string().min(1), currency, ...meta }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.bucket.create({
        data: {
          userId: ctx.session.user.id,
          name: input.name,
          currency: input.currency,
          monthlyTarget: input.monthlyTarget,
          goalTarget: input.goalTarget,
          goalDeadline: input.goalDeadline ? new Date(input.goalDeadline) : null,
          icon: input.icon,
          color: input.color,
        },
      });
    }),

  update: protectedProcedure
    .input(z.object({ id: z.string().uuid(), name: z.string().min(1).optional(), ...meta }))
    .mutation(async ({ ctx, input }) => {
      const res = await ctx.db.bucket.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: {
          name: input.name,
          monthlyTarget: input.monthlyTarget,
          goalTarget: input.goalTarget,
          goalDeadline: input.goalDeadline ? new Date(input.goalDeadline) : undefined,
          icon: input.icon,
          color: input.color,
        },
      });
      if (res.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return ctx.db.bucket.findUniqueOrThrow({ where: { id: input.id } });
    }),

  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.bucket.findMany({
      where: { userId: ctx.session.user.id, archivedAt: null },
      orderBy: { createdAt: "asc" },
    });
  }),

  // Fondear: suma al allocated del mes actual (upsert del período). NO es un movimiento.
  // Si sourceCurrency difiere de la moneda del sobre, es una reserva estimada y requiere
  // indicativeRate (cotización: unidades del sobre por unidad de origen).
  fund: protectedProcedure
    .input(z.object({
      bucketId: z.string().uuid(),
      amount: positiveMoneyString,
      sourceCurrency: currency.optional(),
      indicativeRate: positiveMoneyString.optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const bucket = await ctx.db.bucket.findFirst({
        where: { id: input.bucketId, userId: ctx.session.user.id, archivedAt: null },
      });
      if (!bucket) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      const paymentCard = await ctx.db.account.findFirst({
        where: { userId: ctx.session.user.id, paymentBucketId: bucket.id },
      });
      if (paymentCard) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Ese bucket es la reserva de pago de una tarjeta; se maneja con gastos/pagos de tarjeta.",
        });
      }
      const sourceCurrency = input.sourceCurrency ?? bucket.currency;
      const isReservation = sourceCurrency !== bucket.currency;
      if (isReservation && !input.indicativeRate) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Reservar desde otra moneda necesita una cotización." });
      }
      const indicativeRate = isReservation ? input.indicativeRate! : null;
      const periodStart = currentPeriodStart();
      const existing = await ctx.db.bucketPeriod.findUnique({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency } },
      });
      const next = money(existing?.allocated.toString() ?? "0").plus(money(input.amount)).toString();
      await ctx.db.bucketPeriod.upsert({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency } },
        create: { bucketId: bucket.id, periodStart, allocated: input.amount, sourceCurrency, indicativeRate },
        update: { allocated: next, indicativeRate },
      });
      return { id: bucket.id };
    }),

  // Reasignar presupuesto entre buckets: ajusta el allocated del mes de ambos
  // (origen −, destino +). No cambia "Para asignar". Acción de presupuesto, no movimiento.
  reassign: protectedProcedure
    .input(z.object({ fromId: z.string().uuid(), toId: z.string().uuid(), amount: positiveMoneyString }))
    .mutation(async ({ ctx, input }) => {
      if (input.fromId === input.toId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Origen y destino no pueden ser el mismo bucket." });
      }
      const [from, to] = await Promise.all([
        ctx.db.bucket.findFirst({ where: { id: input.fromId, userId: ctx.session.user.id, archivedAt: null } }),
        ctx.db.bucket.findFirst({ where: { id: input.toId, userId: ctx.session.user.id, archivedAt: null } }),
      ]);
      if (!from || !to) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      if (from.currency !== to.currency) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Reasignar es entre buckets de la misma moneda." });
      }
      const periodStart = currentPeriodStart();
      const amt = money(input.amount);
      await ctx.db.$transaction(async (tx) => {
        for (const [bucketId, signed, sourceCurrency] of [
          [from.id, amt.neg(), from.currency],
          [to.id, amt, to.currency],
        ] as const) {
          const existing = await tx.bucketPeriod.findUnique({
            where: { bucketId_periodStart_sourceCurrency: { bucketId, periodStart, sourceCurrency } },
          });
          const next = money(existing?.allocated.toString() ?? "0").plus(signed).toString();
          await tx.bucketPeriod.upsert({
            where: { bucketId_periodStart_sourceCurrency: { bucketId, periodStart, sourceCurrency } },
            create: { bucketId, periodStart, allocated: signed.toString(), sourceCurrency },
            update: { allocated: next },
          });
        }
      });
      return { ok: true };
    }),

  detail: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const bucket = await ctx.db.bucket.findFirst({
        where: { id: input.id, userId: ctx.session.user.id },
      });
      if (!bucket) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      // fxRateUsdArs se necesita para bucketAvailableFromSlices.
      const user = await ctx.db.user.findUniqueOrThrow({
        where: { id: ctx.session.user.id },
        select: { fxRateUsdArs: true },
      });
      const fxRef = user.fxRateUsdArs?.toString() ?? null;
      // Carga periods y movements UNA sola vez (dedup: reemplaza bucketAvailableFor +
      // bucketSlicesFor que reconsultaban bucket+periods+movements cada una).
      // movements usa OR-where completa para que bucketSliceEffects vea todas las patas.
      // bucketHistory filtra internamente por m.bucketId, así que la superset es segura.
      const [periods, movements, card] = await Promise.all([
        ctx.db.bucketPeriod.findMany({
          where: { bucketId: bucket.id },
          select: { periodStart: true, allocated: true, sourceCurrency: true, indicativeRate: true },
        }),
        ctx.db.movement.findMany({
          where: { OR: [{ bucketId: bucket.id }, { bucketFromId: bucket.id }, { bucketToId: bucket.id }] },
          orderBy: { occurredAt: "desc" },
          select: {
            id: true,
            description: true,
            type: true,
            accountFromId: true,
            accountToId: true,
            amountFrom: true,
            amountTo: true,
            currencyTo: true,
            bucketId: true,
            bucketFromId: true,
            bucketToId: true,
            bucketDelta: true,
            bucketCoveredDelta: true,
            reserveDelta: true,
            reserveCurrency: true,
            fxRate: true,
            occurredAt: true,
            bucket: { select: { currency: true } },
            accountFrom: { select: { name: true } },
            accountTo: { select: { name: true } },
            bucketFrom: { select: { name: true } },
            bucketTo: { select: { name: true } },
          },
        }),
        ctx.db.account.findFirst({ where: { userId: ctx.session.user.id, paymentBucketId: bucket.id }, select: { id: true } }),
      ]);
      const debt = card ? (await accountBalanceFor(ctx.db, card.id)).toString() : null;
      // Derivar available, firm, reserves en memoria sin queries adicionales.
      const mappedPeriods = periods.map((p) => ({
        periodStart: p.periodStart.toISOString().slice(0, 10),
        allocated: p.allocated.toString(),
        sourceCurrency: p.sourceCurrency,
        indicativeRate: p.indicativeRate?.toString() ?? null,
      }));
      const effects = bucketSliceEffects(movements.map(toLeg), bucket.id, bucket.currency);
      const { firm, reserves } = combineSlices(bucket.currency, mappedPeriods, effects);
      const available = bucketAvailableFromSlices(bucket.currency, mappedPeriods, effects, fxRef);
      const history = bucketHistory(
        mappedPeriods,
        movements.map((m) => ({
          type: m.type,
          bucketId: m.bucketId,
          bucketFromId: m.bucketFromId,
          bucketToId: m.bucketToId,
          amountFrom: m.amountFrom?.toString() ?? null,
          amountTo: m.amountTo?.toString() ?? null,
          occurredAt: m.occurredAt.toISOString(),
          bucketDelta: m.bucketDelta?.toString() ?? null,
          reserveDelta: m.reserveDelta?.toString() ?? null,
          reserveCurrency: m.reserveCurrency,
          fxRate: m.fxRate?.toString() ?? null,
        })),
        bucket.id,
        bucket.currency,
      );
      // Opciones de retiro a Para asignar: todas las monedas que tengan saldo disponible positivo (firme + reservas)
      const funding: Array<{ sourceCurrency: Currency; amount: string }> = [];
      if (firm.gt(0)) {
        funding.push({ sourceCurrency: bucket.currency, amount: firm.toString() });
      }
      for (const [curr, amt] of Object.entries(reserves)) {
        if (amt.gt(0)) {
          funding.push({ sourceCurrency: curr as Currency, amount: amt.toString() });
        }
      }

      return {
        id: bucket.id,
        name: bucket.name,
        currency: bucket.currency,
        monthlyTarget: bucket.monthlyTarget?.toString() ?? null,
        goalTarget: bucket.goalTarget?.toString() ?? null,
        available: available.toString(),
        isPaymentBucket: card !== null,
        funding,
        history,
        firm: firm.toString(),
        slices: Object.entries(reserves)
          .filter(([, v]) => !v.isZero())
          .map(([currency, v]) => ({ currency, amount: v.toString() })),
        debt,
        fxRateUsdArs: fxRef,
        movements: movements.map((m) => {
          // firmDelta: signo desde la perspectiva del bucket consultado.
          // bucket_transfer almacena bucketDelta como positivo; la dirección está en bucketFromId/bucketToId.
          // expense/credit_expense: bucketDelta ya es negativo (planToSliceFields lo niega).
          let firmDelta: string | null = null;
          if (m.type === "bucket_exchange") {
            firmDelta = (m.bucketFromId === bucket.id
              ? money(m.amountFrom?.toString() ?? "0").neg()
              : money(m.amountTo?.toString() ?? "0")).toString();
          } else if (m.bucketDelta !== null) {
            const raw = money(m.bucketDelta.toString());
            if (m.type === "bucket_transfer") {
              firmDelta = (m.bucketToId === bucket.id ? raw : raw.neg()).toString();
            } else {
              firmDelta = raw.toString();
            }
          }
          return {
            id: m.id,
            type: m.type,
            occurredAt: m.occurredAt.toISOString(),
            description: m.description,
            firmDelta,
            reserveDelta: m.reserveDelta?.toString() ?? null,
            reserveCurrency: m.reserveCurrency,
            counterpartAccountName: m.accountFrom?.name ?? m.accountTo?.name ?? null,
            counterpartBucketName:
              m.bucketToId === bucket.id
                ? (m.bucketFrom?.name ?? null)
                : (m.bucketTo?.name ?? null),
          };
        }),
      };
    }),

  // Sacar a "Para asignar": permite retirar hasta el total del saldo disponible en esa moneda
  // (firme o reserva acumulada). Reduce la asignación en el mes actual y devuelve los fondos
  // al pool de Para asignar de esa moneda.
  withdraw: protectedProcedure
    .input(z.object({ bucketId: z.string().uuid(), sourceCurrency: currency, amount: positiveMoneyString }))
    .mutation(async ({ ctx, input }) => {
      const bucket = await ctx.db.bucket.findFirst({
        where: { id: input.bucketId, userId: ctx.session.user.id, archivedAt: null },
      });
      if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      const paymentCard = await ctx.db.account.findFirst({
        where: { userId: ctx.session.user.id, paymentBucketId: bucket.id },
      });
      if (paymentCard) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Ese bucket es la reserva de pago de una tarjeta; se maneja con gastos/pagos de tarjeta.",
        });
      }

      const slices = await bucketSlicesFor(ctx.db, bucket.id);
      const isFirm = input.sourceCurrency === bucket.currency;
      const availableInCurrency = isFirm
        ? slices.firm
        : (slices.reserves[input.sourceCurrency] ?? new Decimal(0));

      if (money(input.amount).gt(availableInCurrency)) {
        const reserveEntries = Object.entries(slices.reserves).filter(([, v]) => v.gt(0));
        let hint = "";
        if (isFirm && reserveEntries.length > 0) {
          const reservesList = reserveEntries.map(([c, v]) => `${v.toString()} ${c}`).join(", ");
          hint = ` Este sobre tiene ${slices.firm.toString()} ${bucket.currency} firmes pero contiene reservas: ${reservesList}. Para retirar de esas reservas, pasá sourceCurrency con la moneda correspondiente y el monto en esa divisa.`;
        }
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `No podés sacar más del saldo disponible (${availableInCurrency.toString()} ${input.sourceCurrency}).${hint}`,
        });
      }

      const periodStart = currentPeriodStart();
      const row = await ctx.db.bucketPeriod.findUnique({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: input.sourceCurrency } },
      });
      const currentAllocated = money(row?.allocated.toString() ?? "0");
      const nextAllocated = currentAllocated.minus(money(input.amount)).toString();

      await ctx.db.bucketPeriod.upsert({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: input.sourceCurrency } },
        create: {
          bucketId: bucket.id,
          periodStart,
          allocated: money(input.amount).neg().toString(),
          sourceCurrency: input.sourceCurrency,
        },
        update: {
          allocated: nextAllocated,
        },
      });
      return { ok: true };
    }),

  // Convertir una reserva: registra el exchange real y re-apunta el período
  // bajando la fila de origen y subiendo la fila firme en la moneda del sobre.
  convert: protectedProcedure
    .input(z.object({
      bucketId: z.string().uuid(),
      sourceCurrency: currency,
      amount: positiveMoneyString,
      rate: positiveMoneyString,
      fromAccountId: z.string().uuid(),
      toAccountId: z.string().uuid(),
    }))
    .mutation(({ ctx, input }) => convertReservation(ctx.db, ctx.session.user.id, input)),

  // Convertir un slice del bucket de pago (exchange marcado, derivado).
  // Transforma la reserva en moneda de origen en firme en la moneda del sobre.
  // Borrar el movimiento restaura el slice automáticamente.
  convertPaymentSlice: protectedProcedure
    .input(z.object({
      bucketId: z.string().uuid(),
      sliceCurrency: currency,
      amount: positiveMoneyString,
      rate: positiveMoneyString,
      fromAccountId: z.string().uuid(),
      toAccountId: z.string().uuid(),
    }))
    .mutation(({ ctx, input }) => convertPaymentSlice(ctx.db, ctx.session.user.id, input)),

  // Libera una reserva extranjera solo si el firme ya cubre toda la deuda.
  // Vuelve a Para asignar en la moneda de origen sin cambiar saldos de cuentas.
  paymentReleaseForeignSlice: protectedProcedure
    .input(z.object({ bucketId: z.string().uuid(), sourceCurrency: currency, amount: positiveMoneyString }))
    .mutation(({ ctx, input }) => paymentReleaseForeignSlice(ctx.db, ctx.session.user.id, input)),

  // Sacar excedente del bucket de pago: baja el firme y "Para asignar" sube por derivación.
  // Solo lo que sobra sobre la deuda: tope firme − deuda.
  paymentWithdrawExcess: protectedProcedure
    .input(z.object({ bucketId: z.string().uuid(), amount: positiveMoneyString }))
    .mutation(({ ctx, input }) => paymentWithdrawExcess(ctx.db, ctx.session.user.id, input)),

  // Cubrir faltante del bucket de pago: bucket_transfer hacia el bucket de pago.
  // Desde otro sobre (fromBucketId) o desde Para asignar (sin fromBucketId).
  // Tope: deuda − firme.
  paymentCover: protectedProcedure
    .input(z.object({ bucketId: z.string().uuid(), amount: positiveMoneyString, fromBucketId: z.string().uuid().optional() }))
    .mutation(({ ctx, input }) => paymentCover(ctx.db, ctx.session.user.id, input)),

  archive: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      // Un bucket reserve de pago se archiva CON su tarjeta, no suelto.
      const card = await ctx.db.account.findFirst({
        where: { userId: ctx.session.user.id, paymentBucketId: input.id },
      });
      if (card) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Este bucket es la reserva de pago de una tarjeta; se archiva con la tarjeta.",
        });
      }
      const res = await ctx.db.bucket.updateMany({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (res.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return { id: input.id };
    }),
});
