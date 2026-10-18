import { z } from "zod";
import { createInput } from "@/server/trpc/routers/movement";
import {
  saveRule,
  ruleInput,
  listRules,
  previewRules,
  correctClassification,
  correctionInput,
} from "./rules";
import type { PrismaClient } from "@prisma/client";
export function rulesHandlers(db: PrismaClient, userId: string) {
  return {
    rulesAudit: async (input: unknown) => {
      const parsed = z
        .object({ movementId: z.string().uuid().optional() })
        .parse(input);
      if (!parsed.movementId) return [];
      const rows = await db.movementRuleAudit.findMany({
        where: { userId, movementId: parsed.movementId },
        orderBy: { createdAt: "asc" },
        include: { rule: { select: { name: true } } },
      });
      return rows.map((r) => ({
        id: r.id,
        reason: r.reason,
        name: r.rule?.name ?? "Corrección manual",
        before: r.before,
        after: r.after,
        createdAt: r.createdAt.toISOString(),
      }));
    },
    rulesList: () => listRules(db, userId),
    rulesSave: (input: unknown) => saveRule(db, userId, ruleInput.parse(input)),
    rulesPreview: (input: unknown) => {
      const parsed = createInput.parse(input);
      return previewRules(db, userId, parsed, parsed.origin ?? "web");
    },
    rulesCorrect: (input: unknown) =>
      correctClassification(db, userId, correctionInput.parse(input)),
  };
}
