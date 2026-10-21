import React from "react";
import { formatCurrency } from "@/lib/format";
export function MonthlyCashFlowChart({
  points,
  currency,
  href,
}: {
  points: { month: string; income: string; expenses: string }[];
  currency: string;
  href: (month: string, flow: "income" | "expense") => string;
}) {
  if (points.length === 0) {
    return <p className="report-empty">No hay movimientos en {currency} en este período.</p>;
  }
  const max = Math.max(
    1,
    ...points.flatMap((p) => [Number(p.income), Number(p.expenses)]),
  );
  return (
    <figure>
      <figcaption>
        Ingresos (verde) y gastos propios (violeta) · {currency}. Cada barra
        abre su historial.
      </figcaption>
      <div style={{ overflowX: "auto" }}>
        <svg
          width={Math.max(320, points.length * 60)}
          height="180"
          role="group"
          aria-label={`Ingresos y gastos mensuales en ${currency}`}
        >
          {points.map((p, index) => (
            <g key={p.month}>
              {(
                [
                  ["income", "var(--chart-1)"],
                  ["expenses", "var(--chart-3)"],
                ] as const
              ).map(([field, color], i) => {
                const height = Math.max(1, (Number(p[field]) / max) * 125);
                const flow = field === "income" ? "income" : "expense";
                return (
                  <a
                    key={field}
                    href={href(p.month, flow)}
                    aria-label={`${p.month}: ${field === "income" ? "ingresos" : "gastos"} ${formatCurrency(p[field], currency)}`}
                  >
                    <title>
                      {p.month} · {formatCurrency(p[field], currency)}
                    </title>
                    <rect
                      x={index * 60 + i * 20 + 10}
                      y={145 - height}
                      width="20"
                      height={height}
                      fill={color}
                    />
                  </a>
                );
              })}
              <text
                x={index * 60 + 10}
                y="167"
                fontSize="11"
                fill="currentColor"
              >
                {p.month}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </figure>
  );
}
