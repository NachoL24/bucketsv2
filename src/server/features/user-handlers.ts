import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import { positiveMoneyString } from "@/lib/validators";

const setFxRateInput = z.object({ rate: positiveMoneyString });

export function userHandlers(db: PrismaClient, userId: string) {
  return {
    userSetFxRate: async (input: unknown) => {
      const parsed = setFxRateInput.parse(input);
      await db.user.update({
        where: { id: userId },
        data: { fxRateUsdArs: parsed.rate },
      });
      return { ok: true as const };
    },
  };
}
