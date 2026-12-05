import { z } from "zod";
import { agreedContactOffsetInput } from "./contact-offset-contract";

export const confirmContactBudgetOffsetInput = z.object({
  agreement: agreedContactOffsetInput,
  previewToken: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const cancelContactBudgetOffsetInput = z.object({ agreementId: z.string().uuid() }).strict();
export const listContactBudgetOffsetsInput = z.object({}).strict();
