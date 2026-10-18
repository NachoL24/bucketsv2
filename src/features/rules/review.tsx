"use client";
import React from "react";
import type { FeatureClient } from "@/features/shared/client";
type Decision = Awaited<ReturnType<FeatureClient["rulesPreview"]>>;
export function RuleReview({
  decision,
  onApply,
  onBypass,
  onCancel,
}: {
  decision: Decision;
  onApply: () => void;
  onBypass: () => void;
  onCancel: () => void;
}) {
  return (
    <section
      role="dialog"
      aria-label="Revisar regla"
      className="space-y-3 rounded-xl border p-4"
    >
      <h2 className="font-semibold">Revisar propuesta</h2>
      <p>{decision.explanation}</p>
      <p>
        Modo:{" "}
        {decision.chosen?.mode === "ignore"
          ? "Ignorar"
          : "Proponer para revisión"}
        . La propuesta corresponde al envío anterior; volvé a editar para
        cambiar sus datos.
      </p>
      {decision.summary && (
        <p>
          Cuenta: {decision.summary.account} · Categoría:{" "}
          {decision.summary.bucket} · Mi parte: {decision.summary.ownAmount}{" "}
          {decision.summary.currency} ·{" "}
          {decision.summary.sharedWith ?? "No compartido"}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {decision.chosen?.mode !== "ignore" && (
          <button className="rounded border p-2" onClick={onApply}>
            Registrar aplicando propuesta
          </button>
        )}
        <button className="rounded border p-2" onClick={onBypass}>
          Registrar con mis datos, sin regla
        </button>
        <button className="rounded border p-2" onClick={onCancel}>
          Volver a editar
        </button>
      </div>
    </section>
  );
}
