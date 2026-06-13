import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import type { PrismaClient } from "@prisma/client";

import { money } from "@/lib/money";

// Lógica de creación de movimientos con validación de invariantes (§2.5).
// Los 5 tipos simples son un INSERT único cada uno: como los balances son
// derivados, no hay múltiples writes que coordinar. Atomicidad gratis.

export type CreateMovementInput =
  | {
      type: "income";
      accountToId: string;
      amountTo: string;
      bucketId?: string;
      occurredAt?: string;
      description?: string;
    }
  | {
      type: "expense";
      accountFromId: string;
      amountFrom: string;
      bucketId?: string;
      occurredAt?: string;
      description?: string;
    }
  | {
      type: "transfer";
      accountFromId: string;
      accountToId: string;
      amount: string;
      occurredAt?: string;
      description?: string;
    }
  | {
      type: "exchange";
      accountFromId: string;
      accountToId: string;
      amountFrom: string;
      amountTo: string;
      occurredAt?: string;
      description?: string;
    }
  | {
      type: "bucket_transfer";
      bucketFromId: string;
      bucketToId: string;
      amount: string;
      occurredAt?: string;
      description?: string;
    };

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

async function loadAccount(db: PrismaClient, userId: string, id: string) {
  const acc = await db.account.findFirst({
    where: { id, userId, archivedAt: null },
  });
  if (!acc) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
  }
  return acc;
}

async function loadBucket(db: PrismaClient, userId: string, id: string) {
  const buc = await db.bucket.findFirst({
    where: { id, userId, archivedAt: null },
  });
  if (!buc) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
  }
  return buc;
}

export async function createMovement(
  db: PrismaClient,
  userId: string,
  input: CreateMovementInput,
) {
  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
  const base = { userId, occurredAt, description: input.description };

  switch (input.type) {
    case "income": {
      const acc = await loadAccount(db, userId, input.accountToId);
      let bucketId: string | undefined;
      let bucketDelta: string | undefined;
      if (input.bucketId) {
        const bucket = await loadBucket(db, userId, input.bucketId);
        if (bucket.currency !== acc.currency) {
          badRequest("El bucket y la cuenta deben ser de la misma moneda.");
        }
        bucketId = bucket.id;
        bucketDelta = money(input.amountTo).toString(); // +
      }
      return db.movement.create({
        data: {
          ...base,
          type: "income",
          accountToId: acc.id,
          amountTo: input.amountTo,
          currencyTo: acc.currency,
          bucketId,
          bucketDelta,
        },
      });
    }

    case "expense": {
      const acc = await loadAccount(db, userId, input.accountFromId);
      let bucketId: string | undefined;
      let bucketDelta: string | undefined;
      if (input.bucketId) {
        const bucket = await loadBucket(db, userId, input.bucketId);
        if (bucket.currency !== acc.currency) {
          badRequest("El bucket y la cuenta deben ser de la misma moneda.");
        }
        bucketId = bucket.id;
        bucketDelta = money(input.amountFrom).neg().toString(); // -
      }
      return db.movement.create({
        data: {
          ...base,
          type: "expense",
          accountFromId: acc.id,
          amountFrom: input.amountFrom,
          currencyFrom: acc.currency,
          bucketId,
          bucketDelta,
        },
      });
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
      return db.movement.create({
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
  }
}
