import Decimal from "decimal.js";
import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { money } from "@/lib/money";
import { currentPeriodStart } from "@/server/services/buckets";
import { bucketSlicesFor } from "@/server/services/bucket-queries";
import { convertReservation } from "@/server/services/reservations";
import {
  convertPaymentSlice,
  paymentCover,
  paymentReleaseForeignSlice,
  paymentWithdrawExcess,
} from "@/server/services/payment-bucket";
import {
  bucketArchiveInput,
  bucketConvertInput,
  bucketConvertPaymentSliceInput,
  bucketCreateInput,
  bucketFundInput,
  bucketPaymentCoverInput,
  bucketPaymentReleaseForeignSliceInput,
  bucketPaymentWithdrawExcessInput,
  bucketReassignInput,
  bucketUpdateInput,
  bucketWithdrawInput,
} from "./bucket-contracts";

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

export function bucketHandlers(db: PrismaClient, userId: string) {
  return {
    bucketCreate: async (input: unknown) => {
      const parsed = bucketCreateInput.parse(input);
      return db.bucket.create({
        data: {
          userId,
          name: parsed.name,
          currency: parsed.currency,
          monthlyTarget: parsed.monthlyTarget,
          goalTarget: parsed.goalTarget,
          goalDeadline: parsed.goalDeadline ? new Date(parsed.goalDeadline) : null,
          icon: parsed.icon,
          color: parsed.color,
        },
      });
    },

    bucketUpdate: async (input: unknown) => {
      const parsed = bucketUpdateInput.parse(input);
      const result = await db.bucket.updateMany({
        where: { id: parsed.id, userId },
        data: {
          name: parsed.name,
          monthlyTarget: parsed.monthlyTarget,
          goalTarget: parsed.goalTarget,
          goalDeadline:
            parsed.goalDeadline === undefined
              ? undefined
              : parsed.goalDeadline === null
                ? null
                : new Date(parsed.goalDeadline),
          icon: parsed.icon,
          color: parsed.color,
        },
      });
      if (result.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return db.bucket.findFirstOrThrow({ where: { id: parsed.id, userId } });
    },

    bucketFund: async (input: unknown) => {
      const parsed = bucketFundInput.parse(input);
      const bucket = await db.bucket.findFirst({
        where: { id: parsed.bucketId, userId, archivedAt: null },
      });
      if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      const paymentCard = await db.account.findFirst({
        where: { userId, paymentBucketId: bucket.id },
      });
      if (paymentCard) {
        badRequest("Ese bucket es la reserva de pago de una tarjeta; se maneja con gastos/pagos de tarjeta.");
      }
      const sourceCurrency = parsed.sourceCurrency ?? bucket.currency;
      const isReservation = sourceCurrency !== bucket.currency;
      if (isReservation && !parsed.indicativeRate) {
        badRequest("Reservar desde otra moneda necesita una cotización.");
      }
      const periodStart = currentPeriodStart();
      const where = {
        bucketId_periodStart_sourceCurrency: {
          bucketId: bucket.id,
          periodStart,
          sourceCurrency,
        },
      };
      const existing = await db.bucketPeriod.findUnique({ where });
      const next = money(existing?.allocated.toString() ?? "0").plus(money(parsed.amount)).toString();
      await db.bucketPeriod.upsert({
        where,
        create: {
          bucketId: bucket.id,
          periodStart,
          allocated: parsed.amount,
          sourceCurrency,
          indicativeRate: isReservation ? parsed.indicativeRate! : null,
        },
        update: { allocated: next, indicativeRate: isReservation ? parsed.indicativeRate! : null },
      });
      return { id: bucket.id };
    },

    bucketReassign: async (input: unknown) => {
      const parsed = bucketReassignInput.parse(input);
      if (parsed.fromId === parsed.toId) badRequest("Origen y destino no pueden ser el mismo bucket.");
      const [from, to] = await Promise.all([
        db.bucket.findFirst({ where: { id: parsed.fromId, userId, archivedAt: null } }),
        db.bucket.findFirst({ where: { id: parsed.toId, userId, archivedAt: null } }),
      ]);
      if (!from || !to) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      if (from.currency !== to.currency) badRequest("Reasignar es entre buckets de la misma moneda.");
      const periodStart = currentPeriodStart();
      const amount = money(parsed.amount);
      await db.$transaction(async (tx) => {
        for (const [bucketId, signed, sourceCurrency] of [
          [from.id, amount.neg(), from.currency],
          [to.id, amount, to.currency],
        ] as const) {
          const where = {
            bucketId_periodStart_sourceCurrency: { bucketId, periodStart, sourceCurrency },
          };
          const existing = await tx.bucketPeriod.findUnique({ where });
          const next = money(existing?.allocated.toString() ?? "0").plus(signed).toString();
          await tx.bucketPeriod.upsert({
            where,
            create: { bucketId, periodStart, allocated: signed.toString(), sourceCurrency },
            update: { allocated: next },
          });
        }
      });
      return { ok: true };
    },

    bucketWithdraw: async (input: unknown) => {
      const parsed = bucketWithdrawInput.parse(input);
      const bucket = await db.bucket.findFirst({
        where: { id: parsed.bucketId, userId, archivedAt: null },
      });
      if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      const paymentCard = await db.account.findFirst({
        where: { userId, paymentBucketId: bucket.id },
      });
      if (paymentCard) {
        badRequest("Ese bucket es la reserva de pago de una tarjeta; se maneja con gastos/pagos de tarjeta.");
      }
      const slices = await bucketSlicesFor(db, bucket.id, userId);
      const isFirm = parsed.sourceCurrency === bucket.currency;
      const available = isFirm ? slices.firm : (slices.reserves[parsed.sourceCurrency] ?? new Decimal(0));
      if (money(parsed.amount).gt(available)) {
        const reserveEntries = Object.entries(slices.reserves).filter(([, value]) => value.gt(0));
        const hint = isFirm && reserveEntries.length
          ? ` Este sobre tiene ${slices.firm.toString()} ${bucket.currency} firmes pero contiene reservas: ${reserveEntries.map(([currency, value]) => `${value.toString()} ${currency}`).join(", ")}. Para retirar de esas reservas, pasá sourceCurrency con la moneda correspondiente y el monto en esa divisa.`
          : "";
        badRequest(`No podés sacar más del saldo disponible (${available.toString()} ${parsed.sourceCurrency}).${hint}`);
      }
      const periodStart = currentPeriodStart();
      const where = {
        bucketId_periodStart_sourceCurrency: {
          bucketId: bucket.id,
          periodStart,
          sourceCurrency: parsed.sourceCurrency,
        },
      };
      const row = await db.bucketPeriod.findUnique({ where });
      const next = money(row?.allocated.toString() ?? "0").minus(money(parsed.amount)).toString();
      await db.bucketPeriod.upsert({
        where,
        create: {
          bucketId: bucket.id,
          periodStart,
          allocated: money(parsed.amount).neg().toString(),
          sourceCurrency: parsed.sourceCurrency,
        },
        update: { allocated: next },
      });
      return { ok: true };
    },

    bucketConvert: (input: unknown) => convertReservation(db, userId, bucketConvertInput.parse(input)),
    bucketConvertPaymentSlice: (input: unknown) =>
      convertPaymentSlice(db, userId, bucketConvertPaymentSliceInput.parse(input)),
    bucketPaymentReleaseForeignSlice: (input: unknown) =>
      paymentReleaseForeignSlice(db, userId, bucketPaymentReleaseForeignSliceInput.parse(input)),
    bucketPaymentWithdrawExcess: (input: unknown) =>
      paymentWithdrawExcess(db, userId, bucketPaymentWithdrawExcessInput.parse(input)),
    bucketPaymentCover: (input: unknown) => paymentCover(db, userId, bucketPaymentCoverInput.parse(input)),

    bucketArchive: async (input: unknown) => {
      const { id } = bucketArchiveInput.parse(input);
      const card = await db.account.findFirst({ where: { userId, paymentBucketId: id } });
      if (card) {
        badRequest("Este bucket es la reserva de pago de una tarjeta; se archiva con la tarjeta.");
      }
      const result = await db.bucket.updateMany({
        where: { id, userId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (result.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return { id };
    },
  };
}
