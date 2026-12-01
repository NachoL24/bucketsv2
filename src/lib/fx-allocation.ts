import { money, roundMoney } from "./money";
import { z } from "zod";

export const fxBudgetMonthSchema = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, "Elegí un mes válido (AAAA-MM).");

export const fxSelectionSchema = z.object({
  bucketFromId: z.string().uuid(), bucketToId: z.string().uuid(),
  amountFrom: z.string().refine(value => {
    try { return /^\d+(?:\.\d{1,4})?$/.test(value) && money(value).gt(0); }
    catch { return false; }
  }, "Ingresá un importe positivo con hasta cuatro decimales."),
});
export type FxSelection = z.infer<typeof fxSelectionSchema>;
export type FxBucket = { id: string; name: string; currency: string; firm: string; reserves?: Record<string, string>; isPaymentBucket: boolean };

/** Amounts received are net. Separately recorded fees remain separate expenses. */
export function planFxAllocation(args: {
  currencyFrom: string; currencyTo: string; amountFrom: string; amountTo: string;
  usedFrom?: string; usedTo?: string; selections: FxSelection[]; buckets: FxBucket[];
}) {
  const totalFrom = money(args.amountFrom), totalTo = money(args.amountTo);
  if (!totalFrom.gt(0) || !totalTo.gt(0) || args.currencyFrom === args.currencyTo) throw new Error("Cambio de moneda inválido.");
  const usedFrom = money(args.usedFrom ?? "0"), usedTo = money(args.usedTo ?? "0");
  const seen = new Set<string>();
  let selectedFrom = money(0);
  const rows = args.selections.map(selection => {
    const from = args.buckets.find(b => b.id === selection.bucketFromId);
    const to = args.buckets.find(b => b.id === selection.bucketToId);
    if (!from || !to) throw new Error("Sobre no disponible.");
    if (seen.has(from.id)) throw new Error("Elegí cada slice de origen una sola vez.");
    seen.add(from.id);
    if (to.currency !== args.currencyTo) throw new Error("El sobre destino debe coincidir con la moneda recibida.");
    if (from.isPaymentBucket && from.id !== to.id) throw new Error("La reserva de tarjeta se convierte dentro del mismo sobre de pago.");
    if (!from.isPaymentBucket && to.isPaymentBucket) throw new Error("Convertí primero la categoría; el fondeo de tarjeta es una operación separada.");
    const available = money(from.currency === args.currencyFrom ? from.firm : from.reserves?.[args.currencyFrom] ?? "0");
    const amount = money(selection.amountFrom);
    if (!amount.gt(0) || !roundMoney(amount).eq(amount) || amount.gt(available)) throw new Error(`Saldo insuficiente o importe inválido en ${from.name}.`);
    selectedFrom = selectedFrom.plus(amount);
    return { ...selection, amountFrom: amount.toString(), amountTo: roundMoney(amount.times(totalTo).div(totalFrom)).toString(), reserve: from.currency !== args.currencyFrom };
  });
  if (usedFrom.plus(selectedFrom).gt(totalFrom)) throw new Error("La selección supera el cupo pendiente del cambio.");
  // Round the aggregate once. Give the last row the exact residual deterministically.
  const selectedTo = rows.length ? roundMoney(usedFrom.plus(selectedFrom).times(totalTo).div(totalFrom)).minus(usedTo) : money(0);
  if (rows.length) {
    const beforeLast = rows.slice(0, -1).reduce((sum, r) => sum.plus(r.amountTo), money(0));
    rows[rows.length - 1].amountTo = selectedTo.minus(beforeLast).toString();
    if (rows.some(r => !money(r.amountTo).gt(0))) throw new Error("El importe es demasiado pequeño para la precisión monetaria.");
  }
  if (usedTo.plus(selectedTo).gt(totalTo) || selectedTo.lt(0)) throw new Error("La selección supera el importe recibido.");
  return { rows, selectedFrom: selectedFrom.toString(), selectedTo: rows.length ? selectedTo.toString() : "0", remainingFrom: totalFrom.minus(usedFrom).minus(selectedFrom).toString() };
}
