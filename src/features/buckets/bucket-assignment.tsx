import React from "react";
import Link from "next/link";
import { formatCurrency } from "@/lib/format";
import type { DashboardAssignment } from "@/server/services/dashboard-overview";

export function BucketAssignment({ assignment }: { assignment?: DashboardAssignment }) {
  return <section className="budget-assignment-strip" aria-label="Para asignar">
    <strong>Para asignar</strong>
    {assignment?.status === "estimated" ? (
      <span className="budget-assignment-amount">{formatCurrency(assignment.toAssignArs, "ARS")}</span>
    ) : <span className="text-sm text-muted-foreground">No disponible en pesos</span>}
    <Link href="/" className="budget-assignment-link">
      {assignment?.status === "estimated" ? "Ver cálculo en Inicio" : "Ver qué falta en Inicio"}
    </Link>
  </section>;
}
