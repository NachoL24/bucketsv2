import { formatMoney } from "./money";

// Formato de presentación (client-safe). La aritmética sigue en money.ts/Decimal;
// acá solo mostramos. Nunca sumamos ARS+USD: cada monto se muestra con su símbolo.
const SYMBOLS: Record<string, string> = { ARS: "$", USD: "US$" };

export function formatCurrency(
  value: string | number,
  currency: string,
): string {
  // Redondeo a 2 decimales (banker's) y luego formato es-AR (miles con punto).
  const n = Number(formatMoney(value));
  const formatted = new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
  return `${SYMBOLS[currency] ?? currency} ${formatted}`;
}

export const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  bank: "Banco",
  wallet: "Billetera",
  cash: "Efectivo",
  credit_card: "Tarjeta de crédito",
};

export const BUCKET_TYPE_LABELS: Record<string, string> = {
  monthly: "Mensual",
  goal: "Objetivo",
  reserve: "Reserva",
};

export const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  income: "Ingreso",
  expense: "Gasto",
  contact_expense: "Gasto pagado por un contacto",
  transfer: "Transferencia",
  exchange: "Cambio",
  bucket_exchange: "Conversión de sobre",
  bucket_transfer: "Transferencia de sobre",
  purchase_refund: "Reintegro de compra",
  credit_expense: "Gasto con tarjeta",
  credit_payment: "Pago de tarjeta",
  adjustment: "Ajuste",
};
