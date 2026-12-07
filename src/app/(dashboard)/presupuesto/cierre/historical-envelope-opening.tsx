"use client";

import { useState } from "react";
import { api } from "@/trpc/react";

type Envelope = { id: string; name: string; paymentEnvelope: boolean };
type Slices = { firm: string; reserves: Record<string, string> };

const display = (currency: string, value: Slices) =>
  [`${value.firm} ${currency}`, ...Object.entries(value.reserves).map(([symbol, amount]) => `${amount} ${symbol}`)].join(" + ");

export function HistoricalEnvelopeOpening({ month, nextMonth, envelopes }: { month: string; nextMonth: string; envelopes: Envelope[] }) {
  const [protectedIds, setProtectedIds] = useState<string[]>([]);
  const check = api.overview.previewHistoricalEnvelopeOpening.useMutation();
  return (
    <details className="space-y-2">
      <summary className="cursor-pointer font-medium">Simular sobres desde cero</summary>
      <p className="text-muted-foreground">
        Marcá los sobres de ahorro que querés preservar. Los sobres de tarjetas quedan fuera por defecto.
        Esta simulación no reasigna dinero ni calcula el total para asignar.
        Un fondeo puede cubrir parte o todo un negativo anterior. Si no sabemos cuánto, mostramos escenarios, no un saldo confirmado.
      </p>
      <form onSubmit={(event) => {
        event.preventDefault();
        check.mutate({ month, openingPlan: { protectedBucketIds: protectedIds } });
      }}>
        <fieldset disabled={check.isPending} className="grid gap-1">
          <legend>Sobres protegidos en la simulación</legend>
          {envelopes.filter((row) => !row.paymentEnvelope).map((row) => <label key={row.id}>
            <input type="checkbox" checked={protectedIds.includes(row.id)} onChange={(event) => {
              const checked = event.currentTarget.checked;
              setProtectedIds((prior) => checked ? [...prior, row.id] : prior.filter((id) => id !== row.id));
              check.reset();
            }} /> {row.name}
          </label>)}
          <button type="submit" className="w-fit rounded border px-3 py-1">Simular apertura</button>
        </fieldset>
      </form>
      {check.isPending && <p role="status">Calculando apertura…</p>}
      {check.isError && <p role="alert">{check.error.message}</p>}
      {check.isSuccess && <ul className="space-y-2">
        {check.data.envelopeOpening?.envelopes.map((row) => <li key={row.id}>
          <strong>{row.name}</strong>: {row.needsCoverageRecalculation
            ? "Pendiente de recalcular. La cobertura de compras con tarjeta puede cambiar al simular la apertura. La deuda de la tarjeta no cambia."
            : row.policy === "payment_reserve" ? "Reserva de tarjeta, sin resetear"
            : row.policy === "protected" ? "Protegido, sin resetear"
            : row.opening && row.afterFollowingActivity && row.positiveReleased && row.negativeStayed ? <>
              Apertura {nextMonth}: {display(row.currency, row.opening)}
              {" · con gastos y asignaciones ya registrados: "}{display(row.currency, row.afterFollowingActivity)}
              {" · sobrante al corte: "}{display(row.currency, row.positiveReleased)}
              {" · negativo que queda en el mes anterior: "}{display(row.currency, row.negativeStayed)}
            </> : null}
          {row.priorDeficitFunding && <div>
            Posible compensación del mes anterior, hasta {display(row.currency, row.priorDeficitFunding.candidate)}. Falta confirmar el destino.
            {row.priorDeficitFunding.ifNewFunding && row.priorDeficitFunding.ifPriorDeficitCompensation && <>
              {" · Si todo fue fondeo nuevo: "}{display(row.currency, row.priorDeficitFunding.ifNewFunding)}
              {" · Si se usó el máximo para cubrir el negativo anterior: "}{display(row.currency, row.priorDeficitFunding.ifPriorDeficitCompensation)}
            </>}
          </div>}
        </li>)}
      </ul>}
    </details>
  );
}
