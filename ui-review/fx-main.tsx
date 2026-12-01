import fxDetails from "./fx-detail-data.json";
import { BucketDetail } from "@/components/bucket-detail";
import { NativeBucketDetail, type NativeBucketClient } from "@/mobile-shell/bucket-workspace";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../src/app/globals.css";
import { AppearanceProvider } from "@/features/theme/provider";
import { SharedMovementForm } from "@/features/movements/shared-form";
import { FxRepairDialog, type FxRepairClient } from "@/features/movements/fx-repair";
import { planFxAllocation, type FxSelection } from "@/lib/fx-allocation";
import type { MovementOptions } from "@/features/movements/command";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const exchange = { id: id(4), currencyFrom: "USD" as const, currencyTo: "ARS" as const, amountFrom: "500", amountTo: "800000" };
const bucket = { id: id(3), name: "Proyecto de ejemplo", currency: "ARS" as const, firm: "0", reserves: { USD: "900" }, isPaymentBucket: false };
const options: MovementOptions = { accounts: [{ id: id(1), name: "Cuenta USD de demo", currency: "USD", type: "bank" }, { id: id(2), name: "Cuenta ARS de demo", currency: "ARS", type: "bank" }], buckets: [bucket], contacts: [], fxRateUsdArs: "1600", toAssign: [{ currency: "USD", amount: "100" }, { currency: "ARS", amount: "0" }] };
let active: { requestId: string; selections: FxSelection[] } | null = null;
const calls: { operation: string; input: unknown }[] = [];
Object.assign(window, { fxReviewCalls: calls });
window.fetch = async () => { throw new Error("Esta demo no permite solicitudes a servidores."); };
const client: FxRepairClient = {
  exchangeAllocationPreview: async (input: unknown) => {
    const { selections, budgetMonth = "2026-10" } = input as { selections: FxSelection[]; budgetMonth?: string };
    const previous = active ? planFxAllocation({ ...exchange, buckets: [bucket], selections: active.selections }) : null;
    const usedFrom = previous?.selectedFrom ?? "0", usedTo = previous?.selectedTo ?? "0";
    const currentBucket = { ...bucket, firm: usedTo, reserves: { USD: String(900 - Number(usedFrom)) } };
    return { budgetMonth, currentMonth: "2026-10", exchangeMonth: "2026-09", monthImpact: [], previewToken: selections.length ? "a".repeat(64) : null, exchange: { ...exchange, usedFrom, usedTo }, buckets: [currentBucket], toAssign: [{ currency: "USD", amount: String(-400 + Number(usedFrom)) }, { currency: "ARS", amount: String(800000 - Number(usedTo)) }], after: [], proposedAssignedFrom: "400", plan: planFxAllocation({ ...exchange, usedFrom, usedTo, buckets: [currentBucket], selections }), receipts: active ? [{ id: id(5), createdAt: "2026-10-22T00:00:00Z", budgetMonth, reversedAt: null, rows: previous!.rows.map(row => ({ from: bucket.name, to: bucket.name, amountFrom: row.amountFrom, amountTo: row.amountTo, currencyFrom: "USD" as const, currencyTo: "ARS" as const })) }] : [] };
  },
  exchangeAllocationApply: async (input: unknown) => { calls.push({ operation: "budgetOnlyApply", input }); active = input as typeof active; return { id: id(5), reversed: false }; },
  exchangeAllocationReverse: async (input: unknown) => { calls.push({ operation: "budgetOnlyReverse", input }); active = null; return { id: id(5), reversed: true }; },
};
function Review() {
  const [repair, setRepair] = useState(new URLSearchParams(location.search).get("mode") === "repair");
  const [status, setStatus] = useState("");
  const params = new URLSearchParams(location.search);
  const detail = params.get("detail") === "source" ? fxDetails.source : params.get("detail") === "target" ? fxDetails.target : null;
  const detailClient = new Proxy({} as NativeBucketClient, { get: (_, operation) => operation === "bucketDetail" ? async () => detail! : async () => { throw new Error("Demo de detalle solo lectura."); } });
  if (detail) return <AppearanceProvider><main className="app-surface min-h-screen px-4 py-12 sm:px-8"><div className="mx-auto max-w-6xl space-y-4"><p className="text-xs text-muted-foreground">Demo · datos ficticios · DTO generado por servicios canónicos · solo lectura</p><nav className="flex flex-wrap gap-3"><a className="min-h-11 rounded-xl border p-3" href="?detail=source">Origen web</a><a className="min-h-11 rounded-xl border p-3" href="?detail=target">Destino web</a><a className="min-h-11 rounded-xl border p-3" href="?detail=source&native=1">Origen mobile</a><a className="min-h-11 rounded-xl border p-3" href="?detail=target&native=1">Destino mobile</a></nav>{params.get("native") === "1" ? <NativeBucketDetail client={detailClient} id={detail.id} accounts={options.accounts} buckets={options.buckets} /> : <BucketDetail id={detail.id} />}</div></main></AppearanceProvider>;
  return <AppearanceProvider><main className="app-surface min-h-screen px-4 py-12 sm:px-8"><div className="mx-auto max-w-6xl space-y-6"><header className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs text-muted-foreground">Demo · datos ficticios · sin conexión a cuentas</p><h1 className="text-2xl font-semibold">Cambio de moneda</h1></div><button className="min-h-11 rounded-xl border px-4" onClick={() => setRepair(true)}>Reparar asignaciones del cambio registrado</button></header>{status && <p role="status">{status}</p>}<SharedMovementForm options={options} optionsStatus="ready" initialType="transfer" onRefresh={() => {}} transport={{ create: async input => { calls.push({ operation: "demoCreate", input }); setStatus("Movimiento simulado. No se guardaron datos reales."); return "saved"; }, previewRules: async input => ({ explanation: "Demo sin reglas", chosen: null, summary: null, collisions: [], proposedInput: input }) }} />{repair && <FxRepairDialog exchangeId={exchange.id} client={client} onClose={() => setRepair(false)} />}</div></main></AppearanceProvider>;
}
createRoot(document.getElementById("root")!).render(<Review />);
