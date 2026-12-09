import { assertNotNoncashReconciled } from "@/server/services/noncash-reconciliation";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import type { PrismaClient, Prisma } from "@prisma/client";
import type { CreateMovementInput } from "@/server/services/movements";
import { amountInput, reasonInput } from "@/features/shared/validation";
const conditionsInput = z
  .object({
    merchantContains: z.string().trim().min(1).max(120),
    accountId: z.string().uuid().optional(),
    currency: z.enum(["ARS", "USD"]).optional(),
    minAmount: amountInput.optional(),
    maxAmount: amountInput.optional(),
    source: z.string().trim().min(1).max(80).optional(),
  })
  .refine(
    (v) =>
      !v.minAmount || !v.maxAmount || new Decimal(v.minAmount).lte(v.maxAmount),
    "Rango de importes inválido",
  );
const actionsInput = z.object({
  accountId: z.string().uuid().optional(),
  bucketId: z.string().uuid().optional(),
  description: z.string().trim().min(1).max(500).optional(),
  ownPercent: z.number().min(0.0001).max(100).optional(),
  contactId: z.string().uuid().optional(),
});
export const ruleInput = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
  priority: z.number().int().min(0).max(10000),
  mode: z.enum(["auto", "propose", "ignore"]),
  enabled: z.boolean().default(true),
  conditions: conditionsInput,
  actions: actionsInput,
});
export const normalizeMerchant = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es-AR")
    .replace(/\s+/g, " ")
    .trim();
type Db = PrismaClient | Prisma.TransactionClient;
function invalid(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}
export async function saveRule(
  db: PrismaClient,
  userId: string,
  raw: z.input<typeof ruleInput>,
) {
  const input = ruleInput.parse(raw);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    for (const id of [input.conditions.accountId, input.actions.accountId])
      if (
        id &&
        !(await tx.account.findFirst({
          where: { id, userId, archivedAt: null },
        }))
      )
        invalid("Cuenta no disponible.");
    if (
      input.actions.bucketId &&
      !(await tx.bucket.findFirst({
        where: {
          id: input.actions.bucketId,
          userId,
          archivedAt: null,
          paymentForAccounts: { none: {} },
        },
      }))
    )
      invalid("Categoría no disponible.");
    if (
      input.actions.contactId &&
      !(await tx.contact.findFirst({
        where: { id: input.actions.contactId, userId, archivedAt: null },
      }))
    )
      invalid("Contacto no disponible.");
    if (
      input.actions.ownPercent !== undefined &&
      input.actions.ownPercent < 100 &&
      !input.actions.contactId
    )
      invalid("El gasto compartido requiere un contacto.");
    const previous = input.id
      ? await tx.categorizationRule.findFirst({
          where: { id: input.id, userId },
        })
      : null;
    if (input.id && !previous)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Regla no encontrada.",
      });
    const { id, ...data } = input;
    const saved = id
      ? await tx.categorizationRule.update({ where: { id }, data })
      : await tx.categorizationRule.create({ data: { userId, ...data } });
    await tx.ruleRevision.create({
      data: {
        ruleId: saved.id,
        detail: {
          previous: previous ? JSON.parse(JSON.stringify(previous)) : null,
          current: data,
        },
      },
    });
    return { id: saved.id };
  });
}
export async function listRules(db: Db, userId: string) {
  const rows = await db.categorizationRule.findMany({
    where: { userId },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  return rows.map((row) => ({
    ...row,
    conditions: conditionsInput.parse(row.conditions),
    actions: actionsInput.parse(row.actions),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}
export async function previewRules(
  db: Db,
  userId: string,
  input: CreateMovementInput,
  source = "web",
) {
  const empty = {
    summary: null,
    chosen: null,
    collisions: [] as string[],
    proposedInput: input,
    explanation: "Sin regla coincidente.",
  };
  if (input.type !== "expense" && input.type !== "credit_expense") return empty;
  const accountId =
    input.type === "expense" ? input.accountFromId : input.accountToId;
  const account = await db.account.findFirst({
    where: { id: accountId, userId, archivedAt: null },
  });
  if (!account) return invalid("Cuenta no disponible.");
  const total = new Decimal(
    input.type === "expense" ? input.amountFrom : input.amountTo,
  );
  const candidates = (await listRules(db, userId)).filter((rule) => {
    const c = rule.conditions;
    return (
      rule.enabled &&
      normalizeMerchant(input.description ?? "").includes(
        normalizeMerchant(c.merchantContains),
      ) &&
      (!c.accountId || c.accountId === accountId) &&
      (!c.currency || c.currency === account.currency) &&
      (!c.source || c.source === source) &&
      (!c.minAmount || total.gte(c.minAmount)) &&
      (!c.maxAmount || total.lte(c.maxAmount))
    );
  });
  const chosen = candidates[0];
  if (!chosen) return empty;
  const a = chosen.actions;
  const selectedAccount = a.accountId
    ? await db.account.findFirst({
        where: { id: a.accountId, userId, archivedAt: null },
      })
    : account;
  if (!selectedAccount || selectedAccount.currency !== account.currency)
    return invalid(
      "La regla no puede cambiar silenciosamente la moneda del movimiento.",
    );
  const contact = a.contactId
    ? await db.contact.findFirst({
        where: { id: a.contactId, userId, archivedAt: null },
      })
    : null;
  if (a.contactId && !contact)
    return invalid("El contacto de la regla no está disponible.");
  const share =
    a.ownPercent !== undefined
      ? total
          .times(a.ownPercent)
          .div(100)
          .toDecimalPlaces(4, Decimal.ROUND_DOWN)
          .toString()
      : input.bucketAmount;
  if (share !== undefined && new Decimal(share).lte(0))
    return invalid("La parte propia de la regla se redondea a cero.");
  const common = {
    occurredAt: input.occurredAt,
    clientMutationId: input.clientMutationId,
    description: a.description ?? input.description,
    bucketId: a.bucketId ?? input.bucketId,
    bucketAmount: share,
    sharedWith:
      a.ownPercent === 100 ? undefined : (contact?.name ?? input.sharedWith),
    rate: input.rate,
    ruleMode: input.ruleMode,
    confirmedRuleId: input.confirmedRuleId,
    confirmedRuleVersion: input.confirmedRuleVersion,
    origin: input.origin,
  };
  const proposedInput: CreateMovementInput =
    selectedAccount.type === "credit_card"
      ? {
          ...common,
          type: "credit_expense",
          accountToId: selectedAccount.id,
          amountTo: total.toString(),
          bucketId: common.bucketId ?? "",
        }
      : {
          ...common,
          type: "expense",
          accountFromId: selectedAccount.id,
          amountFrom: total.toString(),
        };
  const bucket = common.bucketId
    ? await db.bucket.findFirst({ where: { id: common.bucketId, userId } })
    : null;
  if (common.bucketId && !bucket) return invalid("Categoría no disponible.");
  return {
    summary: {
      account: selectedAccount.name,
      bucket: bucket?.name ?? "Sin categoría",
      ownAmount: share ?? total.toString(),
      currency: selectedAccount.currency,
      sharedWith: common.sharedWith ?? null,
    },
    chosen: {
      id: chosen.id,
      name: chosen.name,
      mode: chosen.mode,
      version: chosen.updatedAt,
    },
    collisions: candidates.slice(1).map((r) => r.id),
    proposedInput,
    explanation: `${chosen.name}: prioridad ${chosen.priority}; coincide «${chosen.conditions.merchantContains}». Se usa una sola regla; ${candidates.length - 1} coincidencias adicionales.`,
  };
}

export const correctionInput = z.object({
  movementId: z.string().uuid(),
  bucketId: z.string().uuid(),
  ownAmount: amountInput.optional(),
  contactId: z.string().uuid().optional(),
  description: z.string().trim().max(500).optional(),
  reason: reasonInput,
  rate: amountInput.optional(),
});
export async function correctClassification(
  db: PrismaClient,
  userId: string,
  raw: z.input<typeof correctionInput>,
) {
  const input = correctionInput.parse(raw);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const movement = await tx.movement.findFirst({
      where: { id: input.movementId, userId },
      include: {
        purchaseRefunds: true,
        recoveries: true,
        installment: true,
        contactLedgerEntries: true,
      },
    });
    if (!movement || !["expense", "credit_expense"].includes(movement.type))
      return invalid("Elegí un gasto propio para corregir.");
    if (
      movement.purchaseRefunds.length ||
      movement.installment ||
      movement.recoveries.some((r) => r.status !== "open")
    )
      return invalid(
        "El gasto tiene cuotas o cobros ya registrados; no puede reclasificarse retroactivamente.",
      );
    const bucket = await tx.bucket.findFirst({
      where: {
        id: input.bucketId,
        userId,
        archivedAt: null,
        paymentForAccounts: { none: {} },
      },
    });
    if (!bucket) return invalid("Categoría no disponible.");
    const total = new Decimal(
      (movement.amountFrom ?? movement.amountTo)!.toString(),
    );
    const own = new Decimal(input.ownAmount ?? total.toString());
    if (own.gt(total))
      return invalid("La parte propia supera el total del gasto.");
    const contact = input.contactId
      ? await tx.contact.findFirst({
          where: { id: input.contactId, userId, archivedAt: null },
        })
      : null;
    if (own.lt(total) && !contact)
      return invalid("Elegí el contacto que debe la diferencia.");
    await assertNotNoncashReconciled(tx, userId, movement.id);
    const before = {
      bucketId: movement.bucketId,
      bucketDelta: movement.bucketDelta?.toString() ?? null,
      bucketCoveredDelta: movement.bucketCoveredDelta?.toString() ?? null,
      reserveDelta: movement.reserveDelta?.toString() ?? null,
      reserveCurrency: movement.reserveCurrency,
      fxRate: movement.fxRate?.toString() ?? null,
      description: movement.description,
      sharedWith: movement.sharedWith,
      aRecuperar: movement.aRecuperar?.toString() ?? null,
    };
    await tx.movement.update({
      where: { id: movement.id },
      data: {
        bucketId: null,
        bucketDelta: null,
        bucketCoveredDelta: null,
        reserveDelta: null,
        reserveCurrency: null,
      },
    });
    const { bucketSlicesFor } =
      await import("@/server/services/bucket-queries");
    const { planSliceConsumption } = await import("@/server/services/slices");
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { fxRateUsdArs: true },
    });
    const plan = planSliceConsumption({
      bucketCurrency: bucket.currency,
      spendCurrency: (movement.currencyFrom ?? movement.currencyTo)!,
      amount: own.toString(),
      slices: await bucketSlicesFor(tx, bucket.id),
      arsPerUsd: input.rate ?? user.fxRateUsdArs?.toString() ?? null,
      allowForeignReserveForSameCurrency: false,
    });
    const after = {
      bucketId: bucket.id,
      bucketDelta: new Decimal(plan.firmPart).negated().toString(),
      bucketCoveredDelta: new Decimal(plan.coveredFirmPart)
        .negated()
        .toString(),
      reserveDelta: new Decimal(plan.reservePart).isZero()
        ? null
        : new Decimal(plan.reservePart).negated().toString(),
      reserveCurrency: plan.reserveCurrency as "ARS" | "USD" | null,
      fxRate: plan.fxArsPerUsd,
      description: input.description ?? movement.description,
      sharedWith: own.lt(total) ? contact!.name : null,
      aRecuperar: own.lt(total) ? total.minus(own).toString() : null,
    };
    await tx.movement.update({ where: { id: movement.id }, data: after });
    const debts = new Map<
      string,
      { contactId: string; currency: "ARS" | "USD"; amount: Decimal }
    >();
    for (const entry of movement.contactLedgerEntries) {
      const key = `${entry.contactId}|${entry.currency}`;
      const previous = debts.get(key);
      debts.set(key, {
        contactId: entry.contactId,
        currency: entry.currency,
        amount: (previous?.amount ?? new Decimal(0)).plus(
          entry.amount.toString(),
        ),
      });
    }
    for (const entry of debts.values())
      if (!entry.amount.isZero())
        await tx.contactLedgerEntry.create({
          data: {
            userId,
            contactId: entry.contactId,
            currency: entry.currency,
            amount: entry.amount.negated().toString(),
            sourceMovementId: movement.id,
            kind: "credit_adjustment",
            description: `Corrección: ${input.reason}`,
          },
        });
    await tx.recovery.deleteMany({
      where: { movementId: movement.id, userId, status: "open" },
    });
    if (own.lt(total)) {
      const amount = total.minus(own).toString();
      const currency = (movement.currencyFrom ?? movement.currencyTo)!;
      await tx.recovery.create({
        data: { userId, movementId: movement.id, amount, currency },
      });
      await tx.contactLedgerEntry.create({
        data: {
          userId,
          contactId: contact!.id,
          currency,
          amount,
          sourceMovementId: movement.id,
          kind: "credit_adjustment",
          description: `Clasificación corregida: ${input.reason}`,
        },
      });
    }
    await tx.movementRuleAudit.create({
      data: {
        userId,
        movementId: movement.id,
        reason: input.reason,
        before,
        after,
      },
    });
    return { id: movement.id };
  });
}
