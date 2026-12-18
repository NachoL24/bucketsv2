import React from "react";
import { formatCurrency } from "@/lib/format";

type ExpensePosition = {
  type: string;
  paidByContact?: string | null;
  sharedWith: string | null;
  aRecuperar: string | null;
  ownAmount: string | null;
  ownCurrency: string | null;
  amountFrom: string | null;
  amountTo: string | null;
  currencyFrom: string | null;
  currencyTo: string | null;
};

export function isSharedExpense(row: Pick<ExpensePosition, "type" | "sharedWith">) {
  return row.type === "contact_expense" ||
    ((row.type === "expense" || row.type === "credit_expense") && !!row.sharedWith);
}

export function SharedExpenseDetail({ row }: { row: ExpensePosition }) {
  const contactPaid = row.type === "contact_expense";
  const [total, currency] = row.type === "credit_expense"
    ? [row.amountTo, row.currencyTo] : [row.amountFrom, row.currencyFrom];
  const myShare = row.ownAmount !== null && row.ownCurrency
    ? formatCurrency(row.ownAmount, row.ownCurrency) : null;

  return (
    <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-1 rounded-lg border p-3 text-sm" aria-label="Detalle del gasto">
      <dt className="text-muted-foreground">Pagó</dt>
      <dd className="break-words text-right">{contactPaid ? row.paidByContact ?? "Un contacto" : "Vos"}</dd>
      {!contactPaid && row.sharedWith && <>
        <dt className="text-muted-foreground">Compartido con</dt><dd className="break-words text-right">{row.sharedWith}</dd>
      </>}
      <dt className="text-muted-foreground">Total</dt>
      <dd className="text-right tabular-nums">{!contactPaid && total !== null && currency ? formatCurrency(total, currency) : "No registrado"}</dd>
      <dt className="text-muted-foreground">Tu parte</dt>
      <dd className="text-right font-semibold tabular-nums">{myShare ?? "No registrada"}</dd>
      {!contactPaid && row.aRecuperar && Number(row.aRecuperar) > 0 && currency && <>
        <dt className="text-muted-foreground">A recuperar al registrar</dt>
        <dd className="text-right tabular-nums">{formatCurrency(row.aRecuperar, currency)}</dd>
      </>}
      {contactPaid && <dd className="col-span-2 text-xs text-muted-foreground">El gasto se anota en la cuenta con el contacto, sin descontar plata de tu banco.</dd>}
    </dl>
  );
}
