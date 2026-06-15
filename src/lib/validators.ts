import { z } from "zod";

import { money } from "./money";

// Validadores Zod compartidos para inputs monetarios. Los montos viajan como
// STRING (de forms / del bot), nunca como number — ver regla dura en money.ts.

/** String que parsea a un Decimal finito. */
export const moneyString = z
  .string()
  .refine((s) => {
    try {
      money(s);
      return true;
    } catch {
      return false;
    }
  }, "Monto inválido");

/** Monto estrictamente positivo (> 0). */
export const positiveMoneyString = moneyString.refine(
  (s) => money(s).gt(0),
  "El monto debe ser mayor a 0",
);

/** Monto mayor o igual a 0 (≥ 0). Para saldos iniciales / reales. */
export const nonNegativeMoneyString = moneyString.refine(
  (s) => money(s).gte(0),
  "El monto no puede ser negativo",
);
