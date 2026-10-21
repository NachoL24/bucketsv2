"use client";
import React from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { FeatureClient } from "@/features/shared/client";
type Decision = Awaited<ReturnType<FeatureClient["rulesPreview"]>>;
export function RuleReview({
  decision,
  onApply,
  onBypass,
  onCancel,
  error,
  busy = false,
}: {
  decision: Decision;
  error?: string | null;
  busy?: boolean;
  onApply: () => void;
  onBypass: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      <DialogContent aria-label="Revisar regla" aria-describedby={undefined} className="max-h-[85dvh] overflow-y-auto">
      <DialogTitle>Revisar regla</DialogTitle>
      <p>{decision.explanation}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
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
          <Button type="button" disabled={busy} onClick={onApply}>
            Registrar aplicando propuesta
          </Button>
        )}
        <Button type="button" disabled={busy} onClick={onBypass}>
          Registrar con mis datos, sin regla
        </Button>
        <Button type="button" disabled={busy} onClick={onCancel}>
          Volver a editar
        </Button>
      </div>
    </DialogContent></Dialog>
  );
}
