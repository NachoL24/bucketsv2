import { z } from "zod";
import Decimal from "decimal.js";
export const amountInput = z
  .string()
  .regex(
    /^\d+(?:\.\d{1,4})?$/,
    "Usá un importe positivo con hasta cuatro decimales.",
  )
  .refine(
    (value) =>
      new Decimal(value).gt(0) && new Decimal(value).lt("100000000000000"),
    "Importe fuera de rango",
  );
export const currencyInput = z.enum(["ARS", "USD"]);
export const reasonInput = z.string().trim().min(1).max(500);
