import React from "react";
import Link from "next/link";
import { EnvelopeCurrencyToggle, EnvelopeDisplayAmount } from "./display-currency";
import type { DashboardAssignment } from "@/server/services/dashboard-overview";

export function BucketAssignment({ assignment, fxRate }: { assignment?: DashboardAssignment; fxRate?: string | null }) {
  return <section className="budget-assignment-strip" aria-label="Para asignar">
    <div className="budget-assignment-heading"><strong>Para asignar</strong><EnvelopeCurrencyToggle fxRate={fxRate} /></div>
    {assignment?.status === "estimated" ? (
      <EnvelopeDisplayAmount className="budget-assignment-amount" amount={assignment.toAssignArs} currency="ARS" estimated fxRate={fxRate} />
    ) : <span className="text-sm text-muted-foreground">No disponible en pesos</span>}
    <Link href="/" className="budget-assignment-link">
      {assignment?.status === "estimated" ? "Ver cálculo en Inicio" : "Ver qué falta en Inicio"}
    </Link>
  </section>;
}
