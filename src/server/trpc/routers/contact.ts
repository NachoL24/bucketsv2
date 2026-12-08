import { z } from "zod";

import { moneyString } from "@/lib/validators";
import { appendContactLedgerEntry, createContact, getContactDetail, listContactsWithBalances } from "@/server/services/contacts";
import { protectedProcedure, router } from "../trpc";

export const contactRouter = router({
  list: protectedProcedure.query(({ ctx }) => listContactsWithBalances(ctx.db, ctx.session.user.id)),
  detail: protectedProcedure
    .input(z.object({ contactId: z.string().uuid() }))
    .query(({ ctx, input }) => getContactDetail(ctx.db, ctx.session.user.id, input.contactId)),
  create: protectedProcedure
    .input(z.object({ name: z.string().trim().min(1).max(120) }))
    .mutation(({ ctx, input }) => createContact(ctx.db, ctx.session.user.id, input.name)),
  appendEntry: protectedProcedure
    .input(z.object({
      contactId: z.string().uuid(),
      currency: z.enum(["ARS", "USD"]),
      amount: moneyString,
      description: z.string().trim().max(500).optional(),
      sourceMovementId: z.string().uuid().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id } = await appendContactLedgerEntry(ctx.db, ctx.session.user.id, input);
      return { id };
    }),
});
