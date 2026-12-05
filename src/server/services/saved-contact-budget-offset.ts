import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import Decimal from "decimal.js";
import type { AgreedContactOffset } from "../features/contact-offset-contract";
import { readAgreedContactOffset, readAgreedContactOffsetSnapshot } from "./budget-contact-offset";

const conflict = () => new TRPCError({ code: "CONFLICT", message: "La compensación cambió. Volvé a revisar la vista previa." });
const scope = (userId: string, input: AgreedContactOffset) => ({ userId, contactId: input.contactId, currency: input.currency });
const serializable = { isolationLevel: "Serializable" } as const;
const repeatableRead = { isolationLevel: "RepeatableRead" } as const;

function matchesScenario(a: { contactId: string; currency: string }, b: { contactId: string; currency: string }) {
  return a.contactId === b.contactId && a.currency === b.currency;
}

export async function readSavedContactBudgetOffsets(tx: Prisma.TransactionClient, userId: string, scenario?: AgreedContactOffset) {
  const rows = await tx.contactBudgetOffset.findMany({ where: { userId, cancelledAt: null }, orderBy: { id: "asc" } });
  return Promise.all(rows.filter((row) => !scenario || !matchesScenario(row, scenario)).map(async (row) => {
    const input = { contactId: row.contactId, currency: row.currency, amount: row.amount.toString(), payableMovementIds: row.payableMovementIds };
    try {
      const preview = await readAgreedContactOffset(tx, userId, input);
      const status = preview.released === "0" ? "unavailable" : "active";
      return { id: row.id, input, preview, status } as const;
    } catch (err) {
      // A selected movement may since have been reversed or the contact archived.
      if (!(err instanceof TRPCError) || err.code !== "BAD_REQUEST") throw err;
      return { id: row.id, input, preview: null, status: "unavailable" } as const;
    }
  }));
}

async function previewInTx(tx: Prisma.TransactionClient, userId: string, input: AgreedContactOffset) {
  const canonical = {
    contactId: input.contactId, currency: input.currency,
    payableMovementIds: [...input.payableMovementIds].sort(), amount: new Decimal(input.amount).toString(),
  };
  const [{ preview, historyFingerprint }, previous] = await Promise.all([
    readAgreedContactOffsetSnapshot(tx, userId, canonical),
    tx.contactBudgetOffset.findFirst({
      where: scope(userId, canonical), orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, cancelledAt: true },
    }),
  ]);
  const activeAgreementId = previous && !previous.cancelledAt ? previous.id : null;
  const previewToken = createHash("sha256").update(JSON.stringify([
    "contact-budget-offset-v2", userId, canonical, preview, historyFingerprint, previous?.id ?? null, activeAgreementId,
  ])).digest("hex");
  return { input: canonical, ...preview, activeAgreementId, previewToken,
    canConfirm: !activeAgreementId && preview.released !== "0" };
}

export function previewContactBudgetOffset(db: PrismaClient, userId: string, input: AgreedContactOffset) {
  return db.$transaction((tx) => previewInTx(tx, userId, input), repeatableRead);
}

export function listContactBudgetOffsets(db: PrismaClient, userId: string) {
  return db.$transaction((tx) => readSavedContactBudgetOffsets(tx, userId), repeatableRead);
}

export async function confirmContactBudgetOffset(db: PrismaClient, userId: string, input: AgreedContactOffset, previewToken: string) {
  try {
    return await db.$transaction(async (tx) => {
      const existing = await tx.contactBudgetOffset.findUnique({ where: { userId_previewToken: { userId, previewToken } } });
      if (existing) {
        if (!matchesScenario(existing, input) || !new Decimal(input.amount).eq(existing.amount.toString()) ||
          JSON.stringify([...input.payableMovementIds].sort()) !== JSON.stringify(existing.payableMovementIds)) throw conflict();
        // A retry of a prior confirmation, including one later cancelled, must not revive it.
        return { id: existing.id, cancelled: existing.cancelledAt !== null };
      }
      const current = await previewInTx(tx, userId, input).catch((err: unknown) => {
        if (err instanceof TRPCError && err.code === "BAD_REQUEST") throw conflict();
        throw err;
      });
      if (!current.canConfirm || current.previewToken !== previewToken) throw conflict();
      const row = await tx.contactBudgetOffset.create({
        data: { userId, ...current.input, previewToken }, select: { id: true },
      });
      return { id: row.id, cancelled: false };
    }, serializable);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && ["P2002", "P2034"].includes(String(error.code))) throw conflict();
    throw error;
  }
}

export async function cancelContactBudgetOffset(db: PrismaClient, userId: string, id: string) {
  const result = await db.contactBudgetOffset.updateMany({ where: { id, userId, cancelledAt: null }, data: { cancelledAt: new Date() } });
  if (!result.count && !(await db.contactBudgetOffset.findFirst({ where: { id, userId }, select: { id: true } }))) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Compensación no encontrada." });
  }
  return { id, cancelled: true };
}
