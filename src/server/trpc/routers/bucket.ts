import Decimal from "decimal.js";
import { TRPCError } from "@trpc/server";

import { money } from "@/lib/money";
import { currentPeriodStart } from "@/server/services/buckets";
import { bucketSlicesFor } from "@/server/services/bucket-queries";
import { convertReservation } from "@/server/services/reservations";
import { convertPaymentSlice, paymentReleaseForeignSlice, paymentWithdrawExcess, paymentCover } from "@/server/services/payment-bucket";
import { bucketDetailForUser } from "@/server/services/details";
import { protectedProcedure, router } from "../trpc";

import {
  bucketArchiveInput,
  bucketConvertInput,
  bucketConvertPaymentSliceInput,
  bucketCreateInput,
  bucketDetailInput,
  bucketFundInput,
  bucketPaymentCoverInput,
  bucketPaymentReleaseForeignSliceInput,
  bucketPaymentWithdrawExcessInput,
  bucketReassignInput,
  bucketUpdateInput,
  bucketWithdrawInput,
} from "@/server/features/bucket-contracts";

export const bucketRouter = router({
  create: protectedProcedure
    .input(bucketCreateInput)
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
    .input(bucketUpdateInput)
    .mutation(async ({ ctx, input }) => {
      const res = await ctx.db.bucket.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: {
          name: input.name,
          monthlyTarget: input.monthlyTarget,
          goalTarget: input.goalTarget,
          goalDeadline:
            input.goalDeadline === undefined
              ? undefined
              : input.goalDeadline === null
                ? null
                : new Date(input.goalDeadline),
          icon: input.icon,
          color: input.color,
        },
      });
      if (res.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return ctx.db.bucket.findFirstOrThrow({ where: { id: input.id, userId: ctx.session.user.id } });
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
    .input(bucketFundInput)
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
    .input(bucketReassignInput)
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
    .input(bucketDetailInput)
    .query(({ ctx, input }) => bucketDetailForUser(ctx.db, ctx.session.user.id, input.id)),

  // Sacar a "Para asignar": permite retirar hasta el total del saldo disponible en esa moneda
  // (firme o reserva acumulada). Reduce la asignación en el mes actual y devuelve los fondos
  // al pool de Para asignar de esa moneda.
  withdraw: protectedProcedure
    .input(bucketWithdrawInput)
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

      const slices = await bucketSlicesFor(ctx.db, bucket.id, ctx.session.user.id);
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
    .input(bucketConvertInput)
    .mutation(({ ctx, input }) => convertReservation(ctx.db, ctx.session.user.id, input)),

  // Convertir un slice del bucket de pago (exchange marcado, derivado).
  // Transforma la reserva en moneda de origen en firme en la moneda del sobre.
  // Borrar el movimiento restaura el slice automáticamente.
  convertPaymentSlice: protectedProcedure
    .input(bucketConvertPaymentSliceInput)
    .mutation(({ ctx, input }) => convertPaymentSlice(ctx.db, ctx.session.user.id, input)),

  // Libera una reserva extranjera solo si el firme ya cubre toda la deuda.
  // Vuelve a Para asignar en la moneda de origen sin cambiar saldos de cuentas.
  paymentReleaseForeignSlice: protectedProcedure
    .input(bucketPaymentReleaseForeignSliceInput)
    .mutation(({ ctx, input }) => paymentReleaseForeignSlice(ctx.db, ctx.session.user.id, input)),

  // Sacar excedente del bucket de pago: baja el firme y "Para asignar" sube por derivación.
  // Solo lo que sobra sobre la deuda: tope firme − deuda.
  paymentWithdrawExcess: protectedProcedure
    .input(bucketPaymentWithdrawExcessInput)
    .mutation(({ ctx, input }) => paymentWithdrawExcess(ctx.db, ctx.session.user.id, input)),

  // Cubrir faltante del bucket de pago: bucket_transfer hacia el bucket de pago.
  // Desde otro sobre (fromBucketId) o desde Para asignar (sin fromBucketId).
  // Tope: deuda − firme.
  paymentCover: protectedProcedure
    .input(bucketPaymentCoverInput)
    .mutation(({ ctx, input }) => paymentCover(ctx.db, ctx.session.user.id, input)),

  archive: protectedProcedure
    .input(bucketArchiveInput)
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
