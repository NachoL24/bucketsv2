import { formatCurrency } from "@/lib/format";
import { sub } from "@/lib/money";

type OffsetSummary = {
  currency: "ARS" | "USD";
  creditAfter: string;
  payableAfter: string;
  released: string;
};

export function ContactBudgetOffsetSummary({ preview }: { preview: OffsetSummary }) {
  const { currency, creditAfter, payableAfter, released } = preview;
  const net = sub(creditAfter, payableAfter);
  const amount = formatCurrency(net.abs().toFixed(), currency);
  const netLabel = net.isZero() ? "No queda saldo neto" : net.gt(0) ? `Te debe ${amount}` : `Le debés ${amount}`;
  return <>
    <div>
      <p className="text-sm text-muted-foreground">Saldo neto si se compensa</p>
      <p className="font-semibold">{netLabel}</p>
    </div>
    <p>Se libera de la reserva: <strong>{formatCurrency(released, currency)}</strong></p>
    <details className="text-sm text-muted-foreground">
      <summary className="cursor-pointer">Desglose después de compensar</summary>
      <dl className="mt-2 space-y-1">
        <div><dt className="inline">Total bruto a cobrar: </dt><dd className="inline">{formatCurrency(creditAfter, currency)}</dd></div>
        <div><dt className="inline">Total bruto a pagar: </dt><dd className="inline">{formatCurrency(payableAfter, currency)}</dd></div>
      </dl>
    </details>
  </>;
}
